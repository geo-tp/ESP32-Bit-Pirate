#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace RfidSingleSector {
struct Layout {
    unsigned sectorCount = 0;
    unsigned firstBlock = 0;
    unsigned blockCount = 0;
};

inline Layout layout(uint8_t sak, unsigned sector) {
    const unsigned sectors = sak == 0x09 ? 5 : sak == 0x08 ? 16 : sak == 0x18 ? 40 : 0;
    if (sector >= sectors) return {sectors, 0, 0};
    return {sectors, sector < 32 ? sector * 4 : 128 + (sector - 32) * 16,
            sector < 32 ? 4u : 16u};
}

struct Block {
    unsigned index = 0;
    std::array<uint8_t, 16> bytes{};
    bool trailer = false;
};

struct Snapshot {
    std::string uid, sak, atqa, type;
    unsigned sector = 0;
    Layout geometry{};
    std::vector<Block> blocks;
};
}
