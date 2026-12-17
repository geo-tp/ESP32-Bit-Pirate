#pragma once

#include <string>
#include <deque>
#include <vector>

#include "Interfaces/IRfidService.h"

class FakeRfidService final : public IRfidService {
public:
    struct Configuration {
        uint8_t sda = 0;
        uint8_t scl = 0;
    };

    Configuration lastConfiguration;
    std::string uidValue = "04 A2 1B 00";
    std::string sakValue = "08";
    std::string atqaValue = "00 04";
    std::string piccTypeValue = "MIFARE 1K";
    std::string loadedDump;
    std::string readDumpValue;
    std::string uidSet;
    std::string sakSet;
    std::string atqaSet;
    std::string failureMessage = "RFID operation failed";
    std::vector<std::string> tagTypes = {" MIFARE / ISO14443A", " FeliCa"};
    std::vector<std::string> mifareFamilies = {" MIFARE Classic (16 bytes)", " NTAG/Ultralight (4 bytes)"};
    bool beginResult = true;
    RfidResult readResult = RfidResult::TagNotPresent;
    RfidResult writeResult = RfidResult::TagNotPresent;
    RfidResult eraseResult = RfidResult::TagNotPresent;
    RfidResult cloneResult = RfidResult::TagNotPresent;
    RfidResult dataResult = RfidResult::Success;
    int totalPageCount = 0;
    int dataPageCount = 0;
    unsigned readRetryCount = 0;
    uint32_t configureCalls = 0;
    uint32_t beginCalls = 0;
    uint32_t readCalls = 0;
    uint32_t writeCalls = 0;
    uint32_t eraseCalls = 0;
    uint32_t cloneCalls = 0;
    uint32_t targetPolls = 0;
    RfidTarget targetValue{{0x01, 0x02, 0x03, 0x04}, {0x00, 0x04}, 0x08};
    RfidTarget confirmedTarget{};
    std::deque<RfidResult> targetResponses;
    uint32_t parseDataCalls = 0;
    bool lastCloneChecksSak = true;
    int lastReadMode = 0;
    MifareClassicKey lastReadKey;
    struct ReadResponse {
        RfidResult result;
        RfidResult dataResult;
        std::string uid;
        int pages = -1;
    };
    std::deque<ReadResponse> readResponses;
    std::vector<MifareClassicKey> readKeys;
    int lastWriteMode = 0;
    std::deque<RfidResult> writeResponses;
    std::vector<RfidWriteSession> writePolls;
    std::vector<RfidEraseSession> erasePolls;

    void configure(uint8_t sda, uint8_t scl) override {
        lastConfiguration = {sda, scl};
        ++configureCalls;
    }

    bool begin() override {
        ++beginCalls;
        return beginResult;
    }

    bool isReady() const override { return beginResult; }

    RfidResult read(int cardBaudRate, const MifareClassicKey& key = {}) override {
        lastReadMode = cardBaudRate;
        lastReadKey = key;
        ++readCalls;
        readKeys.push_back(key);
        if (!readResponses.empty()) {
            const auto response = readResponses.front();
            readResponses.pop_front();
            dataResult = response.dataResult;
            uidValue = response.uid;
            if (response.pages >= 0) dataPageCount = response.pages;
            return response.result;
        }
        return readResult;
    }

    RfidResult write(int cardBaudRate, const MifareClassicKey& = {}) override {
        lastWriteMode = cardBaudRate;
        ++writeCalls;
        return writeResult;
    }

    RfidResult pollWrite(RfidWriteSession& session) override {
        writePolls.push_back(session);
        const auto result = writeResponses.empty() ? writeResult : writeResponses.front();
        if (!writeResponses.empty()) writeResponses.pop_front();
        session.recovering = result == RfidResult::AuthenticationError || result == RfidResult::Failure;
        session.complete = result == RfidResult::Success;
        session.uncertainWrite = result == RfidResult::Failure;
        return result;
    }

    RfidResult erase(const MifareClassicKey& = {}, bool = false) override {
        ++eraseCalls;
        return eraseResult;
    }

    RfidResult pollErase(RfidEraseSession& session) override {
        erasePolls.push_back(session);
        if (eraseResult != RfidResult::Success) return eraseResult;
        if (session.uid.empty()) {
            session.uid = uidValue;
            session.type = piccTypeValue;
            session.totalWritable = 47;
        } else if (session.authorized) {
            session.confirmed = session.totalWritable;
            session.complete = true;
        }
        return eraseResult;
    }

    RfidResult pollTarget(RfidTarget& target) override {
        ++targetPolls;
        const auto result = targetResponses.empty() ? RfidResult::Success : targetResponses.front();
        if (!targetResponses.empty()) targetResponses.pop_front();
        target = result == RfidResult::Success ? targetValue : RfidTarget{};
        return result;
    }

    RfidResult clone(bool checkSak = true, const RfidTarget* confirmed = nullptr) override {
        if (confirmed) confirmedTarget = *confirmed;
        lastCloneChecksSak = checkSak;
        ++cloneCalls;
        return cloneResult;
    }

    std::string uid() const override { return uidValue; }
    RfidResult dataReadResult() const override { return dataResult; }
    int totalPages() const override { return totalPageCount; }
    int dataPages() const override { return dataPageCount; }
    unsigned readRetries() const override { return readRetryCount; }
    std::string_view readDump() const override { return readDumpValue; }
    std::string sak() const override { return sakValue; }
    std::string atqa() const override { return atqaValue; }
    std::string piccType() const override { return piccTypeValue; }
    void setUid(const std::string& value) override { uidSet = value; }
    void setSak(const std::string& value) override { sakSet = value; }
    void setAtqa(const std::string& value) override { atqaSet = value; }
    void loadDump(const std::string& dump) override { loadedDump = dump; }
    void parseData() override { ++parseDataCalls; }

    std::vector<std::string> getTagTypes() const override { return tagTypes; }
    std::vector<std::string> getMifareFamily() const override { return mifareFamilies; }
    std::string statusMessage(RfidResult result) const override {
        return result == RfidResult::Success ? "Success" : failureMessage;
    }
};
