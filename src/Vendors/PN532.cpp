/**
 * @file PN532.cpp
 * @author Rennan Cockles (https://github.com/rennancockles)
 * @brief Read and Write RFID tags using PN532 module
 * @version 0.1 (modified for ESP32 BitPirate)
 * @date 2024-08-19
 */

#include "PN532.h"
#include <algorithm>

String hexToStr(const uint8_t *data, uint8_t len, char separator = ' ') {
    String str = "";

    for (size_t i = 0; i < len; i++) {
        str += separator;
        if (data[i] < 0x10) str += '0';
        str += String(data[i], HEX);
    }

    str.trim();
    str.toUpperCase();
    return str;
}

PN532::PN532(CONNECTION_TYPE connection_type) {
    _connection_type = connection_type;
    _use_i2c = (connection_type == I2C || connection_type == I2C_SPI);
}

bool PN532::begin(uint8_t sda, uint8_t scl) {
    #ifdef DEVICE_TEMBEDS3CC1101
        pinMode(TEMBEDS3PN532_IRQ, OUTPUT);
        digitalWrite(TEMBEDS3PN532_IRQ, HIGH);
        delay(100);
    #endif

    Wire.begin(sda, scl);

    bool i2c_check = true;
    if (_use_i2c) {
        Wire.beginTransmission(PN532_I2C_ADDRESS);
        int error = Wire.endTransmission();
        i2c_check = (error == 0);
        if (!i2c_check) {
            return false;
        }
    }

    nfc.setInterface(sda, scl);
    if (!nfc.begin()) return false;

    uint32_t versiondata = nfc.getFirmwareVersion();

    if (versiondata == 0) return false;

    // Each host poll owns a finite detection transaction. With the PN532
    // factory retry setting (0xFF), the old request can remain outstanding
    // after a host timeout and interfere with subsequent command responses.
    return nfc.setPassiveActivationRetries(0x01);
}

String PN532::readDiagnostics() const {
    using Status = Adafruit_PN532::DetectionStatus;
    const char* detection = "not run";
    switch (nfc.lastDetectionStatus()) {
        case Status::NotRun: break;
        case Status::CommandFailed: detection = "command/ACK/response failed"; break;
        case Status::AwaitingResponse: detection = "awaiting response"; break;
        case Status::TransportError: detection = "transport read failed"; break;
        case Status::InvalidFrame: detection = "invalid response frame"; break;
        case Status::NoTarget: detection = "no target in response"; break;
        case Status::TargetFound: detection = "target detected"; break;
    }
    String result = "Detection: ";
    result += detection;
    result += "; last auth response: ";
    const int auth = nfc.lastAuthenticationStatus();
    if (auth < 0) result += "unavailable";
    else {
        result += "0x";
        if (auth < 16) result += '0';
        result += String(auth, HEX);
    }
    return result;
}

std::vector<RfidSectorResult> PN532::sectorResults() const {
    if (!_classicReportAvailable) return {};
    RfidSectorStatus status = RfidSectorStatus::NotRead;
    switch (pageReadStatus) {
        case TAG_AUTH_ERROR: status = RfidSectorStatus::AuthenticationError; break;
        case TAG_NOT_PRESENT: status = RfidSectorStatus::CommunicationError; break;
        case FAILURE: status = RfidSectorStatus::ReadError; break;
        default: break;
    }
    return RfidSectorReport::fromContiguousRead(totalPages, dataPages, status);
}

int PN532::pollScan(RfidScan& scan) {
    // Keep the existing contiguous dump during short interruptions. No
    // second buffer and no cross-command cache of tag contents or keys.
    constexpr unsigned maxMissedPolls = 8;
    if (scan.pending || scan.complete) {
        const int selected = reselect_classic_tag();
        if (selected != SUCCESS) {
            if (scan.complete || selected == TAG_NOT_MATCH || ++scan.missedPolls >= maxMissedPolls) {
                scan.complete = false;
                scan.pending = false;
                clearSectorReport();
                dataPages = totalPages = 0;
                strAllPages = "";
                pageReadStatus = selected;
                pageReadSuccess = false;
            }
            return selected;
        }
        if (scan.complete) return SUCCESS;
        _readRetries = 0;
        auto key = scan.key;
        pageReadStatus = read_mifare_classic_data_blocks(key);
        pageReadSuccess = pageReadStatus == SUCCESS;
    } else {
        const int result = read(scan.mode, scan.key);
        if (result != SUCCESS) return result;
    }

    scan.missedPolls = 0;
    const bool classic = scan.mode == PN532_MIFARE_ISO14443A && RfidData::classicBlockCount(uid.sak);
    scan.pending = classic && dataPages > 0 && dataPages < totalPages && pageReadStatus != TAG_NOT_MATCH;
    scan.complete = classic && pageReadSuccess && dataPages == totalPages;
    return SUCCESS;
}

