#include <cassert>
#include <array>
#include <vector>
#include "gbs/world_map_journey.hpp"
int main() {
    gbs::WorldMapJourney flight {};
    gbs::start_world_map_journey(flight, {79,224}, {424,74}, 120);
    assert(flight.position.x == 79 && flight.active);
    for (int frame = 0; frame < 60; ++frame) gbs::tick_world_map_journey(flight);
    assert(flight.active && flight.position.x > 79 && flight.position.x < 424);
    for (int frame = 0; frame < 60; ++frame) gbs::tick_world_map_journey(flight);
    assert(!flight.active && flight.position.x == 424 && flight.position.y == 74);
    gbs::PagedBackgroundDirtySlots dirty;
    assert(dirty.next(0) == gbs::paged_background_slot_count);
    for (const int slot : {0, 31, 32, 600, 650}) dirty.mark(slot);
    assert(dirty.next(0) == 0 && !dirty.contains(1));
    assert(dirty.next(1) == 31 && dirty.contains(31));
    assert(dirty.next(32) == 32 && dirty.next(33) == 600);
    assert(dirty.next(601) == 650 && dirty.next(651) == gbs::paged_background_slot_count);
    gbs::PagedBackgroundWindow window {};
    // Compare with the full-window specification across sub-tile scroll,
    // diagonal steps, both wraps, reversals and non-overlapping jumps.
    using Tile = std::array<int, 3>;
    const gbs::Vec2i positions[] = {
        {0, 0}, {7, 7}, {8, 0}, {16, 8}, {0, 0},
        {240, 160}, {248, 168}, {240, 176}, {640, 640}, {640, 0}
    };
    for (const auto camera : positions) {
        const auto previous = window;
        const int left = camera.x / 8;
        const int top = camera.y / 8;
        std::vector<Tile> expected;
        for (int y = top; y < top + 21; ++y) {
            for (int x = left; x < left + 31; ++x) {
                if (previous.initialized && x >= previous.tile_x && x < previous.tile_x + 31 &&
                    y >= previous.tile_y && y < previous.tile_y + 21) continue;
                expected.push_back({x, y, (y % 21) * 31 + x % 31});
            }
        }
        std::vector<Tile> actual;
        gbs::update_paged_background_window(window, camera.x, camera.y,
            [&](int x, int y, int slot) { actual.push_back({x, y, slot}); });
        assert(actual == expected);
        assert(window.initialized && window.tile_x == left && window.tile_y == top);
    }
}
