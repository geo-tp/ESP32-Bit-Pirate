#pragma once

#include "MifareClassicKey.h"

// One interactive scan. Progress cannot outlive the command or change keys.
struct RfidScan {
    const int mode;
    const MifareClassicKey key;
    bool pending = false;
    bool complete = false;
    unsigned missedPolls = 0;
};
