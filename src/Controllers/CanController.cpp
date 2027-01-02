#include "CanController.h"

#include <cctype>
#include <cstdio>
#include <cstring>

CanController::CanController(ITerminalView& terminalView,
                             IInput& terminalInput,
                             UserInputManager& userInputManager,
                             IUtilityService& utilityService,
                             ICanService& canService,
                             ILittleFsService& littleFsService,
                             ArgTransformer& argTransformer,
                             HelpShell& helpShell)
    : terminalView(terminalView),
      terminalInput(terminalInput),
      userInputManager(userInputManager),
      utilityService(utilityService),
      canService(canService),
      littleFsService(littleFsService),
      argTransformer(argTransformer),
      helpShell(helpShell) {}

/*
Entry point for CAN commands
*/
void CanController::handleCommand(const TerminalCommand& cmd) {
    if (cmd.getRoot() == "sniff")          handleSniff();
    else if (cmd.getRoot() == "record")    handleRecord(cmd);
    else if (cmd.getRoot() == "send")      handleSend(cmd);
    else if (cmd.getRoot() == "receive")   handleReceive(cmd);
    else if (cmd.getRoot() == "status")    handleStatus();
    else if (cmd.getRoot() == "config")    configured = handleConfig();
    else handleHelp();
}

/*
Sniff all CAN frames
*/
void CanController::handleSniff() {
    canService.reset();
    
    terminalView.println("CAN Sniff: Waiting for frame... Press [ENTER] to stop.\n");
    
    uint32_t lastFrameTime = utilityService.nowMs();
    while (true) {
        auto frame = canService.readFrameAsString();

        // Received frame
        if (!frame.empty()) {
            terminalView.println(" 📥 " + frame);
            lastFrameTime = utilityService.nowMs();  // reset timer
        }

        // Reset CAN if no frame for 3 seconds
        if (utilityService.nowMs() - lastFrameTime > 3000) {
            canService.reset();
            lastFrameTime = utilityService.nowMs();
        }

        // Abort if ENTER is pressed
        char ch = terminalInput.readChar();
        if (ch == '\n' || ch == '\r') {
            terminalView.println("\nCan Sniff: Stopped by user.");
            break;
        }
    }
}

/*
Resolve and validate a root LittleFS .csv filename for CAN recording
*/
bool CanController::resolveRecordPath(const std::string& requestedName, std::string& outPath) {
    if (requestedName.empty()) {
        outPath = "/can_" + std::to_string(utilityService.nowMs()) + ".csv";
        return true;
    }

    std::string name = requestedName;
    if (!name.empty() && name[0] == '/') {
        name.erase(0, 1);
    }

    if (name.empty() || name[0] == '.' ||
        name.find("..") != std::string::npos ||
        name.find('/') != std::string::npos ||
        name.find('\\') != std::string::npos ||
        name.find('\0') != std::string::npos) {
        return false;
    }

    for (char c : name) {
        const unsigned char uc = static_cast<unsigned char>(c);
        if (!(std::isalnum(uc) || c == '_' || c == '-' || c == '.')) {
            return false;
        }
    }

    const bool hasCsvExt = name.size() >= 4 &&
                           argTransformer.toLower(name.substr(name.size() - 4)) == ".csv";
    if (!hasCsvExt) {
        name += ".csv";
    }

    outPath = "/" + name;
    return true;
}