// Single-sector inspection with the explicitly selected credential.
// This operation does not replace the full-card scan/dump state.
int PN532::readSector(unsigned sector, MifareClassicKey key,
                      RfidSingleSector::Snapshot& snapshot) {
    snapshot = {};
    snapshot.sector = sector;
    if (sector >= 40) return INVALID_DATA;
    // Bound detection recovery before any authentication takes place.
    // Do not turn an ambiguous command failure into an authentication retry.
    using DetectionStatus = Adafruit_PN532::DetectionStatus;
    constexpr unsigned maxDetectionRetries = 5;
    for (unsigned attempt = 0;; ++attempt) {
        if (!nfc.startPassiveTargetIDDetection(PN532_MIFARE_ISO14443A))
            return TAG_NOT_PRESENT; // Existing contract for an ambiguous poll timeout.
        if (nfc.readDetectedPassiveTargetID()) break;
        const auto detection = nfc.lastDetectionStatus();
        if (detection == DetectionStatus::NoTarget) return TAG_NOT_PRESENT;
        if (attempt >= maxDetectionRetries ||
            (detection != DetectionStatus::TransportError &&
             detection != DetectionStatus::InvalidFrame)) return FAILURE;
        delay(50);
    }
    auto target = nfc.targetUid;
    if (target.size != 4 && target.size != 7) return NOT_IMPLEMENTED;
    snapshot.uid = hexToStr(target.uidByte, target.size).c_str();
    snapshot.sak = hexToStr(&target.sak, 1).c_str();
    snapshot.atqa = hexToStr(target.atqaByte, 2).c_str();
    snapshot.type = nfc.PICC_GetTypeName(target.sak).c_str();
    snapshot.geometry = RfidSingleSector::layout(target.sak, sector);
    if (!snapshot.geometry.sectorCount) return NOT_IMPLEMENTED;
    if (!snapshot.geometry.blockCount) return INVALID_DATA;

    const unsigned first = snapshot.geometry.firstBlock;
    const unsigned count = snapshot.geometry.blockCount;
    const bool authenticated = nfc.mifareclassic_AuthenticateBlock(
        target.uidByte, target.size, first, key.useKeyB, key.bytes);
    const int authStatus = nfc.lastAuthenticationStatus();
    // A boolean success alone is insufficient if the response was not validated.
    // Never retry authentication here, even when the response is ambiguous.
    if (authStatus == 0x14) return TAG_AUTH_ERROR;
    if (!authenticated || authStatus != 0) return FAILURE;
    snapshot.blocks.reserve(count);
    for (unsigned offset = 0; offset < count; ++offset) {
        RfidSingleSector::Block block;
        block.index = first + offset;
        block.trailer = offset + 1 == count;
        if (!nfc.mifareclassic_ReadDataBlock(static_cast<uint8_t>(block.index), block.bytes.data()))
            return FAILURE;
        // Keep access bits, but do not expose stored trailer key material.
        if (block.trailer) {
            std::fill_n(block.bytes.begin(), 6, 0);
            std::fill_n(block.bytes.begin() + 10, 6, 0);
        }
        snapshot.blocks.push_back(block);
    }
    return SUCCESS;
}

int PN532::read(int cardBaudRate, MifareClassicKey key) {
    clearSectorReport();
    _readRetries = 0;
    pageReadStatus = FAILURE;
    pageReadSuccess = false;
    dataPages = totalPages = 0;
    _type2Layout = {};
    strAllPages = "";

    if (cardBaudRate == PN532_MIFARE_ISO14443A) {
        if (!nfc.startPassiveTargetIDDetection(cardBaudRate)) return TAG_NOT_PRESENT;
        if (!nfc.readDetectedPassiveTargetID()) return FAILURE;
        format_data();
        set_uid();
    } else {
        uint16_t sys_code = 0xFFFF; // Default sys code for FeliCa
        uint8_t req_code = 0x01;    // Default request code for FeliCa
        uint8_t idm[8];
        uint8_t pmm[8];
        uint16_t sys_code_res;
        if (!nfc.felica_Polling(sys_code, req_code, idm, pmm, &sys_code_res)) { return TAG_NOT_PRESENT; }
        format_data_felica(idm, pmm, sys_code_res);
    }

    if (key.classicOnly && (cardBaudRate != PN532_MIFARE_ISO14443A ||
                            !RfidData::classicBlockCount(uid.sak))) {
        pageReadStatus = NOT_IMPLEMENTED;
        return SUCCESS;
    }

    pageReadStatus = read_data_blocks(key);
    pageReadSuccess = pageReadStatus == SUCCESS;
    // Keep the original identity and only refine the Type 2 model.
    if (_type2Layout.totalPages) printableUID.picc_type = _type2Layout.name;
    return SUCCESS;
}

int PN532::pollTarget(RfidTarget& target) {
    // Passive discovery only. Keep the saved source and its dump untouched.
    target = {};
    if (uid.size != 4 || !RfidData::classicBlockCount(uid.sak)) return NOT_IMPLEMENTED;
    if (!nfc.startPassiveTargetIDDetection()) return FAILURE;
    if (!nfc.readDetectedPassiveTargetID()) {
        return nfc.lastDetectionStatus() == Adafruit_PN532::DetectionStatus::NoTarget
            ? TAG_NOT_PRESENT : FAILURE;
    }
    const auto& detected = nfc.targetUid;
    if (detected.size != target.uid.size() || detected.sak != uid.sak) return TAG_NOT_MATCH;
    if (memcmp(detected.uidByte, uid.uidByte, uid.size) == 0) return TAG_NOT_PRESENT;
    std::copy_n(detected.uidByte, target.uid.size(), target.uid.begin());
    std::copy_n(detected.atqaByte, target.atqa.size(), target.atqa.begin());
    target.sak = detected.sak;
    return SUCCESS;
}

