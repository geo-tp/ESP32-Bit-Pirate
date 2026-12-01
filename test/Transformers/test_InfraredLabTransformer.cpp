#include <unity.h>
#include "Transformers/InfraredLabTransformer.h"
#include <array>

namespace infrared_lab_protocol_tests {
void test_roundtrip_across_bytewise_fragments() {
    const uint8_t payload[] = {0x00, 0xFF, 0xFF, 0x00, 'v', 's', 0xA5, 0x5A};
    std::array<uint8_t, InfraredLabTransformer::MAX_FRAME> wire{};
    const size_t n = InfraredLabTransformer::encode(0x05, 77, payload, sizeof(payload),
                                                 wire.data(), wire.size());
    TEST_ASSERT_EQUAL_UINT32(sizeof(payload) + 9, n);
    InfraredLabTransformer parser;
    InfraredLabTransformer::Packet result;
    for (size_t i = 0; i < n - 1; ++i) {
        TEST_ASSERT_FALSE(parser.consume(wire[i], result));
    }
    TEST_ASSERT_TRUE(parser.consume(wire[n - 1], result));
    TEST_ASSERT_EQUAL_HEX8(0x05, result.command);
    TEST_ASSERT_EQUAL_UINT8(77, result.sequence);
    TEST_ASSERT_EQUAL_UINT16(sizeof(payload), result.size);
    TEST_ASSERT_EQUAL_MEMORY(payload, result.payload.data(), sizeof(payload));
}

void test_rejects_bad_crc_and_recovers_for_next_packet() {
    uint8_t wire[InfraredLabTransformer::MAX_FRAME] = {};
    const uint8_t payload[] = {1, 2, 3};
    const size_t n = InfraredLabTransformer::encode(2, 1, payload, 3, wire, sizeof(wire));
    InfraredLabTransformer parser;
    InfraredLabTransformer::Packet result;
    wire[7] ^= 0x01;
    for (size_t i = 0; i < n; ++i) TEST_ASSERT_FALSE(parser.consume(wire[i], result));
    wire[7] ^= 0x01;
    for (size_t i = 0; i < n - 1; ++i) TEST_ASSERT_FALSE(parser.consume(wire[i], result));
    TEST_ASSERT_TRUE(parser.consume(wire[n - 1], result));
}

void test_rejects_oversized_length_and_unknown_version() {
    InfraredLabTransformer parser;
    InfraredLabTransformer::Packet result;
    const uint8_t oversized[] = {0xA5, 0x5A, 1, 0x02, 0, 0x01, 0x01}; // 257
    for (auto b : oversized) TEST_ASSERT_FALSE(parser.consume(b, result));
    const uint8_t invalidVersion[] = {0xA5, 0x5A, 9, 0x02, 0, 0, 0};
    for (auto b : invalidVersion) TEST_ASSERT_FALSE(parser.consume(b, result));
    uint8_t valid[InfraredLabTransformer::MAX_FRAME] = {};
    const size_t n = InfraredLabTransformer::encode(1, 3, nullptr, 0, valid, sizeof(valid));
    for (size_t i = 0; i < n - 1; ++i) TEST_ASSERT_FALSE(parser.consume(valid[i], result));
    TEST_ASSERT_TRUE(parser.consume(valid[n - 1], result));
}

void test_max_payload_and_output_boundaries() {
    std::array<uint8_t, InfraredLabTransformer::MAX_PAYLOAD> payload{};
    for (size_t i = 0; i < payload.size(); ++i) payload[i] = static_cast<uint8_t>(i);
    std::array<uint8_t, InfraredLabTransformer::MAX_FRAME> wire{};
    TEST_ASSERT_EQUAL_UINT32(wire.size(), InfraredLabTransformer::encode(
        0x07, 2, payload.data(), payload.size(), wire.data(), wire.size()));
    TEST_ASSERT_EQUAL_UINT32(0, InfraredLabTransformer::encode(
        0x07, 2, payload.data(), payload.size(), wire.data(), wire.size() - 1));
    InfraredLabTransformer parser;
    InfraredLabTransformer::Packet result;
    for (size_t i = 0; i < wire.size() - 1; ++i) TEST_ASSERT_FALSE(parser.consume(wire[i], result));
    TEST_ASSERT_TRUE(parser.consume(wire.back(), result));
    TEST_ASSERT_EQUAL_UINT16(256, result.size);
    TEST_ASSERT_EQUAL_MEMORY(payload.data(), result.payload.data(), payload.size());
}

void test_idle_only_between_complete_binary_frames() {
    InfraredLabTransformer parser;
    InfraredLabTransformer::Packet packet;
    uint8_t payload[] = {'!', 'I', 'R', 'L', 'A', 'B', '?'};
    uint8_t wire[InfraredLabTransformer::MAX_FRAME] = {};
    const auto length = InfraredLabTransformer::encode(0x07, 5, payload, sizeof(payload),
                                                    wire, sizeof(wire));
    TEST_ASSERT_TRUE(parser.idle());
    for (size_t i = 0; i < length - 1; ++i) {
        TEST_ASSERT_FALSE(parser.consume(wire[i], packet));
        TEST_ASSERT_FALSE(parser.idle());
    }
    TEST_ASSERT_TRUE(parser.consume(wire[length - 1], packet));
    TEST_ASSERT_TRUE(parser.idle());
    TEST_ASSERT_EQUAL_MEMORY(payload, packet.payload.data(), sizeof(payload));
    parser.consume(0xA5, packet); // A partial packet must not accept a handshake.
    TEST_ASSERT_FALSE(parser.idle());
    parser.reset();
    TEST_ASSERT_TRUE(parser.idle());
}

void test_wire_endian_and_crc_reference() {
    const uint8_t data[] = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
    TEST_ASSERT_EQUAL_HEX16(0x29B1, InfraredLabTransformer::crc16(data, sizeof(data)));
    const uint8_t number[] = {0x78, 0x56, 0x34, 0x12};
    TEST_ASSERT_EQUAL_HEX32(0x12345678, InfraredLabTransformer::readU32(number));
    uint8_t encoded[4];
    InfraredLabTransformer::writeU32(encoded, 0x12345678);
    TEST_ASSERT_EQUAL_MEMORY(number, encoded, sizeof(number));
}
}