/*
Record CAN frames to a SavvyCAN-compatible GVRET CSV file in LittleFS
*/
void CanController::handleRecord(const TerminalCommand& cmd) {
    std::string path;
    if (!cmd.getArgs().empty() || !resolveRecordPath(cmd.getSubcommand(), path)) {
        terminalView.println("\n❌ CAN Record: Invalid filename. Use a root filename like 'can_log.csv'.");
        return;
    }

    if (!littleFsService.mounted()) {
        littleFsService.begin();
        if (!littleFsService.mounted()) {
            terminalView.println("CAN Record: LittleFS not mounted. Aborting.");
            return;
        }
    }

    constexpr size_t MIN_FREE_BYTES = 4096;
    constexpr size_t RESERVE_FREE_BYTES = 2048;
    const size_t initialFree = littleFsService.freeBytes();
    if (initialFree < MIN_FREE_BYTES) {
        terminalView.println(
            "CAN Record: Not enough LittleFS space. Need >= 4KB free, have " +
            std::to_string(initialFree) + " bytes."
        );
        return;
    }
    const size_t maxFileBytes = initialFree - RESERVE_FREE_BYTES;

    constexpr char GVRET_CSV_HEADER[] =
        "Time Stamp,ID,Extended,Dir,Bus,LEN,D1,D2,D3,D4,D5,D6,D7,D8\n";
    constexpr size_t HEADER_LEN = sizeof(GVRET_CSV_HEADER) - 1;
    if (!littleFsService.write(path,
                               reinterpret_cast<const uint8_t*>(GVRET_CSV_HEADER),
                               HEADER_LEN,
                               false)) {
        terminalView.println("CAN Record: Failed to create file: " + path);
        return;
    }

    canService.reset();

    terminalView.println("CAN Record: Recording to " + path + "... Press [ENTER] to stop.\n");

    char rowBuf[96];
    char batchBuf[512];
    size_t batchLen = 0;
    size_t bytesWritten = HEADER_LEN;
    uint32_t skippedRemoteRequests = 0;
    uint32_t savedFrames = 0;
    uint32_t pendingFrames = 0;
    bool writeFailed = false;

    auto flushBatch = [&]() -> bool {
        if (batchLen == 0) return true;
        if (!littleFsService.write(path,
                                   reinterpret_cast<const uint8_t*>(batchBuf),
                                   batchLen,
                                   true)) {
            writeFailed = true;
            return false;
        }
        bytesWritten += batchLen;
        savedFrames += pendingFrames;
        batchLen = 0;
        pendingFrames = 0;
        return true;
    };

    uint32_t lastFrameTime = utilityService.nowMs();
    while (true) {
        CanFrame frame;
        const bool received = canService.readFrame(frame);
        if (received) lastFrameTime = utilityService.nowMs();
        if (received && frame.remoteRequest) {
            ++skippedRemoteRequests;
        } else if (received) {
            const uint64_t timestampUs = utilityService.nowUs64();
            const uint8_t dlc = frame.dlc > 8 ? 8 : frame.dlc;
            const uint32_t maskedId = frame.id & (frame.extended ? 0x1FFFFFFFu : 0x7FFu);

            const int written = snprintf(
                rowBuf,
                sizeof(rowBuf),
                "%llu,%08lX,%s,Rx,0,%u,%02X,%02X,%02X,%02X,%02X,%02X,%02X,%02X,\n",
                static_cast<unsigned long long>(timestampUs),
                static_cast<unsigned long>(maskedId),
                frame.extended ? "true" : "false",
                static_cast<unsigned>(dlc),
                static_cast<unsigned>(dlc > 0 ? frame.data[0] : 0),
                static_cast<unsigned>(dlc > 1 ? frame.data[1] : 0),
                static_cast<unsigned>(dlc > 2 ? frame.data[2] : 0),
                static_cast<unsigned>(dlc > 3 ? frame.data[3] : 0),
                static_cast<unsigned>(dlc > 4 ? frame.data[4] : 0),
                static_cast<unsigned>(dlc > 5 ? frame.data[5] : 0),
                static_cast<unsigned>(dlc > 6 ? frame.data[6] : 0),
                static_cast<unsigned>(dlc > 7 ? frame.data[7] : 0));

            if (written > 0 && static_cast<size_t>(written) < sizeof(rowBuf)) {
                const size_t rowLen = static_cast<size_t>(written);
                if (bytesWritten + batchLen + rowLen > maxFileBytes) {
                    flushBatch();
                    terminalView.println("\nCAN Record: LittleFS space limit reached, stopping.");
                    break;
                }
                if (batchLen + rowLen > sizeof(batchBuf)) {
                    if (!flushBatch()) {
                        terminalView.println("\nCAN Record: Failed to append to " + path);
                        break;
                    }
                }
                memcpy(batchBuf + batchLen, rowBuf, rowLen);
                batchLen += rowLen;
                ++pendingFrames;
            }
        }

        // Reset CAN if no frame for 3 seconds
        if (utilityService.nowMs() - lastFrameTime > 3000) {
            if (!flushBatch()) {
                terminalView.println("\nCAN Record: Failed to append to " + path);
                break;
            }
            canService.reset();
            lastFrameTime = utilityService.nowMs();
        }

        // Abort if ENTER is pressed
        char ch = terminalInput.readChar();
        if (ch == '\n' || ch == '\r') {
            terminalView.println("\nCAN Record: Stopped by user.");
            break;
        }
    }

    if (!writeFailed && !flushBatch()) {
        terminalView.println("\nCAN Record: Failed to finalize " + path);
    }

    if (skippedRemoteRequests > 0) {
        terminalView.println("CAN Record: Skipped " + std::to_string(skippedRemoteRequests) +
                             " remote request(s) (RTR).");
    }

    if (writeFailed) {
        terminalView.println("CAN Record: Write error after saving " +
                             std::to_string(savedFrames) + " frame(s) to " + path);
        return;
    }

    terminalView.println("CAN Record: Saved " + std::to_string(savedFrames) +
                         " frame(s) (" + std::to_string(bytesWritten) + " bytes) to " + path);
    terminalView.println("Download it from the web file manager and open in SavvyCAN:");
    terminalView.println("  File -> Load Logs -> GVRET/CSV\n");
}

