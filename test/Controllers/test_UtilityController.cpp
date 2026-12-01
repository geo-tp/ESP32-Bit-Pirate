#include <unity.h>

#include "Controllers/UtilityController.h"
#include "../Inputs/FakeInput.h"
#include "../Services/FakeI2sService.h"
#include "../Services/FakePinService.h"
#include "../Services/FakeUtilityService.h"
#include "../Shells/FakeShell.h"
#include "../Views/FakeDeviceView.h"
#include "../Views/FakeTerminalView.h"

namespace utility_controller_tests {

struct UtilityControllerFixture {
    FakeTerminalView view;
    FakeDeviceView device;
    FakeInput input;
    FakeUtilityService utility;
    FakePinService pinService;
    FakeI2sService i2sService;
    ArgTransformer argTransformer;
    TerminalCommandTransformer commandTransformer;
    UserInputManager userInput{view, input, argTransformer};
    PinAnalyzer pinAnalyzer{pinService, utility};
    AliasManager aliasManager;
    FakeShell sysInfoShell;
    FakeShell guideShell;
    FakeShell profileShell;
    HelpShell helpShell{view, input, userInput};
    UtilityController controller{
        view,
        device,
        input,
        utility,
        pinService,
        i2sService,
        userInput,
        pinAnalyzer,
        aliasManager,
        argTransformer,
        commandTransformer,
        sysInfoShell,
        guideShell,
        helpShell,
        profileShell
    };

    UtilityControllerFixture() {
        auto& state = GlobalState::getInstance();
        state.setCurrentMode(ModeEnum::HIZ);
        state.setTerminalMode(TerminalTypeEnum::Standalone);
        state.setI2cSdaPin(4);
        state.setI2cSclPin(5);
        state.setSpiMISOPin(6);
        state.setOneWirePin(7);
        state.setUartRxPin(8);
        state.setHdUartPin(9);
        state.setTwoWireIoPin(10);
        state.setJtagScanPins({11, 12, 13, 14});
        state.setI2sBclkPin(41);
        state.setI2sLrckPin(43);
        state.setI2sDataPin(42);
        state.setI2sSampleRate(44100);
        state.setI2sBitsPerSample(16);
        state.setI2sPercentLevel(50);
    }
};

void test_system_guide_and_profile_delegate_to_interfaces() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("system"));
    fixture.controller.handleCommand(TerminalCommand("guide"));
    fixture.controller.handleCommand(TerminalCommand("profile"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.sysInfoShell.runCalls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.guideShell.runCalls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.profileShell.runCalls);
}

void test_mode_command_accepts_known_mode_and_rejects_unknown_mode() {
    UtilityControllerFixture fixture;

    const ModeEnum i2c = fixture.controller.handleModeChangeCommand(TerminalCommand("mode", "i2c"));
    const ModeEnum unknown = fixture.controller.handleModeChangeCommand(TerminalCommand("mode", "wat"));
    const ModeEnum invalidRoot = fixture.controller.handleModeChangeCommand(TerminalCommand("wat", "i2c"));

    TEST_ASSERT_EQUAL(ModeEnum::I2C, i2c);
    TEST_ASSERT_EQUAL(ModeEnum::None, unknown);
    TEST_ASSERT_EQUAL(ModeEnum::None, invalidRoot);
    TEST_ASSERT_TRUE(fixture.view.contains("Mode changed to I2C"));
    TEST_ASSERT_TRUE(fixture.view.contains("Unknown mode"));
    TEST_ASSERT_TRUE(fixture.view.contains("Invalid command"));
}

void test_mode_select_uses_user_choice() {
    UtilityControllerFixture fixture;
    fixture.input.queueLine("1");

    const ModeEnum selected = fixture.controller.handleModeChangeCommand(TerminalCommand("mode"));

    TEST_ASSERT_EQUAL(ModeEnum::HIZ, selected);
    TEST_ASSERT_TRUE(fixture.view.contains("Mode changed to HIZ"));
}

void test_mode_select_reports_empty_input_as_invalid_input() {
    UtilityControllerFixture fixture;
    fixture.input.queueLine("");

    const ModeEnum selected = fixture.controller.handleModeChangeCommand(TerminalCommand("mode"));

    TEST_ASSERT_EQUAL(ModeEnum::None, selected);
    TEST_ASSERT_TRUE(fixture.view.contains("Invalid input."));
}

