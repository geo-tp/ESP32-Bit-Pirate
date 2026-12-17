#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>
#include "Models/RfidScan.h"
#include "Models/RfidEraseSession.h"
#include "Models/RfidWriteSession.h"
#include "Models/RfidTarget.h"
#include "Models/RfidSectorResult.h"
#include "Models/RfidSingleSectorRead.h"

enum class RfidResult : int {
    Success = 0,
    Failure = 1,
    TagNotPresent = 2,
    TagNotMatch = 3,
    AuthenticationError = 4,
    NotImplemented = 5,
    InvalidData = 6,
    WriteProtected = 7,
    NotReady = 8,
};

// Capabilities required by RfidController.
// The interface intentionally exposes semantic results, never PN532 types.
class IRfidService {
public:
    virtual ~IRfidService() = default;

    virtual void configure(uint8_t sda, uint8_t scl) = 0;
    virtual bool begin() = 0;
    virtual bool isReady() const = 0;

    virtual RfidResult read(int cardBaudRate, const MifareClassicKey& key = {}) = 0;
    virtual RfidResult pollScan(RfidScan& scan) { return read(scan.mode, scan.key); }
    // One explicitly selected sector and credential; separate from the scan dump.
    virtual RfidResult readSector(unsigned, const MifareClassicKey&,
                                  RfidSingleSector::Snapshot& snapshot) {
        snapshot = {};
        return RfidResult::NotImplemented;
    }
    virtual RfidResult write(int cardBaudRate, const MifareClassicKey& key = {}) = 0;
    virtual RfidResult pollWrite(RfidWriteSession&) { return RfidResult::NotImplemented; }
    virtual RfidResult erase(const MifareClassicKey& key = {}, bool type2Only = false) = 0;
    // Separate progressive Classic erase; older implementations fail closed.
    virtual RfidResult pollErase(RfidEraseSession&) { return RfidResult::NotImplemented; }
    virtual RfidResult pollTarget(RfidTarget& target) = 0;
    virtual RfidResult clone(bool checkSak = true, const RfidTarget* confirmed = nullptr) = 0;
    virtual RfidResult dataReadResult() const = 0;
    virtual int totalPages() const = 0;
    virtual int dataPages() const = 0;
    virtual unsigned readRetries() const = 0;
    virtual std::string readDiagnostics() const { return {}; }
    virtual std::vector<RfidSectorResult> sectorResults() const { return {}; }
    virtual std::string_view readDump() const = 0;

    virtual std::string uid() const = 0;
    virtual std::string sak() const = 0;
    virtual std::string atqa() const = 0;
    virtual std::string piccType() const = 0;
    virtual void setUid(const std::string& uidHex) = 0;
    virtual void setSak(const std::string& sakHex) = 0;
    virtual void setAtqa(const std::string& atqaHex) = 0;
    virtual void loadDump(const std::string& dump) = 0;
    virtual void parseData() = 0;

    virtual std::vector<std::string> getTagTypes() const = 0;
    virtual std::vector<std::string> getMifareFamily() const = 0;
    virtual std::string statusMessage(RfidResult result) const = 0;
};
