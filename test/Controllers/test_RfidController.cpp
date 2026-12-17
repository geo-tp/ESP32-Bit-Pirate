#include <unity.h>
#include <sstream>

#include "Controllers/RfidController.h"
#include "../Inputs/FakeInput.h"
#include "../Services/FakeRfidService.h"
#include "../Services/FakeUtilityService.h"
#include "../Views/FakeTerminalView.h"

namespace rfid_controller_tests {

struct RfidControllerFixture {
    FakeTerminalView view;
    FakeInput input;
    FakeUtilityService utility;
    FakeRfidService rfidService;
    ArgTransformer transformer;
    UserInputManager userInput{view, input, transformer};
    HelpShell helpShell{view, input, userInput};
    RfidController controller{
        view,
        input,
        utility,
        rfidService,
        userInput,
        transformer,
        helpShell
    };

    RfidControllerFixture() {
        auto& state = GlobalState::getInstance();
        state.setCurrentMode(ModeEnum::RFID);
        state.setRfidSdaPin(1);
        state.setRfidSclPin(2);
    }

    void queueValidUidWriteInputs() {
        input.queueLine("");
        input.queueLine("01020304");
        input.queueLine("08");
        input.queueLine("0004");
    }

    void setCompleteRead(int count, const std::string& sak = "08") {
        rfidService.readResult = RfidResult::Success;
        rfidService.sakValue = sak;
        rfidService.totalPageCount = rfidService.dataPageCount = count;
        const bool felica = rfidService.piccTypeValue == "FeliCa";
        const std::string row = sak == "00" ? "41 42 43 00" :
            "41 42 43 00 01 02 03 04 05 06 07 08 09 0A 0B FF";
        rfidService.readDumpValue.clear();
        for (int i = 0; i < count; ++i) {
            rfidService.readDumpValue += (felica ? "Block " : "Page ") + std::to_string(i) + ": " + row + "\n";
        }
    }

    void scanOnce(const char* type = "", const char* option = "") {
        input.queueLine(type);
        input.queueReadChar('\0');
        input.queueReadChar('\n');
        utility.queueNowMs(300);
        controller.handleCommand(TerminalCommand("scan", option));
    }

    void checkCompactResultWidth() {
        // The 37-column format applies to the result and dump, after the menus.
        const auto first = view.output.find(" UID: ");
        TEST_ASSERT_NOT_EQUAL(std::string::npos, first);
        std::istringstream lines(view.output.substr(first));
        std::string line;
        while (std::getline(lines, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            TEST_ASSERT_TRUE_MESSAGE(line.size() <= 37, line.c_str());
        }
    }
};

void test_rfid_config_initializes_service_with_selected_pins() {
    RfidControllerFixture fixture;
    fixture.input.queueLine("5");
    fixture.input.queueLine("6");

    fixture.controller.handleCommand(TerminalCommand("config"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.configureCalls);
    TEST_ASSERT_EQUAL_UINT8(5, fixture.rfidService.lastConfiguration.sda);
    TEST_ASSERT_EQUAL_UINT8(6, fixture.rfidService.lastConfiguration.scl);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.beginCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("module detected and initialized"));
}

void test_rfid_config_reports_initialization_failure() {
    RfidControllerFixture fixture;
    fixture.rfidService.beginResult = false;
    fixture.input.queueLine("");
    fixture.input.queueLine("");

    fixture.controller.handleCommand(TerminalCommand("config"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.beginCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("failed to initialize"));
}

void test_rfid_ensure_configured_retries_after_failure() {
    RfidControllerFixture fixture;
    fixture.rfidService.beginResult = false;
    for (int i = 0; i < 4; ++i) fixture.input.queueLine("");

    fixture.controller.ensureConfigured();
    fixture.controller.ensureConfigured();

    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.configureCalls);
    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.beginCalls);
}

void test_rfid_ensure_configured_reapplies_after_success_without_prompting() {
    RfidControllerFixture fixture;
    fixture.input.queueLine("");
    fixture.input.queueLine("");

    fixture.controller.ensureConfigured();
    fixture.controller.ensureConfigured();

    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.configureCalls);
    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.beginCalls);
    TEST_ASSERT_TRUE(fixture.input.blockingChars.empty());
}

void test_rfid_read_stops_without_polling_when_enter_is_pressed() {
    RfidControllerFixture fixture;
    fixture.input.queueLine("1");
    fixture.input.queueLine("1");
    fixture.input.queueReadChar('\n');

    fixture.controller.handleCommand(TerminalCommand("read"));

    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("RFID: Stopped by user."));
}

void test_rfid_scan_and_read_detect_tags_in_the_same_session() {
    RfidControllerFixture fixture;
    fixture.input.queueLine("2");
    fixture.input.queueLine("1");
    fixture.controller.ensureConfigured();
    fixture.setCompleteRead(64);

    for (const char* command : {"scan", "read"}) {
        fixture.view.output.clear();
        if (std::string(command) == "read") fixture.input.queueLine("1");
        fixture.input.queueLine("");
        fixture.input.queueReadChar('\0');
        fixture.input.queueReadChar('\n');
        fixture.utility.queueNowMs(300);
        fixture.controller.handleCommand(TerminalCommand(command));
        TEST_ASSERT_TRUE(fixture.view.contains("04 A2 1B 00"));
        TEST_ASSERT_TRUE(fixture.view.contains("64/64 blocks read."));
        TEST_ASSERT_TRUE(fixture.view.contains("[DUMP] 64 blocks x 16 bytes"));
        TEST_ASSERT_TRUE(fixture.view.contains("Sector 0\r\n000: 41424300"));
        TEST_ASSERT_TRUE(fixture.view.contains("Sector 15\r\n060: "));
        TEST_ASSERT_TRUE(fixture.view.contains("063: "));
        fixture.checkCompactResultWidth();
        TEST_ASSERT_TRUE(fixture.view.contains("Press [ENTER] to stop"));
        TEST_ASSERT_FALSE(fixture.rfidService.lastReadKey.useKeyB);
        for (auto value : fixture.rfidService.lastReadKey.bytes) TEST_ASSERT_EQUAL_HEX8(0xff, value);
        TEST_ASSERT_FALSE(fixture.view.contains("Unknown command"));
    }

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.configureCalls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.beginCalls);
    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.readCalls);
}