int PN532::clone(bool checkSak, const RfidTarget* confirmed) {
    clearSectorReport();
    // This block-0 layout is for four-byte MIFARE Classic UIDs only.
    if (uid.size != 4 || !RfidData::classicBlockCount(uid.sak)) return NOT_IMPLEMENTED;
    // A confirmation applies only to the card that was displayed. Check it
    // again after any re-selection, including a change during the prompt.
    const auto matchesConfirmation = [&]() {
        const auto& current = nfc.targetUid;
        return !confirmed || (current.size == confirmed->uid.size() &&
            current.sak == confirmed->sak &&
            std::equal(confirmed->uid.begin(), confirmed->uid.end(), current.uidByte) &&
            std::equal(confirmed->atqa.begin(), confirmed->atqa.end(), current.atqaByte));
    };
    if (!nfc.startPassiveTargetIDDetection()) return TAG_NOT_PRESENT;
    if (!nfc.readDetectedPassiveTargetID()) return confirmed ? TAG_NOT_PRESENT : FAILURE;
    if (!matchesConfirmation()) return TAG_NOT_MATCH;
    if (nfc.targetUid.size != 4 || !RfidData::classicBlockCount(nfc.targetUid.sak)) return TAG_NOT_MATCH;
    if (checkSak && nfc.targetUid.sak != uid.sak) return TAG_NOT_MATCH;

    uint8_t data[16];
    byte bcc = 0;
    int i;
    for (i = 0; i < uid.size; i++) {
        data[i] = uid.uidByte[i];
        bcc = bcc ^ uid.uidByte[i];
    }
    data[i++] = bcc;
    data[i++] = uid.sak;
    data[i++] = uid.atqaByte[1];
    data[i++] = uid.atqaByte[0];
    byte tmp = 0;
    while (i < 16) data[i++] = 0x62 + tmp++;
    if (nfc.mifareclassic_WriteBlock0(data)) {
        return SUCCESS;
    } else {
        // Backdoor failed, try direct write
        bool detected = false;
        for (unsigned attempt = 0; attempt < 5 && !detected; ++attempt) {
            detected = nfc.startPassiveTargetIDDetection() && nfc.readDetectedPassiveTargetID();
            delay(10);
        }
        if (!detected) return confirmed ? FAILURE : TAG_NOT_PRESENT;
        if (!matchesConfirmation()) return TAG_NOT_MATCH;
        if (nfc.targetUid.size != 4 || !RfidData::classicBlockCount(nfc.targetUid.sak) ||
            (checkSak && nfc.targetUid.sak != uid.sak)) return TAG_NOT_MATCH;
        // Authenticate using the target identity without overwriting the saved source UID.
        if (authenticate_mifare_classic(0) == SUCCESS && nfc.mifareclassic_WriteDataBlock(0, data)) {
            return SUCCESS;
        }
    }
    return FAILURE;
}

int PN532::pollErase(RfidEraseSession& session) {
    return pollClassicMutation(session, nullptr);
}

int PN532::pollWrite(RfidWriteSession& session) {
    session.nextBlock = session.block;
    return pollClassicMutation(session, &session.data);
}

