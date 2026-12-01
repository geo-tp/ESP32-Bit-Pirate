#pragma once

// Infrared Lab framing is independent of Arduino and of the IR Toy wire protocol.
// It is enabled after the explicit !IRLAB? handshake in IR Toy command mode
// (or renewed between packets while already in Lab mode).
#include <array>
#include <cstddef>
#include <cstdint>

class InfraredLabTransformer {
public:
    static constexpr uint8_t VERSION = 1;
    static constexpr uint16_t MAX_PAYLOAD = 256;
    static constexpr size_t MAX_FRAME = MAX_PAYLOAD + 9;

    struct Packet {
        uint8_t command = 0;
        uint8_t sequence = 0;
        uint16_t size = 0;
        std::array<uint8_t, MAX_PAYLOAD> payload{};
    };

    void reset() { position = 0; expected = 0; }
    // An out-of-band Lab handshake is safe only between framed packets.
    bool idle() const { return position == 0; }

    // Packets are A5 5A | version | command | sequence | length (LE16) |
    // payload | CRC16-CCITT-FALSE (LE16, over version..payload).
    bool consume(uint8_t byte, Packet& result) {
        if (position == 0 && byte != 0xA5) return false;
        if (position == 1 && byte != 0x5A) {
            position = (byte == 0xA5) ? 1 : 0;
            return false;
        }
        buffer[position++] = byte;
        if (position == 7) {
            const uint16_t length = readU16(&buffer[5]);
            if (buffer[2] != VERSION || length > MAX_PAYLOAD) {
                reset();
                return false;
            }
            expected = static_cast<uint16_t>(9 + length);
        }
        if (!expected || position != expected) return false;

        const uint16_t length = readU16(&buffer[5]);
        const uint16_t expectedCrc = readU16(&buffer[7 + length]);
        if (expectedCrc != crc16(buffer.data() + 2, 5 + length)) {
            reset();
            return false;
        }
        result.command = buffer[3];
        result.sequence = buffer[4];
        result.size = length;
        for (size_t i = 0; i < length; ++i) result.payload[i] = buffer[7 + i];
        reset();
        return true;
    }

    static size_t encode(uint8_t command, uint8_t sequence, const uint8_t* payload,
                         uint16_t length, uint8_t* output, size_t capacity) {
        if (!output || length > MAX_PAYLOAD || capacity < static_cast<size_t>(length) + 9 ||
            (length != 0 && !payload)) return 0;
        output[0] = 0xA5;
        output[1] = 0x5A;
        output[2] = VERSION;
        output[3] = command;
        output[4] = sequence;
        writeU16(output + 5, length);
        for (size_t i = 0; i < length; ++i) output[7 + i] = payload[i];
        writeU16(output + 7 + length, crc16(output + 2, length + 5));
        return static_cast<size_t>(length) + 9;
    }

    static uint16_t readU16(const uint8_t* b) {
        return static_cast<uint16_t>(b[0]) | (static_cast<uint16_t>(b[1]) << 8);
    }
    static int16_t readI16(const uint8_t* b) { return static_cast<int16_t>(readU16(b)); }
    static uint32_t readU32(const uint8_t* b) {
        return static_cast<uint32_t>(b[0]) | (static_cast<uint32_t>(b[1]) << 8) |
               (static_cast<uint32_t>(b[2]) << 16) | (static_cast<uint32_t>(b[3]) << 24);
    }
    static void writeU16(uint8_t* b, uint16_t v) {
        b[0] = static_cast<uint8_t>(v);
        b[1] = static_cast<uint8_t>(v >> 8);
    }
    static void writeU32(uint8_t* b, uint32_t v) {
        for (uint8_t i = 0; i < 4; ++i) b[i] = static_cast<uint8_t>(v >> (i * 8));
    }
    static uint16_t crc16(const uint8_t* data, size_t length) {
        uint16_t crc = 0xFFFF;
        for (size_t i = 0; i < length; ++i) {
            crc ^= static_cast<uint16_t>(data[i]) << 8;
            for (int j = 0; j < 8; ++j) {
                crc = (crc & 0x8000) ? static_cast<uint16_t>((crc << 1) ^ 0x1021)
                                     : static_cast<uint16_t>(crc << 1);
            }
        }
        return crc;
    }

    // Catalog serialization for TX encoders compiled into the firmware.
    static size_t protocolPage(uint8_t cursor, uint8_t* output, size_t capacity);
    static size_t protocolCount();
    static const char* protocolAt(size_t index);

private:
    std::array<uint8_t, MAX_FRAME> buffer{};
    uint16_t position = 0;
    uint16_t expected = 0;
};
