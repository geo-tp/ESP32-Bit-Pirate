#pragma once

#include <stdint.h>
#include <stddef.h>
#if defined(INFRARED_RMT) && defined(INFRARED_IREMOTE_ESP8266)
#error "INFRARED_RMT requires Arduino-IRremote (remove INFRARED_IREMOTE_ESP8266)."
#endif
#if defined(INFRARED_RMT)
#include <array>
#include <esp32-hal-rmt.h>
#endif
#include <vector>
#include <string>

#include "Models/InfraredCommand.h"
#include "Enums/InfraredProtocolEnum.h"
#include "Interfaces/IInfraredService.h"
#include "Models/InfraredFileRemoteCommand.h"

/*
There are two backends for infrared:
- IRremoteESP8266: supports more protocols. Enabled with INFRARED_IREMOTE_ESP8266 define.
- Arduino-IRremote: by default, works on all platforms but supports fewer protocols.
- MakeHex is used for unsupported protocols on both backends
*/

#ifdef INFRARED_IREMOTE_ESP8266

#include <IRsend.h>
#include <IRrecv.h>

class InfraredService : public IInfraredService {
public:
    InfraredService() = default;
    ~InfraredService();

    void configure(uint8_t tx, uint8_t rx);

    void startReceiver();
    void stopReceiver();

    bool sendInfraredCommand(InfraredCommand command);
    bool sendInfraredFileCommand(const InfraredFileRemoteCommand& command);
    InfraredCommand receiveInfraredCommand();
    // Capture timings and decode from one receiver buffer
    bool receiveCombined(std::vector<uint16_t>& timings, InfraredCommand& command);
    static uint16_t combinedTickUs();
    bool receiveRaw(std::vector<uint16_t>& timings, uint32_t& khzAllowGuess);
    void sendRaw(const std::vector<uint16_t>& timings, uint32_t khz);
    void sendJam(uint8_t modeIndex,
                 uint16_t khz,
                 uint32_t& sweepIndex,
                 uint8_t density);

    std::vector<std::string> getCarrierStrings();
    std::vector<std::string> getJamModeStrings();

private:
    bool sendMakeHexCommand(const InfraredCommand& command);
    bool sendRawSequence(const std::vector<float>& timings, uint32_t frequencyHz);
    bool sendWaveform(const std::vector<uint32_t>& timings, uint32_t frequencyHz, unsigned dutyPercent = 33);
    bool fileToggle = false;
    enum class JamMode : uint8_t { CARRIER = 0, SWEEP = 1, RANDOM = 2 };
    inline static const uint16_t carrierKhz[] = {36, 38, 40, 56, 57, 58};
    inline static constexpr uint16_t kRawBufferSize = 512; //Increase raw buffer size from its default value of 100
    inline static constexpr uint32_t IR_DEFAULT_FREQUENCY_KHZ = 38;

    // Helpers
    uint16_t getKaseikyoVendorIdCode(const std::string& input);
    static uint16_t packAddress(uint8_t device, int subdevice);
    
    void releaseHardware();
    bool _configured = false;
    uint8_t _txPin = 0xFF;
    uint8_t _rxPin = 0xFF;
    IRsend* _sender = nullptr;
    IRrecv* _receiver = nullptr;
    bool _receiverRunning = false;
    decode_results _results{};
    InfraredCommand receiveCommandWithRaw(std::vector<uint16_t>* timings);
};

#else

class InfraredService : public IInfraredService {
public:
    ~InfraredService();
    enum class JamMode : uint8_t { CARRIER, SWEEP, RANDOM };
    void configure(uint8_t tx, uint8_t rx);
    void startReceiver();
    void stopReceiver();
    bool sendInfraredCommand(InfraredCommand command);
    bool sendInfraredFileCommand(const InfraredFileRemoteCommand& command);
    InfraredCommand receiveInfraredCommand();
    // Capture timings and decode from one receiver buffer, before resume.
    bool receiveCombined(std::vector<uint16_t>& timings, InfraredCommand& command);
    static uint16_t combinedTickUs();
    bool receiveRaw(std::vector<uint16_t>& timings, uint32_t& khz);
    void sendRaw(const std::vector<uint16_t>& timings, uint32_t khz);
    void sendJam(uint8_t modeIndex,
        uint16_t khz,
        uint32_t& sweepIndex,
        uint8_t density);
    std::vector<std::string> getCarrierStrings();
    std::vector<std::string> getJamModeStrings();

protected:
    void configureTransmitter(uint8_t tx);
    InfraredCommand decodeIrCommand(bool injected, std::vector<uint16_t>* timings = nullptr);

    inline static constexpr uint32_t IR_DEFAULT_FREQUENCY_KHZ = 38;

private:
    void releaseHardware();
    uint8_t _txPin = 0xFF;
    uint8_t _rxPin = 0xFF;
    bool _configured = false;
    bool sendMakeHexCommand(const InfraredCommand& command);
    bool sendRawSequence(const std::vector<float>& timings, uint32_t frequencyHz);
    bool sendWaveform(const std::vector<uint32_t>& timings, uint32_t frequencyHz, unsigned dutyPercent = 33);
    bool fileToggle = false;
#if defined(INFRARED_RMT)
    uint8_t rxPin = 0xFF;
    bool receiving = false;
#if defined(DEVICE_STICKS3)
    bool restoreSpeaker = false;
#endif
    std::array<rmt_data_t, RMT_SYMBOLS_PER_CHANNEL_BLOCK * 3> rxSymbols{};
    size_t rxSymbolCount = 0;
    uint32_t lastFrameEndUs = 0;
    uint16_t initialGapTicks = 0;
    bool armReceiver();
    bool receiveRmtRaw(std::vector<uint16_t>& timings, uint32_t& khz);
    InfraredCommand receiveRmtCommand();
    InfraredCommand decodeRmtTimings(const std::vector<uint16_t>& timings);
#endif
    inline static constexpr uint16_t carrierKhz[] = {
        30, 33, 36, 38, 40, 42, 56
    };

    uint16_t getKaseikyoVendorIdCode(const std::string& input);
};

#endif