int PN532::pollClassicMutation(RfidClassicSession& session,
                               const std::array<uint8_t, 16>* blockData) {
    // Only the erase entry point supplies no payload. A single block of
    // zeroes is still a single-block write.
    if (session.stopped) return FAILURE;
    if (session.complete) return SUCCESS;
    if (!session.key.classicOnly) return INVALID_DATA;
    _confirmedWrites = session.confirmed;
    _mutationFailure = "";
    clearSectorReport();
    const bool needSelection = session.uid.empty() || session.recovering;
    session.recovering = false;
    session.failureStage = nullptr;
    session.pn532Status = -1;

    const auto recoverable = [](int status) {
        return status == -1 || status == 0x01 || status == 0x02 ||
               status == 0x03 || status == 0x04 || status == 0x05 ||
               status == 0x0B || status == 0x27; // PN532 no longer knows the target
    };
    const auto report = [&](const char* stage, int status) {
        session.activeSector = -1;
        session.failureStage = stage;
        session.pn532Status = status;
        recordMutationFailure(session.nextBlock, stage, status);
    };
    const auto stop = [&](int result, const char* stage, int status) {
        session.stopped = true;
        report(stage, status);
        return result;
    };
    const auto pause = [&](int result, const char* stage, int status) {
        report(stage, status);
        // Yield to the controller for pacing and cancellation. The next poll
        // must reselect the same card and use this session's immutable key.
        session.recovering = true;
        return result;
    };
    const auto exchangeFailure = [&](const char* stage, int status) {
        if (status == 0x14) return pause(TAG_AUTH_ERROR, "Auth failed", status);
        return recoverable(status) ? pause(FAILURE, stage, status)
                                   : stop(FAILURE, stage, status);
    };

    // InListPassiveTarget replaces the active PN532 target. Keep the original
    // activation across successful batches. After an interruption, reacquire
    // and match the full identity before any authentication or mutation.
    if (needSelection) {
        session.activeSector = -1;
        if (!nfc.startPassiveTargetIDDetection() || !nfc.readDetectedPassiveTargetID()) {
            using Detection = Adafruit_PN532::DetectionStatus;
            switch (nfc.lastDetectionStatus()) {
                case Detection::NoTarget:
                    if (!session.authorized) return TAG_NOT_PRESENT;
                    return pause(TAG_NOT_PRESENT, "No tag", -1);
                case Detection::InvalidFrame:
                    return pause(FAILURE, "Invalid frame", -1);
                case Detection::TransportError:
                    return pause(FAILURE, "Detection I/O", -1);
                default:
                    return pause(FAILURE, "Detection ACK/timeout", -1);
            }
        }
    }
    auto target = nfc.targetUid;
    if (target.size != 4 && target.size != 7)
        return stop(TAG_NOT_MATCH, "Unsupported tag ID", -1);
    const auto count = RfidData::classicBlockCount(target.sak);
    if (!count) return stop(TAG_NOT_MATCH, "Not a Classic tag", -1);
    const std::string targetUid = hexToStr(target.uidByte, target.size).c_str();
    const std::string targetSak = hexToStr(&target.sak, 1).c_str();
    const std::string targetAtqa = hexToStr(target.atqaByte, 2).c_str();
    if (session.uid.empty()) {
        if (session.authorized) return stop(INVALID_DATA, "Unbound session", -1);
        session.uid = targetUid;
        session.sak = targetSak;
        session.atqa = targetAtqa;
        session.type = nfc.PICC_GetTypeName(target.sak).c_str();
        session.totalBlocks = count;
        if (!blockData) {
            for (unsigned block = 1; block < count; ++block)
                if (RfidData::classicDataBlock(block)) ++session.totalWritable;
            return SUCCESS; // The erase controller authorizes this identity.
        }
        if (session.nextBlock >= count)
            return stop(INVALID_DATA, "Block out of range", -1);
        if (!RfidData::classicDataBlock(session.nextBlock))
            return stop(WRITE_PROTECTED, "Protected block", -1);
        session.totalWritable = 1;
        session.authorized = true;
    }
    if (targetUid != session.uid || targetSak != session.sak ||
        targetAtqa != session.atqa || count != session.totalBlocks)
        return stop(TAG_NOT_MATCH, "Different target", -1);
    if (!session.authorized) return SUCCESS;

    const auto advance = [&]() {
        ++session.confirmed;
        _confirmedWrites = session.confirmed;
        session.uncertainWrite = false;
        if (blockData) {
            session.complete = true;
            return;
        }
        do { ++session.nextBlock; }
        while (session.nextBlock < count && !RfidData::classicDataBlock(session.nextBlock));
        session.complete = session.nextBlock >= count;
    };
    if (session.nextBlock >= count || !RfidData::classicDataBlock(session.nextBlock))
        return stop(INVALID_DATA, "Invalid progress", -1);

    // Work on at most one sector and four data blocks per poll. This bounds
    // the work between cancellation checks without authenticating every block.
    const unsigned sector = RfidData::classicSector(session.nextBlock);
    const unsigned blocksPerSector = session.nextBlock < 128 ? 4 : 16;
    const unsigned firstBlock = session.nextBlock - session.nextBlock % blocksPerSector;
    if (session.activeSector != static_cast<int>(sector)) {
        auto key = session.key;
        const bool authenticated = nfc.mifareclassic_AuthenticateBlock(
            target.uidByte, target.size, firstBlock, key.useKeyB, key.bytes);
        const int authStatus = nfc.lastAuthenticationStatus();
        if (!authenticated || authStatus != 0)
            return exchangeFailure("Auth transport", authStatus == 0 ? -1 : authStatus);
        session.activeSector = static_cast<int>(sector);
    }

    std::array<uint8_t, 16> expected{};
    if (blockData) expected = *blockData;
    for (unsigned work = 0; work < 4 && !session.complete &&
         RfidData::classicSector(session.nextBlock) == sector; ++work) {
        const auto block = static_cast<uint8_t>(session.nextBlock);
        // If a response was lost, verify before any further mutation. Do not
        // blindly repeat an uncertain write, or write a protected trailer.
        if (session.uncertainWrite) {
            uint8_t actual[16] = {};
            const int status = nfc.mifareclassic_ReadDataBlockChecked(block, actual);
            if (status != 0) return exchangeFailure("Readback failed", status);
            if (memcmp(actual, expected.data(), sizeof(actual)) == 0) {
                advance();
                continue;
            }
            // Readback confirmed that the intended result is not present.
            session.uncertainWrite = false;
        }
        const int status = nfc.mifareclassic_WriteDataBlockChecked(block, expected.data());
        if (status != 0) {
            session.uncertainWrite = true;
            return exchangeFailure("Write unconfirmed", status);
        }
        advance();
    }
    return SUCCESS;
}

int PN532::erase(MifareClassicKey key, bool type2Only) {
    resetMutationReport();
    clearSectorReport();
    // Retry only discovery transport errors, before any write is issued.
    using DetectionStatus = Adafruit_PN532::DetectionStatus;
    constexpr unsigned maxDetectionAttempts = 5;
    for (unsigned attempt = 0;; ++attempt) {
        if (!nfc.startPassiveTargetIDDetection()) return TAG_NOT_PRESENT;
        if (nfc.readDetectedPassiveTargetID()) break;
        const auto detection = nfc.lastDetectionStatus();
        if (detection == DetectionStatus::NoTarget) return TAG_NOT_PRESENT;
        if (attempt + 1 >= maxDetectionAttempts ||
            (detection != DetectionStatus::TransportError &&
             detection != DetectionStatus::InvalidFrame)) return FAILURE;
        delay(50);
    }

    set_uid();
    _type2Layout = {};
    printableUID.picc_type = get_tag_type();

    if ((key.classicOnly && !RfidData::classicBlockCount(uid.sak)) ||
        (type2Only && uid.sak != PICC_TYPE_MIFARE_UL)) return TAG_NOT_MATCH;
    return erase_data_blocks(key);
}

