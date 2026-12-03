#include <cassert>
#include <cstring>
#include <stdint.h>
#include "../../engine/src/gbs_room_tilemap.h"
#include "gbs/event.hpp"
#include "gbs/event_render.hpp"
#include "gbs/interrupt.hpp"
#include "gbs/render.hpp"
#include "../../engine/src/gbs_hw.h"
#include "gbs/tile_edits.hpp"

namespace {

GbsSceneRasterTable raster_table {};
bool raster_submitted = false;
void test_scene_raster_tables_preserve_rgb555_and_wave_ranges() {
    gbs::SceneRasterEffects effects {};
    effects.ripple.enabled = true;
    effects.ripple.amplitude = 8;
    effects.ripple.wavelength = 32;
    effects.ripple.top = 40;
    effects.ripple.bottom = 120;
    effects.gradient.enabled = true;
    effects.gradient.from = 0;
    effects.gradient.to = 32767;
    effects.gradient.top = 0;
    effects.gradient.bottom = 32;
    assert(gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode0Text));
    assert(raster_submitted && raster_table.enabled == 3);
    assert(raster_table.wave[64] == 8 && raster_table.wave[192] == -8);
    assert(raster_table.line_phase[48] == 64);
    assert(raster_table.colors[0] == 0 && raster_table.colors[31] == 32767 && raster_table.colors[159] == 32767);
    raster_submitted = false;
    // Reapplying a composition while rendering must preserve animation phase.
    assert(gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode0Text));
    assert(!raster_submitted);
    assert(!gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode1TextAffine));
    assert(!raster_submitted);
    effects.ripple.enabled = false;
    assert(gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode1TextAffine));
    effects.gradient.bottom = 1;
    assert(!gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode0Text));
}

void test_scanline_palette_alpha_and_mask_tables() {
    gbs::SceneRasterEffects effects {};
    effects.palette = {true, 19, 31, 31744, 10, 13};
    effects.alpha = {true, 4, 32, 16, 0, 10, 13};
    effects.mask = {true, 4, 10, 230, 50, 190, 10, 13};
    assert(gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode0Text));
    assert(raster_table.palette_index == 19 && raster_table.palette[10] == 31);
    assert(raster_table.palette[11] == (15 | (15 << 10)) && raster_table.palette[12] == 31744);
    assert(raster_table.alpha[10] == 16 && raster_table.alpha[11] == 0x0808 && raster_table.alpha[12] == 0x1000);
    assert(raster_table.window[9] == 0x00F0 && raster_table.window[10] == 0x0AE6);
    assert(raster_table.window[11] == 0x1ED2 && raster_table.window[12] == 0x32BE && raster_table.window[13] == 0x00F0);
    raster_submitted = false;
    assert(gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode0Text) && !raster_submitted);
    effects.mask.leftBottom = 200;
    assert(!gbs::set_scene_raster_effects(effects, gbs::DisplayMode::Mode0Text) && !raster_submitted);
}

int bg_layer_enabled[4] {};
int bg_layer_priority[4] {};
int affine_map_screen_base = 0;
int loaded_affine_map_screen_base = -1;
int affine_dma_layer=-1;
uint32_t affine_dma_words[644]{};
int bg_mosaic_calls = 0;
int based_bg_upload_calls = 0;
uint32_t based_bg_physical_tile = 0;
int screen_base_calls = 0;
bool track_decode_dma = false;
const uint8_t* pending_decode_upload = nullptr;
const uint8_t* decode_upload_sources[3] {};
uint8_t drained_decode_bytes[32] {};
int decode_upload_count = 0;
int decode_drain_count = 0;

void test_based_bg_upload_respects_tilemap_and_obj_memory() {
    screen_base_calls = 0;
    const uint8_t data[32] {};
    assert(gbs::load_bg_tiles_at_character_base(gbs::TileAsset { data, 1, 511, false }, 2));
    assert(based_bg_upload_calls == 1 && based_bg_physical_tile == 1535);
    assert(!gbs::load_bg_tiles_at_character_base(gbs::TileAsset { data, 2, 511, false }, 2));
    assert(!gbs::load_bg_tiles_at_character_base(gbs::TileAsset { data, 1, 0, true }, 2));
    assert(!gbs::load_bg_tiles_at_character_base(gbs::TileAsset { data, 1, 0, false }, 3));
    assert(based_bg_upload_calls == 1);
    const uint8_t indexed[64] {};
    assert(gbs::load_bg_tiles_at_character_base(gbs::TileAsset { indexed, 1, 255, false, gbs::ColorDepth::Bpp8 }, 2));
    assert(based_bg_physical_tile == 1534);
    assert(!gbs::load_bg_tiles_at_character_base(gbs::TileAsset { indexed, 1, 256, false, gbs::ColorDepth::Bpp8 }, 2));
    gbs::set_bg_screen_base(gbs::BackgroundLayer::BG2, 26);
    gbs::set_bg_screen_base(gbs::BackgroundLayer::BG2, 32);
    gbs::set_bg_screen_base(static_cast<gbs::BackgroundLayer>(4), 26);
    assert(screen_base_calls == 1);
}
int last_bg_mosaic_layer = -1;
int last_bg_mosaic_enabled = -1;
int sprite_calls = 0;
int last_sprite_index = -1;
uint16_t last_sprite_mode = 0;
uint16_t last_sprite_priority = 0;
int last_sprite_mosaic = -1;
uint16_t last_sprite_shape = 0;
uint16_t last_sprite_size = 0;
int mosaic_calls = 0;
uint16_t last_mosaic_bg_x = 0;
uint16_t last_mosaic_obj_y = 0;
int room_draw_calls = 0;
int last_room_draw_layer = -1;
int scroll_calls = 0;
int last_scroll_layer = -1;
int last_scroll_x = 0;
int last_scroll_y = 0;
int display_mode_calls = 0;
uint16_t last_display_mode = 0;
int affine_transform_calls = 0;
gbs::AffineBgTransform last_background_transform {};
int affine_wrap_calls = 0;
int last_affine_wrap_layer = -1;
int last_affine_wrap_enabled = -1;
int affine_sprite_calls = 0;
int affine_sprite_matrix_calls = 0;
int last_affine_sprite_index = -1;
int last_affine_matrix_index = -1;
int last_affine_double_size = -1;
gbs::AffineSpriteTransform last_affine_sprite_transform {};
int affine_tile_calls = 0;
int last_affine_tile_layer = -1;
int affine_tilemap_calls = 0;
int bitmap16_calls = 0;
int bitmap16_rect_calls = 0;
int bitmap8_rect_calls = 0;
int palette_calls = 0;
int bg_palette_calls = 0;
int obj_palette_calls = 0;
int bg4_tile_calls = 0;
int obj8_tile_calls = 0;
int sprite_color_depth_calls = 0;
int last_sprite_color_depth = -1;
uint8_t last_bg_tile_byte = 0;
uint16_t last_tilemap_entry = 0;
uint16_t captured_tilemaps[4][1024] {};
int tilemap_upload_calls = 0;
uint16_t last_palette_colors[16] = {};
uint16_t display_page_calls = 0;
int hblank_scroll_calls = 0;
int hblank_scroll_layer = -1;
int16_t first_hblank_scroll = 0;
int hblank_affine_calls = 0;
int internal_hblank_service_calls = 0;
int hblank_disable_calls = 0;
int hblank_vcount = 0;
int text_input_keyboard_calls = 0;
int last_text_input_keyboard_x = 0;
int last_text_input_keyboard_y = 0;
int last_text_input_keyboard_width = 0;
int last_text_input_keyboard_height = 0;
int last_text_input_keyboard_selection = 0;
int last_text_input_keyboard_lowercase = 0;
int last_text_input_keyboard_visible = 0;
int text_overlay_light_calls = 0;
int last_text_overlay_light_x = 0;
int last_text_overlay_light_y = 0;
int last_text_overlay_light_width = 0;
int last_text_overlay_light_visible = 0;

