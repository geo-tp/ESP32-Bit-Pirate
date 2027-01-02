#include <unity.h>

#include "Controllers/CanController.h"
#include "../Inputs/FakeInput.h"
#include "../Services/FakeCanService.h"
#include "../Services/FakeLittleFsService.h"
#include "../Services/FakeUtilityService.h"
#include "../Views/FakeTerminalView.h"

namespace can_controller_tests {

struct CanControllerFixture {
    FakeTerminalView view;
    FakeInput input;
    FakeUtilityService utility;
    FakeCanService canService;
    FakeLittleFsService littleFs;
    ArgTransformer transformer;
    UserInputManager userInput{view, input, transformer};
    HelpShell helpShell{view, input, userInput};
    CanController controller{
        view,
        input,
        userInput,
        utility,
        canService,
        littleFs,
        transformer,
        helpShell
    };

    CanControllerFixture() {
        auto& state = GlobalState::getInstance();
        state.setCurrentMode(ModeEnum::CAN_);
        state.setCanCspin(1);
        state.setCanSckPin(0);
        state.setCanSiPin(2);
        state.setCanSoPin(3);
        state.setCanKbps(120);
    }
};

void test_status_displays_service_status() {
    CanControllerFixture fixture;
    fixture.canService.status = "CAN OK: TX=0 RX=0";

    fixture.controller.handleCommand(TerminalCommand("status"));

    TEST_ASSERT_TRUE(fixture.view.contains("CAN Status:"));
    TEST_ASSERT_TRUE(fixture.view.contains("CAN OK: TX=0 RX=0"));
}

void test_send_parses_standard_id_and_payload() {
    CanControllerFixture fixture;
    fixture.input.queueLine("01 02 0A FF");

    fixture.controller.handleCommand(TerminalCommand("send", "0x321"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.sentFrames.size());
    TEST_ASSERT_EQUAL_HEX32(0x321, fixture.canService.sentFrames[0].id);
    const uint8_t expected[] = {0x01, 0x02, 0x0A, 0xFF};
    TEST_ASSERT_EQUAL_UINT32(4, fixture.canService.sentFrames[0].data.size());
    TEST_ASSERT_EQUAL_UINT8_ARRAY(expected, fixture.canService.sentFrames[0].data.data(), 4);
    TEST_ASSERT_TRUE(fixture.view.contains("CAN Send: ✅ Frame sent to 0x321"));
}

void test_send_reports_service_failure() {
    CanControllerFixture fixture;
    fixture.canService.sendResult = false;
    fixture.input.queueLine("AA");

    fixture.controller.handleCommand(TerminalCommand("send", "123"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.sentFrames.size());
    TEST_ASSERT_TRUE(fixture.view.contains("CAN Send: ❌ Failed to send frame to 0x07B"));
}

void test_send_rejects_id_above_standard_11_bit_range() {
    CanControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("send", "0x800"));

    TEST_ASSERT_TRUE(fixture.canService.sentFrames.empty());
    TEST_ASSERT_TRUE(fixture.view.contains("Only 11-bit standard IDs are supported"));
}

void test_send_rejects_id_that_would_overflow_16_bits() {
    CanControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("send", "0x10000"));

    TEST_ASSERT_TRUE(fixture.canService.sentFrames.empty());
    TEST_ASSERT_TRUE(fixture.view.contains("Only 11-bit standard IDs are supported"));
}

void test_send_rejects_payload_larger_than_classic_can_frame() {
    CanControllerFixture fixture;
    fixture.input.queueLine("00 01 02 03 04 05 06 07 08");

    fixture.controller.handleCommand(TerminalCommand("send", "0x123"));

    TEST_ASSERT_TRUE(fixture.canService.sentFrames.empty());
    TEST_ASSERT_TRUE(fixture.view.contains("at most 8 data bytes"));
}

void test_receive_sets_filter_flushes_and_displays_frame() {
    CanControllerFixture fixture;
    fixture.canService.receivedFrames.push_back("ID:123 DLC:2 DATA:AA BB");
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("receive", "0x123"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.setFilterCalls);
    TEST_ASSERT_EQUAL_HEX32(0x123, fixture.canService.lastFilter);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.flushCalls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.resetCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("ID:123 DLC:2 DATA:AA BB"));
    TEST_ASSERT_TRUE(fixture.view.contains("Can Receive: Stopped by user."));
}

