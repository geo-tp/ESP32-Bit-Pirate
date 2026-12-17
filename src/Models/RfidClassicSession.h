#pragma once

#include "MifareClassicKey.h"
#include <string>

// State shared by one Classic data operation, scoped to the current command.
struct RfidClassicSession {
    const MifareClassicKey key;
    std::string uid, sak, atqa, type;
    unsigned totalBlocks = 0;
    unsigned totalWritable = 0;
    unsigned nextBlock = 1;
    unsigned confirmed = 0;
    int activeSector = -1;
    const char* failureStage = nullptr;
    int pn532Status = -1;
    bool authorized = false;
    bool complete = false;
    bool stopped = false;
    bool recovering = false;
    bool uncertainWrite = false;
};
