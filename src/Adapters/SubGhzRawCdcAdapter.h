#pragma once

#include <Arduino.h>
#include <stddef.h>
#include <stdint.h>
#include <SPI.h>
#include <string>
#include <vector>
#include <memory>
#include "Interfaces/IInput.h"
#include "Interfaces/IHostSerial.h"
#include "Services/SubGhzService.h"

// Exclusive one-shot USB CDC adapter exposing CC1101 RAW OOK

struct SubGhzRawCdcConfig {
    uint8_t sckPin;
    uint8_t misoPin;
    uint8_t mosiPin;
    uint8_t csPin;
    uint8_t gdo0Pin;
    float frequencyMhz;
    int8_t paDbm;
    uint32_t baudrate;
};

class SubGhzRawCdcAdapter {
public:
    static void run(const SubGhzRawCdcConfig& config, IInput& input, IHostSerial& hostSerial);

private:
    // Segment the asynchronous OOK data stream before serial transport. A run
    // contains only observed, alternating pulse durations; no synthetic gaps,
    // no merging across noise or lost RMT symbols. FSK does not use this policy.
    class SubGhzOokBurst {
    public:
        static constexpr unsigned MinPulseUs = 70; // conservative vs legacy 200 us filter
        static constexpr unsigned GapUs = 3000;
        static constexpr size_t MinTimings = 16;
        static constexpr size_t SoftTimings = 384;
        static constexpr size_t MaxTimings = 768;
        static constexpr uint32_t MaxDurationUs = 600000;
        int16_t timings[MaxTimings]{};
        size_t count = 0;
        size_t boundary = 0;
        int boundaryPeak = -127;
        uint32_t duration = 0;
        int peak = -127;
        bool seeking = false;

        void clear() { count = 0; boundary = 0; boundaryPeak = -127; duration = 0; peak = -127; seeking = false; }
        void lost() { clear(); seeking = true; }
        // Emit only runs with enough observed edges; callers apply RSSI policy.
        template<class Emit> void finish(Emit&& emit) {
            if (count >= MinTimings) emit(timings, count, peak);
            clear();
        }
        template<class Emit> void discontinuity(Emit&& emit) {
            if (boundary >= MinTimings) emit(timings, boundary, boundaryPeak);
            clear();
        }
        template<class Emit> void add(int32_t pulse, int power, Emit&& emit) {
            if (!pulse) return;
            const uint32_t us = pulse < 0 ? uint32_t(-int64_t(pulse)) : uint32_t(pulse);
            // A short spike is a discontinuity, not something we silently repair.
            if (us < MinPulseUs || us > 32767) {
                // Do not accidentally clear the seek state after ring loss or
                // a hard cap. A glitch is not a new measured frame boundary.
                if (!seeking) discontinuity(emit);
                return;
            }
            if (seeking) {
                if (us >= GapUs) clear();
                else return;
            }
            if (count && ((timings[count-1] > 0) == (pulse > 0))) {
                discontinuity(emit);
            }
            // Continuous, unframed noise may not reach a genuine quiet gap.
            // Retain only a prefix ending at a measured gap, if any, then
            // seek a new boundary. Never export an arbitrarily cut prefix.
            if (count == MaxTimings || duration + us > MaxDurationUs) {
                if (boundary >= MinTimings) emit(timings, boundary, boundaryPeak);
                lost();
                if (us >= GapUs) clear(); else return;
            }
            timings[count++] = int16_t(pulse);
            duration += us;
            if (power > peak) peak = power;
            if (us >= GapUs) { boundary = count; boundaryPeak = peak; }
            // Split a long held-button burst only at an observed gap. Keep
            // synchronization durations intact for downstream protocol analysis.
            if (count >= SoftTimings && us >= GapUs) finish(emit);
        }
    };

    // Conservative watchdog for an OOK RMT transaction stuck in demodulator
    // noise. It is not a hardware squelch. Require fresh consecutive RSSI
    // samples, with a margin below the user threshold, before requesting a reset.
    class SubGhzOokQuiet {
    public:
        static constexpr uint32_t QuietMs = 120, MaxSampleGapMs = 15, RetryMs = 250;
        static constexpr int MarginDb = 4;
        void reset() { tracking=false; attempted=false; }
        bool observe(uint32_t now, int power, int threshold) {
            if (threshold == -128 || power < -127 || power > 40 || power >= threshold - MarginDb) {
                reset(); return false;
            }
            if (!tracking || uint32_t(now-last) > MaxSampleGapMs || threshold != previousThreshold) {
                tracking=true; attempted=false; since=now; previousThreshold=threshold;
            }
            last=now;
            if (uint32_t(now-since)<QuietMs || (attempted && uint32_t(now-lastAttempt)<RetryMs)) return false;
            attempted=true; lastAttempt=now; return true;
        }
    private:
        bool tracking=false, attempted=false;
        uint32_t since=0, last=0, lastAttempt=0;
        int previousThreshold=-128;
    };