void test_rfid_failed_config_requires_explicit_retry_before_scanning() {
    RfidControllerFixture fixture;
    fixture.rfidService.beginResult = false;
    fixture.controller.ensureConfigured();
    fixture.controller.handleCommand(TerminalCommand("scan"));
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.beginCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("not initialized"));
    TEST_ASSERT_FALSE(fixture.view.contains("Waiting for tag"));

    fixture.rfidService.beginResult = true;
    fixture.controller.handleCommand(TerminalCommand("config"));
    fixture.input.queueLine("");
    fixture.controller.handleCommand(TerminalCommand("read"));
    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.beginCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Waiting for tag"));
}

void test_rfid_read_displays_detected_tag_and_selected_mode() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.piccTypeValue = "FeliCa";
    fixture.input.queueLine("1");
    fixture.input.queueLine("2");
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\n');
    fixture.utility.queueNowMs(300);

    fixture.controller.handleCommand(TerminalCommand("read"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
    TEST_ASSERT_EQUAL_INT(1, fixture.rfidService.lastReadMode);
    TEST_ASSERT_TRUE(fixture.view.contains("04 A2 1B 00"));
    TEST_ASSERT_TRUE(fixture.view.contains("FeliCa"));
}

void test_rfid_write_uid_rejects_unsupported_uid_length() {
    RfidControllerFixture fixture;
    fixture.input.queueLine("");
    fixture.input.queueLine("010203");

    fixture.controller.handleCommand(TerminalCommand("write"));

    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.cloneCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Invalid UID length"));
}

void test_rfid_write_uid_sets_fields_parses_and_clones_without_sak_check() {
    RfidControllerFixture fixture;
    fixture.rfidService.cloneResult = RfidResult::Success;
    fixture.queueValidUidWriteInputs();
    fixture.input.queueReadChar('\0');

    fixture.controller.handleCommand(TerminalCommand("write"));

    TEST_ASSERT_EQUAL_STRING("01020304", fixture.rfidService.uidSet.c_str());
    TEST_ASSERT_EQUAL_STRING("08", fixture.rfidService.sakSet.c_str());
    TEST_ASSERT_EQUAL_STRING("00 04", fixture.rfidService.atqaSet.c_str());
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.parseDataCalls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.cloneCalls);
    TEST_ASSERT_FALSE(fixture.rfidService.lastCloneChecksSak);
    TEST_ASSERT_TRUE(fixture.view.contains("RFID Write UID: Done"));
}

void test_rfid_write_uid_reports_service_error() {
    RfidControllerFixture fixture;
    fixture.rfidService.cloneResult = RfidResult::AuthenticationError;
    fixture.rfidService.failureMessage = "Authentication failed";
    fixture.queueValidUidWriteInputs();
    fixture.input.queueReadChar('\0');

    fixture.controller.handleCommand(TerminalCommand("write"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.cloneCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Authentication failed"));
    TEST_ASSERT_TRUE(fixture.view.contains("RFID Write UID: Stopped by user."));
    TEST_ASSERT_FALSE(fixture.view.contains("RFID Write UID: Done"));
}

void test_rfid_write_retries_the_same_classic_block() {
    RfidControllerFixture fixture;
    fixture.rfidService.writeResponses = {RfidResult::AuthenticationError, RfidResult::Failure};
    fixture.rfidService.writeResult = RfidResult::Success;
    fixture.input.queueLine("2");
    fixture.input.queueLine("");
    fixture.input.queueLine("");
    fixture.input.queueLine("");
    fixture.input.queueLine("5");
    fixture.input.queueLine("000102030405060708090A0B0C0D0E0F");
    fixture.utility.advanceTimeOnSleep = true;
    for (int i = 0; i < 650; ++i) fixture.input.queueReadChar('\0');

    fixture.controller.handleCommand(TerminalCommand("write"));

    const auto& polls = fixture.rfidService.writePolls;
    TEST_ASSERT_EQUAL_UINT32(3, polls.size());
    TEST_ASSERT_TRUE(polls.back().uncertainWrite);
    for (const auto& poll : polls) {
        TEST_ASSERT_EQUAL_UINT32(5, poll.block);
        for (unsigned i = 0; i < 16; ++i) TEST_ASSERT_EQUAL_UINT8(i, poll.data[i]);
    }
    TEST_ASSERT_EQUAL_UINT32(600, fixture.utility.currentNowMs);
    TEST_ASSERT_TRUE(fixture.view.contains("Retrying... Press [ENTER] to stop"));
    TEST_ASSERT_EQUAL(fixture.view.output.find("Retrying"), fixture.view.output.rfind("Retrying"));
    TEST_ASSERT_TRUE(fixture.view.contains("RFID Write: Done"));
}

void test_rfid_write_enter_cancels_pending_verification() {
    RfidControllerFixture fixture;
    fixture.rfidService.writeResult = RfidResult::Failure;
    for (const auto* line : {"2", "", "", "", "5", "000102030405060708090A0B0C0D0E0F"})
        fixture.input.queueLine(line);
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\n');
    fixture.controller.handleCommand(TerminalCommand("write"));
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.writePolls.size());
    TEST_ASSERT_TRUE(fixture.view.contains("Last write not verified."));
    TEST_ASSERT_TRUE(fixture.view.contains("Stopped by user"));
    TEST_ASSERT_FALSE(fixture.view.contains("RFID Write: Done"));
}

void test_rfid_write_ntag_page_builds_four_byte_dump() {
    RfidControllerFixture fixture;
    fixture.rfidService.writeResult = RfidResult::Success;
    fixture.input.queueLine("2");
    fixture.input.queueLine("");
    fixture.input.queueLine("2");
    fixture.input.queueLine("5");
    fixture.input.queueLine("DEADBEEF");
    fixture.input.queueReadChar('\0');

    fixture.controller.handleCommand(TerminalCommand("write"));

    TEST_ASSERT_EQUAL_STRING("Page 5: DE AD BE EF\n", fixture.rfidService.loadedDump.c_str());
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.writeCalls);
}