int PN532::write(int cardBaudRate, MifareClassicKey key) {
    resetMutationReport();
    clearSectorReport();
    _type2Layout = {};
    if (cardBaudRate == PN532_MIFARE_ISO14443A) {
        if (!nfc.startPassiveTargetIDDetection()) return TAG_NOT_PRESENT;
        if (!nfc.readDetectedPassiveTargetID()) return FAILURE;

        // Target infos
        set_uid();
        printableUID.picc_type = get_tag_type();

    } else {
        uint16_t sys_code = 0xFFFF; // Default sys code for FeliCa
        uint8_t req_code = 0x01;    // Default request code for FeliCa
        uint8_t idm[8];
        uint8_t pmm[8];
        uint16_t sys_code_res;
        if (!nfc.felica_Polling(sys_code, req_code, idm, pmm, &sys_code_res)) { return TAG_NOT_PRESENT; }
        printableUID.picc_type = "FeliCa";
        memcpy(uid.uidByte, idm, 8); uid.size = 8;
    }

    if (key.classicOnly && (cardBaudRate != PN532_MIFARE_ISO14443A ||
                            !RfidData::classicBlockCount(uid.sak))) return TAG_NOT_MATCH;
    return write_data_blocks(key);
}

int PN532::write_ndef() {
    clearSectorReport();
    if (!nfc.startPassiveTargetIDDetection()) return TAG_NOT_PRESENT;
    if (!nfc.readDetectedPassiveTargetID()) return FAILURE;
    set_uid();
    _type2Layout = {};
    return write_ndef_blocks();
}

String PN532::get_tag_type() {
    String tag_type = nfc.PICC_GetTypeName(nfc.targetUid.sak);

    if (nfc.targetUid.sak == PICC_TYPE_MIFARE_UL && _type2Layout.totalPages)
        tag_type = _type2Layout.name;

    return tag_type;
}

void PN532::set_uid() {
    uid = {};
    if (nfc.targetUid.size > sizeof(uid.uidByte)) return;
    uid.sak = nfc.targetUid.sak;
    uid.size = nfc.targetUid.size;

    for (byte i = 0; i < 2; i++) uid.atqaByte[i] = nfc.targetUid.atqaByte[i];

    for (byte i = 0; i < nfc.targetUid.size; i++) { uid.uidByte[i] = nfc.targetUid.uidByte[i]; }
}

void PN532::format_data() {
    byte bcc = 0;

    printableUID.picc_type = get_tag_type();

    printableUID.sak = nfc.targetUid.sak < 0x10 ? "0" : "";
    printableUID.sak += String(nfc.targetUid.sak, HEX);
    printableUID.sak.toUpperCase();

    // UID
    for (byte i = 0; i < nfc.targetUid.size; i++) { bcc = bcc ^ nfc.targetUid.uidByte[i]; }
    printableUID.uid = hexToStr(nfc.targetUid.uidByte, nfc.targetUid.size);

    // BCC
    printableUID.bcc = bcc < 0x10 ? "0" : "";
    printableUID.bcc += String(bcc, HEX);
    printableUID.bcc.toUpperCase();

    // ATQA
    printableUID.atqa = hexToStr(nfc.targetUid.atqaByte, 2);
}

void PN532::format_data_felica(uint8_t idm[8], uint8_t pmm[8], uint16_t sys_code) {
    // Reuse uid-sak-atqa to save memory
    printableUID.picc_type = "FeliCa";
    printableUID.uid = hexToStr(idm, 8);
    printableUID.sak = hexToStr(pmm, 8);
    printableUID.atqa = String(sys_code, HEX);

    uid = {};
    uid.size = 8;
    memcpy(uid.uidByte, idm, 8);
}

void PN532::parse_data() {
    clearSectorReport();
    uid = {};
    Uid parsed{};
    size_t size = 0;
    if (!RfidData::parseHex(printableUID.uid.c_str(), parsed.uidByte, sizeof(parsed.uidByte), size) ||
        (size != 4 && size != 7 && size != 10)) return;
    parsed.size = size;
    if (!RfidData::parseHex(printableUID.sak.c_str(), &parsed.sak, 1, size) || size != 1) return;
    if (!RfidData::parseHex(printableUID.atqa.c_str(), parsed.atqaByte, 2, size) || size != 2) return;
    uid = parsed;
}

int PN532::read_data_blocks(MifareClassicKey& key) {
    dataPages = 0;
    totalPages = 0;
    int readStatus = FAILURE;

    strAllPages = "";

    if (printableUID.picc_type != "FeliCa") {
        switch (uid.sak) {
            case PICC_TYPE_MIFARE_MINI:
            case PICC_TYPE_MIFARE_1K:
            case PICC_TYPE_MIFARE_4K: readStatus = read_mifare_classic_data_blocks(key); break;

            case PICC_TYPE_MIFARE_UL:
                readStatus = read_mifare_ultralight_data_blocks();
                if (totalPages == 0) totalPages = dataPages;
                break;

            default: return NOT_IMPLEMENTED;
        }
    } else {
        readStatus = read_felica_data();
    }

    return readStatus;
}