void reset_spy() {
    bg_mosaic_calls = 0;
    last_bg_mosaic_layer = -1;
    last_bg_mosaic_enabled = -1;
    sprite_calls = 0;
    last_sprite_index = -1;
    last_sprite_mode = 0;
    last_sprite_priority = 0;
    last_sprite_mosaic = -1;
    last_sprite_shape = 0;
    last_sprite_size = 0;
    mosaic_calls = 0;
    last_mosaic_bg_x = 0;
    last_mosaic_obj_y = 0;
    room_draw_calls = 0;
    last_room_draw_layer = -1;
    scroll_calls = 0;
    last_scroll_layer = -1;
    last_scroll_x = 0;
    last_scroll_y = 0;
    display_mode_calls = 0;
    last_display_mode = 0;
    affine_transform_calls = 0;
    affine_wrap_calls = 0;
    last_affine_wrap_layer = -1;
    last_affine_wrap_enabled = -1;
    affine_sprite_calls = 0;
    affine_sprite_matrix_calls = 0;
    last_affine_sprite_index = -1;
    last_affine_matrix_index = -1;
    last_affine_double_size = -1;
    affine_tile_calls = 0;
    last_affine_tile_layer = -1;
    affine_tilemap_calls = 0;
    bitmap16_calls = 0;
    bitmap16_rect_calls = 0;
    bitmap8_rect_calls = 0;
    palette_calls = 0;
    bg_palette_calls = 0;
    obj_palette_calls = 0;
    bg4_tile_calls = 0;
    obj8_tile_calls = 0;
    sprite_color_depth_calls = 0;
    last_sprite_color_depth = -1;
    last_bg_tile_byte = 0;
    last_tilemap_entry = 0;
    display_page_calls = 0;
    hblank_scroll_calls = 0;
    hblank_scroll_layer = -1;
    first_hblank_scroll = 0;
    hblank_affine_calls = 0;
    internal_hblank_service_calls = 0;
    hblank_disable_calls = 0;
    hblank_vcount = 0;
    text_input_keyboard_calls = 0;
    last_text_input_keyboard_x = 0;
    last_text_input_keyboard_y = 0;
    last_text_input_keyboard_width = 0;
    last_text_input_keyboard_height = 0;
    last_text_input_keyboard_selection = 0;
    last_text_input_keyboard_lowercase = 0;
    last_text_input_keyboard_visible = 0;
    text_overlay_light_calls = 0;
    last_text_overlay_light_x = 0;
    last_text_overlay_light_y = 0;
    last_text_overlay_light_width = 0;
    last_text_overlay_light_visible = 0;
}

void test_bg_mosaic_reaches_hardware_for_valid_layers() {
    reset_spy();

    gbs::set_bg_mosaic(gbs::BackgroundLayer::BG2, true);
    assert(bg_mosaic_calls == 1);
    assert(last_bg_mosaic_layer == 2);
    assert(last_bg_mosaic_enabled == 1);

    gbs::set_bg_mosaic(gbs::BackgroundLayer::BG2, false);
    assert(bg_mosaic_calls == 2);
    assert(last_bg_mosaic_layer == 2);
    assert(last_bg_mosaic_enabled == 0);

    gbs::set_bg_mosaic(static_cast<gbs::BackgroundLayer>(9), true);
    assert(bg_mosaic_calls == 2);
}

void test_sprite_mosaic_and_priority_reach_hardware() {
    reset_spy();

    gbs::set_sprite(4, gbs::Sprite {
        12,
        24,
        32,
        2,
        false,
        true,
        true,
        3,
        gbs::SpriteRenderMode::Alpha,
        true
    });

    assert(sprite_calls == 1);
    assert(last_sprite_index == 4);
    assert(last_sprite_priority == 3);
    assert(last_sprite_mode == static_cast<uint16_t>(gbs::SpriteRenderMode::Alpha));
    assert(last_sprite_mosaic == 1);

    gbs::set_sprite(5, gbs::Sprite {
        12,
        24,
        32,
        2,
        false,
        false,
        true,
        4,
        gbs::SpriteRenderMode::Normal,
        true
    });
    assert(sprite_calls == 1);
}

void test_native_sprite_dimensions_reach_hardware() {
    reset_spy();

    gbs::set_sprite(6, gbs::Sprite {
        12,
        24,
        32,
        2,
        false,
        false,
        true,
        0,
        gbs::SpriteRenderMode::Normal,
        false,
        32,
        8
    });

    assert(sprite_calls == 1);
    assert(last_sprite_shape == 1);
    assert(last_sprite_size == 1);

    assert(gbs::sprite_shape_for_dimensions(8, 8) == 0 && gbs::sprite_size_for_dimensions(8, 8) == 0);
    assert(gbs::sprite_shape_for_dimensions(16, 16) == 0 && gbs::sprite_size_for_dimensions(16, 16) == 1);
    assert(gbs::sprite_shape_for_dimensions(32, 32) == 0 && gbs::sprite_size_for_dimensions(32, 32) == 2);
    assert(gbs::sprite_shape_for_dimensions(64, 64) == 0 && gbs::sprite_size_for_dimensions(64, 64) == 3);
    assert(gbs::sprite_shape_for_dimensions(16, 8) == 1 && gbs::sprite_size_for_dimensions(16, 8) == 0);
    assert(gbs::sprite_shape_for_dimensions(32, 8) == 1 && gbs::sprite_size_for_dimensions(32, 8) == 1);
    assert(gbs::sprite_shape_for_dimensions(32, 16) == 1 && gbs::sprite_size_for_dimensions(32, 16) == 2);
    assert(gbs::sprite_shape_for_dimensions(64, 32) == 1 && gbs::sprite_size_for_dimensions(64, 32) == 3);
    assert(gbs::sprite_shape_for_dimensions(8, 16) == 2 && gbs::sprite_size_for_dimensions(8, 16) == 0);
    assert(gbs::sprite_shape_for_dimensions(8, 32) == 2 && gbs::sprite_size_for_dimensions(8, 32) == 1);
    assert(gbs::sprite_shape_for_dimensions(16, 32) == 2 && gbs::sprite_size_for_dimensions(16, 32) == 2);
    assert(gbs::sprite_shape_for_dimensions(32, 64) == 2 && gbs::sprite_size_for_dimensions(32, 64) == 3);
    assert(!gbs::is_valid_sprite_dimensions(24, 24));
}

void test_affine_sprite_matrix_and_flags_reach_hardware() {
    reset_spy();
    assert(gbs::set_affine_sprite_transform(5, gbs::AffineSpriteTransform { 256, 32, -32, 256 }));
    gbs::set_sprite(7, gbs::Sprite {
        40, 56, 12, 3, false, false, true,
        1, gbs::SpriteRenderMode::Normal, false, 32, 32,
        true, true, 5
    });

    assert(affine_sprite_matrix_calls == 1);
    assert(last_affine_matrix_index == 5);
    assert(last_affine_sprite_transform.pb == 32);
    assert(affine_sprite_calls == 1);
    assert(last_affine_sprite_index == 7);
    assert(last_affine_double_size == 1);
}

constexpr gbs::MetaSpritePart scaled_reference_parts[] = {{-8, 0, 0, 0, false, false}, {8, 0, 4, 0, false, false}};
constexpr gbs::MetaSprite scaled_reference_sources[] = {{scaled_reference_parts, 2}};
using ScaledReference = gbs::ScaledMetaSpriteReference<scaled_reference_sources, 0, 384, 192>;
static_assert(ScaledReference::value.scale_x256 == 384, "static references retain authored scaling");

void test_scaled_static_metasprite_reference_reaches_hardware() {
    gbs::hide_all_sprites(); reset_spy();
    gbs::set_metasprite(0, ScaledReference::value, {40, 10});
    assert(sprite_calls == 2);
    assert(last_affine_sprite_transform.pa == 171 && last_affine_sprite_transform.pd == 341);
    gbs::hide_all_sprites();
}