void test_pullup_commands_apply_to_current_mode_pins() {
    UtilityControllerFixture fixture;
    GlobalState::getInstance().setCurrentMode(ModeEnum::I2C);
    fixture.pinService.inputModes[4] = false; // SDA remains peripheral-owned.
    fixture.controller.handleCommand(TerminalCommand("P"));
    TEST_ASSERT_EQUAL(IPinService::PULL_UP, fixture.pinService.pulls[4]);
    TEST_ASSERT_EQUAL(IPinService::PULL_UP, fixture.pinService.pulls[5]);
    fixture.controller.handleCommand(TerminalCommand("p"));
    TEST_ASSERT_EQUAL(IPinService::NOPULL, fixture.pinService.pulls[4]);
    TEST_ASSERT_EQUAL(IPinService::NOPULL, fixture.pinService.pulls[5]);
    TEST_ASSERT_EQUAL_UINT32(4, fixture.pinService.pullModeCalls.size());
    TEST_ASSERT_TRUE(fixture.pinService.inputCalls.empty());
    TEST_ASSERT_TRUE(fixture.pinService.inputPullupCalls.empty());
    TEST_ASSERT_FALSE(fixture.pinService.inputModes[4]);
    TEST_ASSERT_TRUE(fixture.view.contains("Pull-ups enabled on SDA, SCL"));
    TEST_ASSERT_TRUE(fixture.view.contains("Pull-ups disabled on SDA, SCL"));
}

void test_hex_command_formats_decimal_hex_binary_and_ascii() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("hex", "65"));

    TEST_ASSERT_TRUE(fixture.view.contains("Dec   : 65"));
    TEST_ASSERT_TRUE(fixture.view.contains("Hex   : 0x41"));
    TEST_ASSERT_TRUE(fixture.view.contains("ASCII : A"));
}

void test_hex_rejects_invalid_number() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("hex", "12abc"));

    TEST_ASSERT_TRUE(fixture.view.contains("Usage: hex <number>"));
}

void test_delay_variants_sleep_expected_microseconds() {
    UtilityControllerFixture seconds;
    seconds.controller.handleCommand(TerminalCommand("delay", "0"));

    UtilityControllerFixture milliseconds;
    milliseconds.controller.handleCommand(TerminalCommand("delayms", "1"));

    UtilityControllerFixture microseconds;
    microseconds.controller.handleCommand(TerminalCommand("delayus", "10"));

    TEST_ASSERT_EQUAL_UINT32(0, seconds.utility.sleepUsCalls);
    TEST_ASSERT_EQUAL_UINT32(1, milliseconds.utility.sleepUsCalls);
    TEST_ASSERT_EQUAL_UINT32(1000, milliseconds.utility.lastSleepUs);
    TEST_ASSERT_EQUAL_UINT32(1, microseconds.utility.sleepUsCalls);
    TEST_ASSERT_EQUAL_UINT32(10, microseconds.utility.lastSleepUs);
}

void test_delay_reports_usage_for_invalid_value() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("delay", "wat"));

    TEST_ASSERT_TRUE(fixture.view.contains("Usage: delay <seconds>"));
}

void test_long_delay_can_be_cancelled_before_sleeping() {
    UtilityControllerFixture fixture;
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("delayms", "25"));

    TEST_ASSERT_EQUAL_UINT32(0, fixture.utility.sleepUsCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Delaying for 25 ms"));
}

void test_alias_creates_shortcut_and_rejects_builtin_names() {
    UtilityControllerFixture created;
    created.input.queueLine("i2c scan");
    created.input.queueLine("scanbus");
    created.controller.handleCommand(TerminalCommand("alias"));

    UtilityControllerFixture builtin;
    builtin.input.queueLine("i2c scan");
    builtin.input.queueLine("help");
    builtin.controller.handleCommand(TerminalCommand("alias"));

    TEST_ASSERT_EQUAL_STRING("i2c scan", created.aliasManager.expand("scanbus").c_str());
    TEST_ASSERT_TRUE(created.view.contains("Alias: Set"));
    TEST_ASSERT_FALSE(builtin.aliasManager.has("help"));
    TEST_ASSERT_TRUE(builtin.view.contains("built-in command"));
}

