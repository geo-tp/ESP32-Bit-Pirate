#pragma once

#include <string>
#include <vector>
#include <cstdint>
#include <Wire.h>
#include "Interfaces/IRfidService.h"
#include "Vendors/PN532.h" 

class RfidService : public IRfidService {
public:
    ~RfidService() override { release(); }
    // Base, I2C only
    void configure(uint8_t sda, uint8_t scl) override;
    void release();
    bool begin() override;
    bool isReady() const override { return _begun && _rfid; }

    // Operations
    RfidResult read(int cardBaudRate = 0, const MifareClassicKey& key = {}) override;
    RfidResult pollScan(RfidScan& scan) override;
    RfidResult readSector(unsigned sector, const MifareClassicKey& key,
                          RfidSingleSector::Snapshot& snapshot) override;
    RfidResult write(int cardBaudRate = 0, const MifareClassicKey& key = {}) override;
    RfidResult pollWrite(RfidWriteSession& session) override;
    int  write_ndef();
    RfidResult erase(const MifareClassicKey& key = {}, bool type2Only = false) override;
    RfidResult pollErase(RfidEraseSession& session) override;
    RfidResult pollTarget(RfidTarget& target) override;
    RfidResult clone(bool checkSak = true, const RfidTarget* confirmed = nullptr) override;

    // Getters
    std::string uid() const override;          // ex: "04 A2 1B ..."
    std::string sak() const override;          // ex: "08"
    std::string atqa() const override;         // ex: "00 04"
    std::string piccType() const override;     // ex: "MIFARE 1K"

    // Setters
    void  setUid(const std::string& uidHex) override;
    void  setSak(const std::string& sakHex) override;
    void  setAtqa(const std::string& atqaHex) override;
    
    // Pages
    int  totalPages() const override;
    int  dataPages() const override;
    unsigned readRetries() const override;
    std::string readDiagnostics() const override;
    std::vector<RfidSectorResult> sectorResults() const override;
    std::string_view readDump() const override;
    RfidResult dataReadResult() const override;
    bool pageReadOk() const;
    std::string allPages() const;     // dump
    void loadDump(const std::string& dump) override;

    // Helpers
    std::vector<std::string> getTagTypes() const override;
    std::vector<std::string> getMifareFamily() const override;
    std::string statusMessage(RfidResult result) const override;
    void parseData() override;

private:
    uint8_t  _sda   = 1;
    uint8_t  _scl   = 2;
    bool     _configured = false;
    bool     _begun      = false;

    PN532* _rfid = nullptr;
    bool _lastOperationWasMutation = false;
    RfidResult _lastMutationResult = RfidResult::NotReady;
};