void test_authored_sprite_scale_uses_bounded_shared_matrices() {
    gbs::hide_all_sprites();
    reset_spy();
    gbs::Sprite sprite { 40, 50, 0, 0, false, false, true };
    sprite.scale_x256 = 384;
    sprite.scale_y256 = 128;
    gbs::set_sprite(0, sprite);
    assert(last_affine_matrix_index == 16);
    assert(last_affine_sprite_transform.pa == 171);
    assert(last_affine_sprite_transform.pd == 512);
    assert(last_affine_double_size == 1);
    const int writes = affine_sprite_matrix_calls;
    gbs::set_sprite(1, sprite);
    assert(affine_sprite_matrix_calls == writes); // Share matrices across parts/actors.
    sprite.hflip = true;
    gbs::set_sprite(2, sprite);
    assert(last_affine_sprite_transform.pa == -171);
    assert(!gbs::set_affine_sprite_transform(16, {256,0,0,256})); // Never overwrite a live automatic matrix.
    gbs::hide_all_sprites();
    sprite.hflip = false;
    for (int i = 0; i < 16; ++i) {
        sprite.scale_x256 = 128 + i * 8;
        gbs::set_sprite(i, sprite);
    }
    const int submitted = sprite_calls;
    sprite.scale_x256 = 384;
    gbs::set_sprite(17, sprite);
    assert(sprite_calls == submitted); // A seventeenth matrix cannot corrupt earlier sprites.
    gbs::hide_world_sprites();
    gbs::set_sprite(17, sprite);
    assert(sprite_calls == submitted + 1);
    gbs::hide_all_sprites();
    assert(gbs::set_affine_sprite_transform(16, {256,0,0,256}));
}

void test_affine_keyframes_apply_at_runtime_frame() {
    reset_spy();
    const gbs::AffineMatrixKeyframe sprite_keyframes[] = {
        { 0, gbs::AffineMatrix { 256, 0, 0, 256 } },
        { 10, gbs::AffineMatrix { 128, 64, -64, 512 } }
    };
    assert(gbs::set_affine_sprite_transform_at_frame(
        2,
        sprite_keyframes,
        2,
        5
    ));
    assert(affine_sprite_matrix_calls == 1);
    assert(last_affine_matrix_index == 2);
    assert(last_affine_sprite_transform.pa == 192);
    assert(last_affine_sprite_transform.pb == 32);
    assert(last_affine_sprite_transform.pc == -32);
    assert(last_affine_sprite_transform.pd == 384);

    const gbs::AffineTransformKeyframe background_keyframes[] = {
        { 0, gbs::AffineTransform { gbs::AffineMatrix { 256, 0, 0, 256 }, 0, 0 } },
        { 10, gbs::AffineTransform { gbs::AffineMatrix { 128, 0, 0, 512 }, 2560, 5120 } }
    };
    assert(gbs::set_affine_bg_transform_at_frame(
        gbs::BackgroundLayer::BG2,
        background_keyframes,
        2,
        5
    ));
    assert(affine_transform_calls == 1);
}

void test_dynamic_palette_and_bitmap_rect_updates() {
    reset_spy();
    const uint16_t colors[] = { 0x0000, 0x001F, 0x03E0, 0x7C00 };
    const gbs::PaletteAsset palette { colors, 4, 16 };
    assert(gbs::load_palette_cycled(palette, false, 1));
    assert(palette_calls == 1);
    assert(last_palette_colors[0] == 0x001F);
    assert(last_palette_colors[3] == 0x0000);
    assert(gbs::load_palette_blended(palette, false, 0x7FFF, 16));
    assert(last_palette_colors[0] == 0x7FFF);

    const uint16_t pixels16[4] = { 1, 2, 3, 4 };
    const uint8_t pixels8[4] = { 1, 2, 3, 4 };
    assert(gbs::update_bitmap16_rect(gbs::DisplayMode::Mode5Bitmap, 1, 2, 3, 2, 2, pixels16, 2));
    assert(gbs::update_bitmap8_rect(0, 2, 3, 2, 2, pixels8, 2));
    assert(bitmap16_rect_calls == 1);
    assert(bitmap8_rect_calls == 1);
}

void test_event_palette_commands_load_valid_assets_once() {
    reset_spy();
    const uint16_t bg_a[] = { 0x0000, 0x001F };
    const uint16_t bg_b[] = { 0x03E0, 0x7C00 };
    const uint16_t obj_a[] = { 0x0000, 0x7FFF };
    const uint16_t obj_b[] = { 0x4210, 0x03FF };
    const gbs::PaletteAsset bg_palettes[] = {
        { bg_a, 2, 0 },
        { bg_b, 2, 16 }
    };
    const gbs::PaletteAsset obj_palettes[] = {
        { obj_a, 2, 0 },
        { obj_b, 2, 32 }
    };
    gbs::EventState state {};
    state.background_palette_changed = true;
    state.background_palette_index = 1;
    state.background_palette_frames = 10;
    state.sprite_palette_changed = true;
    state.sprite_palette_index = 1;
    state.sprite_palette_frames = 6;

    assert(gbs::consume_event_palette_changes(state, bg_palettes, 2, obj_palettes, 2));
    assert(bg_palette_calls == 1);
    assert(obj_palette_calls == 1);
    assert(!state.background_palette_changed);
    assert(!state.sprite_palette_changed);
    assert(state.background_palette_frames == 10);
    assert(state.sprite_palette_frames == 6);

    assert(!gbs::consume_event_palette_changes(state, bg_palettes, 2, obj_palettes, 2));
    assert(bg_palette_calls == 1);
    assert(obj_palette_calls == 1);

    state.background_palette_changed = true;
    state.background_palette_index = 9;
    state.sprite_palette_changed = true;
    state.sprite_palette_index = -1;
    assert(!gbs::consume_event_palette_changes(state, bg_palettes, 2, nullptr, 0));
    assert(bg_palette_calls == 1);
    assert(obj_palette_calls == 1);
    assert(!state.background_palette_changed);
    assert(!state.sprite_palette_changed);
}

void test_regular_background_tile_depth_reaches_hardware() {
    reset_spy();
    const uint8_t tile_data[128] = {};

    assert(gbs::load_tiles(gbs::TileAsset { tile_data, 2, 0, false }));
    assert(bg4_tile_calls == 1);

    const uint16_t tilemap[] = { 0 };
    assert(gbs::load_tilemap(gbs::BackgroundLayer::BG2, gbs::TileMapAsset { tilemap, 1, 1 }));
}

void test_8bpp_object_tiles_and_sprite_depth_reach_hardware() {
    reset_spy();
    const uint8_t tile_data[64] = {};
    assert(gbs::load_tiles(gbs::TileAsset {
        tile_data,
        1,
        2,
        true,
        gbs::ColorDepth::Bpp8
    }));
    assert(obj8_tile_calls == 1);
    assert(bg4_tile_calls == 0);

    gbs::set_sprite(3, gbs::Sprite {
        16,
        24,
        2,
        0,
        false,
        false,
        true,
        0,
        gbs::SpriteRenderMode::Normal,
        false,
        16,
        16,
        false,
        false,
        0,
        gbs::ColorDepth::Bpp8
    });
    assert(sprite_color_depth_calls == 1);
    assert(last_sprite_color_depth == 1);

    gbs::set_sprite(4, gbs::Sprite {
        16,
        24,
        3,
        0,
        false,
        false,
        true,
        0,
        gbs::SpriteRenderMode::Normal,
        false,
        16,
        16,
        false,
        false,
        0,
        gbs::ColorDepth::Bpp8
    });
    assert(sprite_color_depth_calls == 1);
}