void test_logic_and_analogic_validate_arguments_before_sampling() {
    UtilityControllerFixture logic;
    logic.controller.handleCommand(TerminalCommand("logic"));

    UtilityControllerFixture analogic;
    analogic.controller.handleCommand(TerminalCommand("analogic", "20"));

    TEST_ASSERT_TRUE(logic.view.contains("Usage: logic <gpio>"));
    TEST_ASSERT_TRUE(analogic.view.contains("not an analog one"));
}

void test_logic_analyzer_draws_trace_then_stops() {
    UtilityControllerFixture fixture;
    fixture.pinService.defaultRead = true;
    fixture.input.queueReadChar('\n');
    fixture.utility.queueNowMs(0);
    for (int i = 0; i < 321; ++i) {
        fixture.utility.queueNowMs(0);
    }
    fixture.utility.queueNowMs(11);
    fixture.utility.queueNowMs(11);

    fixture.controller.handleCommand(TerminalCommand("logic", "16"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.pinService.inputCalls.size());
    TEST_ASSERT_EQUAL_UINT8(16, fixture.pinService.inputCalls[0]);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.device.logicTraceCalls.size());
    TEST_ASSERT_EQUAL_UINT32(320, fixture.device.logicTraceCalls[0].samples.size());
    TEST_ASSERT_EQUAL_UINT8(16, fixture.device.logicTraceCalls[0].pin);
    TEST_ASSERT_TRUE(fixture.view.contains("Logic Analyzer: Stopped by user."));
}

void test_analogic_draws_trace_then_stops() {
    UtilityControllerFixture fixture;
    fixture.pinService.analogValue = 2048;
    fixture.input.queueReadChar('\n');
    fixture.utility.queueNowMs(0);
    for (int i = 0; i < 321; ++i) {
        fixture.utility.queueNowMs(0);
    }
    fixture.utility.queueNowMs(11);
    fixture.utility.queueNowMs(11);

    fixture.controller.handleCommand(TerminalCommand("analogic", "15"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.pinService.inputCalls.size());
    TEST_ASSERT_EQUAL_UINT8(15, fixture.pinService.inputCalls[0]);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.device.analogicTraceCalls.size());
    TEST_ASSERT_EQUAL_UINT32(320, fixture.device.analogicTraceCalls[0].samples.size());
    TEST_ASSERT_EQUAL_UINT8(15, fixture.device.analogicTraceCalls[0].pin);
    TEST_ASSERT_EQUAL_UINT8(128, fixture.device.analogicTraceCalls[0].samples[0]);
    TEST_ASSERT_TRUE(fixture.view.contains("Analogic: Stopped by user."));
}

void test_wizard_samples_once_and_stops_on_enter() {
    UtilityControllerFixture fixture;
    fixture.input.queueReadChar(KEY_NONE);
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("wizard", "16"));

    TEST_ASSERT_FALSE(fixture.pinService.readCalls.empty());
    TEST_ASSERT_TRUE(fixture.view.contains("Wizard: Please wait, analyzing GPIO 16"));
    TEST_ASSERT_TRUE(fixture.view.contains("Wizard: Stopped by user."));
}

void test_listen_configures_audio_and_stops_on_enter() {
    UtilityControllerFixture fixture;
    fixture.pinService.pulls[3] = IPinService::PULL_UP;

    fixture.controller.handleCommand(TerminalCommand("listen", "3"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.pinService.inputPullupCalls.size());
    TEST_ASSERT_EQUAL_UINT8(3, fixture.pinService.inputPullupCalls[0]);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.i2sService.outputConfigureCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Listen: Activity to Audio @ GPIO 3"));
    TEST_ASSERT_TRUE(fixture.view.contains("Listen: Stopped by user"));
}

void test_listen_rejects_i2s_owned_pin() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("listen", "41"));

    TEST_ASSERT_EQUAL_UINT32(0, fixture.i2sService.outputConfigureCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("used by I2S"));
}

void test_unknown_command_displays_current_mode_help() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("wat"));

    TEST_ASSERT_TRUE(fixture.view.contains("General"));
    TEST_ASSERT_TRUE(fixture.view.contains("help                 - Show this help"));
}

