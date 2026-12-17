#include "RfidController.h"
#include "Vendors/RfidData.h"
#include "Data/MifareClassicPublicKeys.h"
#include <cctype>
#include <cstdio>
#include <optional>

/*
Constructor
*/
RfidController::RfidController(
    ITerminalView& view,
    IInput& input,
    IUtilityService& utilityService,
    IRfidService& rfidService,
    UserInputManager& uim,
    ArgTransformer& transformer,
    HelpShell& helpShell
) : terminalView(view),
    terminalInput(input),
    utilityService(utilityService),
    rfidService(rfidService),
    userInputManager(uim),
    argTransformer(transformer),
    helpShell(helpShell) {}

/*
Entry point for command
*/
void RfidController::handleCommand(const TerminalCommand& cmd) {
    const std::string root = cmd.getRoot();
    const bool isRead = root == "read" || root == "scan";
    if ((isRead || root == "bruteforce" || root == "write" || root == "clone" || root == "erase") && !rfidService.isReady()) {
        terminalView.println("RFID: PN532 is not initialized. Run config to retry.\n");
        return;
    }

    if (root == "scan")             handleScan(cmd);
    else if (root == "read")        handleRead(cmd);
    else if (root == "bruteforce")  handleBruteforce();
    else if (root == "write")       handleWrite(cmd);
    else if (root == "clone")       handleClone(cmd);
    else if (root == "erase")       handleErase(cmd);
    else if (root == "config")      handleConfig();
    else                            handleHelp();
}

/*
Scan
*/
void RfidController::handleScan(const TerminalCommand& cmd) {
    auto modes = rfidService.getTagTypes();

    int mode = userInputManager.readValidatedChoiceIndex(
        "Select tag type", modes, 0);

    scanTag(cmd, mode, MifareClassicKey{});
}

void RfidController::handleRead(const TerminalCommand& cmd) {
    terminalView.println("\n [INFORMATION]");
    terminalView.println(" Read sector data using factory keys");
    terminalView.println(" or provide a known authentication key.");
    terminalView.println(" Key format: 6 bytes (FF FF FF FF FF FF).\n");

    auto readModes = std::vector<std::string>{
        " Whole tag",
        " Single sector (MIFARE Classic)"
    };

    const int readMode = userInputManager.readValidatedChoiceIndex(
        "Read mode", readModes, 0);

    if (readMode == 1) {
        handleReadSector(cmd);
        return;
    }

    auto modes = rfidService.getTagTypes();
    const int customKeyA = static_cast<int>(modes.size());

    modes[0] += " (default key)";
    modes.push_back(" MIFARE Classic (known Key A)");
    modes.push_back(" MIFARE Classic (known Key B)");

    int mode = userInputManager.readValidatedChoiceIndex(
        "Select tag type", modes, 0);

    MifareClassicKey key;

    if (mode >= customKeyA) {
        key.classicOnly = true;
        key.useKeyB = mode == customKeyA + 1;

        const auto hex = userInputManager.readValidatedHexString(
            key.useKeyB ? "Key B" : "Key A",
            6, false, 2
        );

        if (!argTransformer.parseHexBytes(
                hex, key.bytes, sizeof(key.bytes))) {
            terminalView.println("Invalid key.\n");
            return;
        }

        mode = 0;
    }

    scanTag(cmd, mode, key);
}