void test_rfid_erase_can_be_aborted_before_service_call() {
    RfidControllerFixture fixture;
    fixture.input.queueLine("1");
    fixture.input.queueLine("1");
    fixture.input.queueLine("n");
    fixture.input.queueReadChar('\0');
    fixture.controller.handleCommand(TerminalCommand("erase"));

    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.eraseCalls);
    TEST_ASSERT_TRUE(fixture.rfidService.erasePolls.empty());
    TEST_ASSERT_TRUE(fixture.view.contains("Aborted"));
}

void test_rfid_erase_reports_success() {
    RfidControllerFixture fixture;
    fixture.rfidService.eraseResult = RfidResult::Success;
    for (const char* choice : {"1", "1", "y"}) fixture.input.queueLine(choice);
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\0');
    fixture.controller.handleCommand(TerminalCommand("erase"));

    const auto& polls = fixture.rfidService.erasePolls;
    TEST_ASSERT_EQUAL_UINT32(2, polls.size());
    TEST_ASSERT_FALSE(polls.front().authorized);
    TEST_ASSERT_TRUE(polls.back().authorized);
    TEST_ASSERT_EQUAL_STRING(fixture.rfidService.uidValue.c_str(), polls.back().uid.c_str());
    TEST_ASSERT_TRUE(fixture.view.contains("47/47 data blocks erased."));
    TEST_ASSERT_TRUE(fixture.view.contains("RFID Erase: Done"));
}

