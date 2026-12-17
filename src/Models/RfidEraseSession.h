#pragma once

#include "RfidClassicSession.h"

// One explicitly authorized erase on one Classic tag. Never reused by scan.
struct RfidEraseSession : RfidClassicSession {
    explicit RfidEraseSession(const MifareClassicKey& selected) : RfidClassicSession{selected} {}
};