void test_receive_rejects_id_above_standard_11_bit_range() {
    CanControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("receive", "2048"));

    TEST_ASSERT_EQUAL_UINT32(0, fixture.canService.setFilterCalls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.canService.flushCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Only 11-bit standard IDs are supported"));
}

void test_receive_rejects_id_that_would_overflow_16_bits() {
    CanControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("receive", "65536"));

    TEST_ASSERT_EQUAL_UINT32(0, fixture.canService.setFilterCalls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.canService.flushCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Only 11-bit standard IDs are supported"));
}

void test_receive_reapplies_filter_after_inactivity_reset() {
    CanControllerFixture fixture;
    fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(3001);
    fixture.utility.queueNowMs(3001);
    fixture.utility.queueNowMs(3001);
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("receive", "0x456"));

    TEST_ASSERT_EQUAL_UINT32(2, fixture.canService.setFilterCalls);
    TEST_ASSERT_EQUAL_HEX32(0x456, fixture.canService.lastFilter);
    TEST_ASSERT_EQUAL_UINT32(2, fixture.canService.resetCalls);
}

void test_sniff_resets_controller_and_displays_received_frame() {
    CanControllerFixture fixture;
    fixture.canService.receivedFrames.push_back("ID:456 DLC:1 DATA:7F");
    fixture.input.queueReadChar('\r');

    fixture.controller.handleCommand(TerminalCommand("sniff"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.resetCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("ID:456 DLC:1 DATA:7F"));
    TEST_ASSERT_TRUE(fixture.view.contains("Can Sniff: Stopped by user."));
}

void test_sniff_resets_controller_after_three_seconds_without_frame() {
    CanControllerFixture fixture;
    fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(3001);
    fixture.utility.queueNowMs(3001);
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("sniff"));

    TEST_ASSERT_EQUAL_UINT32(2, fixture.canService.resetCalls);
}

void test_config_applies_pins_and_closest_supported_bitrate() {
    CanControllerFixture fixture;
    fixture.canService.supportedBitrate = 250;
    fixture.input.queueLine("5");
    fixture.input.queueLine("6");
    fixture.input.queueLine("7");
    fixture.input.queueLine("333");

    fixture.controller.handleCommand(TerminalCommand("config"));

    TEST_ASSERT_EQUAL_UINT32(333, fixture.canService.requestedBitrate);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.configureCalls);
    TEST_ASSERT_EQUAL_UINT8(1, fixture.canService.lastConfiguration.csPin);
    TEST_ASSERT_EQUAL_UINT8(5, fixture.canService.lastConfiguration.sckPin);
    TEST_ASSERT_EQUAL_UINT8(7, fixture.canService.lastConfiguration.misoPin);
    TEST_ASSERT_EQUAL_UINT8(6, fixture.canService.lastConfiguration.mosiPin);
    TEST_ASSERT_EQUAL_UINT32(250, fixture.canService.lastConfiguration.bitrateKbps);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.probeCalls);
    TEST_ASSERT_EQUAL_UINT32(250, GlobalState::getInstance().getCanKbps());
    TEST_ASSERT_TRUE(fixture.view.contains("Using 250 kbps instead"));
    TEST_ASSERT_TRUE(fixture.view.contains("MCP2515 CAN configured"));
}