void test_huffman_assets_reach_hardware() {
    reset_spy();
    alignas(4) const uint8_t compressed[] = {
        0x28, 0x04, 0x00, 0x00,
        0x01, 0xC0, 'A', 'B',
        0x00, 0x00, 0x00, 0x50
    };

    assert(gbs::load_palette(gbs::HuffmanPaletteAsset {
        gbs::HuffmanAsset { compressed, sizeof(compressed), 4 },
        2,
        0
    }, false));
    assert(bg_palette_calls == 1);
    assert(last_palette_colors[0] == 0x4241);

    assert(gbs::load_tilemap(gbs::BackgroundLayer::BG2, gbs::HuffmanTileMapAsset {
        gbs::HuffmanAsset { compressed, sizeof(compressed), 4 },
        2,
        1
    }));
}

void test_compressed_tile_scratch_waits_before_cross_codec_reuse() {
    alignas(4) const uint8_t lz[] = {
        0x10, 0x20, 0, 0,
        0, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11,
        0, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11,
        0, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11,
        0, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x11
    };
    alignas(4) const uint8_t huffman[] = {
        0x28, 0x20, 0, 0, 0x01, 0xC0, 'A', 'B', 0, 0, 0, 0x50,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
    };
    track_decode_dma = true;
    pending_decode_upload = nullptr;
    decode_upload_count = decode_drain_count = 0;
    assert(gbs::load_tiles(gbs::Lz77TileAsset {{lz, sizeof(lz), 32}, 1, 0, false}));
    assert(gbs::load_tiles(gbs::HuffmanTileAsset {{huffman, sizeof(huffman), 32}, 1, 1, true}));
    assert(decode_upload_count == 2 && decode_upload_sources[0] == decode_upload_sources[1]);
    assert(decode_drain_count == 1);
    for (uint8_t byte : drained_decode_bytes) assert(byte == 0x11);
    assert(pending_decode_upload[0] == 'A' && pending_decode_upload[1] == 'B');
    assert(gbs::load_tiles(gbs::Lz77TileAsset {{lz, sizeof(lz), 32}, 1, 2, false}));
    assert(decode_drain_count == 2 && drained_decode_bytes[0] == 'A' && drained_decode_bytes[1] == 'B');
    track_decode_dma = false;
    pending_decode_upload = nullptr;
}

void test_compressed_tilemap_and_palette_scratch_across_codecs() {
    const uint8_t lz[] = {0x10, 4, 0, 0, 0, 'C', 'D', 'C', 'D'};
    alignas(4) const uint8_t huffman[] = {0x28, 4, 0, 0, 0x01, 0xC0, 'A', 'B', 0, 0, 0, 0x50};
    const gbs::Lz77Asset lz_asset {lz, sizeof(lz), 4};
    const gbs::HuffmanAsset huffman_asset {huffman, sizeof(huffman), 4};
    assert(gbs::load_tilemap(gbs::BackgroundLayer::BG2, gbs::Lz77TileMapAsset {lz_asset, 2, 1}));
    assert(captured_tilemaps[2][0] == 0x4443);
    assert(gbs::load_tilemap(gbs::BackgroundLayer::BG2, gbs::HuffmanTileMapAsset {huffman_asset, 2, 1}));
    assert(captured_tilemaps[2][0] == 0x4241);
    assert(gbs::load_palette(gbs::Lz77PaletteAsset {lz_asset, 2, 0}, false));
    assert(last_palette_colors[0] == 0x4443);
    assert(gbs::load_palette(gbs::HuffmanPaletteAsset {huffman_asset, 2, 0}, false));
    assert(last_palette_colors[0] == 0x4241);
    assert(gbs::load_palette(gbs::Lz77PaletteAsset {lz_asset, 2, 0}, false));
    assert(last_palette_colors[0] == 0x4443);
}

void test_primary_assets_consume_selected_compression() {
    reset_spy();

    alignas(4) const uint8_t palette_compressed[] = {
        0x28, 0x04, 0x00, 0x00,
        0x01, 0xC0, 'A', 'B',
        0x00, 0x00, 0x00, 0x50
    };
    const gbs::PaletteAsset compressed_palette {
        nullptr,
        2,
        0,
        gbs::AssetCompression::Huffman,
        palette_compressed,
        sizeof(palette_compressed),
        4
    };
    assert(gbs::load_palette(compressed_palette, false));
    assert(bg_palette_calls == 1);
    assert(last_palette_colors[0] == 0x4241);

    alignas(4) const uint8_t tile_compressed[] = {
        0x10, 0x20, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00
    };
    const gbs::TileAsset compressed_tiles {
        nullptr,
        1,
        0,
        false,
        gbs::ColorDepth::Bpp4,
        gbs::AssetCompression::Lz77,
        tile_compressed,
        sizeof(tile_compressed),
        32
    };
    assert(gbs::load_tiles(compressed_tiles));
    assert(bg4_tile_calls == 1);
    assert(last_bg_tile_byte == 0);

    const gbs::Rle16Run tilemap_runs[] = { { 0x1234, 2 } };
    const gbs::TileMapAsset compressed_tilemap {
        nullptr,
        2,
        1,
        gbs::AssetCompression::Rle16,
        tilemap_runs,
        1,
        2
    };
    assert(gbs::load_tilemap(gbs::BackgroundLayer::BG2, compressed_tilemap));
    assert(last_tilemap_entry == 0x1234);
}

void test_mosaic_size_config_reaches_hardware() {
    reset_spy();

    gbs::set_mosaic(gbs::MosaicConfig { 3, 4, 5, 6 });
    assert(mosaic_calls == 1);
    assert(last_mosaic_bg_x == 3);
    assert(last_mosaic_obj_y == 6);

    gbs::set_mosaic(gbs::MosaicConfig { 16, 0, 0, 0 });
    assert(mosaic_calls == 1);
}

void test_draw_room_targets_world_layer_bg1() {
    reset_spy();
    const uint8_t tiles[4] = {1, 2, 3, 4};
    gbs::draw_room_to_bg0(tiles, 2, 2, 0, 0);
    assert(room_draw_calls == 1);
    assert(last_room_draw_layer == 1);

    reset_spy();
    const uint16_t tiles16[4] = {1, 2, 3, 4};
    gbs::draw_room_to_bg0(tiles16, 2, 2, 8, 8);
    assert(room_draw_calls == 1);
    assert(last_room_draw_layer == 1);

    reset_spy();
    gbs::draw_room_to_bg(gbs::BackgroundLayer::BG3, tiles, 2, 2, 0, 0);
    assert(room_draw_calls == 1);
    assert(last_room_draw_layer == 3);

    reset_spy();
    gbs::draw_room_to_bg(gbs::BackgroundLayer::BG0, tiles16, 2, 2, 0, 0);
    assert(room_draw_calls == 1);
    assert(last_room_draw_layer == 0);
}

void test_default_scroll_overload_stays_on_ui_bg0() {
    reset_spy();
    gbs::set_bg_scroll(3, 5);
    assert(scroll_calls == 1);
    assert(last_scroll_layer == 0);
    assert(last_scroll_x == 3);
    assert(last_scroll_y == 5);

    gbs::set_bg_scroll(gbs::BackgroundLayer::BG1, 7, 9);
    assert(scroll_calls == 2);
    assert(last_scroll_layer == 1);
    assert(last_scroll_x == 7);
    assert(last_scroll_y == 9);
}

void test_hblank_offsets_are_composed_with_camera_scroll() {
    reset_spy();
    int16_t offsets[160] = {};
    offsets[0] = -3;
    offsets[80] = 4;
    gbs::set_bg_scroll(gbs::BackgroundLayer::BG2, 120, 9);
    assert(gbs::set_hblank_bg_scroll(gbs::BackgroundLayer::BG2, offsets, 160));
    assert(hblank_scroll_calls == 1);
    assert(hblank_scroll_layer == 2);
    assert(first_hblank_scroll == 117);
}

