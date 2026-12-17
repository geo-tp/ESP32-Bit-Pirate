#pragma once

#include <cstdint>

// A scan uses one known key for all sectors. Blank cards use transport Key A.
struct MifareClassicKey {
    bool useKeyB = false;
    uint8_t bytes[6] = {0xff, 0xff, 0xff, 0xff, 0xff, 0xff};
    bool classicOnly = false; // Do not read non-Classic memory for a Classic profile.
};