void RfidController::handleReadSector(const TerminalCommand& cmd) {
    terminalView.println("\n [INFORMATION]");
    terminalView.println(" A block is 16 bytes.");
    terminalView.println(" A sector is a group of blocks.");
    terminalView.println(" Mini: sectors 0-4.");
    terminalView.println(" Classic 1K: sectors 0-15.");
    terminalView.println(" Classic 4K: sectors 0-39.");
    terminalView.println(" Sectors 0-31 contain 4 blocks.");
    terminalView.println(" Sectors 32-39 contain 16 blocks.\n");

    const unsigned sector = userInputManager.readValidatedInt(
        "Sector index", 0, 0, 39
    );

    MifareClassicKey key;
    key.classicOnly = true;

    const int selection = userInputManager.readValidatedChoiceIndex(
        "Authentication",
        {
            " Factory (Key A)",
            " Known Key A",
            " Known Key B"
        },
        0
    );

    key.useKeyB = selection == 2;

    if (selection != 0) {
        const auto hex = userInputManager.readValidatedHexString(
            key.useKeyB ? "Key B" : "Key A",
            6, false, 2
        );

        if (!argTransformer.parseHexBytes(
                hex, key.bytes, sizeof(key.bytes))) {
            terminalView.println("Invalid key.\n");
            return;
        }
    }

    terminalView.println(
        "\nRFID Read: Approach the tag. Press [ENTER] to stop.\n");

    constexpr unsigned maxRetries = 5;
    constexpr uint32_t scanIntervalMs = 300;

    unsigned retries = 0;
    uint32_t lastScanEnd = 0;

    std::string expectedUid, expectedSak, expectedAtqa;

    RfidSingleSector::Snapshot snapshot;
    RfidResult result = RfidResult::Failure;

    while (true) {
        const int ch = terminalInput.readChar();

        if (ch == '\n' || ch == '\r' || ch == 27) {
            terminalView.println("\nRFID Read: Stopped by user.\n");
            return;
        }

        if (utilityService.nowMs() - lastScanEnd < scanIntervalMs) {
            utilityService.sleepMs(1);
            continue;
        }

        result = rfidService.readSector(sector, key, snapshot);
        lastScanEnd = utilityService.nowMs();

        if (!snapshot.uid.empty()) {
            if (expectedUid.empty()) {
                expectedUid = snapshot.uid;
                expectedSak = snapshot.sak;
                expectedAtqa = snapshot.atqa;
            } else if (snapshot.uid != expectedUid ||
                       snapshot.sak != expectedSak ||
                       snapshot.atqa != expectedAtqa) {
                terminalView.println(
                    " Different tag detected. Read stopped.\n");
                return;
            }
        }

        if (result == RfidResult::TagNotPresent &&
            snapshot.blocks.empty()) {
            continue;
        }

        if (result == RfidResult::Failure &&
            snapshot.blocks.empty() &&
            retries < maxRetries) {

            ++retries;

            terminalView.println(
                " Communication error. Retry " +
                std::to_string(retries) + "/" +
                std::to_string(maxRetries) + "...");

            continue;
        }

        break;
    }

    if (!snapshot.uid.empty()) {
        terminalView.println(" UID: " + snapshot.uid);
        terminalView.println(" ATQA: " + snapshot.atqa);
        terminalView.println(" SAK: " + snapshot.sak);
        terminalView.println(" Type: " + snapshot.type);
    }

    if (result == RfidResult::InvalidData &&
        snapshot.geometry.sectorCount) {

        terminalView.println(
            " Invalid sector. Valid range: 0-" +
            std::to_string(snapshot.geometry.sectorCount - 1) +
            ".\n");

        return;
    }

    if (snapshot.geometry.blockCount) {
        const unsigned first = snapshot.geometry.firstBlock;
        const unsigned count = snapshot.geometry.blockCount;

        terminalView.println(
            " Sector " + std::to_string(sector) +
            " (blocks " + std::to_string(first) +
            "-" + std::to_string(first + count - 1) + ")");

        terminalView.println(
            " " + std::to_string(snapshot.blocks.size()) +
            "/" + std::to_string(count) + " blocks read.");

        if (retries > 0) {
            terminalView.println(
                " Retries: " + std::to_string(retries) + ".");
        }

        terminalView.println("");

        const bool wide =
            cmd.getSubcommand() == "wide" &&
            state.getTerminalMode() != TerminalTypeEnum::Standalone;

        for (const auto& block : snapshot.blocks) {
            char number[4];

            snprintf(
                number, sizeof(number), "%03u",
                static_cast<unsigned>(block.index));

            std::string row = std::string(number) + ": ";

            for (size_t i = 0; i < block.bytes.size(); ++i) {
                if (wide && i != 0) {
                    row += ' ';
                }

                row += block.trailer && (i < 6 || i >= 10)
                    ? "--"
                    : argTransformer.toHex(block.bytes[i]);
            }

            if (block.trailer && wide) {
                row += "  [trailer]";
            }

            terminalView.println(row);
        }
    }

    if (result == RfidResult::Success) {
        terminalView.println("\nRFID Read: Sector complete.\n");
    } else {
        terminalView.println(
            "\n -> " + rfidService.statusMessage(result));

        if (!snapshot.blocks.empty()) {
            terminalView.println(" Partial sector read.");
        }

        terminalView.println("");
    }
}

/* 
Bruteforce
*/
void RfidController::handleBruteforce() {

    std::vector<std::string> readMode = {
        " One auth key for the entire tag",
        " Different auth key per sector"
    };

    terminalView.println("\n [INFORMATION]");
    terminalView.println(" Each sector of a tag is protected by an auth key.");
    terminalView.println(" Mifare Classic tags have 16 sectors, or 64 blocks total.");
    terminalView.println(" Some tag use one universal key for all sectors,");
    terminalView.println(" and some have different keys for each sector.\n");

    auto choice = userInputManager.readValidatedChoiceIndex("Select tag security type", readMode, 0);

    if (choice == 0) { 
         handleTagBruteforce();
         return;
    }

    handleSectorBruteforce();
}