void test_hblank_affine_raster_applies_the_next_visible_line() {
    reset_spy();
    const auto handle=gbs::add_internal_interrupt_callback(gbs::InterruptSource::HBlank,[](){++internal_hblank_service_calls;});
    gbs::enable_internal_interrupt(gbs::InterruptSource::HBlank);
    gbs::HBlankAffineRasterLine lines[gbs::hblank_affine_raster_line_count]={};
    lines[1]={120,-24,1234,5678,true};
    assert(!gbs::set_hblank_affine_raster(gbs::BackgroundLayer::BG1,lines,gbs::hblank_affine_raster_line_count));
    assert(gbs::set_hblank_affine_raster(gbs::BackgroundLayer::BG2,lines,gbs::hblank_affine_raster_line_count));
    assert(affine_dma_layer==2 && affine_dma_words[4]==120u && affine_dma_words[5]==static_cast<uint16_t>(-24));
    assert(affine_dma_words[6]==1234u && affine_dma_words[7]==5678u);
    gbs::emit_interrupt(gbs::InterruptSource::HBlank);
    assert(internal_hblank_service_calls==1 && hblank_affine_calls==0);
    const int disable_calls_before = hblank_disable_calls;
    gbs::disable_hblank_effects();
    assert(hblank_disable_calls == disable_calls_before + 1);
    gbs::remove_internal_interrupt_callback(gbs::InterruptSource::HBlank,handle);
    gbs::disable_internal_interrupt(gbs::InterruptSource::HBlank);
}

void test_text_input_keyboard_reaches_hardware() {
    reset_spy();

    gbs::draw_text_input_keyboard(4, 8, 22, 6, 27, true, false);

    assert(text_input_keyboard_calls == 1);
    assert(last_text_input_keyboard_x == 4);
    assert(last_text_input_keyboard_y == 8);
    assert(last_text_input_keyboard_width == 22);
    assert(last_text_input_keyboard_height == 6);
    assert(last_text_input_keyboard_selection == 27);
    assert(last_text_input_keyboard_lowercase == 1);
    assert(last_text_input_keyboard_visible == 0);
}

void test_light_text_overlay_reaches_hardware() {
    reset_spy();

    gbs::draw_text_overlay_light(12, 6, 8, "NARA", true);

    assert(text_overlay_light_calls == 1);
    assert(last_text_overlay_light_x == 12);
    assert(last_text_overlay_light_y == 6);
    assert(last_text_overlay_light_width == 8);
    assert(last_text_overlay_light_visible == 1);
}

void test_video_composition_applies_affine_and_bitmap_paths() {
    reset_spy();
    gbs::VideoComposition affine = gbs::default_video_composition();
    affine.display_mode = gbs::DisplayMode::Mode2Affine;
    affine.affine_enabled = true;
    affine.affine_layer = gbs::BackgroundLayer::BG3;
    affine.affine_wrap = true;
    affine.affine_transform = gbs::AffineBgTransform { 0, -128, 256, 0, 120 * 256, 80 * 256 };
    const uint8_t affine_tiles[64] = {};
    const uint8_t affine_map[16 * 16] = {};
    const gbs::AffineTileAsset affine_tile_asset { affine_tiles, 1, 0 };
    const gbs::AffineTileMapAsset affine_map_asset { affine_map, 16, 16 };
    affine.affine_tiles = &affine_tile_asset;
    affine.affine_tilemap = &affine_map_asset;
    assert(gbs::apply_video_composition(affine));
    assert(display_mode_calls == 1);
    assert(last_display_mode == 2);
    assert(affine_transform_calls == 1);
    assert(affine_wrap_calls == 1);
    assert(last_affine_wrap_layer == 3);
    assert(last_affine_wrap_enabled == 1);
    assert(affine_tile_calls == 1);
    assert(last_affine_tile_layer == 3);
    assert(affine_tilemap_calls == 1);

    reset_spy();
    const uint16_t pixels[4] = { 1, 2, 3, 4 };
    const gbs::Bitmap16Asset bitmap_asset { pixels, 2, 2 };
    gbs::VideoComposition bitmap = gbs::default_video_composition();
    bitmap.display_mode = gbs::DisplayMode::Mode5Bitmap;
    bitmap.bitmap16 = &bitmap_asset;
    bitmap.bitmap_page = 1;
    assert(gbs::apply_video_composition(bitmap));
    assert(last_display_mode == 5);
    assert(bitmap16_calls == 1);
    assert(display_page_calls == 1);
}

} // namespace

namespace gbs {
int backdrop_destination_waits = 0;
bool dma_wait_for_destination(const volatile void*, size_t) { ++backdrop_destination_waits; return true; }
bool dma_wait_for_source(const void* source, size_t size) {
    if (track_decode_dma && pending_decode_upload && source == pending_decode_upload && size >= 32) {
        std::memcpy(drained_decode_bytes, pending_decode_upload, sizeof(drained_decode_bytes));
        pending_decode_upload = nullptr;
        ++decode_drain_count;
    }
    return true;
}
}