void test_config_reports_probe_failure() {
    CanControllerFixture fixture;
    fixture.canService.probeResult = false;
    fixture.input.queueLine("");
    fixture.input.queueLine("");
    fixture.input.queueLine("");
    fixture.input.queueLine("");

    fixture.controller.handleCommand(TerminalCommand("config"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.probeCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("MCP2515 CAN configuration failed"));
    TEST_ASSERT_FALSE(fixture.view.contains("MCP2515 CAN configured."));
}

void test_config_rejects_spi_pin_equal_to_fixed_cs_pin() {
    CanControllerFixture fixture;
    fixture.input.queueLine("1");
    fixture.input.queueLine("5");
    fixture.input.queueLine("6");
    fixture.input.queueLine("7");
    fixture.input.queueLine("125");

    fixture.controller.handleCommand(TerminalCommand("config"));

    TEST_ASSERT_EQUAL_UINT8(5, fixture.canService.lastConfiguration.sckPin);
    TEST_ASSERT_TRUE(fixture.view.contains("reserved/protected"));
}

void test_ensure_configured_prompts_once_then_reapplies_configuration() {
    CanControllerFixture fixture;
    fixture.canService.supportedBitrate = 125;
    fixture.input.queueLine("");
    fixture.input.queueLine("");
    fixture.input.queueLine("");
    fixture.input.queueLine("");

    fixture.controller.ensureConfigured();
    fixture.controller.ensureConfigured();

    TEST_ASSERT_EQUAL_UINT32(2, fixture.canService.configureCalls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.probeCalls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.input.waitPressCalls);
}

void test_ensure_configured_retries_after_probe_failure() {
    CanControllerFixture fixture;
    fixture.canService.probeResult = false;
    for (int i = 0; i < 8; ++i) fixture.input.queueLine("");

    fixture.controller.ensureConfigured();
    fixture.controller.ensureConfigured();

    TEST_ASSERT_EQUAL_UINT32(2, fixture.canService.configureCalls);
    TEST_ASSERT_EQUAL_UINT32(2, fixture.canService.probeCalls);
    TEST_ASSERT_EQUAL_UINT32(2, fixture.input.waitPressCalls);
}

void test_unknown_command_displays_can_help() {
    CanControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("unknown"));

    TEST_ASSERT_TRUE(fixture.view.contains("Unknown command. Available CAN commands"));
    TEST_ASSERT_TRUE(fixture.view.contains("CAN (MCP2515)"));
    TEST_ASSERT_TRUE(fixture.view.contains("record [file]"));
    TEST_ASSERT_TRUE(fixture.view.contains("send [id]"));
}

void test_record_writes_gvret_csv_header_and_standard_frame() {
    CanControllerFixture fixture;
    fixture.utility.useMicrosecondClock = true;
    fixture.utility.currentNowUs = 123456;
    fixture.canService.receivedCanFrames.push_back(
        CanFrame{0x5EB, false, 8, {0xE8, 0x45, 0x85, 0x4B, 0x4A, 0x28, 0x36, 0x69}});
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("record", "can_test"));

    TEST_ASSERT_TRUE(fixture.littleFs.exists("/can_test.csv"));
    std::string content;
    TEST_ASSERT_TRUE(fixture.littleFs.readAll("/can_test.csv", content));
    const std::string expected =
        "Time Stamp,ID,Extended,Dir,Bus,LEN,D1,D2,D3,D4,D5,D6,D7,D8\n"
        "123456,000005EB,false,Rx,0,8,E8,45,85,4B,4A,28,36,69,\n";
    TEST_ASSERT_EQUAL_STRING(expected.c_str(), content.c_str());
    TEST_ASSERT_EQUAL_UINT32(1, fixture.canService.resetCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("/can_test.csv"));
    TEST_ASSERT_TRUE(fixture.view.contains("web file manager"));
    TEST_ASSERT_TRUE(fixture.view.contains("File -> Load Logs -> GVRET/CSV"));
}

void test_record_preserves_extended_frame_pads_payload_and_uses_default_filename() {
    CanControllerFixture fixture;
    fixture.utility.currentNowMs = 4200;
    fixture.utility.useMicrosecondClock = true;
    fixture.utility.currentNowUs = 987654;
    fixture.canService.receivedCanFrames.push_back(
        CanFrame{0x18DAF110, true, 3, {0x02, 0x01, 0x0C, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF}});
    fixture.input.queueReadChar('\r');

    fixture.controller.handleCommand(TerminalCommand("record"));

    TEST_ASSERT_TRUE(fixture.littleFs.exists("/can_4200.csv"));
    std::string content;
    TEST_ASSERT_TRUE(fixture.littleFs.readAll("/can_4200.csv", content));
    const std::string expected =
        "Time Stamp,ID,Extended,Dir,Bus,LEN,D1,D2,D3,D4,D5,D6,D7,D8\n"
        "987654,18DAF110,true,Rx,0,3,02,01,0C,00,00,00,00,00,\n";
    TEST_ASSERT_EQUAL_STRING(expected.c_str(), content.c_str());
}

