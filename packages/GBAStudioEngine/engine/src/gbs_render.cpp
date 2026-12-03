#include "gbs/dma.hpp"
#include "gbs/render.hpp"
#include "gbs/bios.hpp"
#include "gbs/event.hpp"
#include "gbs/interrupt.hpp"
#include "gbs_hw.h"
#include "gbs_paged_affine.h"
#include "gbs_room_tilemap.h"
#include "gbs/tile_edits.hpp"

#if !defined(__arm__) && !defined(__thumb__)
extern "C" __attribute__((weak)) GbsSceneRasterTable* gbs_hw_begin_scene_raster_update() { static GbsSceneRasterTable table {}; return &table; }
extern "C" __attribute__((weak)) void gbs_hw_submit_scene_raster_update() {}
extern "C" __attribute__((weak)) void gbs_hw_reset_scene_raster() {}
extern "C" __attribute__((weak)) void gbs_hw_stage_actor_scanline_wave(int, int, int, uint32_t) {}
extern "C" __attribute__((weak)) void gbs_hw_stage_paged_affine(const GbsPagedAffineFrame*) {}
// Pure render host fixtures omit the DMA transport. Full queue tests link the
// strong implementation, which replaces this no-queue host stub.
namespace gbs {
__attribute__((weak)) bool dma_wait_for_source(const void*, size_t) { return true; }
__attribute__((weak)) bool dma_wait_for_destination(const volatile void*, size_t) { return true; }
}
#endif