extern "C" {

void gbs_hw_demo_tiles(void) {}
void gbs_hw_restore_ui_assets(void) {}
void gbs_hw_hide_all_sprites(void) {}
void gbs_hw_hide_world_sprites(void) {}
void gbs_hw_hide_sprites(int, int) {}
void gbs_hw_draw_text_at(int, int, int, const char*) {}
void gbs_hw_draw_text_overlay(int, int, int, const char*, int) {}
void gbs_hw_draw_text_overlay_slot(int, int, int, const char*, int, int) {}
void gbs_hw_draw_text_overlay_light(int x, int y, int width, const char*, int visible) {
    ++text_overlay_light_calls;
    last_text_overlay_light_x = x;
    last_text_overlay_light_y = y;
    last_text_overlay_light_width = width;
    last_text_overlay_light_visible = visible;
}
void gbs_hw_draw_text_input_surface(int, int, int, int, int) {}
void gbs_hw_draw_text_input_keyboard(int x, int y, int width, int height, int selected_index, int lowercase, int visible) {
    ++text_input_keyboard_calls;
    last_text_input_keyboard_x = x;
    last_text_input_keyboard_y = y;
    last_text_input_keyboard_width = width;
    last_text_input_keyboard_height = height;
    last_text_input_keyboard_selection = selected_index;
    last_text_input_keyboard_lowercase = lowercase;
    last_text_input_keyboard_visible = visible;
}

void gbs_hw_draw_text_input_keyboard_with_controls(int x, int y, int width, int height, int selected_index, int lowercase, int visible, int control_layout, int controls_x, int controls_y, int controls_width, int controls_height, int surface) {
    gbs_hw_draw_text_input_keyboard(x, y, width, height, selected_index, lowercase, visible);
    (void)control_layout;
    (void)controls_x;
    (void)controls_y;
    (void)controls_width;
    (void)controls_height;
    (void)surface;
}
void gbs_hw_draw_text_input_keyboard_authored(int x,int y,int w,int h,int selected,int lower,int visible,int control,int cx,int cy,int cw,int ch,int surface,const gbs_name_keyboard_geometry*) {
    gbs_hw_draw_text_input_keyboard_with_controls(x,y,w,h,selected,lower,visible,control,cx,cy,cw,ch,surface);
}

void gbs_hw_load_bg_palette(const uint16_t* colors, uint32_t, uint32_t count) {
    ++palette_calls;
    ++bg_palette_calls;
    for (uint32_t index = 0; index < count && index < 16; ++index) last_palette_colors[index] = colors[index];
}
void gbs_hw_load_obj_palette(const uint16_t* colors, uint32_t, uint32_t count) {
    ++palette_calls;
    ++obj_palette_calls;
    for (uint32_t index = 0; index < count && index < 16; ++index) last_palette_colors[index] = colors[index];
}
void gbs_hw_load_bg_tiles(const uint8_t* data, uint32_t, uint32_t) {
    ++bg4_tile_calls;
    last_bg_tile_byte = data[0];
    if (track_decode_dma) {
        decode_upload_sources[decode_upload_count++] = data;
        pending_decode_upload = data;
    }
}
void gbs_hw_load_obj_tiles(const uint8_t* data, uint32_t, uint32_t) {
    if (track_decode_dma) {
        decode_upload_sources[decode_upload_count++] = data;
        pending_decode_upload = data;
    }
}
void gbs_hw_load_obj_tiles_8bpp(const uint8_t*, uint32_t, uint32_t) { ++obj8_tile_calls; }
void gbs_hw_set_sprite_color_depth(int, int eight_bpp) {
    ++sprite_color_depth_calls;
    last_sprite_color_depth = eight_bpp;
}
void gbs_hw_load_bg_tilemap(int layer, const uint16_t* entries, uint32_t width, uint32_t height, uint32_t) {
    last_tilemap_entry = entries[0];
    ++tilemap_upload_calls;
    const uint32_t count = width * height < 1024 ? width * height : 1024;
    for (uint32_t i = 0; i < count; ++i) captured_tilemaps[layer][i] = entries[i];
}
void gbs_hw_set_bg_tilemap_entry(int, uint32_t, uint32_t, uint32_t, uint32_t, uint16_t) {}
void gbs_hw_load_affine_bg_tiles(const uint8_t*, uint32_t, uint32_t) {
    ++affine_tile_calls;
    last_affine_tile_layer = 2;
}
void gbs_hw_load_affine_bg_tiles_for_layer(int layer, const uint8_t*, uint32_t, uint32_t) {
    ++affine_tile_calls;
    last_affine_tile_layer = layer;
}
bool gbs_hw_set_affine_map_screen_base(uint16_t base) { affine_map_screen_base = base; return true; }
void gbs_hw_load_affine_bg_tilemap(int, const uint8_t*, uint32_t, uint32_t, uint32_t) { ++affine_tilemap_calls; loaded_affine_map_screen_base = affine_map_screen_base; }
void gbs_hw_set_display_mode(uint16_t mode) { ++display_mode_calls; last_display_mode = mode; }
void gbs_hw_set_affine_bg_wrap(int layer, int enabled) {
    ++affine_wrap_calls;
    last_affine_wrap_layer = layer;
    last_affine_wrap_enabled = enabled;
}
void gbs_hw_set_affine_bg_transform(int, int16_t a, int16_t b, int16_t c, int16_t d, int32_t x, int32_t y) { ++affine_transform_calls; last_background_transform = {a,b,c,d,x,y}; }
void gbs_hw_load_bitmap16(uint16_t, const uint16_t*, uint16_t, uint16_t, uint16_t) { ++bitmap16_calls; }
void gbs_hw_load_bitmap8(const uint8_t*, uint16_t, uint16_t, uint16_t) {}
void gbs_hw_fill_bitmap16(uint16_t, uint16_t, uint16_t) {}
void gbs_hw_update_bitmap16_rect(uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, const uint16_t*, uint16_t) { ++bitmap16_rect_calls; }
void gbs_hw_update_bitmap8_rect(uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, const uint8_t*, uint16_t) { ++bitmap8_rect_calls; }
void gbs_hw_set_display_frame_page(uint16_t) { ++display_page_calls; }
void gbs_hw_set_bg_priority(int layer, uint16_t priority) { bg_layer_priority[layer] = priority; }
void gbs_hw_set_bg_character_base(int, uint16_t) {}
void gbs_hw_set_bg_color_depth(int, int) {}
void gbs_hw_set_ui_character_base(uint16_t) {}
void gbs_hw_load_bg_tiles_8bpp(const uint8_t*, uint32_t tile, uint32_t, uint16_t base) {
    ++based_bg_upload_calls;
    based_bg_physical_tile = base * 512u + tile * 2u;
}
void gbs_hw_set_bg_screen_base(int, uint16_t) { ++screen_base_calls; }
void gbs_hw_load_bg_tiles_at_character_base(const uint8_t*, uint32_t tile, uint32_t, uint16_t base) {
    ++based_bg_upload_calls;
    based_bg_physical_tile = base * 512u + tile;
}
void gbs_hw_set_bg_enabled(int layer, int enabled) { bg_layer_enabled[layer] = enabled; }
void gbs_hw_set_blending(uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, uint16_t) {}
void gbs_hw_disable_blending(void) {}
void gbs_hw_disable_mosaic(void) {}
void gbs_hw_set_window0(uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, int) {}
void gbs_hw_set_window1(uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, uint16_t, int) {}
void gbs_hw_set_obj_window(uint16_t, uint16_t, int) {}
void gbs_hw_start_hblank_bg_scroll(int layer, const int16_t* offsets) {
    ++hblank_scroll_calls;
    hblank_scroll_layer = layer;
    first_hblank_scroll = offsets[0];
}
void gbs_hw_disable_hblank_effects(void) { ++hblank_disable_calls; }
void gbs_hw_start_hblank_window1(const uint16_t*) {}
void gbs_hw_start_hblank_mask(const uint32_t*, uint16_t) {}
void gbs_hw_disable_hblank_window1(void) {}
int gbs_hw_get_vcount(void) { return hblank_vcount; }
void gbs_hw_apply_affine_bg_raster_line(int, int16_t, int16_t, int32_t, int32_t) {
    ++hblank_affine_calls;
}

void gbs_hw_set_bg_scroll(int layer, int x, int y) {
    ++scroll_calls;
    last_scroll_layer = layer;
    last_scroll_x = x;
    last_scroll_y = y;
}

void gbs_hw_draw_room_to_bg0(const uint8_t*, int, int, int, int) {
    ++room_draw_calls;
    last_room_draw_layer = 1; // production writes world room into BG1
}

void gbs_hw_draw_room16_to_bg0(const uint16_t*, int, int, int, int) {
    ++room_draw_calls;
    last_room_draw_layer = 1;
}

void gbs_hw_draw_room_to_bg(int layer, const uint8_t*, int, int, int, int) {
    ++room_draw_calls;
    last_room_draw_layer = layer;
}

void gbs_hw_draw_room16_to_bg(int layer, const uint16_t* source, int width, int height, int x, int y) {
    ++room_draw_calls;
    last_room_draw_layer = layer;
    gbs_stage_room_tilemap16(captured_tilemaps[layer],source,width,height,x,y);
}

void gbs_hw_set_bg_mosaic(int layer, int enabled) {
    ++bg_mosaic_calls;
    last_bg_mosaic_layer = layer;
    last_bg_mosaic_enabled = enabled;
}

void gbs_hw_set_sprite(int index, int, int, uint16_t, uint16_t, int, int, int, uint16_t priority, uint16_t mode, int mosaic, uint16_t shape, uint16_t size) {
    ++sprite_calls;
    last_sprite_index = index;
    last_sprite_priority = priority;
    last_sprite_mode = mode;
    last_sprite_mosaic = mosaic;
    last_sprite_shape = shape;
    last_sprite_size = size;
}

void gbs_hw_set_sprite_affine(int index, int enabled, int double_size, uint16_t matrix_index) {
    ++affine_sprite_calls;
    last_affine_sprite_index = index;
    last_affine_double_size = double_size;
    last_affine_matrix_index = enabled ? matrix_index : -1;
}

void gbs_hw_set_sprite_affine_matrix(uint16_t matrix_index, int16_t pa, int16_t pb, int16_t pc, int16_t pd) {
    ++affine_sprite_matrix_calls;
    last_affine_matrix_index = matrix_index;
    last_affine_sprite_transform = gbs::AffineSpriteTransform { pa, pb, pc, pd };
}

void gbs_hw_set_mosaic(uint16_t bg_x, uint16_t, uint16_t, uint16_t obj_y) {
    ++mosaic_calls;
    last_mosaic_bg_x = bg_x;
    last_mosaic_obj_y = obj_y;
}

}