/*
Status of the CAN controller
*/
void CanController::handleStatus() {

    std::string status = canService.getStatus();
    terminalView.println("\n  CAN Status:");
    terminalView.println(status);
}

/*
Send a CAN frame with specific ID
*/
void CanController::handleSend(const TerminalCommand& cmd) {

    uint32_t id;
    if (!cmd.getSubcommand().empty() && argTransformer.isValidNumber(cmd.getSubcommand())) {
        id = argTransformer.parseHexOrDec32(cmd.getSubcommand());
    } else {
        // Ask user for ID
        id = userInputManager.readValidatedCanId("Filter CAN ID", 0x123);
    }
    
    // Check max value allowed for an id
    if (id > 0x7FF) {
        terminalView.println("\n❌ Only 11-bit standard IDs are supported (max 0x7FF).");
        return;
    }

    // Ask for data bytes
    terminalView.println("Enter bytes separated by space (e.g. '01 02 0A FF'):");
    std::string hexString = userInputManager.readValidatedHexString("", 0, true);

    // Convert hex string to byte vector
    std::vector<uint8_t> data = argTransformer.parseHexList(hexString);

    if (data.size() > 8) {
        terminalView.println("\n❌ Classic CAN frames support at most 8 data bytes.");
        return;
    }

    if (canService.sendFrame(id, data)) {
        terminalView.println("\nCAN Send: ✅ Frame sent to 0x" + argTransformer.toHex(id, 3));
    } else {
        terminalView.println("\nCAN Send: ❌ Failed to send frame to 0x" + argTransformer.toHex(id, 3));
    }
}

