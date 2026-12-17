#pragma once

#include "RfidClassicSession.h"
#include <array>

struct RfidWriteSession : RfidClassicSession {
    const unsigned block;
    const std::array<uint8_t, 16> data;

    RfidWriteSession(const MifareClassicKey& selected, unsigned index,
                     const std::array<uint8_t, 16>& bytes)
        : RfidClassicSession{selected}, block(index), data(bytes) {
        nextBlock = index;
    }
};