namespace gbs {

extern "C" void gbs_scene_raster_interrupt_state(int enabled) {
#if defined(__arm__) || defined(__thumb__)
    static bool acquired = false;
    if (enabled && !acquired) { gbs::enable_internal_interrupt(gbs::InterruptSource::HBlank); acquired = true; }
    else if (!enabled && acquired) { gbs::disable_internal_interrupt(gbs::InterruptSource::HBlank); acquired = false; }
#else
    (void)enabled;
#endif
}

namespace {

bool scene_raster_cached = false;
SceneRasterEffects cached_scene_raster {};
DisplayMode cached_scene_raster_mode {};

#if defined(__arm__) || defined(__thumb__)
#define GBS_RENDER_EWRAM __attribute__((section(".ewram_bss")))
#else
#define GBS_RENDER_EWRAM
#endif

uint16_t tilemap_decode_buffer[max_rle16_tilemap_entries] GBS_RENDER_EWRAM;
// Both codecs decode synchronously into these workspaces. The tile workspace
// may be borrowed by queued DMA, so every reuse waits for that source below.
static_assert(max_lz77_tile_asset_bytes == max_huffman_tile_asset_bytes, "shared tile scratch capacity");
static_assert(max_lz77_palette_bytes == max_huffman_palette_bytes, "shared palette scratch capacity");
alignas(4) uint8_t compressed_tilemap_decode_buffer[max_lz77_tilemap_bytes] GBS_RENDER_EWRAM;
alignas(4) uint8_t compressed_tile_decode_buffer[max_lz77_tile_asset_bytes] GBS_RENDER_EWRAM;
alignas(4) uint8_t compressed_palette_decode_buffer[max_lz77_palette_bytes] GBS_RENDER_EWRAM;
uint16_t palette_decode_buffer[max_lz77_palette_colors] GBS_RENDER_EWRAM;
uint16_t dynamic_palette_buffer[256] GBS_RENDER_EWRAM;
int background_scroll_x[4] {};
DisplayMode background_display_mode = DisplayMode::Mode0Text;
uint8_t event_affine_background_mask = 0;
AffineBgTransform event_affine_background_base[2] {};
struct PagedAffineBackground {
    const AffineTileMapAsset* map;
    BackgroundLayer layer;
    Vec2i camera;
    Vec2i parallax_256;
    uint8_t blank;
    bool wrap;
    AffineBgTransform last_transform;
};
PagedAffineBackground paged_affine GBS_RENDER_EWRAM {};

bool stage_paged_affine(const AffineBgTransform& authored) {
    auto transform = authored;
    transform.reference_x_8 += paged_affine.camera.x * paged_affine.parallax_256.x;
    transform.reference_y_8 += paged_affine.camera.y * paged_affine.parallax_256.y;
    const auto bounds = gbs_affine_page_bounds(transform.pa, transform.pb, transform.pc, transform.pd,
        transform.reference_x_8, transform.reference_y_8);
    if (!gbs_affine_page_fits(bounds)) return false;
    const GbsPagedAffineFrame frame {
        paged_affine.map->entries, paged_affine.map->width, static_cast<uint8_t>(paged_affine.layer),
        static_cast<uint8_t>(paged_affine.wrap), paged_affine.blank, transform.pa, transform.pb,
        transform.pc, transform.pd, transform.reference_x_8, transform.reference_y_8, bounds
    };
    paged_affine.last_transform = authored;
    gbs_hw_stage_paged_affine(&frame);
    return true;
}

void clear_paged_affine() {
    if (paged_affine.map == nullptr) return;
    paged_affine = {};
    gbs_hw_stage_paged_affine(nullptr);
}
AffineSpriteTransform explicit_sprite_matrices[32] GBS_RENDER_EWRAM {};
AffineSpriteTransform scaled_sprite_matrices[16] GBS_RENDER_EWRAM {};
uint8_t scaled_sprite_matrix_slots[16] GBS_RENDER_EWRAM {};
uint8_t scaled_sprite_matrix_count = 0;
uint32_t explicit_sprite_matrix_mask = 0;

void reset_scaled_sprite_matrices() {
    scaled_sprite_matrix_count = 0;
    explicit_sprite_matrix_mask = 0;
}

int scaled_sprite_matrix(const Sprite& sprite) {
    const AffineSpriteTransform base = sprite.affine && sprite.affine_matrix < 32
        ? explicit_sprite_matrices[sprite.affine_matrix] : AffineSpriteTransform {256, 0, 0, 256};
    const int x = sprite.hflip ? -1 : 1, y = sprite.vflip ? -1 : 1;
    const auto scale = [](int coefficient, int factor, int sign) {
        const int value = coefficient * 256;
        return sign * ((value >= 0 ? value + factor / 2 : value - factor / 2) / factor);
    };
    const int values[] = {scale(base.pa, sprite.scale_x256, x), scale(base.pb, sprite.scale_x256, x),
        scale(base.pc, sprite.scale_y256, y), scale(base.pd, sprite.scale_y256, y)};
    for (int value : values) if (value < -32768 || value > 32767) return -1;
    const AffineSpriteTransform matrix {static_cast<int16_t>(values[0]), static_cast<int16_t>(values[1]),
        static_cast<int16_t>(values[2]), static_cast<int16_t>(values[3])};
    for (uint8_t i = 0; i < scaled_sprite_matrix_count; ++i) {
        const auto& candidate = scaled_sprite_matrices[i];
        if (candidate.pa == matrix.pa && candidate.pb == matrix.pb && candidate.pc == matrix.pc && candidate.pd == matrix.pd)
            return scaled_sprite_matrix_slots[i];
    }
    if (scaled_sprite_matrix_count == 16) return -1;
    int slot = 16;
    for (; slot < 32; ++slot) {
        bool occupied = (explicit_sprite_matrix_mask & (1u << slot)) != 0;
        for (uint8_t i = 0; i < scaled_sprite_matrix_count; ++i) occupied = occupied || scaled_sprite_matrix_slots[i] == slot;
        if (!occupied) break;
    }
    if (slot == 32) return -1;
    scaled_sprite_matrices[scaled_sprite_matrix_count] = matrix;
    scaled_sprite_matrix_slots[scaled_sprite_matrix_count++] = static_cast<uint8_t>(slot);
    gbs_hw_set_sprite_affine_matrix(slot, matrix.pa, matrix.pb, matrix.pc, matrix.pd);
    return slot;
}

int16_t hblank_composed_scroll[160] {};
#undef GBS_RENDER_EWRAM

void clear_hblank_affine_raster() {
    // DMA0 is shared by the exclusive affine/scroll raster transports.
    gbs_hw_disable_hblank_effects();
}

uint16_t blend_rgb15(uint16_t source, uint16_t target, uint8_t amount_16) {
    const uint32_t amount = amount_16 > 16 ? 16 : amount_16;
    const uint32_t inverse = 16u - amount;
    const uint32_t red = (((source & 31u) * inverse) + ((target & 31u) * amount)) / 16u;
    const uint32_t green = ((((source >> 5) & 31u) * inverse) + (((target >> 5) & 31u) * amount)) / 16u;
    const uint32_t blue = ((((source >> 10) & 31u) * inverse) + (((target >> 10) & 31u) * amount)) / 16u;
    return static_cast<uint16_t>(red | (green << 5) | (blue << 10));
}

bool decode_lz77_runtime(const Lz77Asset& asset, uint8_t* output, size_t output_count) {
    if (bios_lz77_uncomp_wram(asset.data, asset.data_size, output, output_count)) {
        return true;
    }
    return decode_lz77(asset, output, output_count);
}

bool decode_huffman_runtime(const HuffmanAsset& asset, uint8_t* output, size_t output_count) {
    if (bios_huff_uncomp(asset.data, asset.data_size, output, output_count)) {
        return true;
    }
    return decode_huffman(asset, output, output_count);
}

} // namespace

void render_init() {
    scene_raster_cached = false;
    gbs_hw_reset_scene_raster();
    gbs_hw_demo_tiles();
    hide_all_sprites();
}

void render_demo_tiles() {
    gbs_hw_demo_tiles();
}

void render_ui_assets() {
    gbs_hw_restore_ui_assets();
}

bool load_palette(const PaletteAsset& asset, bool object_palette) {
    if (asset.compression == AssetCompression::Lz77) {
        return load_palette(Lz77PaletteAsset {
            Lz77Asset {
                static_cast<const uint8_t*>(asset.compressed_data),
                asset.compressed_data_size,
                asset.compressed_decoded_count
            },
            asset.color_count,
            asset.start_index
        }, object_palette);
    }
    if (asset.compression == AssetCompression::Huffman) {
        return load_palette(HuffmanPaletteAsset {
            HuffmanAsset {
                static_cast<const uint8_t*>(asset.compressed_data),
                asset.compressed_data_size,
                asset.compressed_decoded_count
            },
            asset.color_count,
            asset.start_index
        }, object_palette);
    }
    if (!is_valid_palette_asset(asset)) {
        return false;
    }

    if (object_palette) {
        gbs_hw_load_obj_palette(asset.colors, asset.start_index, asset.color_count);
    } else {
        gbs_hw_load_bg_palette(asset.colors, asset.start_index, asset.color_count);
    }
    return true;
}

bool load_palette(const Lz77PaletteAsset& asset, bool object_palette) {
    if (!is_valid_lz77_palette_asset(asset)) {
        return false;
    }
    if (!dma_wait_for_source(palette_decode_buffer, sizeof(palette_decode_buffer))) return false;
    if (!decode_lz77_runtime(asset.data, compressed_palette_decode_buffer, max_lz77_palette_bytes)) {
        return false;
    }

    for (size_t index = 0; index < asset.color_count; ++index) {
        palette_decode_buffer[index] = static_cast<uint16_t>(
            compressed_palette_decode_buffer[index * 2] |
            (static_cast<uint16_t>(compressed_palette_decode_buffer[index * 2 + 1]) << 8));
    }

    if (object_palette) {
        gbs_hw_load_obj_palette(palette_decode_buffer, asset.start_index, asset.color_count);
    } else {
        gbs_hw_load_bg_palette(palette_decode_buffer, asset.start_index, asset.color_count);
    }
    return true;
}

bool load_palette(const HuffmanPaletteAsset& asset, bool object_palette) {
    if (!is_valid_huffman_palette_asset(asset)) {
        return false;
    }
    if (!dma_wait_for_source(palette_decode_buffer, sizeof(palette_decode_buffer))) return false;
    if (!decode_huffman_runtime(asset.data, compressed_palette_decode_buffer, max_huffman_palette_bytes)) {
        return false;
    }

    for (size_t index = 0; index < asset.color_count; ++index) {
        palette_decode_buffer[index] = static_cast<uint16_t>(
            compressed_palette_decode_buffer[index * 2] |
            (static_cast<uint16_t>(compressed_palette_decode_buffer[index * 2 + 1]) << 8));
    }

    if (object_palette) {
        gbs_hw_load_obj_palette(palette_decode_buffer, asset.start_index, asset.color_count);
    } else {
        gbs_hw_load_bg_palette(palette_decode_buffer, asset.start_index, asset.color_count);
    }
    return true;
}

bool consume_event_palette_changes(
    EventState& state,
    const PaletteAsset* bg_palettes,
    size_t bg_palette_count,
    const PaletteAsset* obj_palettes,
    size_t obj_palette_count
) {
    bool loaded = false;
    if (state.background_palette_changed) {
        if (bg_palettes != nullptr &&
            state.background_palette_index >= 0 &&
            static_cast<size_t>(state.background_palette_index) < bg_palette_count) {
            loaded = load_palette(bg_palettes[state.background_palette_index], false) || loaded;
        }
        state.background_palette_changed = false;
    }
    if (state.sprite_palette_changed) {
        if (obj_palettes != nullptr &&
            state.sprite_palette_index >= 0 &&
            static_cast<size_t>(state.sprite_palette_index) < obj_palette_count) {
            loaded = load_palette(obj_palettes[state.sprite_palette_index], true) || loaded;
        }
        state.sprite_palette_changed = false;
    }
    return loaded;
}

bool load_palette_cycled(const PaletteAsset& asset, bool object_palette, uint16_t offset) {
    if (!is_valid_palette_asset(asset) || asset.colors == nullptr) {
        return false;
    }
    const uint16_t normalized = static_cast<uint16_t>(offset % asset.color_count);
    for (uint16_t index = 0; index < asset.color_count; ++index) {
        dynamic_palette_buffer[index] = asset.colors[(index + normalized) % asset.color_count];
    }
    const PaletteAsset cycled { dynamic_palette_buffer, asset.color_count, asset.start_index };
    return load_palette(cycled, object_palette);
}

bool load_palette_blended(const PaletteAsset& asset, bool object_palette, uint16_t target_rgb15, uint8_t amount_16) {
    if (!is_valid_palette_asset(asset) || asset.colors == nullptr) {
        return false;
    }
    for (uint16_t index = 0; index < asset.color_count; ++index) {
        dynamic_palette_buffer[index] = blend_rgb15(asset.colors[index], target_rgb15, amount_16);
    }
    const PaletteAsset blended { dynamic_palette_buffer, asset.color_count, asset.start_index };
    return load_palette(blended, object_palette);
}

bool load_tiles(const TileAsset& asset) {
    if (asset.compression == AssetCompression::Lz77) {
        return load_tiles(Lz77TileAsset {
            Lz77Asset {
                static_cast<const uint8_t*>(asset.compressed_data),
                asset.compressed_data_size,
                asset.compressed_decoded_count
            },
            asset.tile_count,
            asset.destination_tile,
            asset.object_tiles,
            asset.color_depth
        });
    }
    if (asset.compression == AssetCompression::Huffman) {
        return load_tiles(HuffmanTileAsset {
            HuffmanAsset {
                static_cast<const uint8_t*>(asset.compressed_data),
                asset.compressed_data_size,
                asset.compressed_decoded_count
            },
            asset.tile_count,
            asset.destination_tile,
            asset.object_tiles,
            asset.color_depth
        });
    }
    if (!is_valid_tile_asset(asset)) {
        return false;
    }

    if (asset.object_tiles) {
        if (asset.color_depth == ColorDepth::Bpp8) {
            gbs_hw_load_obj_tiles_8bpp(asset.data, asset.destination_tile, asset.tile_count);
        } else {
            gbs_hw_load_obj_tiles(asset.data, asset.destination_tile, asset.tile_count);
        }
    } else {
        gbs_hw_load_bg_tiles(asset.data, asset.destination_tile, asset.tile_count);
    }
    return true;
}

bool load_tiles(const Lz77TileAsset& asset) {
    if (!is_valid_lz77_tile_asset(asset)) {
        return false;
    }
    if (!dma_wait_for_source(compressed_tile_decode_buffer, sizeof(compressed_tile_decode_buffer))) return false;
    if (!decode_lz77_runtime(asset.data, compressed_tile_decode_buffer, max_lz77_tile_asset_bytes)) {
        return false;
    }

    if (asset.object_tiles) {
        if (asset.color_depth == ColorDepth::Bpp8) {
            gbs_hw_load_obj_tiles_8bpp(compressed_tile_decode_buffer, asset.destination_tile, asset.tile_count);
        } else {
            gbs_hw_load_obj_tiles(compressed_tile_decode_buffer, asset.destination_tile, asset.tile_count);
        }
    } else {
        gbs_hw_load_bg_tiles(compressed_tile_decode_buffer, asset.destination_tile, asset.tile_count);
    }
    return true;
}

bool load_tiles(const HuffmanTileAsset& asset) {
    if (!is_valid_huffman_tile_asset(asset)) {
        return false;
    }
    if (!dma_wait_for_source(compressed_tile_decode_buffer, sizeof(compressed_tile_decode_buffer))) return false;
    if (!decode_huffman_runtime(asset.data, compressed_tile_decode_buffer, max_huffman_tile_asset_bytes)) {
        return false;
    }

    if (asset.object_tiles) {
        if (asset.color_depth == ColorDepth::Bpp8) {
            gbs_hw_load_obj_tiles_8bpp(compressed_tile_decode_buffer, asset.destination_tile, asset.tile_count);
        } else {
            gbs_hw_load_obj_tiles(compressed_tile_decode_buffer, asset.destination_tile, asset.tile_count);
        }
    } else {
        gbs_hw_load_bg_tiles(compressed_tile_decode_buffer, asset.destination_tile, asset.tile_count);
    }
    return true;
}

bool load_affine_tiles(const AffineTileAsset& asset) {
    return load_affine_tiles(BackgroundLayer::BG2, asset);
}

bool load_affine_tiles(BackgroundLayer layer, const AffineTileAsset& asset) {
    if (!is_valid_affine_background_layer(layer)) {
        return false;
    }
    if (!is_valid_affine_tile_asset(asset)) {
        return false;
    }
    gbs_hw_load_affine_bg_tiles_for_layer(
        static_cast<int>(layer),
        asset.data,
        asset.destination_tile,
        asset.tile_count
    );
    return true;
}

bool load_tilemap(BackgroundLayer layer, const TileMapAsset& asset) {
    if (asset.compression == AssetCompression::Rle16) {
        return load_tilemap(layer, Rle16TileMapAsset {
            Rle16Asset {
                static_cast<const Rle16Run*>(asset.compressed_data),
                asset.compressed_data_size,
                asset.compressed_decoded_count
            },
            asset.width,
            asset.height
        });
    }
    if (asset.compression == AssetCompression::Lz77) {
        return load_tilemap(layer, Lz77TileMapAsset {
            Lz77Asset {
                static_cast<const uint8_t*>(asset.compressed_data),
                asset.compressed_data_size,
                asset.compressed_decoded_count
            },
            asset.width,
            asset.height
        });
    }
    if (asset.compression == AssetCompression::Huffman) {
        return load_tilemap(layer, HuffmanTileMapAsset {
            HuffmanAsset {
                static_cast<const uint8_t*>(asset.compressed_data),
                asset.compressed_data_size,
                asset.compressed_decoded_count
            },
            asset.width,
            asset.height
        });
    }
    BackgroundMapSize size = background_map_size_for_dimensions(asset.width, asset.height);
    if (!is_valid_background_layer(layer) || !is_valid_tilemap_asset(asset) || !is_valid_background_map_size(size)) {
        return false;
    }

    gbs_hw_load_bg_tilemap(static_cast<int>(layer), asset.entries, asset.width, asset.height, static_cast<uint32_t>(size));
    return true;
}

bool load_affine_tilemap(BackgroundLayer layer, const AffineTileMapAsset& asset) {
    AffineBackgroundMapSize size = affine_background_map_size_for_dimensions(asset.width, asset.height);
    if (!is_valid_affine_background_layer(layer) || !is_valid_affine_tilemap_asset(asset) || !is_valid_affine_background_map_size(size)) {
        return false;
    }

    if (paged_affine.layer == layer) clear_paged_affine();
    gbs_hw_load_affine_bg_tilemap(static_cast<int>(layer), asset.entries, asset.width, asset.height, static_cast<uint32_t>(size));
    return true;
}

bool load_tilemap(BackgroundLayer layer, const Rle16TileMapAsset& asset) {
    BackgroundMapSize size = background_map_size_for_dimensions(asset.width, asset.height);
    if (!is_valid_background_layer(layer) || !is_valid_rle16_tilemap_asset(asset) || !is_valid_background_map_size(size)) {
        return false;
    }
    if (!dma_wait_for_source(tilemap_decode_buffer, sizeof(tilemap_decode_buffer))) return false;
    if (!decode_rle16(asset.data, tilemap_decode_buffer, max_rle16_tilemap_entries)) {
        return false;
    }

    gbs_hw_load_bg_tilemap(static_cast<int>(layer), tilemap_decode_buffer, asset.width, asset.height, static_cast<uint32_t>(size));
    return true;
}

bool load_tilemap(BackgroundLayer layer, const Lz77TileMapAsset& asset) {
    BackgroundMapSize size = background_map_size_for_dimensions(asset.width, asset.height);
    if (!is_valid_background_layer(layer) || !is_valid_lz77_tilemap_asset(asset) || !is_valid_background_map_size(size)) {
        return false;
    }
    if (!dma_wait_for_source(tilemap_decode_buffer, sizeof(tilemap_decode_buffer))) return false;
    if (!decode_lz77_runtime(asset.data, compressed_tilemap_decode_buffer, max_lz77_tilemap_bytes)) {
        return false;
    }

    size_t entry_count = static_cast<size_t>(asset.width) * asset.height;
    for (size_t index = 0; index < entry_count; ++index) {
        tilemap_decode_buffer[index] = static_cast<uint16_t>(
            compressed_tilemap_decode_buffer[index * 2] |
            (static_cast<uint16_t>(compressed_tilemap_decode_buffer[index * 2 + 1]) << 8));
    }

    gbs_hw_load_bg_tilemap(static_cast<int>(layer), tilemap_decode_buffer, asset.width, asset.height, static_cast<uint32_t>(size));
    return true;
}

bool load_tilemap(BackgroundLayer layer, const HuffmanTileMapAsset& asset) {
    BackgroundMapSize size = background_map_size_for_dimensions(asset.width, asset.height);
    if (!is_valid_background_layer(layer) || !is_valid_huffman_tilemap_asset(asset) || !is_valid_background_map_size(size)) {
        return false;
    }
    if (!dma_wait_for_source(tilemap_decode_buffer, sizeof(tilemap_decode_buffer))) return false;
    if (!decode_huffman_runtime(asset.data, compressed_tilemap_decode_buffer, max_lz77_tilemap_bytes)) {
        return false;
    }

    const size_t entry_count = static_cast<size_t>(asset.width) * asset.height;
    for (size_t index = 0; index < entry_count; ++index) {
        tilemap_decode_buffer[index] = static_cast<uint16_t>(
            compressed_tilemap_decode_buffer[index * 2] |
            (static_cast<uint16_t>(compressed_tilemap_decode_buffer[index * 2 + 1]) << 8));
    }

    gbs_hw_load_bg_tilemap(static_cast<int>(layer), tilemap_decode_buffer, asset.width, asset.height, static_cast<uint32_t>(size));
    return true;
}

bool load_tilemap_bg0(const TileMapAsset& asset) {
    return load_tilemap(BackgroundLayer::BG0, asset);
}

bool set_bg_tile(BackgroundLayer layer, int x, int y, int width, int height, uint16_t tile) {
    if (!is_valid_background_layer(layer) || x < 0 || y < 0 || width <= 0 || height <= 0 || x >= width || y >= height) {
        return false;
    }
    BackgroundMapSize size = background_map_size_for_dimensions(width, height);
    if (!is_valid_background_map_size(size)) {
        return false;
    }
    gbs_hw_set_bg_tilemap_entry(
        static_cast<int>(layer),
        static_cast<uint32_t>(x),
        static_cast<uint32_t>(y),
        static_cast<uint32_t>(width),
        static_cast<uint32_t>(height),
        tile
    );
    return true;
}

void set_bg_scroll(BackgroundLayer layer, int x, int y) {
    if (!is_valid_background_layer(layer)) {
        return;
    }
    background_scroll_x[static_cast<int>(layer)] = x;
    gbs_hw_set_bg_scroll(static_cast<int>(layer), x, y);
}

void set_bg_character_base(BackgroundLayer layer, uint8_t character_base) {
    if (!is_valid_background_layer(layer) || character_base > 3) {
        return;
    }
    gbs_hw_set_bg_character_base(static_cast<int>(layer), character_base);
}

void set_bg_screen_base(BackgroundLayer layer, uint8_t screen_base) {
    if (!is_valid_background_layer(layer) || screen_base > 31) return;
    gbs_hw_set_bg_screen_base(static_cast<int>(layer), screen_base);
}

void set_bg_color_depth(BackgroundLayer layer, ColorDepth depth) {
    if (!is_valid_background_layer(layer)) return;
    gbs_hw_set_bg_color_depth(static_cast<int>(layer), depth == ColorDepth::Bpp8);
}

void set_ui_character_base(uint8_t base) {
    if (base <= 2) gbs_hw_set_ui_character_base(base);
}

bool load_bg_tiles_at_character_base(const TileAsset& asset, uint8_t character_base) {
    if (asset.color_depth == ColorDepth::Bpp8) {
        if (asset.data == nullptr || asset.tile_count == 0 || asset.object_tiles ||
            asset.compression != AssetCompression::None || character_base > 2 ||
            asset.destination_tile >= 768u || asset.tile_count > 768u - asset.destination_tile ||
            character_base * 256u + asset.destination_tile + asset.tile_count > 768u) return false;
        gbs_hw_load_bg_tiles_8bpp(asset.data, asset.destination_tile, asset.tile_count, character_base);
        return true;
    }
    if (!is_valid_tile_asset(asset) || asset.object_tiles ||
        asset.compression != AssetCompression::None || character_base > 2 ||
        character_base * 512u + asset.destination_tile + asset.tile_count > 1536u) return false;
    gbs_hw_load_bg_tiles_at_character_base(asset.data, asset.destination_tile, asset.tile_count, character_base);
    return true;
}

void set_bg_enabled(BackgroundLayer layer, bool enabled) {
    if (!is_valid_background_layer(layer)) {
        return;
    }
    gbs_hw_set_bg_enabled(static_cast<int>(layer), enabled ? 1 : 0);
}

void set_bg_scroll(int x, int y) {
    set_bg_scroll(BackgroundLayer::BG0, x, y);
}

void set_bg_parallax(Vec2i camera_pixels, const BackgroundParallax& parallax) {
    if (!is_valid_background_parallax(parallax)) {
        return;
    }
    Vec2i scroll = parallax_scroll_for_camera(camera_pixels, parallax);
    set_bg_scroll(parallax.layer, scroll.x, scroll.y);
}

void set_display_mode(DisplayMode mode) {
    if (!is_valid_display_mode(mode)) {
        return;
    }
    if (mode != DisplayMode::Mode1TextAffine && mode != DisplayMode::Mode2Affine) clear_paged_affine();
    background_display_mode = mode;
    gbs_hw_set_display_mode(static_cast<uint16_t>(mode));
}

void set_affine_bg_wrap(BackgroundLayer layer, bool enabled) {
    if (!is_valid_affine_background_layer(layer)) {
        return;
    }
    if (paged_affine.map != nullptr && paged_affine.layer == layer) {
        paged_affine.wrap = enabled;
        stage_paged_affine(paged_affine.last_transform);
        return;
    }
    gbs_hw_set_affine_bg_wrap(static_cast<int>(layer), enabled ? 1 : 0);
}

void set_affine_bg_transform(BackgroundLayer layer, const AffineBgTransform& transform) {
    if (!is_valid_affine_background_layer(layer)) {
        return;
    }
    if (paged_affine.map != nullptr && paged_affine.layer == layer) {
        if (stage_paged_affine(transform)) event_affine_background_base[static_cast<int>(layer) - 2] = transform;
        return;
    }
    event_affine_background_base[static_cast<int>(layer)-2] = transform;
    gbs_hw_set_affine_bg_transform(
        static_cast<int>(layer),
        transform.pa,
        transform.pb,
        transform.pc,
        transform.pd,
        transform.reference_x_8,
        transform.reference_y_8);
}

bool load_bitmap16(DisplayMode mode, const Bitmap16Asset& asset, uint8_t page) {
    if (!is_valid_bitmap16_asset(mode, asset) || !is_valid_bitmap_page(mode, page)) {
        return false;
    }
    gbs_hw_load_bitmap16(static_cast<uint16_t>(mode), asset.pixels, asset.width, asset.height, page);
    return true;
}

bool load_bitmap8(DisplayMode mode, const Bitmap8Asset& asset, uint8_t page) {
    if (!is_valid_bitmap8_asset(mode, asset) || !is_valid_bitmap_page(mode, page)) {
        return false;
    }
    gbs_hw_load_bitmap8(asset.pixels, asset.width, asset.height, page);
    return true;
}

namespace {
bool event_background_transform(const EventState& state, int index, AffineBgTransform& result) {
    if (index < 0 || index > 1 || !(event_affine_background_mask & (1u << index))) return false;
    if (background_display_mode != DisplayMode::Mode2Affine &&
        !(background_display_mode == DisplayMode::Mode1TextAffine && index == 0)) return false;
    const auto& scale = state.background_scales[index];
    if (scale.x256 < 128 || scale.y256 < 128 || scale.x256 > 1024 || scale.y256 > 1024) return false;
    const auto& base = event_affine_background_base[index];
    const int a = base.pa * 256 / scale.x256, b = base.pb * 256 / scale.y256;
    const int c = base.pc * 256 / scale.x256, d = base.pd * 256 / scale.y256;
    if (a < -32768 || a > 32767 || b < -32768 || b > 32767 || c < -32768 || c > 32767 || d < -32768 || d > 32767) return false;
    result = {static_cast<int16_t>(a),static_cast<int16_t>(b),static_cast<int16_t>(c),static_cast<int16_t>(d),
        base.reference_x_8 + (base.pa-a)*120 + (base.pb-b)*80,
        base.reference_y_8 + (base.pc-c)*120 + (base.pd-d)*80};
    return true;
}
}

void set_paged_affine_camera(Vec2i position_pixels) {
    paged_affine.camera = position_pixels;
}

bool render_event_background_scale(const EventState& state) {
    bool applied = false;
    for (int index = 0; index < 2; ++index) {
        AffineBgTransform transform {};
        if (!event_background_transform(state,index,transform)) continue;
        if (paged_affine.map != nullptr && static_cast<int>(paged_affine.layer) == index + 2) {
            applied = stage_paged_affine(transform) || applied;
            continue;
        }
        gbs_hw_set_affine_bg_transform(index+2,transform.pa,transform.pb,transform.pc,transform.pd,
            transform.reference_x_8,transform.reference_y_8);
        applied = true;
    }
    return applied;
}

bool project_event_background_point(const EventState& state, BackgroundLayer layer, Vec2i source, Vec2i& screen) {
    AffineBgTransform matrix {};
    if (!event_background_transform(state,static_cast<int>(layer)-2,matrix)) return false;
    const int64_t determinant = int64_t(matrix.pa)*matrix.pd - int64_t(matrix.pb)*matrix.pc;
    if (!determinant) return false;
    const bool paged = paged_affine.map != nullptr && paged_affine.layer == layer;
    const int64_t x = int64_t(source.x)*256 - matrix.reference_x_8 -
        (paged ? int64_t(paged_affine.camera.x) * paged_affine.parallax_256.x : 0);
    const int64_t y = int64_t(source.y)*256 - matrix.reference_y_8 -
        (paged ? int64_t(paged_affine.camera.y) * paged_affine.parallax_256.y : 0);
    const int64_t screen_x = (x*matrix.pd-y*matrix.pb)/determinant;
    const int64_t screen_y = (y*matrix.pa-x*matrix.pc)/determinant;
    if (screen_x < -32768 || screen_x > 32767 || screen_y < -32768 || screen_y > 32767) return false;
    screen = {static_cast<int>(screen_x),static_cast<int>(screen_y)};
    return true;
}

bool scale_perspective_background(HBlankAffineRasterLine* lines, size_t count, uint16_t x256, uint16_t y256, int horizon) {
    if (lines == nullptr || count != hblank_affine_raster_line_count || horizon < 0 || horizon >= 160 ||
        x256 < 128 || x256 > 1024 || y256 < 128 || y256 > 1024) return false;
    if (x256 == 256 && y256 == 256) return true;
    // Read before writing in the direction that keeps the source rows intact.
    const int begin = y256 >= 256 ? 159 : horizon;
    const int end = y256 >= 256 ? horizon-1 : 160;
    const int step = y256 >= 256 ? -1 : 1;
    for (int y=begin; y!=end; y+=step) {
        const int source8 = horizon*256 + (y-horizon)*65536/y256;
        const int row = source8/256, fraction = source8%256;
        if (row >= 160) { lines[y] = {0,0,-256,-256,false}; continue; }
        auto line = lines[row];
        if (fraction && row+1 < 160) {
            const auto& next = lines[row+1];
            line.pa = static_cast<int16_t>(line.pa + (int(next.pa)-line.pa)*fraction/256);
            line.pc = static_cast<int16_t>(line.pc + (int(next.pc)-line.pc)*fraction/256);
            line.reference_x_8 += static_cast<int32_t>((int64_t(next.reference_x_8)-line.reference_x_8)*fraction/256);
            line.reference_y_8 += static_cast<int32_t>((int64_t(next.reference_y_8)-line.reference_y_8)*fraction/256);
            line.visible = line.visible && next.visible;
        }
        const int pa = int(line.pa)*256/x256, pc = int(line.pc)*256/x256;
        if (pa < -32768 || pa > 32767 || pc < -32768 || pc > 32767) { lines[y] = {0,0,-256,-256,false}; continue; }
        line.reference_x_8 += (int(line.pa)-pa)*120;
        line.reference_y_8 += (int(line.pc)-pc)*120;
        line.pa = static_cast<int16_t>(pa); line.pc = static_cast<int16_t>(pc);
        lines[y] = line;
    }
    lines[160] = lines[0];
    return true;
}

static unsigned interpolate_scanline(unsigned from, unsigned to, unsigned top, unsigned bottom, unsigned y) {
    const unsigned span = bottom - top - 1;
    const unsigned distance = y <= top ? 0 : y >= bottom - 1 ? span : y - top;
    return (from * (span - distance) + to * distance) / span;
}

static uint16_t interpolate_scanline_color(uint16_t from, uint16_t to, unsigned top, unsigned bottom, unsigned y) {
    uint16_t color = 0;
    for (unsigned shift = 0; shift <= 10; shift += 5) {
        color |= static_cast<uint16_t>(interpolate_scanline((from >> shift) & 31, (to >> shift) & 31, top, bottom, y) << shift);
    }
    return color;
}

static bool valid_scanline_band(unsigned top, unsigned bottom) {
    return bottom <= 160 && bottom >= top + 2;
}

static bool valid_scanline_layer(uint8_t mask, DisplayMode mode) {
    return mask == 4 || (mask == 2 && mode != DisplayMode::Mode2Affine) ||
        (mask == 8 && mode != DisplayMode::Mode1TextAffine);
}

bool set_scene_raster_effects(const SceneRasterEffects& effects, DisplayMode mode) {
    const auto& r = effects.ripple; const auto& g = effects.gradient;
    const auto& p = effects.palette; const auto& a = effects.alpha; const auto& m = effects.mask;
    if (r.enabled && (r.amplitude > 16 || r.wavelength < 8 || r.wavelength > 160 || r.speed > 8 ||
        r.top >= r.bottom || r.bottom > 160 || r.layer == BackgroundLayer::BG0 || !is_valid_background_layer(r.layer) ||
        (mode != DisplayMode::Mode0Text && !(mode == DisplayMode::Mode1TextAffine && r.layer == BackgroundLayer::BG1)))) return false;
    if (g.enabled && (static_cast<int>(mode) > 2 || g.from > 32767 || g.to > 32767 || g.bottom > 160 || g.bottom < g.top + 2)) return false;
    if ((p.enabled || a.enabled || m.enabled) && static_cast<int>(mode) > 2) return false;
    if (p.enabled && (!valid_scanline_band(p.top, p.bottom) || p.index == 0 || p.index > 223 || p.from > 32767 || p.to > 32767)) return false;
    if (a.enabled && (!valid_scanline_band(a.top, a.bottom) || a.from > 16 || a.to > 16 ||
        !valid_scanline_layer(a.first, mode) || (a.second != 32 && !valid_scanline_layer(a.second, mode)) || a.first == a.second)) return false;
    if (m.enabled && (!valid_scanline_band(m.top, m.bottom) || !valid_scanline_layer(m.layer, mode) ||
        m.leftTop >= m.rightTop || m.rightTop > 240 || m.leftBottom >= m.rightBottom || m.rightBottom > 240)) return false;
    const auto& old_p = cached_scene_raster.palette;
    const auto& old_a = cached_scene_raster.alpha;
    const auto& old_m = cached_scene_raster.mask;
    const auto& old_r = cached_scene_raster.ripple;
    const auto& old_g = cached_scene_raster.gradient;
    if (scene_raster_cached && mode == cached_scene_raster_mode &&
        r.enabled == old_r.enabled && r.layer == old_r.layer && r.amplitude == old_r.amplitude &&
        r.wavelength == old_r.wavelength && r.speed == old_r.speed && r.top == old_r.top && r.bottom == old_r.bottom &&
        g.enabled == old_g.enabled && g.from == old_g.from && g.to == old_g.to && g.top == old_g.top && g.bottom == old_g.bottom &&
        p.enabled == old_p.enabled && p.index == old_p.index && p.from == old_p.from && p.to == old_p.to && p.top == old_p.top && p.bottom == old_p.bottom &&
        a.enabled == old_a.enabled && a.first == old_a.first && a.second == old_a.second && a.from == old_a.from && a.to == old_a.to && a.top == old_a.top && a.bottom == old_a.bottom &&
        m.enabled == old_m.enabled && m.layer == old_m.layer && m.leftTop == old_m.leftTop && m.rightTop == old_m.rightTop &&
        m.leftBottom == old_m.leftBottom && m.rightBottom == old_m.rightBottom && m.top == old_m.top && m.bottom == old_m.bottom) return true;
    GbsSceneRasterTable* table = gbs_hw_begin_scene_raster_update();
    table->enabled = (r.enabled ? GBS_RASTER_RIPPLE : 0) | (g.enabled ? GBS_RASTER_BACKDROP : 0) |
        (p.enabled ? GBS_RASTER_PALETTE : 0) | (a.enabled ? GBS_RASTER_ALPHA : 0) | (m.enabled ? GBS_RASTER_MASK : 0);
    table->palette_index = p.index;
    table->blend_control = static_cast<uint16_t>(a.first | (1u << 6) | (a.second << 8));
    table->mask_layer = m.layer;
    table->layer = static_cast<uint8_t>(r.enabled ? r.layer : BackgroundLayer::BG2); table->speed = r.speed; table->top = r.top; table->bottom = r.bottom;
    if (r.enabled) {
        for (unsigned phase = 0; phase < 256; ++phase) {
            const int value = fixed_sin(static_cast<Angle>(phase << 8)).raw() * r.amplitude;
            table->wave[phase] = static_cast<int16_t>((value + (value >= 0 ? 128 : -128)) / 256);
        }
        for (unsigned y = r.top; y < r.bottom; ++y) table->line_phase[y] = static_cast<uint8_t>((y-r.top)*256/r.wavelength);
    }
    for (unsigned y = 0; y < 160; ++y) {
        if (g.enabled) table->colors[y] = interpolate_scanline_color(g.from, g.to, g.top, g.bottom, y);
        if (p.enabled) table->palette[y] = interpolate_scanline_color(p.from, p.to, p.top, p.bottom, y);
        if (a.enabled) {
            const unsigned eva = interpolate_scanline(a.from, a.to, a.top, a.bottom, y);
            table->alpha[y] = static_cast<uint16_t>(eva | ((16 - eva) << 8));
        }
        if (m.enabled) {
            const bool inside_band = y >= m.top && y < m.bottom;
            const unsigned left = inside_band ? interpolate_scanline(m.leftTop, m.leftBottom, m.top, m.bottom, y) : 0;
            const unsigned right = inside_band ? interpolate_scanline(m.rightTop, m.rightBottom, m.top, m.bottom, y) : 240;
            table->window[y] = static_cast<uint16_t>((left << 8) | right);
        }
    }
    gbs_hw_submit_scene_raster_update();
    cached_scene_raster = effects; cached_scene_raster_mode = mode; scene_raster_cached = true;
    return true;
}

bool apply_video_composition(const VideoComposition& composition) {
    if (!is_valid_display_mode(composition.display_mode)) {
        return false;
    }
    const bool paged = composition.affine_enabled && composition.affine_tilemap &&
        is_paged_affine_tilemap_asset(*composition.affine_tilemap);
    if (paged) {
        const auto& transform = composition.affine_transform;
        if (!composition.affine_tiles || !is_valid_affine_tile_asset(*composition.affine_tiles) ||
            !is_valid_affine_tilemap_asset(*composition.affine_tilemap) ||
            !gbs_affine_page_fits(gbs_affine_page_bounds(transform.pa, transform.pb, transform.pc, transform.pd,
                transform.reference_x_8, transform.reference_y_8))) return false;
        for (size_t pixel = 0; pixel < bytes_per_affine_8bpp_tile; ++pixel)
            if (composition.affine_tiles->data[pixel] != 0) return false;
    }
    clear_paged_affine();
    if (composition.affine_enabled) {
        const bool layer_supported = composition.affine_layer == BackgroundLayer::BG2 ||
            (composition.display_mode == DisplayMode::Mode2Affine && composition.affine_layer == BackgroundLayer::BG3);
        const bool mode_supported = composition.display_mode == DisplayMode::Mode1TextAffine ||
            composition.display_mode == DisplayMode::Mode2Affine;
        if (!mode_supported || !layer_supported) {
            return false;
        }
        if (composition.affine_palette != nullptr && !load_palette(*composition.affine_palette, false)) {
            return false;
        }
        if (composition.affine_tiles != nullptr && !load_affine_tiles(composition.affine_layer, *composition.affine_tiles)) {
            return false;
        }
        if (!paged && composition.affine_tilemap != nullptr && !load_affine_tilemap(composition.affine_layer, *composition.affine_tilemap)) {
            return false;
        }
    }

    event_affine_background_mask = composition.affine_enabled ? static_cast<uint8_t>(1u << (static_cast<int>(composition.affine_layer)-2)) : 0;
    set_display_mode(composition.display_mode);
    if (paged) {
        paged_affine = {composition.affine_tilemap, composition.affine_layer, {}, composition.paged_affine_parallax_256,
            static_cast<uint8_t>(composition.affine_tiles->destination_tile), composition.affine_wrap, composition.affine_transform};
        set_affine_bg_transform(composition.affine_layer, composition.affine_transform);
    } else if (composition.affine_enabled) {
        set_affine_bg_wrap(composition.affine_layer, composition.affine_wrap);
        set_affine_bg_transform(composition.affine_layer, composition.affine_transform);
    }

    bool bitmap_loaded = true;
    if (composition.bitmap_palette != nullptr && !load_palette(*composition.bitmap_palette, false)) {
        return false;
    }
    if (composition.bitmap16 != nullptr) {
        bitmap_loaded = load_bitmap16(composition.display_mode, *composition.bitmap16, composition.bitmap_page);
    } else if (composition.bitmap8 != nullptr) {
        bitmap_loaded = load_bitmap8(composition.display_mode, *composition.bitmap8, composition.bitmap_page);
    } else if (is_bitmap_display_mode(composition.display_mode)) {
        bitmap_loaded = false;
    }
    if (bitmap_loaded && is_bitmap_display_mode(composition.display_mode)) {
        set_display_frame_page(composition.bitmap_page);
    }
    return bitmap_loaded && set_scene_raster_effects(composition.raster, composition.display_mode);
}

bool apply_scene_background_video(const VideoComposition& composition) {
    if (composition.display_mode != DisplayMode::Mode0Text && composition.display_mode != DisplayMode::Mode1TextAffine) return false;
    if (composition.affine_enabled && (composition.display_mode != DisplayMode::Mode1TextAffine ||
        composition.affine_layer != BackgroundLayer::BG2)) return false;
    if (composition.affine_enabled && composition.affine_tilemap != nullptr &&
        (composition.affine_tilemap->width > 64 || composition.affine_tilemap->height > 64)) return false;
    if (composition.affine_enabled) {
        // Finish resident art uploads before reserving transfers for the plane.
        // A full 32-entry queue must not silently drop the affine map.
        if (!dma_wait_for_destination(reinterpret_cast<volatile void*>(0x06000000u), 0x18000u) ||
            !dma_wait_for_destination(reinterpret_cast<volatile void*>(0x05000000u), 0x400u)) return false;
        // Keep low-index UI image tiles intact: affine maps use SBB28-29,
        // regular UI overlays use SBB26-27, and BG0 keeps SBB24-25/CBB0.
        set_ui_character_base(0);
        set_bg_screen_base(BackgroundLayer::BG1,26);
        gbs_hw_set_affine_map_screen_base(28);
    }
    const bool loaded = apply_video_composition(composition);
    gbs_hw_set_affine_map_screen_base(0);
    if (!loaded) return false;
    if (composition.affine_enabled) {
        for (int layer = 1; layer < 4; ++layer) {
            set_bg_enabled(static_cast<BackgroundLayer>(layer), layer == static_cast<int>(composition.affine_layer));
        }
        set_bg_enabled(BackgroundLayer::BG0, true);
        set_bg_priority(BackgroundLayer::BG0, 0);
        set_bg_priority(composition.affine_layer, 2);
        render_ui_assets();
    }
    return true;
}

void fill_bitmap16(DisplayMode mode, uint16_t color, uint8_t page) {
    if (!is_bitmap_display_mode(mode) || mode == DisplayMode::Mode4Bitmap || !is_valid_bitmap_page(mode, page)) {
        return;
    }
    gbs_hw_fill_bitmap16(static_cast<uint16_t>(mode), color, page);
}

bool update_bitmap16_rect(DisplayMode mode, uint8_t page, uint16_t x, uint16_t y, uint16_t width, uint16_t height, const uint16_t* pixels, uint16_t stride) {
    if ((mode != DisplayMode::Mode3Bitmap && mode != DisplayMode::Mode5Bitmap) ||
        !is_valid_bitmap_page(mode, page) || pixels == nullptr || width == 0 || height == 0 || stride < width ||
        x + width > bitmap_mode_width(mode) || y + height > bitmap_mode_height(mode)) {
        return false;
    }
    gbs_hw_update_bitmap16_rect(static_cast<uint16_t>(mode), page, x, y, width, height, pixels, stride);
    return true;
}

bool update_bitmap8_rect(uint8_t page, uint16_t x, uint16_t y, uint16_t width, uint16_t height, const uint8_t* pixels, uint16_t stride) {
    if (!is_valid_bitmap_page(DisplayMode::Mode4Bitmap, page) || pixels == nullptr || width == 0 || height == 0 || stride < width ||
        x + width > bitmap_mode_width(DisplayMode::Mode4Bitmap) || y + height > bitmap_mode_height(DisplayMode::Mode4Bitmap)) {
        return false;
    }
    gbs_hw_update_bitmap8_rect(page, x, y, width, height, pixels, stride);
    return true;
}

void set_display_frame_page(uint8_t page) {
    if (page > 1) {
        return;
    }
    gbs_hw_set_display_frame_page(page);
}

void set_bg_priority(BackgroundLayer layer, uint8_t priority) {
    if (!is_valid_background_layer(layer) || !is_valid_render_priority(priority)) {
        return;
    }
    gbs_hw_set_bg_priority(static_cast<int>(layer), priority);
}

void set_bg_mosaic(BackgroundLayer layer, bool enabled) {
    if (!is_valid_background_layer(layer)) {
        return;
    }
    gbs_hw_set_bg_mosaic(static_cast<int>(layer), enabled ? 1 : 0);
}

void set_blending(const BlendConfig& config) {
    if (!is_valid_blend_config(config)) {
        return;
    }
    gbs_hw_set_blending(
        config.first_targets,
        config.second_targets,
        static_cast<uint16_t>(config.mode),
        config.eva,
        config.evb,
        config.intensity);
}

void disable_blending() {
    gbs_hw_disable_blending();
}

void set_mosaic(const MosaicConfig& config) {
    if (!is_valid_mosaic_config(config)) {
        return;
    }
    gbs_hw_set_mosaic(config.bg_x, config.bg_y, config.obj_x, config.obj_y);
}

void disable_mosaic() {
    gbs_hw_disable_mosaic();
}

void set_window0(const WindowConfig& config) {
    if (!is_valid_window_config(config)) {
        return;
    }
    gbs_hw_set_window0(
        config.rect.left,
        config.rect.right,
        config.rect.top,
        config.rect.bottom,
        config.inside_mask,
        config.outside_mask,
        config.enabled ? 1 : 0);
}

void disable_window0() {
    gbs_hw_set_window0(0, 240, 0, 160, 0x3F, 0x3F, 0);
}

void set_window1(const WindowConfig& config) {
    if (!is_valid_window_config(config)) {
        return;
    }
    gbs_hw_set_window1(
        config.rect.left,
        config.rect.right,
        config.rect.top,
        config.rect.bottom,
        config.inside_mask,
        config.outside_mask,
        config.enabled ? 1 : 0);
}

void disable_window1() {
    gbs_hw_set_window1(0, 240, 0, 160, 0x3F, 0x3F, 0);
}

void set_obj_window_masks(uint16_t inside_mask, uint16_t outside_mask) {
    if (!is_valid_render_layer_mask(inside_mask) || !is_valid_render_layer_mask(outside_mask)) {
        return;
    }
    gbs_hw_set_obj_window(inside_mask, outside_mask, 1);
}

void disable_obj_window() {
    gbs_hw_set_obj_window(0x3F, 0x3F, 0);
}

void draw_room_to_bg0(const uint8_t* tiles, int width, int height, int camera_x, int camera_y) {
    gbs_hw_draw_room_to_bg0(tiles, width, height, camera_x, camera_y);
}

void draw_room_to_bg0(const uint16_t* tiles, int width, int height, int camera_x, int camera_y) {
    gbs_hw_draw_room16_to_bg0(tiles, width, height, camera_x, camera_y);
}

void draw_room_to_bg(BackgroundLayer layer, const uint8_t* tiles, int width, int height, int camera_x, int camera_y) {
    if (!is_valid_background_layer(layer)) {
        return;
    }
    gbs_hw_draw_room_to_bg(static_cast<int>(layer), tiles, width, height, camera_x, camera_y);
}

void draw_room_to_bg(BackgroundLayer layer, const uint16_t* tiles, int width, int height, int camera_x, int camera_y) {
    if (!is_valid_background_layer(layer)) {
        return;
    }
    gbs_hw_draw_room16_to_bg(static_cast<int>(layer), tiles, width, height, camera_x, camera_y);
}

void draw_room_to_bg_cached(BackgroundLayer layer, const uint16_t* tiles, int width, int height,
    int camera_x, int camera_y, RoomTilemapCache& cache) {
    if (!is_valid_background_layer(layer)) return;
    const int tile_x = camera_x / 8, tile_y = camera_y / 8;
    if (cache.valid && cache.tiles == tiles && cache.width == width && cache.height == height &&
        cache.layer == layer && cache.tile_x == tile_x && cache.tile_y == tile_y) return;
    draw_room_to_bg(layer, tiles, width, height, camera_x, camera_y);
    cache = RoomTilemapCache { tiles, width, height, tile_x, tile_y, layer, true };
}

void draw_room_to_bg_cached(BackgroundLayer layer, const uint16_t* tiles, int width, int height,
    int camera_x, int camera_y, RoomTilemapCache& cache, const RoomTileEdits& edits) {
    if (!is_valid_background_layer(layer)) return;
    const int tile_x = camera_x / 8, tile_y = camera_y / 8;
    if (cache.valid && cache.tiles == tiles && cache.width == width && cache.height == height &&
        cache.layer == layer && cache.tile_x == tile_x && cache.tile_y == tile_y &&
        cache.edits_revision == edits.revision) return;
    bool edited_layer=false;
    for (size_t i=0; i<edits.count; ++i)
        if ((edits.entries[i].key>>28)==static_cast<uint32_t>(layer)) { edited_layer=true; break; }
    if (!edited_layer) {
        // The hardware already stages an unchanged source into this layer's shadow.
        // Avoid staging a second 2 KiB copy through the shared decode scratch.
        draw_room_to_bg(layer,tiles,width,height,camera_x,camera_y);
        cache=RoomTilemapCache{tiles,width,height,tile_x,tile_y,layer,true,edits.revision};
        return;
    }
    // load_tilemap stages this 32x32 window and its size at the frame boundary.
    // It must not write edits directly into VRAM before the pending map commits.
    // The upload copies into the per-layer shadow immediately, so reuse the
    // existing decode scratch instead of reserving another 2 KiB of EWRAM.
    static_assert(max_rle16_tilemap_entries >= 1024, "room staging scratch");
    auto& window = tilemap_decode_buffer;
    gbs_stage_room_tilemap16(window, tiles, width, height, camera_x, camera_y);
    for (size_t i = 0; i < edits.count; ++i) {
        const auto& edit = edits.entries[i];
        if ((edit.key >> 28) != static_cast<uint32_t>(layer)) continue;
        const int x = static_cast<int>(edit.key & 0x3FFF) - tile_x;
        const int y = static_cast<int>((edit.key >> 14) & 0x3FFF) - tile_y;
        if (x >= 0 && y >= 0 && x < 32 && y < 32) window[y * 32 + x] = edit.tile;
    }
    load_tilemap(layer, TileMapAsset {window, 32, 32});
    cache = RoomTilemapCache {tiles, width, height, tile_x, tile_y, layer, true, edits.revision};
}

void draw_text_at(int x, int y, int width, const char* text) { gbs_hw_draw_text_at(x,y,width,text); }

void draw_text_overlay(int x, int y, int width, const char* text, bool visible) {
    gbs_hw_draw_text_overlay(x, y, width, text, visible ? 1 : 0);
}

void draw_text_overlay_slot(int x, int y, int width, const char* text, int oam_offset, bool visible) {
    gbs_hw_draw_text_overlay_slot(x, y, width, text, oam_offset, visible ? 1 : 0);
}

void draw_text_overlay_light(int x, int y, int width, const char* text, bool visible) {
    gbs_hw_draw_text_overlay_light(x, y, width, text, visible ? 1 : 0);
}

void draw_text_input_surface(int x, int y, int width, int height, bool visible) {
    gbs_hw_draw_text_input_surface(x, y, width, height, visible ? 1 : 0);
}

void draw_text_input_keyboard(int x, int y, int width, int height, int selected_index, bool lowercase, bool visible) {
    gbs_hw_draw_text_input_keyboard(x, y, width, height, selected_index, lowercase ? 1 : 0, visible ? 1 : 0);
}

void draw_text_input_keyboard_with_controls(int x, int y, int width, int height, int selected_index, bool lowercase, bool visible, int control_layout, int controls_x, int controls_y, int controls_width, int controls_height, int surface) {
    gbs_hw_draw_text_input_keyboard_with_controls(x, y, width, height, selected_index, lowercase ? 1 : 0, visible ? 1 : 0, control_layout, controls_x, controls_y, controls_width, controls_height, surface);
}

void draw_text_input_keyboard_authored(int x, int y, int width, int height, int selected_index, bool lowercase, bool visible, int control_layout, int controls_x, int controls_y, int controls_width, int controls_height, int surface, const gbs_name_keyboard_geometry* geometry) {
    gbs_hw_draw_text_input_keyboard_authored(x,y,width,height,selected_index,lowercase?1:0,visible?1:0,
        control_layout,controls_x,controls_y,controls_width,controls_height,surface,geometry);
}

void stage_actor_scanline_wave(int first, int count, int amplitude, uint32_t phase) {
    gbs_hw_stage_actor_scanline_wave(first, count, amplitude, phase);
}

void set_sprite(int index, const Sprite& source) {
    Sprite sprite = source;
    if (sprite.scale_x256 != 256 || sprite.scale_y256 != 256) {
        if (sprite.scale_x256 < 128 || sprite.scale_x256 > 512 || sprite.scale_y256 < 128 || sprite.scale_y256 > 512) return;
        const int matrix = scaled_sprite_matrix(sprite);
        if (matrix < 0) { gbs_hw_hide_sprites(index, 1); return; }
        if (!sprite.double_size) { sprite.x -= sprite.width / 2; sprite.y -= sprite.height / 2; }
        sprite.affine = true; sprite.double_size = true; sprite.affine_matrix = static_cast<uint8_t>(matrix);
        sprite.hflip = false; sprite.vflip = false;
    }
    if (!is_valid_render_priority(sprite.priority) ||
        !is_valid_sprite_render_mode(sprite.mode) ||
        !is_valid_sprite_dimensions(sprite.width, sprite.height) ||
        !is_valid_color_depth(sprite.color_depth) ||
        (sprite.color_depth == ColorDepth::Bpp8 && (sprite.tile_index % 2u) != 0)) {
        return;
    }
    gbs_hw_set_sprite(
        index,
        sprite.x,
        sprite.y,
        sprite.tile_index,
        sprite.palette,
        sprite.hflip ? 1 : 0,
        sprite.vflip ? 1 : 0,
        sprite.visible ? 1 : 0,
        sprite.priority,
        static_cast<uint16_t>(sprite.mode),
        sprite.mosaic ? 1 : 0,
        sprite_shape_for_dimensions(sprite.width, sprite.height),
        sprite_size_for_dimensions(sprite.width, sprite.height));
    gbs_hw_set_sprite_color_depth(index, sprite.color_depth == ColorDepth::Bpp8 ? 1 : 0);
    gbs_hw_set_sprite_affine(
        index,
        sprite.affine ? 1 : 0,
        sprite.double_size ? 1 : 0,
        sprite.affine_matrix
    );
}

bool set_affine_sprite_transform(uint8_t matrix_index, const AffineSpriteTransform& transform) {
    if (matrix_index >= 32) {
        return false;
    }
    for (uint8_t i = 0; i < scaled_sprite_matrix_count; ++i)
        if (scaled_sprite_matrix_slots[i] == matrix_index) return false;
    explicit_sprite_matrices[matrix_index] = transform;
    explicit_sprite_matrix_mask |= 1u << matrix_index;
    gbs_hw_set_sprite_affine_matrix(matrix_index, transform.pa, transform.pb, transform.pc, transform.pd);
    return true;
}

bool set_affine_sprite_transform_at_frame(
    uint8_t matrix_index,
    const AffineMatrixKeyframe* keyframes,
    size_t count,
    uint32_t frame,
    Easing easing
) {
    AffineMatrix transform {};
    if (!sample_affine_matrix(transform, keyframes, count, frame, easing)) {
        return false;
    }
    return set_affine_sprite_transform(matrix_index, transform);
}

bool set_affine_bg_transform_at_frame(
    BackgroundLayer layer,
    const AffineTransformKeyframe* keyframes,
    size_t count,
    uint32_t frame,
    Easing easing
) {
    AffineTransform transform {};
    if (!sample_affine_transform(transform, keyframes, count, frame, easing) ||
        !is_valid_affine_background_layer(layer)) {
        return false;
    }
    set_affine_bg_transform(layer, AffineBgTransform {
        transform.matrix.pa,
        transform.matrix.pb,
        transform.matrix.pc,
        transform.matrix.pd,
        transform.reference_x_8,
        transform.reference_y_8
    });
    return true;
}

void set_metasprite(int first_index, const MetaSprite& metasprite, Vec2i position) {
    if (!is_valid_metasprite(metasprite)) {
        return;
    }

    for (uint8_t part_index = 0; part_index < metasprite.part_count; ++part_index) {
        const MetaSpritePart& part = metasprite.parts[part_index];
        Sprite sprite {
            position.x + part.x,
            position.y + part.y,
            part.tile_index,
            part.palette,
            part.hflip,
            part.vflip,
            true,
            0,
            SpriteRenderMode::Normal,
            false,
            part.width,
            part.height
        };
        sprite.color_depth = part.color_depth;
        apply_metasprite_part_scale(sprite, part, &metasprite);
        set_sprite(first_index + part_index, sprite);
    }
}

void hide_all_sprites() {
    reset_scaled_sprite_matrices();
    gbs_hw_hide_all_sprites();
}

void hide_world_sprites() {
    reset_scaled_sprite_matrices();
    gbs_hw_hide_world_sprites();
}

void hide_sprites(int first_index, int count) {
    if (first_index == 0 && count >= 64) reset_scaled_sprite_matrices();
    gbs_hw_hide_sprites(first_index, count);
}

bool set_hblank_bg_scroll(BackgroundLayer layer, const int16_t* offsets, size_t count) {
    if (!is_valid_background_layer(layer) || offsets == nullptr || count != 160) {
        return false;
    }
    clear_hblank_affine_raster();
    const int base_scroll = background_scroll_x[static_cast<int>(layer)];
    for (size_t scanline = 0; scanline < count; ++scanline) {
        hblank_composed_scroll[scanline] = static_cast<int16_t>(base_scroll + offsets[scanline]);
    }
    gbs_hw_start_hblank_bg_scroll(static_cast<int>(layer), hblank_composed_scroll);
    return true;
}

#if defined(__arm__) || defined(__thumb__)
__attribute__((section(".iwram"), target("arm"), optimize("O2"), noinline, long_call))
#endif
bool set_hblank_affine_raster(
    BackgroundLayer layer,
    const HBlankAffineRasterLine* lines,
    size_t count
) {
    if (!is_valid_affine_background_layer(layer) || lines == nullptr || count != hblank_affine_raster_line_count) {
        return false;
    }
    uint32_t* hblank_affine_dma_words=gbs_hw_hblank_affine_buffer();
    for(size_t index=0;index<count;++index) {
        const auto& line=lines[index];
        hblank_affine_dma_words[index*4]=static_cast<uint16_t>(line.pa);
        hblank_affine_dma_words[index*4+1]=static_cast<uint16_t>(line.pc);
        hblank_affine_dma_words[index*4+2]=static_cast<uint32_t>(line.reference_x_8);
        hblank_affine_dma_words[index*4+3]=static_cast<uint32_t>(line.reference_y_8);
    }
    gbs_hw_start_hblank_affine(static_cast<int>(layer),hblank_affine_dma_words);
    return true;
}

void disable_hblank_effects() {
    clear_hblank_affine_raster();
}

bool set_hblank_window1(const uint16_t* bounds, size_t count) {
    if (bounds == nullptr || count != 161) return false;
    gbs_hw_start_hblank_window1(bounds);
    return true;
}

bool set_hblank_mask(const uint32_t* rows, size_t count, uint16_t cover_rgb555) {
    if (rows == nullptr || count != 161) return false;
    gbs_hw_start_hblank_mask(rows, cover_rgb555);
    return true;
}

void disable_hblank_window1() {
    gbs_hw_disable_hblank_window1();
}

} // namespace gbs
