#pragma once

#include <cstdint>
#include <vector>

enum class RfidSectorStatus : uint8_t {
    NotRead,
    Partial,
    Complete,
    AuthenticationError,
    CommunicationError,
    ReadError
};

struct RfidSectorResult {
    uint8_t sector = 0;
    uint16_t firstBlock = 0;
    uint8_t blockCount = 0;
    uint8_t blocksRead = 0;
    RfidSectorStatus status = RfidSectorStatus::NotRead;
};

namespace RfidSectorReport {
// Passive report of the existing contiguous read, not a sector read operation.
// terminalStatus describes the first unread block, if a failure was reported.
inline std::vector<RfidSectorResult> fromContiguousRead(
        int total, int count, RfidSectorStatus terminalStatus) {
    if ((total != 20 && total != 64 && total != 256) ||
        count < 0 || count > total) return {};
    std::vector<RfidSectorResult> report;
    report.reserve(total == 256 ? 40 : total / 4);
    for (int first = 0; first < total;) {
        const int length = first < 128 ? 4 : 16;
        const int remaining = count - first;
        const int read = remaining <= 0 ? 0 : (remaining >= length ? length : remaining);
        RfidSectorStatus status = read == length ? RfidSectorStatus::Complete :
            (read ? RfidSectorStatus::Partial : RfidSectorStatus::NotRead);
        if (count >= first && count < first + length &&
            terminalStatus != RfidSectorStatus::NotRead &&
            terminalStatus != RfidSectorStatus::Complete &&
            terminalStatus != RfidSectorStatus::Partial) {
            status = terminalStatus;
        }
        report.push_back({static_cast<uint8_t>(report.size()),
                          static_cast<uint16_t>(first), static_cast<uint8_t>(length),
                          static_cast<uint8_t>(read), status});
        first += length;
    }
    return report;
}
}