void test_rfid_erase_reports_non_retryable_failure() {
    RfidControllerFixture fixture;
    fixture.rfidService.eraseResult = RfidResult::TagNotMatch;
    fixture.rfidService.failureMessage = "Different tag";
    for (const char* choice : {"1", "1", "y"}) fixture.input.queueLine(choice);
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\0');
    fixture.controller.handleCommand(TerminalCommand("erase"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.erasePolls.size());
    TEST_ASSERT_TRUE(fixture.view.contains("Different tag"));
    TEST_ASSERT_TRUE(fixture.view.contains("RFID Erase: Stopped."));
    TEST_ASSERT_FALSE(fixture.view.contains("RFID Erase: Done"));
}

void test_rfid_type2_erase_allows_cancellation_after_error() {
    RfidControllerFixture fixture;
    fixture.rfidService.eraseResult = RfidResult::Failure;
    for (const char* choice : {"2", "y", "2"}) fixture.input.queueLine(choice);
    fixture.input.queueReadChar('\0');
    fixture.controller.handleCommand(TerminalCommand("erase"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.eraseCalls);
    TEST_ASSERT_TRUE(fixture.rfidService.erasePolls.empty());
    TEST_ASSERT_TRUE(fixture.view.contains("Erase interrupted"));
    TEST_ASSERT_TRUE(fixture.view.contains("RFID Erase: Cancelled."));
}

static void queueTargetWait(RfidControllerFixture& fixture, unsigned polls) {
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.input.queueLine("y");
    fixture.input.queueReadChar('\0'); // Source
    fixture.utility.queueNowMs(0); // Initial poll time
    fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(0);
    fixture.utility.queueNowMs(0); // Start waiting for the target
    for (unsigned i = 1; i <= polls; ++i) {
        fixture.input.queueReadChar('\0');
        fixture.utility.queueNowMs(300 * i);
        fixture.utility.queueNowMs(300 * i);
    }
}

void test_rfid_clone_reads_source_then_clones_target() {
    RfidControllerFixture fixture;
    queueTargetWait(fixture, 5);
    fixture.rfidService.targetResponses = {RfidResult::TagNotPresent, RfidResult::Failure,
                                          RfidResult::TagNotMatch, RfidResult::TagNotPresent};
    fixture.rfidService.cloneResult = RfidResult::Success;

    fixture.controller.handleCommand(TerminalCommand("clone"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
    TEST_ASSERT_EQUAL_UINT32(5, fixture.rfidService.targetPolls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.cloneCalls);
    TEST_ASSERT_TRUE(fixture.rfidService.lastCloneChecksSak);
    TEST_ASSERT_TRUE(fixture.rfidService.confirmedTarget.uid == fixture.rfidService.targetValue.uid);
    TEST_ASSERT_TRUE(fixture.view.contains("[TARGET] UID: 01 02 03 04"));
    TEST_ASSERT_TRUE(fixture.view.contains("Ready to clone?"));
    TEST_ASSERT_TRUE(fixture.view.output.find("[SRC]") < fixture.view.output.find("Ready to clone?"));
    TEST_ASSERT_TRUE(fixture.view.output.find("Ready to clone?") < fixture.view.output.find("[TARGET]"));
    TEST_ASSERT_TRUE(fixture.view.contains("Incompatible TARGET. Waiting..."));
    TEST_ASSERT_TRUE(fixture.view.contains("RFID UID Clone: Done"));
}

void test_rfid_clone_can_be_cancelled_after_reading_source() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.input.queueReadChar('\0');
    fixture.input.queueLine("n");

    fixture.controller.handleCommand(TerminalCommand("clone"));

    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.cloneCalls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.targetPolls);
    TEST_ASSERT_TRUE(fixture.view.contains("RFID UID Clone: Cancelled."));
}

void test_rfid_target_wait_is_passive_and_cancellable() {
    RfidControllerFixture fixture;
    queueTargetWait(fixture, 3);
    fixture.rfidService.targetResponses = {RfidResult::TagNotPresent, RfidResult::Failure,
                                          RfidResult::TagNotPresent};
    fixture.input.queueReadChar('\r');
    fixture.controller.handleCommand(TerminalCommand("clone"));
    TEST_ASSERT_EQUAL_UINT32(3, fixture.rfidService.targetPolls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.cloneCalls);
    TEST_ASSERT_FALSE(fixture.view.contains("[TARGET] UID"));
    TEST_ASSERT_TRUE(fixture.view.contains("Stopped by user"));
}

void test_rfid_target_loss_invalidates_confirmation() {
    for (auto status : {RfidResult::TagNotPresent, RfidResult::TagNotMatch}) {
        RfidControllerFixture fixture;
        queueTargetWait(fixture, 2); // A further presentation must not reuse confirmation.
        fixture.rfidService.cloneResult = status;
        fixture.controller.handleCommand(TerminalCommand("clone"));
        TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.targetPolls);
        TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.cloneCalls);
        TEST_ASSERT_FALSE(fixture.view.contains("RFID UID Clone: Done"));
        if (status == RfidResult::TagNotMatch)
            TEST_ASSERT_TRUE(fixture.view.contains("TARGET changed. Stopped."));
    }
}

void test_rfid_enter_cancels_after_target_write_error() {
    RfidControllerFixture fixture;
    queueTargetWait(fixture, 1);
    fixture.input.queueReadChar('\n');
    fixture.rfidService.cloneResult = RfidResult::Failure;
    fixture.controller.handleCommand(TerminalCommand("clone"));
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.targetPolls);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.cloneCalls);
    TEST_ASSERT_TRUE(fixture.view.contains(fixture.rfidService.failureMessage));
    TEST_ASSERT_TRUE(fixture.view.contains("Stopped by user"));
    TEST_ASSERT_FALSE(fixture.view.contains("RFID UID Clone: Done"));
}

void test_rfid_unknown_command_displays_help() {
    RfidControllerFixture fixture;

    fixture.controller.handleCommand(TerminalCommand("unknown"));

    TEST_ASSERT_TRUE(fixture.view.contains("Unknown command. Available RFID commands"));
    TEST_ASSERT_TRUE(fixture.view.contains("RFID (PN532)"));
    TEST_ASSERT_TRUE(fixture.view.contains("scan                 - Scan RFID tag data"));
    TEST_ASSERT_TRUE(fixture.view.contains("read                 - Read whole tag or one sector"));
    TEST_ASSERT_TRUE(fixture.view.contains("erase"));
}

void test_rfid_failed_initialization_prevents_writes() {
    RfidControllerFixture fixture;
    fixture.rfidService.beginResult = false;
    fixture.controller.handleCommand(TerminalCommand("write"));
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.writeCalls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.cloneCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("not initialized"));
}

void test_rfid_scan_reports_contact_loss_after_detecting_tag() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataResult = RfidResult::TagNotPresent;
    fixture.rfidService.failureMessage = "Tag not found";
    fixture.rfidService.totalPageCount = 64;

    for (int count : {0, 4}) {
        fixture.view.output.clear();
        fixture.rfidService.dataPageCount = count;
        fixture.input.queueLine("");
        fixture.input.queueReadChar('\0');
        fixture.input.queueReadChar('\n');
        fixture.utility.queueNowMs(300);
        fixture.controller.handleCommand(TerminalCommand("scan"));

        TEST_ASSERT_TRUE(fixture.view.contains(fixture.rfidService.uidValue));
        TEST_ASSERT_TRUE(fixture.view.contains(std::to_string(count) + "/64 blocks read"));
        TEST_ASSERT_TRUE(fixture.view.contains("Lost contact during read"));
        TEST_ASSERT_FALSE(fixture.view.contains("Tag not found"));
    }
}

