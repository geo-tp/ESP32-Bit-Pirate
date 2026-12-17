#pragma once

#include <array>
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace RfidData {

inline int hexDigit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

inline bool parseHex(std::string_view text, uint8_t* out, size_t capacity, size_t& count) {
    count = 0;
    int high = -1;
    for (unsigned char c : text) {
        if (std::isspace(c)) {
            if (high >= 0) return false;
            continue;
        }
        const int value = hexDigit(c);
        if (value < 0) return false;
        if (high < 0) high = value;
        else {
            if (count == capacity) return false;
            out[count++] = static_cast<uint8_t>((high << 4) | value);
            high = -1;
        }
    }
    return high < 0 && count > 0;
}

struct Block {
    uint8_t index = 0;
    std::array<uint8_t, 16> bytes{};
    size_t size = 0;
};

// Validate the entire input before issuing any write. Keep the original dump intact
// so a failed operation can be retried without losing its remaining blocks.
inline bool parseDump(std::string_view dump, std::vector<Block>& blocks) {
    blocks.clear();
    std::array<bool, 256> seen{};
    size_t pos = 0;
    while (pos < dump.size()) {
        const size_t end = dump.find('\n', pos);
        auto line = dump.substr(pos, end == std::string::npos ? end : end - pos);
        pos = end == std::string::npos ? dump.size() : end + 1;
        const size_t first = line.find_first_not_of(" \t\r");
        if (first == std::string::npos) continue;
        line.remove_prefix(first);
        size_t cursor;
        if (line.compare(0, 5, "Page ") == 0) cursor = 5;
        else if (line.compare(0, 6, "Block ") == 0) cursor = 6;
        else return false;
        const size_t digitStart = cursor;
        unsigned index = 0;
        while (cursor < line.size() && line[cursor] >= '0' && line[cursor] <= '9') {
            index = index * 10 + (line[cursor++] - '0');
            if (index > 255) return false;
        }
        if (cursor == digitStart || cursor == line.size() || line[cursor++] != ':' || seen[index])
            return false;
        Block block;
        block.index = static_cast<uint8_t>(index);
        if (!parseHex(line.substr(cursor), block.bytes.data(), block.bytes.size(), block.size) ||
            (block.size != 4 && block.size != 16)) return false;
        seen[index] = true;
        blocks.push_back(block);
    }
    return !blocks.empty();
}

inline unsigned classicBlockCount(uint8_t sak) {
    switch (sak) {
        case 0x09: return 20;
        case 0x08: return 64;
        case 0x18: return 256;
        default: return 0;
    }
}

inline bool classicDataBlock(unsigned block) {
    return block != 0 && (block < 128 ? block % 4 != 3 : block % 16 != 15);
}

inline unsigned classicSector(unsigned block) {
    return block < 128 ? block / 4 : 32 + (block - 128) / 16;
}

struct Type2Layout {
    unsigned totalPages = 0;
    unsigned userEnd = 0; // Exclusive; excludes lock, password and configuration pages.
    const char* name = "MIFARE Ultralight / Type 2";
};

inline Type2Layout type2Capability(const uint8_t cc[4]) {
    if (cc[0] != 0xE1 || (cc[1] >> 4) != 1 || cc[2] == 0 || cc[2] > 126) return {};
    // Use the size byte from page 3, as in the original NTAG reader.
    switch (cc[2]) {
        case 0x12: return {45, 40, "NTAG213"};
        case 0x3E: return {135, 130, "NTAG215"};
        case 0x6D: return {231, 226, "NTAG216"};
    }
    const unsigned end = 4 + 2 * unsigned(cc[2]);
    return {end, end, "NFC Type 2"};
}

} // namespace RfidData