/* 
Tag Bruteforce (One auth key for the entire tag)
*/
void RfidController::handleTagBruteforce() {
    constexpr uint32_t scanIntervalMs = 300;
    uint32_t lastScanEnd = 0;
    std::string expectedUid, expectedSak, expectedAtqa;
    bool contactLost = false;

    terminalView.println(
        "\nRFID: Waiting for MIFARE Classic tag...\n");

    terminalView.println("\n [⚠️  WARNING]");
    terminalView.println(" This will attempt to bruteforce the tag");
    terminalView.println(" to find the correct authentication key.\n");

    terminalView.println("RFID Bruteforce: Place the tag to start...\n");

    for (const auto& profile : MifareClassicPublicKeys::profiles) {
        RfidScan scan{0, profile.key};
        int lastCount = -1;
        int lastTotal = -1;
        unsigned lastRetries = 0;
        RfidResult lastResult = RfidResult::Failure;

        std::string key;
        for (const auto byte : profile.key.bytes) {
            char hex[3];
            snprintf(hex, sizeof(hex), "%02X", static_cast<unsigned>(byte));
            key += hex;
        }
        terminalView.println(" Trying key: " + key);
        
        while (true) {
            const int ch = terminalInput.readChar();

            if (ch == '\n' || ch == '\r' || ch == 27) {
                terminalView.println("\nRFID Bruteforce: Stopped by user.\n");
                return;
            }

            if (utilityService.nowMs() - lastScanEnd >= scanIntervalMs) {
                const auto status = rfidService.pollScan(scan);
                lastScanEnd = utilityService.nowMs();

                if (status == RfidResult::TagNotMatch) {
                    terminalView.println(
                        " Different tag detected. Read stopped.\n");
                    return;
                }

                if (status == RfidResult::TagNotPresent) {
                    if (!expectedUid.empty() && !contactLost) {
                        terminalView.println(" Tag lost. Waiting...");
                        contactLost = true;
                    }

                    utilityService.sleepMs(1);
                    continue;
                }

                if (status != RfidResult::Success) {
                    continue;
                }

                const auto uid = rfidService.uid();
                const auto sak = rfidService.sak();
                const auto atqa = rfidService.atqa();
                const bool newTag = expectedUid.empty();

                if (newTag) {
                    expectedUid = uid;
                    expectedSak = sak;
                    expectedAtqa = atqa;
                } else if (uid != expectedUid ||
                        sak != expectedSak ||
                        atqa != expectedAtqa) {
                    terminalView.println(
                        " Different tag detected. Read stopped.\n");
                    return;
                }

                if (contactLost) {
                    terminalView.println(" Tag detected again.");
                    contactLost = false;
                }

                const auto result = rfidService.dataReadResult();
                const int count = rfidService.dataPages();
                const int total = rfidService.totalPages();
                const unsigned retries = rfidService.readRetries();

                if (result == RfidResult::AuthenticationError) {
                    terminalView.println(" " + rfidService.readDiagnostics());
                }

                const bool changed =
                    newTag ||
                    result != lastResult ||
                    count != lastCount ||
                    total != lastTotal ||
                    retries != lastRetries;

                if (changed) {
                    showReadResult(profile.key, newTag);
                }

                if (showReadDump()) {
                    terminalView.println("\nRFID Bruteforce: Complete read.");
                    terminalView.println("Key: " + key);
                    terminalView.println("");
                    return;
                }

                if (scan.pending) {
                    lastResult = result;
                    lastCount = count;
                    lastTotal = total;
                    lastRetries = retries;

                    utilityService.sleepMs(1);
                    continue;
                }

                if (result == RfidResult::TagNotMatch ||
                    result == RfidResult::NotImplemented) {
                    return;
                }

                if (result == RfidResult::AuthenticationError ||
                    result == RfidResult::Failure ||
                    result == RfidResult::TagNotPresent) {

                    if (count > 0) {
                        terminalView.println("\nRFID: Partial read.");
                        terminalView.println("Key: " + key);
                        terminalView.println(
                            " Blocks read: " + std::to_string(count) +
                            "/" + std::to_string(total));
                        terminalView.println(
                            " Read range: 0-" + std::to_string(count - 1));
                        terminalView.println(
                            " Read interrupted. Partial result preserved.\n");
                        return;
                    }

                    if (result == RfidResult::AuthenticationError) {
                        terminalView.println(" Authentication failed.\n");
                        break;
                    }

                    if (result == RfidResult::Failure) {
                        terminalView.println(" Read failed.\n");
                        return;
                    }
                }

                lastResult = result;
                lastCount = count;
                lastTotal = total;
                lastRetries = retries;
            }

            utilityService.sleepMs(1);
        }
    }

    terminalView.println("\nRFID Bruteforce: No matching standard key profile.\n");
}

/*
Sector Bruteforce
*/
void RfidController::handleSectorBruteforce() {
    terminalView.println("\n[INFORMATION]");
    terminalView.println(" A block contains 16 bytes.");
    terminalView.println(" A sector contains 4 or 16 blocks.");
    terminalView.println(" Classic 1K: sectors 0-15.");
    terminalView.println(" Classic 4K: sectors 0-39.\n");

    const int sector = userInputManager.readValidatedInt(
        "Sector index", 0, 0, 39
    );

    terminalView.println(
        "\nRFID Bruteforce: Approach the tag... Press [ENTER] to stop.\n");

    std::string expectedUid, expectedSak, expectedAtqa;

    for (const auto& profile : MifareClassicPublicKeys::profiles)  {
        RfidSingleSector::Snapshot snapshot;
        RfidResult result = RfidResult::Failure;

        std::string key;
        for (const auto byte : profile.key.bytes) {
            char hex[3];
            snprintf(hex, sizeof(hex), "%02X", static_cast<unsigned>(byte));
            key += hex;
        }

        terminalView.println(" Trying key: " + key);

        while (true) {
            const int ch = terminalInput.readChar();

            if (ch == '\n' || ch == '\r' || ch == 27) {
                terminalView.println("\nRFID: Stopped by user.\n");
                return;
            }

            result = rfidService.readSector(
                sector, profile.key, snapshot);

            if (result != RfidResult::TagNotPresent) {
                break;
            }

            utilityService.sleepMs(300);
        }

        if (snapshot.uid.empty()) {
            terminalView.println(
                " -> " + rfidService.statusMessage(result));
            return;
        }

        if (expectedUid.empty()) {
            expectedUid = snapshot.uid;
            expectedSak = snapshot.sak;
            expectedAtqa = snapshot.atqa;

            terminalView.println(" UID: " + snapshot.uid);
            terminalView.println(" Type: " + snapshot.type);
        } else if (snapshot.uid != expectedUid ||
                   snapshot.sak != expectedSak ||
                   snapshot.atqa != expectedAtqa) {
            terminalView.println(" Different tag detected.\n");
            return;
        }

        if (result == RfidResult::InvalidData ||
            result == RfidResult::NotImplemented ||
            result == RfidResult::TagNotMatch) {
            terminalView.println(
                " -> " + rfidService.statusMessage(result));
            return;
        }

        terminalView.println(
            " Sector: " + std::to_string(sector));

        terminalView.println(
            " Blocks read: " +
            std::to_string(snapshot.blocks.size()) + "/" +
            std::to_string(snapshot.geometry.blockCount));

        terminalView.println(
            " Result: " + rfidService.statusMessage(result));

        if (result == RfidResult::Success &&
            snapshot.blocks.size() == snapshot.geometry.blockCount) {

            terminalView.println("");

            for (const auto& block : snapshot.blocks) {
                char number[4];
                snprintf(number, sizeof(number), "%03u",
                        static_cast<unsigned>(block.index));

                std::string row = std::string(number) + ": ";

                for (size_t i = 0; i < block.bytes.size(); ++i) {
                    row += block.trailer && (i < 6 || i >= 10)
                        ? "--"
                        : argTransformer.toHex(block.bytes[i]);
                }

                terminalView.println(row);
            }

            terminalView.println("\nRFID: Sector complete.\n");
            return;
        }

        terminalView.println("");
    }

    terminalView.println("\nRFID Read: Stopped by user.\n");
}