void test_rfid_read_reports_partial_data_without_hiding_uid() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataResult = RfidResult::AuthenticationError;
    fixture.rfidService.dataPageCount = 4;
    fixture.rfidService.totalPageCount = 64;
    fixture.input.queueLine("");
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\n');
    fixture.utility.queueNowMs(300);
    fixture.controller.handleCommand(TerminalCommand("read"));
    TEST_ASSERT_TRUE(fixture.view.contains("04 A2 1B 00"));
    TEST_ASSERT_TRUE(fixture.view.contains("4/64 blocks read."));
    TEST_ASSERT_TRUE(fixture.view.contains("Auth A failed (S1 B4)."));
    fixture.checkCompactResultWidth();
    TEST_ASSERT_FALSE(fixture.view.contains("RFID operation failed"));
    TEST_ASSERT_FALSE(fixture.view.contains("[DUMP]"));
    TEST_ASSERT_FALSE(fixture.view.contains("reselect"));
}

void test_rfid_read_uses_known_key_for_current_command_only() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataResult = RfidResult::AuthenticationError;
    fixture.rfidService.totalPageCount = 64;
    const uint8_t expected[] = {0x15, 0x4e, 0x2c, 0x3f, 0x8b, 0x96};
    for (const char* selection : {"3", "4", ""}) {
        fixture.view.output.clear();
        fixture.input.queueLine("1");
        fixture.input.queueLine(selection);
        if (*selection) fixture.input.queueLine("15 4E 2c 3F 8b 96");
        fixture.input.queueReadChar('\0');
        fixture.input.queueReadChar('\n');
        fixture.utility.queueNowMs(300);
        fixture.controller.handleCommand(TerminalCommand("read"));
        TEST_ASSERT_EQUAL_INT(0, fixture.rfidService.lastReadMode);
        TEST_ASSERT_EQUAL(*selection == '4', fixture.rfidService.lastReadKey.useKeyB);
        TEST_ASSERT_TRUE(fixture.view.contains("0/64 blocks read."));
        TEST_ASSERT_TRUE(fixture.view.contains(*selection == '4' ?
            "Auth B failed (S0 B0)." : "Auth A failed (S0 B0)."));
        fixture.checkCompactResultWidth();
        if (*selection) {
            TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, fixture.rfidService.lastReadKey.bytes, 6);
            TEST_ASSERT_TRUE(fixture.rfidService.lastReadKey.classicOnly);
            const auto report = fixture.view.output.find(" UID: ");
            TEST_ASSERT_NOT_EQUAL(std::string::npos, report);
            TEST_ASSERT_EQUAL(std::string::npos, fixture.view.output.find("15 4E", report));
        } else {
            for (auto value : fixture.rfidService.lastReadKey.bytes) TEST_ASSERT_EQUAL_HEX8(0xff, value);
        }
    }
    TEST_ASSERT_EQUAL_UINT32(3, fixture.rfidService.readCalls);
}

void test_rfid_known_key_reprompts_on_empty_input() {
    for (const char* selection : {"3", "4"}) {
        RfidControllerFixture fixture;
        fixture.setCompleteRead(64);
        fixture.input.queueLine("1");
        fixture.input.queueLine(selection);
        fixture.input.queueLine("");
        fixture.input.queueLine("FFFFFFFFFFFF");
        fixture.input.queueReadChar('\0');
        fixture.input.queueReadChar('\n');
        fixture.utility.queueNowMs(300);
        fixture.controller.handleCommand(TerminalCommand("read"));
        const char* prompt = *selection == '3' ? "Key A(hex)" : "Key B(hex)";
        TEST_ASSERT_TRUE(fixture.view.contains("Input cannot be empty"));
        TEST_ASSERT_TRUE(fixture.view.output.find(prompt) < fixture.view.output.rfind(prompt));
        TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
        TEST_ASSERT_EQUAL(*selection == '4', fixture.rfidService.lastReadKey.useKeyB);
        for (auto value : fixture.rfidService.lastReadKey.bytes) TEST_ASSERT_EQUAL_HEX8(0xff, value);
        TEST_ASSERT_TRUE(fixture.view.contains("[DUMP] 64 blocks"));
    }
}

void test_rfid_card_read_reprompts_on_invalid_hex() {
    for (const char* line : {"12", "00112233445566", "00112233xx44"}) {
        RfidControllerFixture fixture;
        fixture.input.queueLine("1");
        fixture.input.queueLine("3");
        fixture.input.queueLine(line);
        fixture.input.queueLine("010203040506");
        fixture.input.queueReadChar('\0');
        fixture.utility.queueNowMs(300);
        fixture.controller.handleCommand(TerminalCommand("read"));
        TEST_ASSERT_TRUE(fixture.view.contains(std::string(line).find('x') == std::string::npos
            ? "Invalid length" : "Invalid characters"));
        TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
        const uint8_t expected[] = {1, 2, 3, 4, 5, 6};
        TEST_ASSERT_EQUAL_HEX8_ARRAY(expected, fixture.rfidService.lastReadKey.bytes, 6);
    }
}

void test_rfid_scan_reports_type2_pages() {
    RfidControllerFixture fixture;
    fixture.rfidService.piccTypeValue = "NTAG213";
    fixture.setCompleteRead(45, "00");
    fixture.scanOnce();
    TEST_ASSERT_TRUE(fixture.view.contains("45/45 pages read."));
    TEST_ASSERT_TRUE(fixture.view.contains("[DUMP] 45 pages x 4 bytes"));
    TEST_ASSERT_TRUE(fixture.view.contains("044: 41424300"));
    fixture.checkCompactResultWidth();
    TEST_ASSERT_FALSE(fixture.view.contains("Sector "));
}