int PN532::read_mifare_classic_data_blocks(MifareClassicKey& key) {
    if (uid.size != 4 && uid.size != 7) return TAG_NOT_MATCH;
    totalPages = RfidData::classicBlockCount(uid.sak);
    _classicReportAvailable = totalPages != 0;
    constexpr unsigned maxRetries = 16;
    byte buffer[16];

    // The first unread block may be in the middle of a sector after a new poll.
    const int start = dataPages;
    while (dataPages < totalPages) {
        const byte block = static_cast<byte>(dataPages);
        int status = read_mifare_classic_block(block, buffer, key, start > 0 && block == start);
        if (status == TAG_AUTH_ERROR && block == 0) return status;

        // A short interruption may leave the current sector selected.
        if (status == FAILURE && _readRetries < maxRetries) {
            ++_readRetries;
            delay(5);
            if (nfc.mifareclassic_ReadDataBlock(block, buffer)) status = SUCCESS;
        }

        // A missed poll during recovery must not hide an authentication error.
        const bool authFailed = status == TAG_AUTH_ERROR;
        // Recover a lost selection with the same tag and the same key only.
        for (unsigned pauseMs : {20u, 60u}) {
            if (status == SUCCESS || _readRetries >= maxRetries) break;
            ++_readRetries;
            delay(pauseMs);
            status = reselect_classic_tag();
            if (status == TAG_NOT_MATCH) return status;
            if (status != SUCCESS) continue;
            status = read_mifare_classic_block(block, buffer, key, true);
            if (status == TAG_AUTH_ERROR) return status;
        }
        if (authFailed && status == TAG_NOT_PRESENT) return TAG_AUTH_ERROR;
        if (status != SUCCESS) return status;

        strAllPages += "Page " + String(dataPages) + ": " + hexToStr(buffer, 16) + "\n";
        ++dataPages;
    }
    return SUCCESS;
}

int PN532::read_mifare_classic_block(byte block, byte* buffer, MifareClassicKey& key, bool resumed) {
    const int blocksPerSector = block < 128 ? 4 : 16;
    const byte firstBlock = block - block % blocksPerSector;
    if ((resumed || block == firstBlock) &&
        !nfc.mifareclassic_AuthenticateBlock(uid.uidByte, uid.size, firstBlock, key.useKeyB, key.bytes))
        return TAG_AUTH_ERROR;
    return nfc.mifareclassic_ReadDataBlock(block, buffer) ? SUCCESS : FAILURE;
}

int PN532::reselect_classic_tag() {
    if (!nfc.startPassiveTargetIDDetection() || !nfc.readDetectedPassiveTargetID())
        return TAG_NOT_PRESENT;
    const auto& target = nfc.targetUid;
    if (target.size != uid.size || target.sak != uid.sak ||
        memcmp(target.uidByte, uid.uidByte, uid.size) != 0 ||
        memcmp(target.atqaByte, uid.atqaByte, sizeof(uid.atqaByte)) != 0)
        return TAG_NOT_MATCH;
    return SUCCESS;
}

int PN532::authenticate_mifare_classic(byte block, uint8_t firstKeyType) {
    // One valid key is sufficient. Trying key B after a successful key A can
    // lose authentication and incorrectly reject an otherwise readable sector.
    const auto expected = nfc.targetUid;
    if (expected.size != 4 && expected.size != 7) return TAG_NOT_MATCH;
    for (uint8_t keyType = firstKeyType; keyType < 2; ++keyType) {
        for (auto& key : keys) {
            if (nfc.mifareclassic_AuthenticateBlock(
                    nfc.targetUid.uidByte, expected.size, block, keyType, key)) return SUCCESS;
            if (!nfc.startPassiveTargetIDDetection() || !nfc.readDetectedPassiveTargetID())
                return TAG_NOT_PRESENT;
            if (nfc.targetUid.size != expected.size ||
                memcmp(nfc.targetUid.uidByte, expected.uidByte, expected.size) != 0)
                return TAG_NOT_MATCH;
        }
    }
    return TAG_AUTH_ERROR;
}

int PN532::detect_type2_layout() {
    _type2Layout = {};
    uint8_t cc[4] = {};
    if (!nfc.mifareultralight_ReadPage(3, cc)) return FAILURE;
    _type2Layout = RfidData::type2Capability(cc);
    totalPages = _type2Layout.totalPages;
    return totalPages ? SUCCESS : NOT_IMPLEMENTED;
}

int PN532::read_mifare_ultralight_data_blocks() {
    const int result = detect_type2_layout();
    // Keep the historical Ultralight read limit without assuming writable capacity.
    if (result == NOT_IMPLEMENTED) totalPages = 64;
    else if (result != SUCCESS) return result;
    // READ returns four pages. Keep the final window within the physical
    // capacity so a non-multiple-of-four size does not wrap to UID pages.
    const unsigned pages = totalPages;
    for (unsigned page = 0; page < pages;) {
        const unsigned start = std::min(page, pages - 4);
        uint8_t buffer[16] = {};
        if (!nfc.ntag2xx_ReadPage(start, buffer)) return FAILURE;
        for (unsigned offset = page - start; offset < 4 && page < pages; ++offset, ++page) {
            strAllPages += "Page " + String(page) + ": " + hexToStr(buffer + 4 * offset, 4) + "\n";
            ++dataPages;
        }
    }
    return SUCCESS;
}

int PN532::read_felica_data() {
    totalPages = 14; // Existing unencrypted service profile, not a universal FeliCa capacity.
    const uint16_t service[] = {0x000B};
    for (int block = 0; block < totalPages; ++block) {
        const uint16_t blockList[] = {static_cast<uint16_t>(0x8000 | block)};
        uint8_t data[1][16] = {};
        if (!nfc.felica_ReadWithoutEncryption(1, service, 1, blockList, data)) continue;
        strAllPages += "Block " + String(block) + ": " + hexToStr(data[0], 16) + "\n";
        ++dataPages;
    }
    return dataPages == totalPages ? SUCCESS : FAILURE;
}