/*
Write
*/
void RfidController::handleWrite(const TerminalCommand&) {
    std::vector<std::string> choices = {
        " UID (magic card)",
        " Block/Page data"
    };

    int sel = userInputManager.readValidatedChoiceIndex("Choose write option", choices, 0);

    if (sel == 0) handleWriteUid();
    else          handleWriteBlock();
}

/*
Write UID
*/
void RfidController::handleWriteUid() {
    terminalView.println("\n [INFORMATION]");
    terminalView.println(" This will clone the UID of a MIFARE Classic tag.");
    terminalView.println(" Make sure you use a magic card with writable UID.\n");

    // The implemented magic-card block-0 format supports four-byte UIDs.
    std::string uidHex = userInputManager.readValidatedHexString(
        "UID (4 bytes)", /*numBytes*/0, /*ignoreLen*/true, /*digitsPerItem*/2
    );

    // Validate length
    std::string uidHexClean = uidHex;
    uidHexClean.erase(std::remove(uidHexClean.begin(), uidHexClean.end(), ' '), uidHexClean.end());
    size_t uidLen = uidHexClean.size() / 2;
    if (uidLen != 4) {
        terminalView.println("Invalid UID length. Supports 4-byte UIDs.\n");
        return;
    }
    rfidService.setUid(uidHexClean);

    // SAK (1 byte hex)
    std::string sakHex = userInputManager.readValidatedHexString("SAK (1 byte, e.g., 08)", 1, false, 2);
    rfidService.setSak(sakHex);

    // ATQA (2 bytes hex)
    std::string atqaHex = userInputManager.readValidatedHexString("ATQA (2 bytes, e.g., 00 04)", 2, false, 2);
    rfidService.setAtqa(atqaHex);

    // Parse defined fields
    rfidService.parseData();

    // Wait for user to place the card
    terminalView.println("RFID Write UID: Place the MAGIC card. Press [ENTER] to cancel.\n");
    while (true) {
        // User enter press
        int ch = terminalInput.readChar();
        if (ch == '\n' || ch == '\r') {
            terminalView.println("RFID Write UID: Stopped by user.\n");
            return;
        }

        // Write UID
        RfidResult rc = rfidService.clone(false); // dont check sak
        if (rc == RfidResult::Success) {
            terminalView.println("RFID Write UID: Done.\n");
            return;
        } else if (rc == RfidResult::TagNotPresent) {
            utilityService.sleepMs(5);
            continue;
        } else {
            terminalView.println("-> " + rfidService.statusMessage(rc));
            terminalView.println("RFID Write: Place the tag... Press [ENTER] to cancel.");
            terminalView.println("");
            utilityService.sleepMs(300);
            continue;
        }
    }
}

