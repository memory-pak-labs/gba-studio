#pragma once
#include "gbs/types.hpp"

namespace gbs {

struct WorldMapJourney {
    Vec2i origin {0, 0};
    Vec2i destination {0, 0};
    Vec2i position {0, 0};
    int frame = 0;
    int duration = 1;
    bool active = false;
};

inline void start_world_map_journey(WorldMapJourney& journey, Vec2i origin, Vec2i destination, int duration) {
    journey = {origin, destination, origin, 0, duration > 0 ? duration : 1, true};
}

inline bool tick_world_map_journey(WorldMapJourney& journey) {
    if (!journey.active) return false;
    if (++journey.frame >= journey.duration) {
        journey.position = journey.destination;
        journey.active = false;
        return true;
    }
    const int t = journey.frame * 1024 / journey.duration;
    const int eased = ((t * t) / 1024) * (3072 - 2 * t) / 1024;
    journey.position = {
        journey.origin.x + (journey.destination.x - journey.origin.x) * eased / 1024,
        journey.origin.y + (journey.destination.y - journey.origin.y) * eased / 1024
    };
    return false;
}

// A regular BG keeps 31x21 visible tiles in VRAM. The atlas and its 16-bit
// source indices remain in ROM; slots are reused only after leaving the view.
constexpr int paged_background_slot_count = 31 * 21;

struct PagedBackgroundDirtySlots {
    void mark(int slot) { words[slot / 32] |= 1u << (slot % 32); }

    bool contains(int slot) const { return (words[slot / 32] & (1u << (slot % 32))) != 0; }

    int next(int first) const {
        int word = first / 32;
        uint32_t mask = ~0u << (first % 32);
        for (; word < word_count; ++word, mask = ~0u) {
            const uint32_t dirty = words[word] & mask;
            if (dirty != 0) return word * 32 + __builtin_ctz(dirty);
        }
        return paged_background_slot_count;
    }

private:
    static constexpr int word_count = (paged_background_slot_count + 31) / 32;
    uint32_t words[word_count] {};
};

struct PagedBackgroundWindow {
    int tile_x = 0;
    int tile_y = 0;
    bool initialized = false;
};

template<class Upload>
void update_paged_background_window(PagedBackgroundWindow& window, int camera_x, int camera_y, Upload upload) {
    const int left = camera_x / 8;
    const int top = camera_y / 8;
    if (window.initialized && left == window.tile_x && top == window.tile_y) return;
    constexpr int columns = 31;
    constexpr int rows = 21;
    const int right = left + columns;
    const int overlap_left = left > window.tile_x ? left : window.tile_x;
    const int old_right = window.tile_x + columns;
    const int overlap_right = right < old_right ? right : old_right;
    const bool horizontal_overlap = window.initialized && overlap_left < overlap_right;
    // Skip the resident rectangle as a span. Only the newly exposed rows
    // and columns need a callback, in the same row-major order as a refill.
    for (int y = top; y < top + rows; ++y) {
        const int row_slot = (y % rows) * columns;
        auto upload_span = [&](int first, int last) {
            if (first == last) return;
            int column = first % columns;
            for (int x = first; x < last; ++x) {
                upload(x, y, row_slot + column);
                if (++column == columns) column = 0;
            }
        };
        if (horizontal_overlap && y >= window.tile_y && y < window.tile_y + rows) {
            upload_span(left, overlap_left);
            upload_span(overlap_right, right);
        } else {
            upload_span(left, right);
        }
    }
    window = {left, top, true};
}
}