void test_record_timestamps_span_32_bit_microsecond_boundary() {
    CanControllerFixture fixture;
    fixture.utility.queueNowMs(4294967);
    fixture.utility.queueNowMs(4294967);
    fixture.utility.queueNowMs(4294967);
    fixture.utility.queueNowMs(4294968);
    fixture.canService.receivedCanFrames.push_back(CanFrame{1});
    fixture.canService.receivedCanFrames.push_back(CanFrame{2});
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("record", "wrap"));
    std::string content;
    TEST_ASSERT_TRUE(fixture.littleFs.readAll("/wrap.csv", content));
    TEST_ASSERT_TRUE(content.find("\n4294967000,00000001,") != std::string::npos);
    TEST_ASSERT_TRUE(content.find("\n4294968000,00000002,") != std::string::npos);
}

void test_record_skips_remote_requests() {
    CanControllerFixture fixture;
    fixture.canService.receivedCanFrames.push_back(CanFrame{0x123, false, 8, {}, true});
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("record", "remote"));
    std::string content;
    TEST_ASSERT_TRUE(fixture.littleFs.readAll("/remote.csv", content));
    TEST_ASSERT_EQUAL_STRING("Time Stamp,ID,Extended,Dir,Bus,LEN,D1,D2,D3,D4,D5,D6,D7,D8\n",
                             content.c_str());
    TEST_ASSERT_TRUE(fixture.view.contains("Skipped 1 remote request"));
    TEST_ASSERT_TRUE(fixture.view.contains("Saved 0 frame(s)"));
}

void test_record_rejects_unmounted_littlefs() {
    CanControllerFixture fixture;
    fixture.littleFs.mountedFlag = false;
    fixture.littleFs.beginResult = false;

    fixture.controller.handleCommand(TerminalCommand("record", "can_test"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.littleFs.beginCalls);
    TEST_ASSERT_TRUE(fixture.littleFs.files.empty());
    TEST_ASSERT_EQUAL_UINT32(0, fixture.canService.resetCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("LittleFS not mounted"));
}

void test_record_rejects_insufficient_littlefs_space() {
    CanControllerFixture fixture;
    fixture.littleFs.freeBytesValue = 1024;

    fixture.controller.handleCommand(TerminalCommand("record", "can_test"));

    TEST_ASSERT_TRUE(fixture.littleFs.files.empty());
    TEST_ASSERT_EQUAL_UINT32(0, fixture.canService.resetCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Not enough LittleFS space"));
}

void test_record_rejects_invalid_filename() {
    CanControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("record", "../escape.csv"));

    TEST_ASSERT_TRUE(fixture.littleFs.files.empty());
    TEST_ASSERT_EQUAL_UINT32(0, fixture.canService.resetCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Invalid filename"));
}

void test_record_batches_multiple_frames_and_resets_after_inactivity() {
    CanControllerFixture fixture;
    fixture.utility.useMicrosecondClock = true;
    fixture.utility.currentNowUs = 1000;

    for (int i = 0; i < 25; ++i) {
        fixture.utility.queueNowMs(0);
    }
    fixture.utility.queueNowMs(3001);
    fixture.utility.queueNowMs(3001);

    for (uint8_t i = 0; i < 12; ++i) {
        fixture.canService.receivedCanFrames.push_back(
            CanFrame{static_cast<uint32_t>(0x100 + i), false, 2, {i, static_cast<uint8_t>(i + 1), 0, 0, 0, 0, 0, 0}});
        fixture.input.queueReadChar('\0');
    }
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("record", "batch_test.csv"));

    TEST_ASSERT_EQUAL_UINT32(2, fixture.canService.resetCalls);
    TEST_ASSERT_TRUE(fixture.littleFs.exists("/batch_test.csv"));
    std::string content;
    TEST_ASSERT_TRUE(fixture.littleFs.readAll("/batch_test.csv", content));
    TEST_ASSERT_TRUE(content.find("1000,00000100,false,Rx,0,2,00,01,00,00,00,00,00,00,\n") != std::string::npos);
    TEST_ASSERT_TRUE(content.find("1000,0000010B,false,Rx,0,2,0B,0C,00,00,00,00,00,00,\n") != std::string::npos);
    TEST_ASSERT_TRUE(fixture.view.contains("Saved 12 frame(s)"));
}

void test_record_stops_when_littlefs_space_budget_reached() {
    CanControllerFixture fixture;
    fixture.littleFs.freeBytesValue = 4096;
    fixture.utility.useMicrosecondClock = true;
    fixture.utility.currentNowUs = 50000;

    for (int i = 0; i < 50; ++i) {
        fixture.canService.receivedCanFrames.push_back(
            CanFrame{0x200, false, 8, {0xAA, 0xBB, 0xCC, 0xDD, 0x11, 0x22, 0x33, 0x44}});
        fixture.input.queueReadChar('\0');
    }

    fixture.controller.handleCommand(TerminalCommand("record", "bounded"));

    TEST_ASSERT_TRUE(fixture.littleFs.exists("/bounded.csv"));
    const size_t fileSize = fixture.littleFs.getFileSize("/bounded.csv");
    TEST_ASSERT_TRUE(fileSize > 58);
    TEST_ASSERT_TRUE(fileSize <= 2048);
    TEST_ASSERT_TRUE(fixture.view.contains("space limit reached"));
}

}  // namespace can_controller_tests