void test_room_tilemap_cache_preserves_scroll_and_invalidates_sources() {
    const uint16_t map[4] { 1, 2, 3, 4 }, replacement[4] { 4, 3, 2, 1 };
    gbs::RoomTilemapCache cache {};
    room_draw_calls = 0;
    const auto draw = [&](const uint16_t* source, int width, int height, int x, int y,
        gbs::BackgroundLayer layer = gbs::BackgroundLayer::BG2) {
        gbs::draw_room_to_bg_cached(layer, source, width, height, x, y, cache);
    };
    draw(map, 2, 2, 0, 0);
    draw(map, 2, 2, 7, 7);
    assert(room_draw_calls == 1); // Pixel scroll does not change the tile window.
    draw(map, 2, 2, 8, 7);
    draw(map, 2, 2, 8, 8);
    assert(room_draw_calls == 3);
    draw(replacement, 2, 2, 8, 8);
    draw(replacement, 1, 2, 8, 8);
    draw(replacement, 1, 1, 8, 8);
    draw(replacement, 1, 1, 8, 8, gbs::BackgroundLayer::BG3);
    assert(room_draw_calls == 7);
    cache = {};
    draw(replacement, 1, 1, 8, 8, gbs::BackgroundLayer::BG3);
    assert(room_draw_calls == 8); // Re-entering a runtime must publish again.
    draw(replacement, 1, 1, 8, 8, static_cast<gbs::BackgroundLayer>(4));
    assert(room_draw_calls == 8);
    draw(nullptr, 1, 1, 8, 8);
    assert(room_draw_calls == 9); // Clearing a previously populated layer remains supported.
}

static void test_room_tilemap_rows_preserve_edges_and_full_entries() {
    const uint16_t source[] { 0x1801, 0x2C02, 0x3403, 0x4404 };
    uint16_t output[1024];
    gbs_stage_room_tilemap16(output, source, 2, 2, 0, 0);
    assert(output[0] == 0x1801 && output[1] == 0x2C02);
    assert(output[32] == 0x3403 && output[33] == 0x4404);
    assert(output[2] == 0 && output[64] == 0 && output[1023] == 0);
    gbs_stage_room_tilemap16(output, source, 2, 2, -8, -8);
    assert(output[0] == 0 && output[32] == 0);
    assert(output[33] == 0x1801 && output[34] == 0x2C02);
    assert(output[65] == 0x3403 && output[66] == 0x4404);
    gbs_stage_room_tilemap16(output, source, 2, 2, 8, 8);
    assert(output[0] == 0x4404 && output[1] == 0 && output[32] == 0);
    gbs_stage_room_tilemap16(output, source, 2, 2, -7, -7);
    assert(output[0] == 0x1801); // Preserve the room streaming division convention.
    gbs_stage_room_tilemap16(output, nullptr, 2, 2, 0, 0);
    for (const auto tile : output) assert(tile == 0);
    gbs_stage_room_tilemap16(output, source, 0, 2, 0, 0);
    for (const auto tile : output) assert(tile == 0);
    gbs_stage_room_tilemap16(output, source, INT32_MIN, 2, 8, 0);
    for (const auto tile : output) assert(tile == 0);
    gbs_stage_room_tilemap16(output, source, 2, 2, 16, 16);
    for (const auto tile : output) assert(tile == 0);
}

static void test_room_edits_stage_independent_layers_and_refresh_without_camera_motion() {
    const uint16_t floor[] {0x1801, 0x2C02, 3, 4, 5, 6, 7, 8};
    const uint16_t foreground[] {0, 9, 0, 0, 0, 0, 0, 0};
    gbs::RoomTileEdits edits {};
    gbs::RoomTilemapCache floor_cache {}, foreground_cache {};
    assert(gbs::set_room_tile_edit(edits, 2, 1, 0, 4, 2, 99, 0));
    assert(gbs::set_room_tile_edit(edits, 1, 0, 0, 4, 2, 77));
    gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG2, floor, 4, 2, 0, 0, floor_cache, edits);
    gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG1, foreground, 4, 2, 0, 0, foreground_cache, edits);
    // A later decompression reuses the scratch; staged layers retain their copies.
    const gbs::Rle16Run runs[] {{123, 4}};
    assert(gbs::load_tilemap(gbs::BackgroundLayer::BG3, gbs::Rle16TileMapAsset {{runs, 1, 4}, 2, 2}));
    assert(captured_tilemaps[2][0] == 0x1801 && captured_tilemaps[2][1] == 99);
    assert(captured_tilemaps[1][0] == 77 && captured_tilemaps[1][1] == 9);
    const int uploads = tilemap_upload_calls;
    gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG2, floor, 4, 2, 0, 0, floor_cache, edits);
    assert(tilemap_upload_calls == uploads);
    assert(gbs::set_room_tile_edit(edits, 2, 1, 0, 4, 2, 100));
    gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG2, floor, 4, 2, 0, 0, floor_cache, edits);
    assert(tilemap_upload_calls == uploads + 1 && captured_tilemaps[2][1] == 100);
    gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG2, floor, 4, 2, 8, 0, floor_cache, edits);
    assert(captured_tilemaps[2][0] == 100 && captured_tilemaps[2][1] == 3);
}

void test_background_event_scale_composes_around_viewport_center() {
    gbs::EventState state {};
    gbs::VideoComposition composition {};
    composition.display_mode = gbs::DisplayMode::Mode1TextAffine;
    composition.affine_enabled = true; composition.affine_layer = gbs::BackgroundLayer::BG2;
    composition.affine_transform = {256,0,0,256,0,0};
    assert(gbs::apply_video_composition(composition));
    state.background_scales[0].x256 = 512; state.background_scales[0].y256 = 128;
    assert(gbs::render_event_background_scale(state));
    assert(last_background_transform.pa == 128 && last_background_transform.pd == 512);
    assert(last_background_transform.reference_x_8 == 15360 && last_background_transform.reference_y_8 == -20480);
    assert(gbs::render_event_background_scale(state));
    assert(last_background_transform.pa == 128); // repeated render must never compound
    state.background_scales[0] = gbs::EventScale {};
    assert(gbs::render_event_background_scale(state));
    assert(last_background_transform.pa == 256 && last_background_transform.reference_x_8 == 0);
    composition.affine_enabled = false; composition.display_mode = gbs::DisplayMode::Mode0Text;
    assert(gbs::apply_video_composition(composition));
    const int calls = affine_transform_calls;
    assert(!gbs::render_event_background_scale(state));
    assert(affine_transform_calls == calls);
}

void test_event_metasprite_scale_keeps_shared_art_and_actor_origin() {
    gbs::EventState state {};
    const gbs::MetaSpritePart part {-8,-32,0,0,false,false,16,32};
    const gbs::MetaSprite source {&part,1};
    state.actor_scales[0].x256=384; state.actor_scales[0].y256=192;
    const auto scaled=gbs::event_scaled_metasprite(state,-1,source);
    assert(source.scale_x256==256 && source.parts[0].y==-32);
    assert(gbs::event_scaled_metasprite(state,0,source).scale_x256==256);
    gbs::Sprite sprite {}; sprite.x=100+part.x; sprite.y=100+part.y;
    gbs::apply_metasprite_part_scale(sprite,part,&scaled);
    assert(sprite.x==92 && sprite.y==72 && sprite.scale_x256==384 && sprite.scale_y256==192);
    sprite.x=108; sprite.y=68;
    gbs::apply_metasprite_part_scale(sprite,part,&scaled,true,16);
    assert(sprite.x==116 && sprite.y==72); // mirroring also changes the center of each part
    const gbs::MetaSpritePart authored {-8,-32,0,0,false,false,16,32,gbs::ColorDepth::Bpp4,384,192};
    const gbs::MetaSprite identity {&authored,1};
    const auto unchanged = gbs::event_scaled_metasprite(state,0,identity);
    assert(unchanged.parts == identity.parts && unchanged.scale_x256 == 256 && unchanged.scale_y256 == 256);
    sprite.x=108; sprite.y=68;
    gbs::apply_metasprite_part_scale(sprite,authored,&unchanged,true,16);
    assert(sprite.x==108 && sprite.y==68 && sprite.scale_x256==384 && sprite.scale_y256==192);

}