void test_rfid_dump_uses_large_sectors_on_classic_4k() {
    RfidControllerFixture fixture;
    fixture.setCompleteRead(256, "18");
    fixture.scanOnce("", "wide");
    TEST_ASSERT_TRUE(fixture.view.contains("Sector 31\r\n Block 124"));
    TEST_ASSERT_TRUE(fixture.view.contains("Sector 32\r\n Block 128"));
    TEST_ASSERT_TRUE(fixture.view.contains("Sector 33\r\n Block 144"));
    TEST_ASSERT_TRUE(fixture.view.contains("Sector 39\r\n Block 240"));
    TEST_ASSERT_TRUE(fixture.view.contains("Block 255"));
    TEST_ASSERT_FALSE(fixture.view.contains("Sector 40"));
}

void test_rfid_dump_compact_on_standalone() {
    RfidControllerFixture fixture;
    auto& state = GlobalState::getInstance();
    const auto previous = state.getTerminalMode();
    state.setTerminalMode(TerminalTypeEnum::Standalone);
    fixture.setCompleteRead(64);
    fixture.scanOnce("", "wide");
    state.setTerminalMode(previous);
    TEST_ASSERT_TRUE(fixture.view.contains("063: 414243000102030405060708090A0BFF\r\n"));
    TEST_ASSERT_FALSE(fixture.view.contains("| ASCII"));
    fixture.checkCompactResultWidth();
}

void test_rfid_dump_uses_crlf_in_all_chunks() {
    for (const char* option : {"", "wide"}) {
        RfidControllerFixture fixture;
        fixture.setCompleteRead(256, "18");
        fixture.scanOnce("", option);
        bool inDump = false;
        size_t dumpChunks = 0;
        for (const auto& chunk : fixture.view.printCalls) {
            if (chunk.find("[DUMP]") != std::string::npos) inDump = true;
            if (!inDump) continue;
            ++dumpChunks;
            for (size_t i = 0; i < chunk.size(); ++i) {
                if (chunk[i] == '\n') {
                    TEST_ASSERT_TRUE(i > 0 && chunk[i - 1] == '\r');
                }
            }
        }
        TEST_ASSERT_TRUE(dumpChunks > 1);
        TEST_ASSERT_TRUE(fixture.view.contains(" Sector 39\r\n"));
    }
}

void test_rfid_read_result_uses_aligned_crlf_lines() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataResult = RfidResult::TagNotPresent;
    fixture.rfidService.totalPageCount = 64;
    fixture.rfidService.dataPageCount = 4;
    fixture.rfidService.readRetryCount = 3;
    fixture.scanOnce();
    TEST_ASSERT_TRUE(fixture.view.contains(" UID: "));
    TEST_ASSERT_TRUE(fixture.view.contains("\r\n ATQA: "));
    TEST_ASSERT_TRUE(fixture.view.contains("\r\n 4/64 blocks read.\r\n"));
    TEST_ASSERT_TRUE(fixture.view.contains("\r\n Lost contact during read.\r\n Retries: 3.\r\n"));
}

void test_rfid_scan_suppresses_duplicate_failures() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataResult = RfidResult::AuthenticationError;
    fixture.rfidService.totalPageCount = 64;
    fixture.rfidService.dataPageCount = 15;
    fixture.rfidService.readRetryCount = 9;
    fixture.input.queueLine("");
    for (uint32_t t : {300u, 600u, 900u}) {
        fixture.input.queueReadChar('\0');
        fixture.utility.queueNowMs(t);
        fixture.utility.queueNowMs(t);
    }
    fixture.input.queueReadChar('\n');
    fixture.controller.handleCommand(TerminalCommand("scan"));
    TEST_ASSERT_EQUAL_UINT32(3, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Re-auth A failed (S3 B15)."));
    TEST_ASSERT_EQUAL(fixture.view.output.find("15/64"), fixture.view.output.rfind("15/64"));
    TEST_ASSERT_EQUAL(fixture.view.output.find(" UID:"), fixture.view.output.rfind(" UID:"));
    fixture.checkCompactResultWidth();
}

void test_rfid_dump_rejects_missing_or_inconsistent_rows() {
    RfidControllerFixture fixture;
    fixture.setCompleteRead(64);
    fixture.rfidService.readDumpValue.erase(0, fixture.rfidService.readDumpValue.find('\n') + 1);
    fixture.scanOnce();
    TEST_ASSERT_FALSE(fixture.view.contains("[DUMP]"));
    fixture.setCompleteRead(64);
    fixture.rfidService.readDumpValue.replace(0, 7, "Page 99:");
    fixture.scanOnce();
    TEST_ASSERT_FALSE(fixture.view.contains("[DUMP]"));
}

void test_rfid_only_dumps_once_while_same_tag_remains_present() {
    RfidControllerFixture fixture;
    fixture.setCompleteRead(64);
    fixture.input.queueLine("");
    for (uint32_t t : {300u, 600u}) {
        fixture.input.queueReadChar('\0');
        fixture.utility.queueNowMs(t);
        fixture.utility.queueNowMs(t);
    }
    fixture.input.queueReadChar('\n');
    fixture.controller.handleCommand(TerminalCommand("scan"));
    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("[DUMP]"));
    TEST_ASSERT_EQUAL(fixture.view.output.find("[DUMP]"), fixture.view.output.rfind("[DUMP]"));
}

