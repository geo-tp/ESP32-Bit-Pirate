#include "InfraredLabTransformer.h"
#include <cstring>
#include "Data/InfraredProtocolDefinitions.h"
#include "Enums/InfraredProtocolEnum.h"

namespace {
    // These are the extra encoders implemented by MakeHex.cpp rather than
    // entries in InfraredProtocolDefinitions.h. Names are accepted by the
    // existing IRLAB TX_PROTOCOL_NAME command, so no new send path is needed.
    static constexpr const char* dedicatedNames[] = {
        "apple", "NEC42", "NEC42ext", "Samsung32", "SIRC", "SIRC15",
        "SIRC20", "zenith", "rc6-6-20"
    };

}

// Status, start cursor, next cursor (0xFF=end), count, [name length, name]...
size_t InfraredLabTransformer::protocolPage(uint8_t cursor, uint8_t* output, size_t capacity) {
    if (!output || capacity < 4 || cursor >= protocolCount()) return 0;
    output[0] = 0;
    output[1] = cursor;
    output[2] = 0xFF;
    output[3] = 0;
    size_t used = 4;
    size_t index = cursor;
    const size_t total = protocolCount();
    while (index < total && output[3] < 8) {
        const char* name = protocolAt(index);
        if (!name) return 0;
        const size_t length = std::strlen(name);
        if (length == 0 || length > 32) return 0;
        if (used + 1 + length > capacity) break;
        output[used++] = static_cast<uint8_t>(length);
        std::memcpy(output + used, name, length);
        used += length;
        ++index;
        ++output[3];
    }
    if (!output[3]) return 0;
    if (index < total) output[2] = static_cast<uint8_t>(index);
    return used;
}

size_t InfraredLabTransformer::protocolCount() {
    size_t total = sizeof(dedicatedNames) / sizeof(dedicatedNames[0]);
    for (const auto& definition : protocolDefinitions) {
        if (InfraredProtocolMapper::toEnum(definition.name) != _IR_UNKNOWN) ++total;
    }
    return total;
}

const char* InfraredLabTransformer::protocolAt(size_t index) {
    constexpr size_t dedicatedCount = sizeof(dedicatedNames) / sizeof(dedicatedNames[0]);
    if (index < dedicatedCount) return dedicatedNames[index];
    index -= dedicatedCount;
    for (const auto& definition : protocolDefinitions) {
        if (InfraredProtocolMapper::toEnum(definition.name) == _IR_UNKNOWN) continue;
        if (index-- == 0) return definition.name;
    }
    return nullptr;
}