int PN532::write_data_blocks(MifareClassicKey& key) {
    std::vector<RfidData::Block> blocks;
    if (!RfidData::parseDump(strAllPages.c_str(), blocks)) return INVALID_DATA;
    const bool felica = printableUID.picc_type == "FeliCa";
    const unsigned classicCount = RfidData::classicBlockCount(uid.sak);
    if (!felica && !classicCount) {
        if (uid.sak != PICC_TYPE_MIFARE_UL) return NOT_IMPLEMENTED;
        const int result = detect_type2_layout();
        if (result != SUCCESS) return result;
    }
    unsigned writable = 0;
    for (const auto& block : blocks) {
        if (block.size != ((!felica && !classicCount) ? 4u : 16u)) return INVALID_DATA;
        if (felica) { ++writable; continue; }
        if (block.index >= (classicCount ? classicCount : _type2Layout.totalPages)) return INVALID_DATA;
        if (classicCount ? RfidData::classicDataBlock(block.index) :
            (block.index >= 4 && block.index < _type2Layout.userEnd)) ++writable;
    }
    if (!writable) return WRITE_PROTECTED;
    for (const auto& block : blocks) {
        if (!felica && !(classicCount ? RfidData::classicDataBlock(block.index) :
            (block.index >= 4 && block.index < _type2Layout.userEnd))) continue;
        // The entire dump is validated; these helpers also validate standalone calls.
        String data = hexToStr(block.bytes.data(), block.size);
        if (!felica && classicCount) {
            const int result = write_mifare_classic_data_block(block.index, data, key);
            if (result != SUCCESS) return result;
        } else {
            const bool ok = felica ? write_felica_data_block(block.index, data) :
                write_mifare_ultralight_data_block(block.index, data);
            if (!ok) return FAILURE;
        }
    }
    return SUCCESS;
}

int PN532::write_mifare_classic_data_block(int block, String data, MifareClassicKey& key) {
    uint8_t buffer[16] = {};
    size_t size = 0;
    if (block < 0 || block >= int(RfidData::classicBlockCount(uid.sak)) ||
        !RfidData::parseHex(data.c_str(), buffer, sizeof(buffer), size) || size != sizeof(buffer))
        return INVALID_DATA;
    if (!RfidData::classicDataBlock(block)) return WRITE_PROTECTED;
    if (uid.size != 4 && uid.size != 7) return TAG_NOT_MATCH;
    // The chosen credential is the only one used. Fail closed on ambiguous
    // authentication responses; do not retry an authentication rejection.
    const bool authenticated = nfc.mifareclassic_AuthenticateBlock(
        uid.uidByte, uid.size, block, key.useKeyB, key.bytes);
    const int authStatus = nfc.lastAuthenticationStatus();
    if (!authenticated || authStatus != 0) {
        recordMutationFailure(block, "Authentication", authStatus);
        return authStatus == 0x14 ? TAG_AUTH_ERROR : FAILURE;
    }
    const int writeStatus = nfc.mifareclassic_WriteDataBlockChecked(block, buffer);
    if (writeStatus != 0) {
        recordMutationFailure(block, "Write response", writeStatus);
        return FAILURE;
    }
    ++_confirmedWrites;
    return SUCCESS;
}

void PN532::resetMutationReport() {
    _confirmedWrites = 0;
    _mutationFailure = "";
}

void PN532::recordMutationFailure(unsigned block, const char* stage, int status) {
    _mutationFailure = stage;
    _mutationFailure += " at S";
    _mutationFailure += String(RfidData::classicSector(block));
    _mutationFailure += " B";
    _mutationFailure += String(block);
    _mutationFailure += "; PN532: ";
    if (status < 0) _mutationFailure += "no valid response";
    else {
        _mutationFailure += "0x";
        if (status < 16) _mutationFailure += '0';
        _mutationFailure += String(status, HEX);
    }
    _mutationFailure += "; confirmed writes: ";
    _mutationFailure += String(_confirmedWrites);
}

bool PN532::write_mifare_ultralight_data_block(int block, String data) {
    uint8_t buffer[4] = {};
    size_t size = 0;
    if (block < 4 || block >= int(_type2Layout.userEnd) ||
        !RfidData::parseHex(data.c_str(), buffer, sizeof(buffer), size) || size != sizeof(buffer)) return false;
    return nfc.ntag2xx_WritePage(block, buffer);
}

int PN532::write_felica_data_block(int block, String data) {
    uint8_t blockData[1][16] = {};
    size_t size = 0;
    if (block < 0 || block > 255 ||
        !RfidData::parseHex(data.c_str(), blockData[0], 16, size) || size != 16) return false;
    const uint16_t blockList[] = {static_cast<uint16_t>(0x8000 | block)};
    const uint16_t service[] = {0x0009};
    // numBlock is the length of blockList, not the requested block's address.
    return nfc.felica_WriteWithoutEncryption(1, service, 1, blockList, blockData);
}