/*
Write Block
*/
void RfidController::handleWriteBlock() {
    auto modes = rfidService.getTagTypes();
    int mode = userInputManager.readValidatedChoiceIndex(
        "Target tag type", modes, 0);

    size_t bytesPerItem = 16;
    bool classic = false;
    MifareClassicKey key;

    if (mode == 0) {
        auto fam = rfidService.getMifareFamily();
        int family = userInputManager.readValidatedChoiceIndex(
            "Target tag family", fam, 0);

        classic = family == 0;
        bytesPerItem = classic ? 16 : 4;
    }

    auto selectKey = [&]() -> bool {
        MifareClassicKey selectedKey;

        int selection = userInputManager.readValidatedChoiceIndex(
            "Authentication",
            {" Factory (Key A)", " Known Key A", " Known Key B"},
            0
        );

        selectedKey.classicOnly = true;
        selectedKey.useKeyB = selection == 2;

        if (selection != 0) {
            std::string hex = userInputManager.readValidatedHexString(
                selectedKey.useKeyB ? "Key B" : "Key A",
                6, false, 2
            );

            if (!argTransformer.parseHexBytes(
                    hex, selectedKey.bytes,
                    sizeof(selectedKey.bytes))) {
                terminalView.println("Invalid key.\n");
                return false;
            }
        }

        key = selectedKey;
        return true;
    };

    if (classic && !selectKey()) return;

    int index = 4;
    std::string hex;
    std::optional<RfidWriteSession> session;

    auto selectData = [&]() {
        index = userInputManager.readValidatedInt(
            bytesPerItem == 16 ? "Block index" : "Page index",
            index, 0, 255
        );

        hex = userInputManager.readValidatedHexString(
            bytesPerItem == 16 ? "Data (16 bytes)" : "Data (4 bytes)",
            bytesPerItem, false, 2
        );
    };

    const auto prepareWrite = [&]() {
        if (!classic) {
            rfidService.loadDump("Page " + std::to_string(index) + ": " + hex + "\n");
            return true;
        }
        std::array<uint8_t, 16> data{};
        size_t length = 0;
        if (!RfidData::parseHex(hex, data.data(), data.size(), length) || length != data.size()) {
            terminalView.println("Invalid block data.\n");
            return false;
        }
        session.emplace(key, index, data);
        return true;
    };

    selectData();
    if (!prepareWrite()) return;

    terminalView.println("RFID Write: Approach the target tag.");
    terminalView.println("Press [ENTER] to stop.\n");
    uint32_t lastPollEnd = 0;
    bool waiting = false;

    while (true) {
        int ch = terminalInput.readChar();

        if (ch == '\n' || ch == '\r' || ch == 27) {
            if (session && session->uncertainWrite)
                terminalView.println(" Last write not verified.");
            terminalView.println("RFID Write: Stopped by user.\n");
            return;
        }

        if (waiting && utilityService.nowMs() - lastPollEnd < 300) {
            utilityService.sleepMs(1);
            continue;
        }
        const auto rc = session ? rfidService.pollWrite(*session) : rfidService.write(mode, key);
        if (session && session->recovering && !session->stopped) {
            lastPollEnd = utilityService.nowMs();
            if (!waiting) {
                showClassicIssue(*session, rc);
                terminalView.println("Retrying... Press [ENTER] to stop");
            }
            waiting = true;
            continue;
        }
        waiting = false;

        if (rc == RfidResult::Success && (!session || session->complete)) {
            terminalView.println("RFID Write: Done.\n");
            return;
        }

        if (rc == RfidResult::TagNotPresent) {
            utilityService.sleepMs(5);
            continue;
        }

        if (session) {
            showClassicIssue(*session, rc);
            if (rc == RfidResult::TagNotMatch || session->uncertainWrite) {
                if (session->uncertainWrite) terminalView.println(" Last write not verified.");
                terminalView.println("RFID Write: Stopped.\n");
                return;
            }
        } else {
            terminalView.println("\n -> " + rfidService.statusMessage(rc));
        }
        terminalView.println("");

        std::vector<std::string> actions = {
            " Retry",
            " Edit block and data"
        };

        if (classic) {
            actions.push_back(" Change key");
        }

        actions.push_back(" Cancel");

        int action = userInputManager.readValidatedChoiceIndex(
            "Choose action",
            actions,
            static_cast<int>(actions.size()) - 1
        );

        if (action == static_cast<int>(actions.size()) - 1) {
            terminalView.println("RFID Write: Cancelled.\n");
            return;
        }

        if (action == 1) {
            selectData();
        } else if (classic && action == 2) {
            if (!selectKey()) return;
        }

        if (!prepareWrite()) return;

        terminalView.println(
            "\nRFID Write: Approach the same target tag.\n");
    }
}

void RfidController::showClassicIssue(const RfidClassicSession& session, RfidResult result) {
    if (!session.failureStage) {
        terminalView.println(" " + rfidService.statusMessage(result));
        return;
    }
    std::string message = " S" + std::to_string(RfidData::classicSector(session.nextBlock)) +
        " B" + std::to_string(session.nextBlock) + ": " + session.failureStage;
    if (session.pn532Status >= 0)
        message += " 0x" + argTransformer.toHex(static_cast<uint8_t>(session.pn532Status));
    terminalView.println(message);
}