void test_wizreport_runs_bounded_window_and_prints_report() {
    UtilityControllerFixture fixture;
    // PinAnalyzer::begin consumes one nowMs(); startMs consumes one; the loop
    // check consumes one per round. Queue: begin=0, startMs=0, check1=0 (in window),
    // check2=5 (== durationMs, out of window) -> exactly one 256-sample round.
    fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(5);

    fixture.controller.handleCommand(TerminalCommand("wizreport", "4", "5"));

    TEST_ASSERT_TRUE(fixture.view.contains("Wizreport: Analyzing GPIO 4"));
    TEST_ASSERT_TRUE(fixture.view.contains("[Wizard report on GPIO 4]"));
    TEST_ASSERT_TRUE(fixture.view.contains("Report: edges/sec="));
}

void test_wizreport_reports_usage_for_invalid_pin() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("wizreport", "wat"));

    TEST_ASSERT_TRUE(fixture.view.contains("Usage: wizreport <gpio> [duration_ms]"));
    TEST_ASSERT_FALSE(fixture.view.contains("[Wizard report on GPIO"));
}

void test_logiccap_prints_hex_of_captured_levels() {
    UtilityControllerFixture fixture;
    // 8 samples: 1,0,1,1 then 1,1,0,0 => nibbles 0xB, 0xC => "BC"
    const bool levels[8] = {true, false, true, true, true, true, false, false};
    for (const bool v : levels) fixture.pinService.readValues.push_back(v);

    fixture.controller.handleCommand(TerminalCommand("logiccap", "4", "8"));

    TEST_ASSERT_TRUE(fixture.view.contains("LogicCap: 8 samples: BC"));
    TEST_ASSERT_EQUAL_UINT32(8, fixture.pinService.readCalls.size());
}

void test_logiccap_reports_usage_for_invalid_pin() {
    UtilityControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("logiccap", "wat"));

    TEST_ASSERT_TRUE(fixture.view.contains("Usage: logiccap <gpio> [samples] [delay_us]"));
    TEST_ASSERT_FALSE(fixture.view.contains("LogicCap:"));
}


void test_bounded_captures_reject_invalid_numbers_before_touching_gpio() {
    for (const char* pin : {"-1", "256", "260", "4294967296", "1.5", "22", "25", "49"}) {
        UtilityControllerFixture fixture;
        fixture.controller.handleCommand(TerminalCommand("logiccap", pin, "8"));
        fixture.controller.handleCommand(TerminalCommand("wizreport", pin, "5"));
        TEST_ASSERT_TRUE(fixture.pinService.readCalls.empty());
        TEST_ASSERT_TRUE(fixture.pinService.inputCalls.empty());
    }
    for (const char* args : {"0", "-1", "65536", "4294967296", "NaN", "1.2", "8001"}) {
        UtilityControllerFixture fixture;
        fixture.controller.handleCommand(TerminalCommand("logiccap", "4", args));
        fixture.controller.handleCommand(TerminalCommand("wizreport", "4", args));
        TEST_ASSERT_TRUE(fixture.pinService.readCalls.empty());
    }
    for (const char* args : {"1 10001", "1 -1", "1 junk", "1 100 extra", "1024 10000"}) {
        UtilityControllerFixture fixture;
        fixture.controller.handleCommand(TerminalCommand("logiccap", "4", args));
        TEST_ASSERT_TRUE(fixture.pinService.readCalls.empty());
    }
}

void test_logiccap_keeps_partial_nibbles_and_input_pulls() {
    const char* expected[] = {"8", "C", "E", "F", "F8", "FC", "FE"};
    for (unsigned count = 1; count <= 7; ++count) {
        UtilityControllerFixture fixture;
        auto& state = GlobalState::getInstance();
        state.setCurrentMode(ModeEnum::UART);
        state.setUartRxPin(4);
        fixture.pinService.defaultRead = true;
        fixture.pinService.pulls[4] = IPinService::PULL_DOWN;
        fixture.pinService.inputEnabled[4] = false;
        fixture.controller.handleCommand(TerminalCommand("logiccap", "4", std::to_string(count) + " 0"));
        TEST_ASSERT_TRUE(fixture.view.contains("samples: " + std::string(expected[count - 1])));
        TEST_ASSERT_EQUAL_UINT32(count, fixture.pinService.readCalls.size());
        TEST_ASSERT_TRUE(fixture.pinService.inputCalls.empty());
        TEST_ASSERT_EQUAL(IPinService::PULL_DOWN, fixture.pinService.pulls[4]);
        TEST_ASSERT_FALSE(fixture.pinService.inputEnabled[4]);
        TEST_ASSERT_TRUE(fixture.view.contains("software polling"));
    }
}