void runCanControllerTests() {
    using namespace can_controller_tests;
    RUN_TEST(test_status_displays_service_status);
    RUN_TEST(test_send_parses_standard_id_and_payload);
    RUN_TEST(test_send_reports_service_failure);
    RUN_TEST(test_send_rejects_id_above_standard_11_bit_range);
    RUN_TEST(test_send_rejects_id_that_would_overflow_16_bits);
    RUN_TEST(test_send_rejects_payload_larger_than_classic_can_frame);
    RUN_TEST(test_receive_sets_filter_flushes_and_displays_frame);
    RUN_TEST(test_receive_rejects_id_above_standard_11_bit_range);
    RUN_TEST(test_receive_rejects_id_that_would_overflow_16_bits);
    RUN_TEST(test_receive_reapplies_filter_after_inactivity_reset);
    RUN_TEST(test_sniff_resets_controller_and_displays_received_frame);
    RUN_TEST(test_sniff_resets_controller_after_three_seconds_without_frame);
    RUN_TEST(test_config_applies_pins_and_closest_supported_bitrate);
    RUN_TEST(test_config_reports_probe_failure);
    RUN_TEST(test_config_rejects_spi_pin_equal_to_fixed_cs_pin);
    RUN_TEST(test_ensure_configured_prompts_once_then_reapplies_configuration);
    RUN_TEST(test_ensure_configured_retries_after_probe_failure);
    RUN_TEST(test_unknown_command_displays_can_help);
    RUN_TEST(test_record_writes_gvret_csv_header_and_standard_frame);
    RUN_TEST(test_record_preserves_extended_frame_pads_payload_and_uses_default_filename);
    RUN_TEST(test_record_timestamps_span_32_bit_microsecond_boundary);
    RUN_TEST(test_record_skips_remote_requests);
    RUN_TEST(test_record_rejects_unmounted_littlefs);
    RUN_TEST(test_record_rejects_insufficient_littlefs_space);
    RUN_TEST(test_record_rejects_invalid_filename);
    RUN_TEST(test_record_batches_multiple_frames_and_resets_after_inactivity);
    RUN_TEST(test_record_stops_when_littlefs_space_budget_reached);
}
