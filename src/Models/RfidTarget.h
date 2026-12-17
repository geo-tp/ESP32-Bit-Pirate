#pragma once

#include <array>
#include <cstdint>

// Identity shown to the user before confirming a Classic target.
struct RfidTarget {
    std::array<uint8_t, 4> uid{};
    std::array<uint8_t, 2> atqa{};
    uint8_t sak = 0;
};