void runInfraredLabProtocolTests() {
    using namespace infrared_lab_protocol_tests;
    RUN_TEST(test_roundtrip_across_bytewise_fragments);
    RUN_TEST(test_rejects_bad_crc_and_recovers_for_next_packet);
    RUN_TEST(test_rejects_oversized_length_and_unknown_version);
    RUN_TEST(test_max_payload_and_output_boundaries);
    RUN_TEST(test_wire_endian_and_crc_reference);
    RUN_TEST(test_idle_only_between_complete_binary_frames);
}

#include <unity.h>
#include "Transformers/InfraredLabTransformer.h"
#include <string>

namespace infrared_lab_catalog_tests {
void test_catalog_pages_are_bounded_and_complete() {
    uint8_t page[InfraredLabTransformer::MAX_PAYLOAD] = {};
    uint8_t cursor = 0;
    size_t total = 0;
    bool sawApple = false, sawNec = false, sawSony = false;
    for (unsigned batch = 0; batch < 32; ++batch) {
        const size_t used = InfraredLabTransformer::protocolPage(cursor, page, sizeof(page));
        TEST_ASSERT_TRUE(used > 4);
        TEST_ASSERT_TRUE(used <= sizeof(page));
        TEST_ASSERT_EQUAL_UINT8(0, page[0]);
        TEST_ASSERT_EQUAL_UINT8(cursor, page[1]);
        TEST_ASSERT_TRUE(page[3] > 0 && page[3] <= 8);
        size_t pos = 4;
        for (uint8_t n = 0; n < page[3]; ++n) {
            TEST_ASSERT_TRUE(pos < used);
            const size_t length = page[pos++];
            TEST_ASSERT_TRUE(length > 0 && length <= 32);
            TEST_ASSERT_TRUE(pos + length <= used);
            const std::string name(reinterpret_cast<const char*>(page + pos), length);
            TEST_ASSERT_TRUE(InfraredProtocolMapper::toEnum(name) != _IR_UNKNOWN);
            if (name == "apple") sawApple = true;
            if (name == "nec1") sawNec = true;
            if (name == "sony12") sawSony = true;
            pos += length;
            ++total;
        }
        TEST_ASSERT_EQUAL_UINT32(used, pos);
        if (page[2] == 0xFF) break;
        TEST_ASSERT_TRUE(page[2] > cursor);
        cursor = page[2];
    }
    TEST_ASSERT_EQUAL_UINT32(InfraredLabTransformer::protocolCount(), total);
    TEST_ASSERT_TRUE(total >= 70 && total < 255);
    TEST_ASSERT_TRUE(sawApple && sawNec && sawSony);
}

void test_catalog_rejects_invalid_cursor_and_buffer() {
    uint8_t page[InfraredLabTransformer::MAX_PAYLOAD] = {};
    TEST_ASSERT_EQUAL_UINT32(0, InfraredLabTransformer::protocolPage(255, page, sizeof(page)));
    TEST_ASSERT_EQUAL_UINT32(0, InfraredLabTransformer::protocolPage(0, nullptr, sizeof(page)));
    TEST_ASSERT_EQUAL_UINT32(0, InfraredLabTransformer::protocolPage(0, page, 5));
}
}

void runInfraredLabProtocolCatalogTests() {
    using namespace infrared_lab_catalog_tests;
    RUN_TEST(test_catalog_pages_are_bounded_and_complete);
    RUN_TEST(test_catalog_rejects_invalid_cursor_and_buffer);
}

void runInfraredLabTransformerTests() {
    runInfraredLabProtocolTests();
    runInfraredLabProtocolCatalogTests();
}