/*
Erase
*/
void RfidController::handleErase(const TerminalCommand&) {
    terminalView.println("\n [INFORMATION]");
    terminalView.println(" Erase all data blocks using factory keys");
    terminalView.println(" or provide a known authentication key.");
    terminalView.println(" Key format: 6 bytes (FF FF FF FF FF FF).\n");    

    auto fam = rfidService.getMifareFamily();

    int family = userInputManager.readValidatedChoiceIndex(
        "Target tag family", fam, 0);

    const bool classic = family == 0;

    MifareClassicKey key;

    auto selectKey = [&]() -> bool {
        MifareClassicKey selectedKey;

        int selection = userInputManager.readValidatedChoiceIndex(
            "Authentication",
            {" Factory (Key A)", " Known Key A", " Known Key B"},
            0
        );

        selectedKey.classicOnly = true;
        selectedKey.useKeyB = selection == 2;

        if (selection != 0) {
            std::string hex = userInputManager.readValidatedHexString(
                selectedKey.useKeyB ? "Key B" : "Key A",
                6, false, 2
            );

            if (!argTransformer.parseHexBytes(
                    hex, selectedKey.bytes,
                    sizeof(selectedKey.bytes))) {
                terminalView.println("Invalid key.\n");
                return false;
            }
        }

        key = selectedKey;
        return true;
    };

    if (classic && !selectKey()) return;

    if (!userInputManager.readYesNo(
            classic ? "Erase all data blocks?" :
                      "RFID Erase: This operation will ERASE the tag. Continue?", false)) {
        terminalView.println("Aborted.\n");
        return;
    }

    if (classic) {
        RfidEraseSession session{key};
        constexpr uint32_t detectionIntervalMs = 300;
        uint32_t lastPollEnd = utilityService.nowMs() - detectionIntervalMs;
        unsigned lastConfirmed = 0;
        bool waiting = false;

        terminalView.println("\nRFID Erase: Approach your tag.\n");
        auto showProgress = [&]() {
            terminalView.println(" " + std::to_string(session.confirmed) + "/" +
                std::to_string(session.totalWritable) + " data blocks erased.");
        };
        while (true) {
            const int ch = terminalInput.readChar();
            if (ch == '\n' || ch == '\r') {
                if (session.authorized && (!lastConfirmed || waiting)) showProgress();
                if (session.uncertainWrite) terminalView.println(" Last write not verified.");
                terminalView.println("RFID Erase: Stopped by user.\n");
                return;
            }
            // Only pace discovery and recovery. Keep an active card selected
            // between batches while still checking for cancellation each time.
            if ((session.uid.empty() || session.recovering) &&
                utilityService.nowMs() - lastPollEnd < detectionIntervalMs) {
                utilityService.sleepMs(1);
                continue;
            }
            const auto result = rfidService.pollErase(session);
            lastPollEnd = utilityService.nowMs();

            const bool progressed = session.confirmed != lastConfirmed;
            if (progressed) {
                lastConfirmed = session.confirmed;
                showProgress();
            }
            if (session.complete && result == RfidResult::Success) {
                terminalView.println("RFID Erase: Done.\n");
                return;
            }
            if (session.stopped || (result != RfidResult::Success &&
                result != RfidResult::TagNotPresent && !session.recovering)) {
                showClassicIssue(session, result);
                if (session.authorized && !progressed) showProgress();
                if (session.uncertainWrite) terminalView.println(" Last write not verified.");
                terminalView.println("RFID Erase: Stopped.\n");
                return;
            }
            if (session.recovering) {
                if (!waiting || progressed) {
                    showClassicIssue(session, result);
                    terminalView.println("Retrying... Press [ENTER] to stop");
                }
                waiting = true;
                utilityService.sleepMs(1);
                continue;
            }
            if (result == RfidResult::TagNotPresent) {
                utilityService.sleepMs(1);
                continue;
            }
            if (waiting) {
                terminalView.println(" Erase resumed.");
                waiting = false;
            }
            if (!session.authorized && !session.uid.empty()) {
                terminalView.println(" UID: " + session.uid);
                terminalView.println(" Type: " + session.type);
                terminalView.println(" Data blocks: " + std::to_string(session.totalWritable));
                terminalView.println(" Block 0 and trailers excluded.");
                // The user confirmed before presenting the card. Only the
                // first selected identity is authorized for this session.
                session.authorized = true;
            }
            utilityService.sleepMs(1);
        }
    }

    terminalView.println(
        "RFID Erase: Approach the tag to erase. Press [ENTER] to stop.\n");

    while (true) {
        int ch = terminalInput.readChar();

        if (ch == '\n' || ch == '\r' || ch == 27) {
            terminalView.println("RFID Erase: Stopped by user.\n");
            return;
        }

        RfidResult rc = rfidService.erase(key, !classic);

        if (rc == RfidResult::Success) {
            terminalView.println("RFID Erase: Done.\n");
            return;
        }

        if (rc == RfidResult::TagNotPresent) {
            utilityService.sleepMs(5);
            continue;
        }

        terminalView.println(
            "\n -> " + rfidService.statusMessage(rc));

        terminalView.println(
            " Erase interrupted. Data may be partially erased.\n");

        std::vector<std::string> actions = {
            " Retry"
        };

        if (classic) {
            actions.push_back(" Change key");
        }

        actions.push_back(" Cancel");

        int action = userInputManager.readValidatedChoiceIndex(
            "Choose action",
            actions,
            static_cast<int>(actions.size()) - 1
        );

        if (action == static_cast<int>(actions.size()) - 1) {
            terminalView.println("RFID Erase: Cancelled.\n");
            return;
        }

        if (classic && action == 1) {
            if (!selectKey()) return;
        }

        if (!userInputManager.readYesNo(
                "Retry erase on the same tag?", false)) {
            terminalView.println("RFID Erase: Cancelled.\n");
            return;
        }

        terminalView.println(
            "\nRFID Erase: Approach the same target tag.\n");
    }
}

/*
Clone
*/
void RfidController::handleClone(const TerminalCommand&) {

    terminalView.println("\n [INFORMATION]");
    terminalView.println(" This will clone the UID of a MIFARE Classic tag.");
    terminalView.println(" Make sure you use a magic card with writable UID.\n");

    const auto modes = rfidService.getTagTypes();
    const int mode = 0; // mifare

    constexpr uint32_t pollIntervalMs = 300;
    uint32_t lastPoll = utilityService.nowMs() - pollIntervalMs;

    bool waitingForTarget = false;
    bool warned = false;
    std::string sourceUid;

    terminalView.println("Waiting for SOURCE... Press [ENTER] to stop.");

    while (true) {
        const int ch = terminalInput.readChar();

        if (ch == '\n' || ch == '\r' || ch == 27) {
            terminalView.println("RFID UID Clone: Stopped by user.\n");
            return;
        }

        if (utilityService.nowMs() - lastPoll < pollIntervalMs) {
            utilityService.sleepMs(1);
            continue;
        }

        lastPoll = utilityService.nowMs();

        if (!waitingForTarget) {
            const auto result = rfidService.read(mode);

            if (result == RfidResult::TagNotPresent ||
                result == RfidResult::Failure) {
                continue;
            }

            if (result != RfidResult::Success) {
                terminalView.println(
                    " -> " + rfidService.statusMessage(result));
                return;
            }

            sourceUid = rfidService.uid();

            terminalView.println(" [SRC] UID   : " + sourceUid);
            terminalView.println("       ATQA  : " + rfidService.atqa());
            terminalView.println("       SAK   : " + rfidService.sak());
            terminalView.println("       Type  : " + rfidService.piccType());
            terminalView.println("\nRemove SOURCE.");

            if (!userInputManager.readYesNo("Ready to clone?",true)) {
                terminalView.println("RFID UID Clone: Cancelled.\n");
                return;
            }

            terminalView.println(
                "\nWaiting for TARGET... Press [ENTER] to stop.");

            waitingForTarget = true;
            lastPoll = utilityService.nowMs();
            continue;
        }

        RfidTarget target;
        const auto detected = rfidService.pollTarget(target);

        if (detected == RfidResult::TagNotPresent ||
            detected == RfidResult::Failure) {
            continue;
        }

        if (detected == RfidResult::TagNotMatch) {
            if (!warned) {
                terminalView.println("Incompatible TARGET. Waiting...");
                warned = true;
            }
            continue;
        }

        if (detected != RfidResult::Success) {
            terminalView.println(
                " -> " + rfidService.statusMessage(detected));
            return;
        }

        std::string targetUid;

        for (auto byte : target.uid) {
            if (!targetUid.empty()) targetUid += " ";
            targetUid += argTransformer.toHex(byte);
        }

        if (targetUid == sourceUid) {
            continue;
        }

        terminalView.println("[TARGET] UID: " + targetUid);

        const auto result = rfidService.clone(true, &target);

        if (result == RfidResult::Success) {
            terminalView.println("RFID UID Clone: Done.\n");
        } else if (result == RfidResult::TagNotMatch) {
            terminalView.println("TARGET changed. Stopped.\n");
        } else if (result == RfidResult::TagNotPresent) {
            utilityService.sleepMs(5);
        } else {
            terminalView.println("-> " + rfidService.statusMessage(result));
            terminalView.println("RFID Clone: Place the TARGET... Press [ENTER] to cancel.");
            terminalView.println("");
            utilityService.sleepMs(300);
            continue;
        }

        return;
    }
}