void test_scene_background_video_keeps_the_fixed_ui_plane() {
    auto video = gbs::default_video_composition();
    video.display_mode = gbs::DisplayMode::Mode1TextAffine;
    video.affine_enabled = true;
    video.affine_layer = gbs::BackgroundLayer::BG2;
    const uint8_t map_data[256] {};
    const gbs::AffineTileMapAsset map {map_data,16,16};
    video.affine_tilemap = &map;
    gbs::backdrop_destination_waits = 0;
    assert(gbs::apply_scene_background_video(video));
    assert(gbs::backdrop_destination_waits == 2);
    assert(loaded_affine_map_screen_base == 28 && affine_map_screen_base == 0);
    assert(bg_layer_enabled[0] && bg_layer_enabled[2]);
    assert(!bg_layer_enabled[1] && !bg_layer_enabled[3]);
    assert(bg_layer_priority[0] == 0 && bg_layer_priority[2] == 2);
    gbs::EventState state {};
    state.background_scales[0].x256 = 512;
    assert(gbs::render_event_background_scale(state));
    assert(last_background_transform.pa == 128);
    auto invalid = video; invalid.affine_layer = gbs::BackgroundLayer::BG3;
    invalid.display_mode = gbs::DisplayMode::Mode2Affine;
    assert(!gbs::apply_scene_background_video(invalid));
    invalid = gbs::default_video_composition(); invalid.display_mode = gbs::DisplayMode::Mode4Bitmap;
    assert(!gbs::apply_scene_background_video(invalid));
    assert(gbs::apply_scene_background_video(gbs::default_video_composition()));
    assert(last_display_mode == 0);
    assert(!gbs::render_event_background_scale(state));
    const gbs::AffineTileMapAsset oversized {map_data,128,128};
    video.affine_tilemap = &oversized;
    assert(!gbs::apply_scene_background_video(video));
}

void test_map_markers_follow_the_scaled_image_and_camera() {
    auto video = gbs::default_video_composition();
    video.affine_enabled = true; video.display_mode = gbs::DisplayMode::Mode1TextAffine;
    video.affine_transform = {256,0,0,256,20*256,10*256};
    assert(gbs::apply_scene_background_video(video));
    gbs::EventState state {}; state.background_scales[0].x256 = 512;
    gbs::Vec2i screen {};
    assert(gbs::project_event_background_point(state,gbs::BackgroundLayer::BG2,{140,90},screen));
    assert(screen.x == 120 && screen.y == 80);
    assert(gbs::project_event_background_point(state,gbs::BackgroundLayer::BG2,{160,90},screen));
    assert(screen.x == 160 && screen.y == 80);
    state.background_scales[0].x256 = 256;
    gbs::set_affine_bg_transform(gbs::BackgroundLayer::BG2,{0,-256,256,0,80*256,0});
    assert(gbs::project_event_background_point(state,gbs::BackgroundLayer::BG2,{40,60},screen));
    assert(screen.x == 60 && screen.y == 40);
    assert(gbs::apply_video_composition(gbs::default_video_composition()));
    assert(!gbs::project_event_background_point(state,gbs::BackgroundLayer::BG2,{0,0},screen));
}

void test_perspective_scale_keeps_the_horizon_and_dma_reset_line() {
    gbs::HBlankAffineRasterLine lines[161] {};
    for (int y=0; y<160; ++y) lines[y] = {256,64,y*256,y*512,y>40};
    lines[160] = lines[0];
    gbs::HBlankAffineRasterLine original[161]; std::memcpy(original,lines,sizeof(lines));
    assert(gbs::scale_perspective_background(lines,161,256,256,40));
    assert(std::memcmp(original,lines,sizeof(lines)) == 0);
    assert(gbs::scale_perspective_background(lines,161,512,512,40));
    assert(!lines[40].visible && lines[80].visible);
    assert(lines[80].pa == 128 && lines[80].pc == 32);
    assert(lines[80].reference_x_8 == 60*256 + 128*120);
    assert(lines[80].reference_y_8 == 60*512 + 32*120);
    assert(lines[160].pa == lines[0].pa && lines[160].reference_x_8 == lines[0].reference_x_8);
    assert(!gbs::scale_perspective_background(lines,160,512,512,40));
    assert(!gbs::scale_perspective_background(lines,161,0,512,40));
    std::memcpy(lines,original,sizeof(lines));
    assert(gbs::scale_perspective_background(lines,161,128,128,40));
    assert(lines[70].pa == 512 && lines[70].pc == 128);
    assert(lines[70].reference_x_8 == 100*256 - 256*120);
    assert(!lines[159].visible);
    assert(lines[159].reference_x_8 == -256 && lines[159].reference_y_8 == -256);
}

int main() {
    test_scene_raster_tables_preserve_rgb555_and_wave_ranges();
    test_scanline_palette_alpha_and_mask_tables();
    test_map_markers_follow_the_scaled_image_and_camera();
    test_perspective_scale_keeps_the_horizon_and_dma_reset_line();
    test_scene_background_video_keeps_the_fixed_ui_plane();
    test_event_metasprite_scale_keeps_shared_art_and_actor_origin();
    test_background_event_scale_composes_around_viewport_center();
    {
        const uint16_t tiles[] {0x1801,0x2C02,3,4};
        gbs::RoomTileEdits edits {};
        gbs::RoomTilemapCache cache {};
        const int draws=room_draw_calls;
        gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG2,tiles,4,1,0,0,cache,edits);
        assert(room_draw_calls==draws+1); // No intermediate copy without an edited tile.
        assert(captured_tilemaps[2][1]==0x2C02);
        assert(gbs::set_room_tile_edit(edits,2,1,0,4,1,99));
        gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG2,tiles,4,1,0,0,cache,edits);
        assert(captured_tilemaps[2][1]==99);
        edits={};
        gbs::draw_room_to_bg_cached(gbs::BackgroundLayer::BG2,tiles,4,1,0,0,cache,edits);
        assert(captured_tilemaps[2][1]==0x2C02); // Clearing edits restores the source without camera motion.
    }
    test_room_edits_stage_independent_layers_and_refresh_without_camera_motion();
    test_room_tilemap_rows_preserve_edges_and_full_entries();
    test_room_tilemap_cache_preserves_scroll_and_invalidates_sources();
    test_based_bg_upload_respects_tilemap_and_obj_memory();
    test_bg_mosaic_reaches_hardware_for_valid_layers();
    test_sprite_mosaic_and_priority_reach_hardware();
    test_native_sprite_dimensions_reach_hardware();
    test_affine_sprite_matrix_and_flags_reach_hardware();
    test_scaled_static_metasprite_reference_reaches_hardware();
    test_authored_sprite_scale_uses_bounded_shared_matrices();
    test_affine_keyframes_apply_at_runtime_frame();
    test_dynamic_palette_and_bitmap_rect_updates();
    test_event_palette_commands_load_valid_assets_once();
    test_regular_background_tile_depth_reaches_hardware();
    test_8bpp_object_tiles_and_sprite_depth_reach_hardware();
    test_huffman_assets_reach_hardware();
    test_compressed_tile_scratch_waits_before_cross_codec_reuse();
    test_compressed_tilemap_and_palette_scratch_across_codecs();
    test_primary_assets_consume_selected_compression();
    test_mosaic_size_config_reaches_hardware();
    test_draw_room_targets_world_layer_bg1();
    test_default_scroll_overload_stays_on_ui_bg0();
    test_hblank_offsets_are_composed_with_camera_scroll();
    test_hblank_affine_raster_applies_the_next_visible_line();
    test_text_input_keyboard_reaches_hardware();
    test_light_text_overlay_reaches_hardware();
    test_video_composition_applies_affine_and_bitmap_paths();
    return 0;
}

extern "C" void gbs_hw_start_hblank_affine(int layer,const uint32_t* words) {
    affine_dma_layer=layer;for(int i=0;i<644;++i)affine_dma_words[i]=words[i];
}
extern "C" uint32_t* gbs_hw_hblank_affine_buffer() { return affine_dma_words; }

extern "C" GbsSceneRasterTable* gbs_hw_begin_scene_raster_update() { return &raster_table; }
extern "C" void gbs_hw_submit_scene_raster_update() { raster_submitted = true; }
extern "C" void gbs_hw_reset_scene_raster() {}