/*
Receive CAN frames with filtering by frame ID
*/
void CanController::handleReceive(const TerminalCommand& cmd) {
    terminalView.println("CAN Receive: Filtered by ID");

    uint32_t id;
    if (!cmd.getSubcommand().empty() && argTransformer.isValidNumber(cmd.getSubcommand())) {
        id = argTransformer.parseHexOrDec32(cmd.getSubcommand());
    } else {
        // Ask user for ID
        id = userInputManager.readValidatedCanId("Filter CAN ID", 0x123);
    }
    
    // Check max value allowed
    if (id > 0x7FF) {
        terminalView.println("\n❌ Only 11-bit standard IDs are supported.");
        return;
    }

    // Filter by ID
    canService.setFilter(id);
    
    // Flush internal buffer
    canService.flush();

    terminalView.println("Waiting for CAN frame with ID 0x" + argTransformer.toHex(id, 3) + "... Press [ENTER] to stop.\n");

    uint32_t lastFrameTime = utilityService.nowMs();
    while (true) {
        std::string frameStr = canService.readFrameAsString();

        // Received frame
        if (!frameStr.empty()) {
            terminalView.println(" 📥 " + frameStr);
            lastFrameTime = utilityService.nowMs();  // reset timer
        }

        // Reset CAN if no frame for 3 seconds
        if (utilityService.nowMs() - lastFrameTime > 3000) {
            canService.reset();
            canService.setFilter(id);
            lastFrameTime = utilityService.nowMs();
        }

        // Abort if ENTER is pressed
        char ch = terminalInput.readChar();
        if (ch == '\n' || ch == '\r') {
            terminalView.println("\nCan Receive: Stopped by user.");
            break;
        }
    }

    // Reset filter
    canService.reset();
}

/*
Help message for CAN commands
*/
void CanController::handleHelp() {
    terminalView.println("\nUnknown command. Available CAN commands:");
    helpShell.run(state.getCurrentMode(), false);
}

/*
Configure the CAN controller
*/
bool CanController::handleConfig() {

    terminalView.println("CAN Configuration:");
    terminalView.println("\nMake sure you are using an MCP2515 CAN module.\n");
    
    auto forbidden = state.getProtectedPins();

    // CS pin is fixed, no need to configure
    uint8_t cs = state.getCanCspin();
    terminalView.print("MCP2515 CS GPIO is fixed to: " + std::to_string(cs));
    terminalInput.waitPress();
    terminalView.println("");
    forbidden.push_back(cs);

    // Configure SCK
    uint8_t sck = userInputManager.readValidatedPinNumber("MCP2515 SCK GPIO", state.getCanSckPin(), forbidden);
    state.setCanSckPin(sck);
    forbidden.push_back(sck);

    // Configure SI (MOSI)
    uint8_t si = userInputManager.readValidatedPinNumber("MCP2515 SI (MOSI) GPIO", state.getCanSiPin(), forbidden);
    state.setCanSiPin(si);
    forbidden.push_back(si);

    // Configure SO (MISO)
    uint8_t so = userInputManager.readValidatedPinNumber("MCP2515 SO (MISO) GPIO", state.getCanSoPin(), forbidden);
    state.setCanSoPin(so);
    forbidden.push_back(so);

    // Configure bitrate
    uint32_t kbps = userInputManager.readValidatedUint32("Speed in kbps", state.getCanKbps());
    uint32_t adjusted = canService.closestSupportedBitrate(kbps);
    state.setCanKbps(adjusted);
    if (adjusted != kbps) {
        terminalView.println("⚠️  Requested bitrate " + std::to_string(kbps) + " kbps is not supported. Using " + std::to_string(adjusted) + " kbps instead.");
    }

    // Apply configuration
    canService.configure(cs, sck, so, si, adjusted);

    // Test MCP2515 responsiveness
    auto probeOk = canService.probe();
    if (!probeOk) {
        terminalView.println("\n ❌ MCP2515 CAN configuration failed. Please check your wiring.\n");
        return false;
    }
    terminalView.println("\n ✅ MCP2515 CAN configured.\n");
    return true;
}

/*
Ensure CAN is configured before any operation
*/
void CanController::ensureConfigured() {
    if (!configured) {
        configured = handleConfig();
        return;
    }

    // Always reapply config in case pins were reassigned elsewhere
    canService.configure(
        state.getCanCspin(),
        state.getCanSckPin(),
        state.getCanSoPin(),
        state.getCanSiPin(),
        state.getCanKbps()
    );
}