void RfidController::scanTag(
    const TerminalCommand& cmd,
    int mode,
    const MifareClassicKey& key
) {
    const bool wide = cmd.getSubcommand() == "wide";

    RfidScan scan{mode, key};

    constexpr uint32_t scanIntervalMs = 300;
    uint32_t lastScanEnd = 0;

    std::string lastDumpUid;
    std::string lastTagUid, lastTagSak, lastTagAtqa, lastTagType;

    int lastCount = -1;
    int lastTotal = -1;
    unsigned lastRetries = 0;

    RfidResult lastResult = RfidResult::Failure;

    terminalView.println("\nRFID: Waiting for tag... Press [ENTER] to stop.\n");

    while (true) {
        const int ch = terminalInput.readChar();

        if (ch == '\n' || ch == '\r' || ch == 27) {
            break;
        }

        if (utilityService.nowMs() - lastScanEnd >= scanIntervalMs) {
            if (rfidService.pollScan(scan) != RfidResult::Success) {
                if (!scan.pending) {
                    lastDumpUid.clear();
                    lastTagUid.clear();
                }
            } else {
                const auto uid = rfidService.uid();
                const auto sak = rfidService.sak();
                const auto atqa = rfidService.atqa();
                const auto type = rfidService.piccType();
                const auto result = rfidService.dataReadResult();

                const int count = rfidService.dataPages();
                const int total = rfidService.totalPages();
                const unsigned retries = rfidService.readRetries();

                const bool newTag =
                    lastTagUid.empty() ||
                    uid != lastTagUid ||
                    sak != lastTagSak ||
                    atqa != lastTagAtqa ||
                    type != lastTagType;

                const bool changed =
                    newTag ||
                    result != lastResult ||
                    count != lastCount ||
                    total != lastTotal ||
                    retries != lastRetries;

                if (newTag || result != RfidResult::Success) {
                    lastDumpUid.clear();
                }

                if (changed) {
                    showReadResult(key, newTag);
                }

                if (lastDumpUid.empty() && showReadDump(wide)) {
                    lastDumpUid = uid;
                }

                lastTagUid = uid;
                lastTagSak = sak;
                lastTagAtqa = atqa;
                lastTagType = type;
                lastResult = result;
                lastCount = count;
                lastTotal = total;
                lastRetries = retries;
            }

            lastScanEnd = utilityService.nowMs();
        }

        utilityService.sleepMs(1);
    }

    terminalView.println("\nRFID: Stopped by user.\n");
}

void RfidController::showSectorReport() {
    terminalView.println("\n Sector report:");

    for (const auto& sector : rfidService.sectorResults()) {
        std::string status;

        switch (sector.status) {
            case RfidSectorStatus::Complete:
                status = "Complete";
                break;

            case RfidSectorStatus::Partial:
                status = "Partial";
                break;

            case RfidSectorStatus::AuthenticationError:
                status = "Authentication failed";
                break;

            case RfidSectorStatus::CommunicationError:
                status = "Communication error";
                break;

            case RfidSectorStatus::ReadError:
                status = "Read failed";
                break;

            default:
                status = "Not read";
                break;
        }

        terminalView.println(
            " S" + std::to_string(sector.sector) +
            ": " + std::to_string(sector.blocksRead) +
            "/" + std::to_string(sector.blockCount) +
            " blocks - " + status
        );
    }

    terminalView.println("");
}