    static constexpr uint32_t DEFAULT_BAUDRATE = 38400;
    static constexpr uint32_t INPUT_POLL_INTERVAL_MS = 25;
    static constexpr uint32_t RSSI_HOLD_MS = 20;
    static constexpr size_t MAX_COMMAND_LENGTH = 32 * 1024;
    static constexpr size_t RAW_LINE_CAPACITY = 1024;
    static constexpr size_t MAX_TX_TIMINGS = 4096;
    // Bound synchronous bit-bang TX, including malformed or imported RAW files.
    static constexpr uint64_t MAX_TX_DURATION_US = 15'000'000ULL;
    static constexpr bool RAW_RX_INVERT_LEVEL = true;
    static constexpr bool RAW_TX_INVERT_POLARITY = true;

    static void begin();
    static bool allocateLazyObjects();
    static void pollUsb();
    static void handleLine(const std::string& line);
    static void handleFrequencyCommand(const std::string& value);
    static void handlePresetCommand(const std::string& value);
    static void handleRxModeCommand(const std::string& value);
    static void handleRawSendCommand(const std::string& value);
    static void handleSweepCommand(const std::string& value);
    static void pollRawRx();
    static void printRaw2Chunk(bool final, bool lost = false);
    static void receiveRaw2Item(const SubGhzService::RawRxItem& item);
    static void startRxReporting();
    static void stopRxReporting();
    static void emitOokBurst(const int16_t* timings, size_t count, int peak);
    static void receiveOokItem(const SubGhzService::RawRxItem& item);
    static void printHelp();
    static void printVersion();
    static void printOk();
    static void printError(const char* message);
    static bool printRawFrame(const std::vector<rmt_symbol_word_t>& frame);
    static bool parseTimings(const std::string& input, std::vector<int32_t>& timings);
    static void normalizeTxPolarity(std::vector<int32_t>& timings);
    static bool parseFrequency(const std::string& input, float& mhz);
    static std::string trim(const std::string& input);
    static std::string stripRawPrefix(const std::string& input);

    static inline SubGhzRawCdcConfig* runtimeConfig = nullptr;
    static inline IHostSerial* hostSerial = nullptr;
    static inline IInput* input = nullptr;
    static inline SPIClass* spi = nullptr;
    static inline SubGhzService* subGhzService = nullptr;
    static inline char* commandBuffer = nullptr;
    // Both RAW2 formatters run on the adapter loop and share this lazy buffer.
    static inline char* rawLineBuffer = nullptr;
    static inline size_t commandLength = 0;
    static inline bool commandOverflow = false;
    static inline bool hardwareReady = false;
    static inline bool rxReporting = false;
    static inline bool rxExtended = false;
    static inline bool rxRecovery = false;
    static std::unique_ptr<SubGhzOokBurst> ookBurst;
    static SubGhzOokQuiet ookQuiet;
    static inline bool ookHaveInput = false;
    static inline bool ookInputLost = false;
    static inline uint16_t ookInputId = 0;
    static inline bool raw2Active = false;
    static inline bool raw2Invalid = false;
    static inline bool raw2Discard = false;
    static inline uint16_t raw2DiscardId = 0;
    static inline uint16_t raw2FrameId = 0;
    static inline uint16_t raw2Part = 0;
    static inline uint16_t raw2OutputId = 0;
    static inline uint16_t nextRaw2OutputId = 0;
    static inline int rawRssiThreshold = -128;
    static inline int raw2Peak = -127;
    static inline int batchRssi = -127;
    static inline int recentRssiPeak = -127;
    static inline uint32_t lastRssiSample = 0;
    static inline uint32_t recentRssiAt = 0;
    static inline SubGhzService::RawRxBatch rawBatch;
    static inline std::vector<int32_t> raw2Durations;
    static inline uint32_t lastInputPollMs = 0;
};
