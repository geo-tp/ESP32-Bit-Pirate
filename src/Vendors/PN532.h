/**
 * @file PN532.h
 * @author Rennan Cockles (https://github.com/rennancockles)
 * @brief Read and Write RFID tags using PN532 module
 * @version 0.1 (modified for ESP32 BitPirate)
 * @date 2024-08-19
 */

#pragma once

#include "RFIDInterface.h"
#include "Models/RfidScan.h"
#include "Models/RfidEraseSession.h"
#include "Models/RfidWriteSession.h"
#include "Models/RfidSectorResult.h"
#include "Models/RfidSingleSectorRead.h"
#include <Adafruit_PN532.h>
#include <vector>
#include "RfidData.h"

#define TEMBEDS3PN532_IRQ 45

class PN532 : public RFIDInterface {
public:
    enum CONNECTION_TYPE { I2C = 1, I2C_SPI = 2, SPI = 3 };
    enum PICC_Type {
        PICC_TYPE_MIFARE_MINI = 0x09, // MIFARE Classic protocol, 320 bytes
        PICC_TYPE_MIFARE_1K = 0x08,   // MIFARE Classic protocol, 1KB
        PICC_TYPE_MIFARE_4K = 0x18,   // MIFARE Classic protocol, 4KB
        PICC_TYPE_MIFARE_UL = 0x00,   // MIFARE Ultralight or Ultralight C
    };

// Devices such as T-Embed CC1101 uses an embedded PN532 that needs the IRQ and RST pins to work
// If using other device that uses, set -DPN532_IRQ=pin_num and -DPN532_RF_REST=pin_num to platformio.ini
// of this particular device, should not be used in other devices on I2C mode
    Adafruit_PN532 nfc = Adafruit_PN532();

    /////////////////////////////////////////////////////////////////////////////////////
    // Constructor
    /////////////////////////////////////////////////////////////////////////////////////
    PN532(CONNECTION_TYPE connection_type = I2C);

    /////////////////////////////////////////////////////////////////////////////////////
    // Life Cycle
    /////////////////////////////////////////////////////////////////////////////////////
    bool begin(uint8_t sda, uint8_t scl);

    /////////////////////////////////////////////////////////////////////////////////////
    // Operations
    /////////////////////////////////////////////////////////////////////////////////////
    int read(int cardBaudRate = PN532_MIFARE_ISO14443A, MifareClassicKey key = {}) override;
    int pollScan(RfidScan& scan);
    int pollErase(RfidEraseSession& session);
    int pollWrite(RfidWriteSession& session);
    int readSector(unsigned sector, MifareClassicKey key, RfidSingleSector::Snapshot& snapshot);
    unsigned readRetries() const { return _readRetries; }
    String readDiagnostics() const;
    String mutationFailure() const { return _mutationFailure; }
    std::vector<RfidSectorResult> sectorResults() const;
    void clearSectorReport() { _classicReportAvailable = false; }
    int pollTarget(RfidTarget& target);
    int clone(bool checkSak = true, const RfidTarget* confirmed = nullptr) override;
    int erase(MifareClassicKey key = {}, bool type2Only = false) override;
    int write(int cardBaudRate = PN532_MIFARE_ISO14443A, MifareClassicKey key = {}) override;
    int write_ndef();
    void parse_data();

private:
    bool _use_i2c;
    CONNECTION_TYPE _connection_type;
    RfidData::Type2Layout _type2Layout;
    unsigned _readRetries = 0;
    bool _classicReportAvailable = false;
    String _mutationFailure;
    unsigned _confirmedWrites = 0;
    void resetMutationReport();
    void recordMutationFailure(unsigned block, const char* stage, int status);
    int pollClassicMutation(RfidClassicSession& session, const std::array<uint8_t, 16>* blockData);
    int detect_type2_layout();

    /////////////////////////////////////////////////////////////////////////////////////
    // Converters
    /////////////////////////////////////////////////////////////////////////////////////
    void format_data();
    void format_data_felica(uint8_t idm[8], uint8_t pmm[8], uint16_t sys_code);
    void set_uid();

    /////////////////////////////////////////////////////////////////////////////////////
    // PICC Helpers
    /////////////////////////////////////////////////////////////////////////////////////
    String get_tag_type();
    int read_data_blocks(MifareClassicKey& key);
    int read_mifare_classic_data_blocks(MifareClassicKey& key);
    int read_mifare_classic_block(byte block, byte* buffer, MifareClassicKey& key, bool resumed);
    int reselect_classic_tag();
    int authenticate_mifare_classic(byte block, uint8_t firstKeyType = 0);
    int read_mifare_ultralight_data_blocks();

    int write_data_blocks(MifareClassicKey& key);
    int write_mifare_classic_data_block(int block, String data, MifareClassicKey& key);
    bool write_mifare_ultralight_data_block(int block, String data);

    int read_felica_data();

    int erase_data_blocks(MifareClassicKey& key);
    int write_ndef_blocks();

    int write_felica_data_block(int block, String data);
};