void RfidController::showReadResult(const MifareClassicKey& key, bool showIdentity) {
    // Raw terminal writes must reset the cursor column as well as advance the row.
    const auto line = [this](const std::string& text) { terminalView.print(text + "\r\n"); };
    const auto sak = rfidService.sak();
    if (showIdentity) {
        line(" UID: " + rfidService.uid());
        line(" ATQA: " + rfidService.atqa());
        line(" SAK: " + sak);
        line(" Type: " + rfidService.piccType());
    }

    const auto result = rfidService.dataReadResult();
    const int count = rfidService.dataPages();
    const int total = rfidService.totalPages();
    std::string message;
    if (total > 0) {
        message = " " + std::to_string(count) + "/" + std::to_string(total);
        message += sak == "00" ? " pages read." : " blocks read.";
    }
    const unsigned retries = rfidService.readRetries();
    if (result == RfidResult::Success && retries) {
        message += " Retries: " + std::to_string(retries) + ".";
    }
    if (!message.empty()) line(message);
    if (result == RfidResult::AuthenticationError) {
        std::string failure = retries ? " Re-auth " : " Auth ";
        failure += key.useKeyB ? "B" : "A";
        failure += " failed (S" + std::to_string(RfidData::classicSector(count));
        failure += " B" + std::to_string(count) + ").";
        line(failure);
    } else if (result == RfidResult::TagNotPresent) {
        line(" Lost contact during read.");
    } else if (result == RfidResult::TagNotMatch && total > 0) {
        line(" Different tag detected.");
        line(" Read stopped.");
    } else if (result == RfidResult::Failure) {
        if (total <= 0 || rfidService.piccType() == "FeliCa") line(" Memory read failed.");
        else line(std::string(" Read failed at ") + (sak == "00" ? "page " : "block ") +
                        std::to_string(count) + ".");
    } else if (result == RfidResult::NotImplemented) {
        line(" Memory read not supported.");
    } else if (result != RfidResult::Success || total == 0) {
        line(" " + rfidService.statusMessage(result));
    }
    if (result != RfidResult::Success && retries) line(" Retries: " + std::to_string(retries) + ".");
    line("");
}

bool RfidController::showReadDump(bool wide) {
    const int total = rfidService.totalPages();
    if (rfidService.dataReadResult() != RfidResult::Success || total <= 0 ||
        rfidService.dataPages() != total) return false;

    const auto sak = rfidService.sak();
    const bool classic = sak == "08" || sak == "09" || sak == "18";
    const bool pages = sak == "00";
    const size_t width = pages ? 4 : 16;
    const bool compact = !wide || state.getTerminalMode() == TerminalTypeEnum::Standalone;

    // Validate the entire snapshot before emitting any rows to the terminal.
    std::vector<RfidData::Block> blocks;
    blocks.reserve(total);
    if (!RfidData::parseDump(rfidService.readDump(), blocks) || blocks.size() != size_t(total)) {
        terminalView.println("RFID: Incomplete memory dump.\n");
        return false;
    }
    for (size_t i = 0; i < blocks.size(); ++i) {
        if (blocks[i].index != i || blocks[i].size != width) {
            terminalView.println("RFID: Invalid memory dump.\n");
            return false;
        }
    }

    // Use CRLF even inside a chunk: print() sends its contents verbatim.
    std::string output = "[DUMP] " + std::to_string(total) + (pages ? " pages" : " blocks") +
                         " x " + std::to_string(width) + " bytes\r\n";
    if (!compact) {
        output += "            ";
        for (size_t i = 0; i < width; ++i) output += argTransformer.toHex(i) + " ";
        output += " | ASCII\r\n";
    }
    unsigned sector = 0;
    for (const auto& block : blocks) {
        const unsigned index = block.index;
        if (classic && (index == 0 || RfidData::classicSector(index) != sector)) {
            sector = RfidData::classicSector(index);
            output += " Sector " + std::to_string(sector) + "\r\n";
        }
        char number[4];
        std::snprintf(number, sizeof(number), "%03u", index);
        if (compact) {
            // A 16-byte row fits on the Cardputer display without wrapping.
            output += std::string(number) + ": ";
            for (size_t i = 0; i < width; ++i) output += argTransformer.toHex(block.bytes[i]);
        } else {
            output += pages ? " Page  " : " Block ";
            output += std::string(number) + "  ";
            output += argTransformer.formatHexAscii(block.bytes.data(), width, true, width);
        }
        output += "\r\n";
        if (output.size() >= 512) {
            terminalView.print(output);
            output.clear();
        }
    }
    output += "\r\n";
    terminalView.print(output);
    return true;
}

/*
Config
*/
void RfidController::handleConfig() {
    terminalView.println("RFID Configuration:");

    auto forbidden = state.getProtectedPins();

    uint8_t sda = userInputManager.readValidatedPinNumber("PN532 SDA GPIO", state.getRfidSdaPin(), forbidden);
    state.setRfidSdaPin(sda);
    forbidden.push_back(sda);

    uint8_t scl = userInputManager.readValidatedPinNumber("PN532 SCL GPIO", state.getRfidSclPin(), forbidden);
    state.setRfidSclPin(scl);
    forbidden.push_back(scl);

    // Configure + begin
    rfidService.configure(sda, scl);
    bool ok = rfidService.begin();

    if (!ok) {
        terminalView.println("\n ❌ RFID: PN532 failed to initialize. Check wiring.\n");
        configured = false;
    } else {
        terminalView.println("\n ✅ RFID: PN532 module detected and initialized.\n");
        configured = true;
    }
}

/*
Help
*/
void RfidController::handleHelp() {
    terminalView.println("\nUnknown command. Available RFID commands:");
    helpShell.run(state.getCurrentMode(), false);
}

/*
Ensure Configuration
*/
void RfidController::ensureConfigured() {
    if (!configured) {
        handleConfig();
        return;
    }

    // Reapply
    rfidService.configure(state.getRfidSdaPin(), state.getRfidSclPin());
    rfidService.begin();
}