void test_bounded_captures_reject_outputs() {
    UtilityControllerFixture fixture;
    fixture.pinService.inputModes[4] = false;
    fixture.controller.handleCommand(TerminalCommand("logiccap", "4", "1"));
    fixture.controller.handleCommand(TerminalCommand("wizreport", "4", "1"));
    TEST_ASSERT_TRUE(fixture.pinService.readCalls.empty());
    TEST_ASSERT_TRUE(fixture.view.contains("GPIO is not an input."));
}

void test_wizreport_leaves_pull_configuration_untouched() {
    UtilityControllerFixture fixture;
    auto& state = GlobalState::getInstance();
    state.setCurrentMode(ModeEnum::UART);
    state.setUartRxPin(4);
    fixture.pinService.pulls[4] = IPinService::PULL_UP;
    fixture.pinService.inputEnabled[4] = false;
    fixture.utility.queueNowMs(0); fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(0); fixture.utility.queueNowMs(1);
    fixture.controller.handleCommand(TerminalCommand("wizreport", "4", "1"));
    TEST_ASSERT_TRUE(fixture.pinService.inputCalls.empty());
    TEST_ASSERT_TRUE(fixture.pinService.inputPullupCalls.empty());
    TEST_ASSERT_EQUAL(IPinService::PULL_UP, fixture.pinService.pulls[4]);
    TEST_ASSERT_FALSE(fixture.pinService.inputEnabled[4]);
    TEST_ASSERT_TRUE(fixture.view.contains("[Wizard report on GPIO 4]"));
}


void test_logiccap_yields_for_long_delays_and_reports_elapsed_time() {
    UtilityControllerFixture fixture;
    fixture.utility.advanceTimeOnSleep = true;
    fixture.utility.useMicrosecondClock = true;
    fixture.controller.handleCommand(TerminalCommand("logiccap", "4", "3 10000"));
    TEST_ASSERT_EQUAL_UINT32(2, fixture.utility.sleepMsCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("elapsed_us=20000"));
}

}  // namespace utility_controller_tests

void runUtilityControllerTests() {
    using namespace utility_controller_tests;
    RUN_TEST(test_logiccap_yields_for_long_delays_and_reports_elapsed_time);
    RUN_TEST(test_bounded_captures_reject_invalid_numbers_before_touching_gpio);
    RUN_TEST(test_logiccap_keeps_partial_nibbles_and_input_pulls);
    RUN_TEST(test_bounded_captures_reject_outputs);
    RUN_TEST(test_wizreport_leaves_pull_configuration_untouched);

    RUN_TEST(test_system_guide_and_profile_delegate_to_interfaces);
    RUN_TEST(test_mode_command_accepts_known_mode_and_rejects_unknown_mode);
    RUN_TEST(test_mode_select_uses_user_choice);
    RUN_TEST(test_mode_select_reports_empty_input_as_invalid_input);
    RUN_TEST(test_pullup_commands_apply_to_current_mode_pins);
    RUN_TEST(test_hex_command_formats_decimal_hex_binary_and_ascii);
    RUN_TEST(test_hex_rejects_invalid_number);
    RUN_TEST(test_delay_variants_sleep_expected_microseconds);
    RUN_TEST(test_delay_reports_usage_for_invalid_value);
    RUN_TEST(test_long_delay_can_be_cancelled_before_sleeping);
    RUN_TEST(test_alias_creates_shortcut_and_rejects_builtin_names);
    RUN_TEST(test_logic_and_analogic_validate_arguments_before_sampling);
    RUN_TEST(test_logic_analyzer_draws_trace_then_stops);
    RUN_TEST(test_analogic_draws_trace_then_stops);
    RUN_TEST(test_wizard_samples_once_and_stops_on_enter);
    RUN_TEST(test_listen_configures_audio_and_stops_on_enter);
    RUN_TEST(test_listen_rejects_i2s_owned_pin);
    RUN_TEST(test_wizreport_runs_bounded_window_and_prints_report);
    RUN_TEST(test_wizreport_reports_usage_for_invalid_pin);
    RUN_TEST(test_logiccap_prints_hex_of_captured_levels);
    RUN_TEST(test_logiccap_reports_usage_for_invalid_pin);
    RUN_TEST(test_unknown_command_displays_current_mode_help);
}