void test_rfid_felica_uses_blocks_without_classic_sectors() {
    RfidControllerFixture fixture;
    fixture.rfidService.piccTypeValue = "FeliCa";
    fixture.setCompleteRead(14, "00 11 22 33 44 55 66 77");
    fixture.scanOnce("2");
    TEST_ASSERT_TRUE(fixture.view.contains("[DUMP] 14 blocks x 16 bytes"));
    TEST_ASSERT_TRUE(fixture.view.contains("013: "));
    TEST_ASSERT_FALSE(fixture.view.contains("Sector "));
}

void test_rfid_scan_waits_after_a_long_read() {
    RfidControllerFixture fixture;
    fixture.setCompleteRead(64);
    fixture.rfidService.readRetryCount = 2;
    fixture.input.queueLine("");
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\0');
    fixture.input.queueReadChar('\n');
    fixture.utility.queueNowMs(300);
    fixture.utility.queueNowMs(1200); // First read took 900 ms.
    fixture.utility.queueNowMs(1499);
    fixture.controller.handleCommand(TerminalCommand("scan"));
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("64/64 blocks read. Retries: 2."));
}

void test_rfid_read_identifies_failed_block_and_changed_tag() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataPageCount = 30;
    fixture.rfidService.totalPageCount = 64;
    for (auto result : {RfidResult::Failure, RfidResult::TagNotMatch}) {
        fixture.view.output.clear();
        fixture.rfidService.dataResult = result;
        fixture.input.queueLine("");
        fixture.input.queueReadChar('\0');
        fixture.input.queueReadChar('\n');
        fixture.utility.queueNowMs(300);
        fixture.controller.handleCommand(TerminalCommand("read"));
        TEST_ASSERT_TRUE(fixture.view.contains("30/64 blocks read."));
        TEST_ASSERT_TRUE(fixture.view.contains(result == RfidResult::Failure
            ? "Read failed at block 30." : "Different tag detected."));
        TEST_ASSERT_FALSE(fixture.view.contains("RFID operation failed"));
    }
}

void test_rfid_clone_stops_on_unsupported_target() {
    RfidControllerFixture fixture;
    queueTargetWait(fixture, 2);
    fixture.rfidService.targetResponses = {RfidResult::NotImplemented};
    fixture.rfidService.failureMessage = "Unsupported tag";
    fixture.controller.handleCommand(TerminalCommand("clone"));
    TEST_ASSERT_EQUAL_INT(0, fixture.rfidService.lastReadMode);
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.targetPolls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.cloneCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Unsupported tag"));
}

void test_rfid_public_profiles_stop_on_complete_read() {
    RfidControllerFixture fixture;
    fixture.setCompleteRead(64);
    fixture.rfidService.readResponses = {
        {RfidResult::Success, RfidResult::AuthenticationError, "04 A2 1B 00", 0},
        {RfidResult::Success, RfidResult::Success, "04 A2 1B 00", 64},
    };
    fixture.utility.advanceTimeOnSleep = true;
    fixture.utility.currentNowMs = 300;
    // Each polling delay is one millisecond. Allow time for the second read.
    for (int i = 0; i < 310; ++i) fixture.input.queueReadChar('\0');
    fixture.input.queueLine("1");
    fixture.controller.handleCommand(TerminalCommand("bruteforce"));
    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.rfidService.readKeys[0].classicOnly);
    TEST_ASSERT_TRUE(fixture.rfidService.readKeys[1].classicOnly);
    TEST_ASSERT_FALSE(fixture.rfidService.readKeys[0].useKeyB);
    TEST_ASSERT_FALSE(fixture.rfidService.readKeys[1].useKeyB);
    TEST_ASSERT_EQUAL_HEX8(0xff, fixture.rfidService.readKeys[0].bytes[0]);
    TEST_ASSERT_EQUAL_HEX8(0xa0, fixture.rfidService.readKeys[1].bytes[0]);
    TEST_ASSERT_TRUE(fixture.view.contains("Complete read"));
    TEST_ASSERT_TRUE(fixture.view.contains("[DUMP] 64 blocks"));
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.writeCalls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.cloneCalls);
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.eraseCalls);
}

void test_rfid_retired_publickeys_command_does_not_poll() {
    RfidControllerFixture fixture;
    fixture.utility.currentNowMs = 300;
    fixture.input.queueReadChar('\0');
    fixture.controller.handleCommand(TerminalCommand("publickeys"));
    TEST_ASSERT_TRUE(fixture.view.contains("Unknown command"));
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.rfidService.readKeys.empty());
    TEST_ASSERT_FALSE(fixture.view.contains("[DUMP]"));
}