int PN532::erase_data_blocks(MifareClassicKey& key) {
    const unsigned count = RfidData::classicBlockCount(uid.sak);
    if (count) {
        // Recovery is scoped to this confirmed erase and this selected key.
        // Never resume on a different tag or after a confirmed auth refusal.
        if (uid.size != 4 && uid.size != 7) return TAG_NOT_MATCH;
        constexpr unsigned maxRecoveryPerBlock = 5;
        constexpr unsigned maxRecoveryTotal = 24;
        unsigned recoveries = 0;
        unsigned activeSector = count;
        uint8_t zeros[16] = {};
        const auto recoverable = [](int status) {
            return status == -1 || status == 0x01 || status == 0x02 ||
                   status == 0x03 || status == 0x04 || status == 0x05 ||
                   status == 0x0B;
        };
        for (unsigned block = 1; block < count; ++block) {
            if (!RfidData::classicDataBlock(block)) continue;
            const unsigned sector = RfidData::classicSector(block);
            const unsigned blocksPerSector = block < 128 ? 4 : 16;
            const unsigned firstBlock = block - block % blocksPerSector;
            if (sector != activeSector) {
                const bool authenticated = nfc.mifareclassic_AuthenticateBlock(
                    uid.uidByte, uid.size, firstBlock, key.useKeyB, key.bytes);
                const int authStatus = nfc.lastAuthenticationStatus();
                if (!authenticated || authStatus != 0) {
                    recordMutationFailure(firstBlock, "Authentication", authStatus);
                    return authStatus == 0x14 ? TAG_AUTH_ERROR : FAILURE;
                }
                activeSector = sector;
            }
            int status = nfc.mifareclassic_WriteDataBlockChecked(
                static_cast<uint8_t>(block), zeros);
            if (status != 0) {
                const char* stage = "Write response";
                bool resolved = false;
                for (unsigned attempt = 0;
                     recoverable(status) && attempt < maxRecoveryPerBlock &&
                     recoveries < maxRecoveryTotal; ++attempt) {
                    ++recoveries;
                    delay(300);
                    const int selected = reselect_classic_tag();
                    if (selected == TAG_NOT_MATCH) {
                        recordMutationFailure(block, "Different tag during recovery", -1);
                        return TAG_NOT_MATCH;
                    }
                    if (selected != SUCCESS) {
                        stage = "Tag unavailable during recovery";
                        status = -1;
                        continue;
                    }
                    const bool authenticated = nfc.mifareclassic_AuthenticateBlock(
                        uid.uidByte, uid.size, firstBlock, key.useKeyB, key.bytes);
                    status = nfc.lastAuthenticationStatus();
                    stage = "Recovery authentication";
                    if (status == 0x14) {
                        recordMutationFailure(block, stage, status);
                        return TAG_AUTH_ERROR;
                    }
                    if (!authenticated || status != 0) {
                        if (status == 0) status = -1;
                        continue;
                    }
                    // A lost write reply does not prove that the write failed.
                    // Confirm the contents before considering another write.
                    uint8_t actual[16] = {};
                    status = nfc.mifareclassic_ReadDataBlockChecked(
                        static_cast<uint8_t>(block), actual);
                    stage = "Recovery readback";
                    if (status != 0) continue;
                    if (memcmp(actual, zeros, sizeof(actual)) == 0) {
                        resolved = true;
                        break;
                    }
                    stage = "Write response";
                    status = nfc.mifareclassic_WriteDataBlockChecked(
                        static_cast<uint8_t>(block), zeros);
                    if (status == 0) {
                        resolved = true;
                        break;
                    }
                }
                if (!resolved) {
                    recordMutationFailure(block, stage, status);
                    // Do not return TAG_NOT_PRESENT after a mutation: the
                    // controller would restart on an unverified target.
                    return status == 0x14 ? TAG_AUTH_ERROR : FAILURE;
                }
            }
            ++_confirmedWrites;
        }
        return SUCCESS;
    }
    if (uid.sak != PICC_TYPE_MIFARE_UL) return NOT_IMPLEMENTED;
    const int result = detect_type2_layout();
    if (result != SUCCESS) return result;
    if (!write_mifare_ultralight_data_block(4, "0300FE00")) return FAILURE;
    for (unsigned page = 5; page < _type2Layout.userEnd; ++page) {
        if (!write_mifare_ultralight_data_block(page, "00000000")) return FAILURE;
    }
    return SUCCESS;
}


int PN532::write_ndef_blocks() {
    if (uid.sak != PICC_TYPE_MIFARE_UL) return TAG_NOT_MATCH;
    if (ndefMessage.payloadSize > sizeof(ndefMessage.payload) ||
        ndefMessage.messageSize != 4 + ndefMessage.payloadSize ||
        ndefMessage.tnf != 1 || ndefMessage.header != 0xD1 ||
        ndefMessage.begin != 0x03 || ndefMessage.end != 0xFE) return INVALID_DATA;
    const int result = detect_type2_layout();
    if (result != SUCCESS) return result;
    const size_t ndefSize = size_t(ndefMessage.messageSize) + 3;
    const size_t paddedSize = (ndefSize + 3) & ~size_t(3);
    if (paddedSize > (_type2Layout.userEnd - 4) * 4) return INVALID_DATA;
    std::vector<uint8_t> payload(paddedSize, 0);
    payload[0] = 0x03;
    payload[1] = ndefMessage.messageSize;
    payload[2] = ndefMessage.header;
    payload[3] = 1; // Type length for the existing short URI/text record format.
    payload[4] = ndefMessage.payloadSize;
    payload[5] = ndefMessage.payloadType;
    memcpy(payload.data() + 6, ndefMessage.payload, ndefMessage.payloadSize);
    payload[ndefSize - 1] = 0xFE;
    for (size_t offset = 0; offset < paddedSize; offset += 4) {
        if (!nfc.ntag2xx_WritePage(4 + offset / 4, payload.data() + offset)) return FAILURE;
    }
    return SUCCESS;
}
