#pragma once

#include <stdint.h>
#include <string>
#include <vector>
#include <functional>
#include "Interfaces/IUtilityService.h"
#include "Interfaces/IPinService.h"

class PinAnalyzer {
public:
    enum class SignalKind {
        Idle,
        NoiseOrFloating,
        Clock,
        PWM,
        Servo,
        DataLike,
        BurstData,
        Unknown
    };

    struct Guess {
        SignalKind kind = SignalKind::Unknown;
        int confidencePct = 0;           // 0..100
        std::string note;                // short explanation
        std::string extra;               // e.g. "baud=115200", "freq=1kHz"
    };

    struct Report {
        uint32_t edges = 0;
        uint32_t edgesPerSec = 0;
        uint32_t highUs = 0;
        uint32_t lowUs = 0;
        uint32_t minPulseUs = 0xFFFFFFFF;
        uint32_t maxPulseUs = 0;
        uint32_t medianPulseUs = 0;
        uint32_t basePulseUs = 0; 
        uint32_t normalMinPulseUs = 0;
        uint32_t normalMaxPulseUs = 0;
        uint32_t pulseClusterAUs = 0;
        uint32_t pulseClusterBUs = 0;
        float dutyPct = 0.f;  
        float approxHz = 0.f;
        float jitterPct = 0.f;   
        float normalJitterPct = 0.f;

        // Activity structure
        int bursts = 0;
        int burstEdges = 0;
        uint32_t maxGapUs = 0;
        int timingBinsUsed = 0;
        int dominantTimingBinPct = 0;
        int oneTBinPct = 0;
        bool hasLongGaps = false;
        bool timingReliable = true;
        bool maxGapWasHigh = false;

        // Derived guesses
        Guess top1, top2, top3;

        // Pull test hints
        bool pullTestDone = false;
        std::string pullHint;
    };

public:
    PinAnalyzer(IPinService& pinService, IUtilityService& utilityService);

    bool begin(uint8_t pin, bool configureInput = true);
    void end();
    void sample(); 
    bool shouldReport(unsigned long nowMs) const; 
    Report buildReport(bool doPullTest);
    std::string formatWizardReport(uint8_t pin, const Report& r) const;
    void resetWindow();

private:
    IPinService& pinService;
    IUtilityService& utilityService;
    uint8_t pin = 0;

    // Window timing
    unsigned long windowStartMs = 0;
    unsigned long nextReportMs  = 0;
    uint32_t lastChangeUs = 0;

    // State
    bool lastLevel = false;
    bool startLevel = false;

    // Accumulators
    uint32_t edges = 0;
    uint32_t highUs = 0;
    uint32_t lowUs = 0;
    uint32_t minPulseUs = 0xFFFFFFFF;
    uint32_t maxPulseUs = 0;

    // Burst detection
    int bursts = 0;
    int burstEdges = 0;
    uint32_t maxGapUs = 0;
    bool maxGapWasHigh = false;
    bool inBurst = false;

    // Pulse ring buffer
    static constexpr int PULSE_RING = 256;
    uint32_t *pulseRing = nullptr;
    uint16_t pulseCount = 0; 
    uint16_t pulseHead = 0;    // next index to write
    uint32_t basePulseUs = 0;

    // Rising-edge based
    static constexpr int RISE_RING = 64;
    uint32_t *riseUs = nullptr;
    uint16_t riseCount = 0;
    uint16_t riseHead = 0;
    uint32_t lastRiseUs = 0;
    uint32_t lastHighPulseUs = 0;

    static const uint32_t ANALYZE_DURATION_MS = 8000;

private:
    void onEdge(bool newLevel, uint32_t nowUs);
    void closeTail(uint32_t nowUs);

    // Stats helpers
    static uint32_t medianOf(std::vector<uint32_t>& v);
    static uint32_t estimateBaseT(const std::vector<uint32_t>& pulses);
    static float jitterScorePct(const std::vector<uint32_t>& pulses, uint32_t ref);
    static int clampInt(int v, int lo, int hi);
    static void analyzeTimingBins(const std::vector<uint32_t>& pulses,
                                  uint32_t baseT,
                                  int& binsUsed,
                                  int& dominantPct,
                                  int& oneTPct);
    static void collectNormalPulses(const std::vector<uint32_t>& pulses,
                                    uint32_t baseT,
                                    std::vector<uint32_t>& normal);
    static void estimateTwoPulseClusters(const std::vector<uint32_t>& pulses,
                                         uint32_t baseT,
                                         uint32_t& clusterA,
                                         uint32_t& clusterB);

    // Pattern detectors
    Guess detectIdle(float approxHz, float dutyPct, uint32_t edges, bool startLevel) const;
    Guess detectNoiseOrFloating(const std::vector<uint32_t>& pulses, float jitterPct, uint32_t minPulseUs, uint32_t edges) const;
    Guess detectClockPwm(float approxHz,
                         float dutyPct,
                         uint32_t normalMinPulseUs,
                         uint32_t normalMaxPulseUs,
                         uint32_t pulseClusterAUs,
                         uint32_t pulseClusterBUs,
                         float normalJitterPct,
                         uint32_t edges) const;
    Guess detectServo(const std::vector<uint32_t>& risePeriods, const std::vector<uint32_t>& highPulses) const;
    Guess detectDataLike(const std::vector<uint32_t>& pulses,
                         uint32_t baseT,
                         int binsUsed,
                         int dominantPct,
                         int oneTPct,
                         bool hasLongGaps) const;
    Guess detectBurstData(int bursts, uint32_t edges, float approxHz, float jitterPct) const;

    // Pull tests
    std::string runPullTest();

    // Collectors
    void collectPulses(std::vector<uint32_t>& out) const;
    void collectRisePeriods(std::vector<uint32_t>& outPeriods) const;
    void collectHighPulses(std::vector<uint32_t>& outHighPulses) const;

    static const char* kindToStr(SignalKind k);
};