void test_rfid_public_profiles_stop_on_tag_change() {
    RfidControllerFixture fixture;
    fixture.setCompleteRead(64);
    fixture.rfidService.readResponses = {
        {RfidResult::Success, RfidResult::AuthenticationError, "04 A2 1B 00", 0},
        {RfidResult::Success, RfidResult::Success, "04 A2 1B 01", 64},
    };
    fixture.utility.advanceTimeOnSleep = true;
    fixture.utility.currentNowMs = 300;
    for (int i = 0; i < 310; ++i) fixture.input.queueReadChar('\0');
    fixture.input.queueLine("1");
    fixture.controller.handleCommand(TerminalCommand("bruteforce"));
    TEST_ASSERT_EQUAL_UINT32(2, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Different tag detected"));
    TEST_ASSERT_FALSE(fixture.view.contains("[DUMP]"));
}

void test_rfid_public_profiles_cancel_and_reject_nonclassic() {
    RfidControllerFixture fixture;
    fixture.input.queueLine("1");
    fixture.controller.handleCommand(TerminalCommand("bruteforce"));
    TEST_ASSERT_EQUAL_UINT32(0, fixture.rfidService.readCalls);
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataResult = RfidResult::NotImplemented;
    fixture.rfidService.sakValue = "00";
    fixture.utility.currentNowMs = 300;
    fixture.input.queueReadChar('\0');
    fixture.input.queueLine("1");
    fixture.controller.handleCommand(TerminalCommand("bruteforce"));
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Memory read not supported"));
    TEST_ASSERT_FALSE(fixture.view.contains("[DUMP]"));
}

void test_rfid_public_profiles_do_not_retry_transport_errors() {
    RfidControllerFixture fixture;
    fixture.rfidService.readResult = RfidResult::Success;
    fixture.rfidService.dataResult = RfidResult::Failure;
    fixture.rfidService.totalPageCount = 64;
    fixture.utility.currentNowMs = 300;
    fixture.input.queueReadChar('\0');
    fixture.input.queueLine("1");
    fixture.controller.handleCommand(TerminalCommand("bruteforce"));
    TEST_ASSERT_EQUAL_UINT32(1, fixture.rfidService.readCalls);
    TEST_ASSERT_TRUE(fixture.view.contains("Read failed."));
}

}  // namespace rfid_controller_tests

void runRfidControllerTests() {
    using namespace rfid_controller_tests;
    RUN_TEST(test_rfid_config_initializes_service_with_selected_pins);
    RUN_TEST(test_rfid_config_reports_initialization_failure);
    RUN_TEST(test_rfid_ensure_configured_retries_after_failure);
    RUN_TEST(test_rfid_ensure_configured_reapplies_after_success_without_prompting);
    RUN_TEST(test_rfid_read_stops_without_polling_when_enter_is_pressed);
    RUN_TEST(test_rfid_scan_and_read_detect_tags_in_the_same_session);
    RUN_TEST(test_rfid_failed_config_requires_explicit_retry_before_scanning);
    RUN_TEST(test_rfid_read_displays_detected_tag_and_selected_mode);
    RUN_TEST(test_rfid_write_uid_rejects_unsupported_uid_length);
    RUN_TEST(test_rfid_write_uid_sets_fields_parses_and_clones_without_sak_check);
    RUN_TEST(test_rfid_write_uid_reports_service_error);
    RUN_TEST(test_rfid_write_retries_the_same_classic_block);
    RUN_TEST(test_rfid_write_enter_cancels_pending_verification);
    RUN_TEST(test_rfid_write_ntag_page_builds_four_byte_dump);
    RUN_TEST(test_rfid_erase_can_be_aborted_before_service_call);
    RUN_TEST(test_rfid_erase_reports_success);
    RUN_TEST(test_rfid_type2_erase_allows_cancellation_after_error);
    RUN_TEST(test_rfid_erase_reports_non_retryable_failure);
    RUN_TEST(test_rfid_clone_reads_source_then_clones_target);
    RUN_TEST(test_rfid_clone_can_be_cancelled_after_reading_source);
    RUN_TEST(test_rfid_target_wait_is_passive_and_cancellable);
    RUN_TEST(test_rfid_target_loss_invalidates_confirmation);
    RUN_TEST(test_rfid_enter_cancels_after_target_write_error);
    RUN_TEST(test_rfid_unknown_command_displays_help);
    RUN_TEST(test_rfid_failed_initialization_prevents_writes);
    RUN_TEST(test_rfid_scan_reports_contact_loss_after_detecting_tag);
    RUN_TEST(test_rfid_read_reports_partial_data_without_hiding_uid);
    RUN_TEST(test_rfid_read_uses_known_key_for_current_command_only);
    RUN_TEST(test_rfid_known_key_reprompts_on_empty_input);
    RUN_TEST(test_rfid_card_read_reprompts_on_invalid_hex);
    RUN_TEST(test_rfid_scan_reports_type2_pages);
    RUN_TEST(test_rfid_dump_uses_large_sectors_on_classic_4k);
    RUN_TEST(test_rfid_dump_compact_on_standalone);
    RUN_TEST(test_rfid_dump_uses_crlf_in_all_chunks);
    RUN_TEST(test_rfid_read_result_uses_aligned_crlf_lines);
    RUN_TEST(test_rfid_scan_suppresses_duplicate_failures);
    RUN_TEST(test_rfid_dump_rejects_missing_or_inconsistent_rows);
    RUN_TEST(test_rfid_only_dumps_once_while_same_tag_remains_present);
    RUN_TEST(test_rfid_felica_uses_blocks_without_classic_sectors);
    RUN_TEST(test_rfid_scan_waits_after_a_long_read);
    RUN_TEST(test_rfid_read_identifies_failed_block_and_changed_tag);
    RUN_TEST(test_rfid_clone_stops_on_unsupported_target);
    RUN_TEST(test_rfid_public_profiles_stop_on_complete_read);
    RUN_TEST(test_rfid_retired_publickeys_command_does_not_poll);
    RUN_TEST(test_rfid_public_profiles_stop_on_tag_change);
    RUN_TEST(test_rfid_public_profiles_cancel_and_reject_nonclassic);
    RUN_TEST(test_rfid_public_profiles_do_not_retry_transport_errors);
}
