#include "SubGhzRawCdcAdapter.h"
#include "Transformers/SubGhzTransformer.h"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <cstdlib>
#include <cstdio>
#include <cmath>
#include <new>

std::unique_ptr<SubGhzRawCdcAdapter::SubGhzOokBurst> SubGhzRawCdcAdapter::ookBurst;
SubGhzRawCdcAdapter::SubGhzOokQuiet SubGhzRawCdcAdapter::ookQuiet;

void SubGhzRawCdcAdapter::run(const SubGhzRawCdcConfig& adapterConfig, IInput& deviceInput, IHostSerial& hostSerialRef) {
    hostSerial = &hostSerialRef;
    input = &deviceInput;
    runtimeConfig = new SubGhzRawCdcConfig(adapterConfig);

    begin();

    while (true) {
        pollUsb();

        if (rxReporting) {
            pollRawRx();
        }

        uint32_t now = millis();
        if ((uint32_t)(now - lastInputPollMs) >= INPUT_POLL_INTERVAL_MS) {
            lastInputPollMs = now;

            if (input != nullptr && input->readChar() != KEY_NONE) {
                stopRxReporting();
                if (subGhzService != nullptr) {
                    subGhzService->deinitRfModule();
                }
                hostSerial->flush();
                ESP.restart();
            }
        }

        yield();
    }
}

void SubGhzRawCdcAdapter::begin() {
    if (runtimeConfig->baudrate == 0) {
        runtimeConfig->baudrate = DEFAULT_BAUDRATE;
    }

    commandLength = 0;
    commandOverflow = false;
    hardwareReady = false;
    rxReporting = false;
    rxExtended = false;
    rxRecovery = false;
    rawRssiThreshold = -128;
    raw2Active = false; raw2Invalid = false; raw2Discard = false; raw2Durations.clear();
    nextRaw2OutputId = 0;
    lastInputPollMs = millis();

    hostSerial->disableReboot();
    hostSerial->setRxBufferSize(4096);
    hostSerial->setTimeout(0);
    hostSerial->begin(runtimeConfig->baudrate);

    if (!allocateLazyObjects()) {
        hostSerial->println("ERR:MEM");
        while (true) {
            delay(1000);
        }
    }

    hardwareReady = subGhzService->configure(
        *spi,
        runtimeConfig->sckPin,
        runtimeConfig->misoPin,
        runtimeConfig->mosiPin,
        runtimeConfig->csPin,
        runtimeConfig->gdo0Pin,
        runtimeConfig->frequencyMhz,
        runtimeConfig->paDbm
    );

    if (hardwareReady) {
        subGhzService->applySniffProfile(runtimeConfig->frequencyMhz);
        hostSerial->println("READY ESP32-BitPirate SubGHz Raw CDC");
    } else {
        hostSerial->println("ERR:CC1101");
    }
}

bool SubGhzRawCdcAdapter::allocateLazyObjects() {
    if (spi == nullptr) {
        spi = new (std::nothrow) SPIClass(HSPI);
    }

    if (subGhzService == nullptr) {
        subGhzService = new (std::nothrow) SubGhzService();
    }

    if (commandBuffer == nullptr) {
        commandBuffer = new (std::nothrow) char[MAX_COMMAND_LENGTH + 1];
    }

    if (rawLineBuffer == nullptr) {
        rawLineBuffer = new (std::nothrow) char[RAW_LINE_CAPACITY];
    }

    if (!spi || !subGhzService || !commandBuffer || !rawLineBuffer) return false;
    commandBuffer[0] = '\0';
    return true;
}

void SubGhzRawCdcAdapter::pollUsb() {
    while (hostSerial->available() > 0) {
        int c = hostSerial->read();
        if (c < 0) {
            break;
        }

        if (c == '\r' || c == '\n') {
            if (commandOverflow) {
                commandOverflow = false;
                commandLength = 0;
                commandBuffer[0] = '\0';
                printError("LONG");
                continue;
            }

            std::string line = trim(std::string(commandBuffer, commandLength));
            commandLength = 0;
            commandBuffer[0] = '\0';
            if (!line.empty()) {
                handleLine(line);
            }
            continue;
        }

        if (commandOverflow) continue;
        if (commandLength < MAX_COMMAND_LENGTH && std::isprint(static_cast<unsigned char>(c))) {
            commandBuffer[commandLength++] = static_cast<char>(c);
            commandBuffer[commandLength] = '\0';
            if (std::strcmp(commandBuffer, "V") == 0 || std::strcmp(commandBuffer, "v") == 0 ||
                std::strcmp(commandBuffer, "?") == 0 ||
                std::strcmp(commandBuffer, "R") == 0 || std::strcmp(commandBuffer, "r") == 0 ||
                std::strcmp(commandBuffer, "X00") == 0 || std::strcmp(commandBuffer, "x00") == 0 ||
                std::strcmp(commandBuffer, "X21") == 0 || std::strcmp(commandBuffer, "x21") == 0) {
                handleLine(std::string(commandBuffer, commandLength));
                commandLength = 0;
                commandBuffer[0] = '\0';
            }
        } else if (std::isprint(static_cast<unsigned char>(c))) {
            commandOverflow = true;
        }
    }
}

void SubGhzRawCdcAdapter::handleLine(const std::string& line) {
    if (line == "V" || line == "v") {
        printVersion();
        return;
    }

    if (line == "I" || line == "i") {
        hostSerial->println("CAPS:SUBGHZ-CDC:3:CC1101:RSSI-SWEEP,RAW-RX,RAW-RX2,RAW-TX,RAW-RSSI,RAW-RECOVERY,RAW-RSSI-GATE,OOK-BURST-RX,OOK-QUIET-RECOVERY");
        return;
    }

    if (line == "?") {
        printHelp();
        printOk();
        return;
    }

    if (line == "R" || line == "r") {
        if (!hardwareReady) {
            printError("CC1101");
            return;
        }

        hostSerial->print("RSSI:");
        hostSerial->println(std::to_string(rxExtended && rxReporting ? subGhzService->readRssi() : subGhzService->measurePeakRssi(RSSI_HOLD_MS)).c_str());
        return;
    }

    char command = line[0];
    std::string value = line.size() > 1 ? trim(line.substr(1)) : "";

    // Opt-in source filtering. Legacy clients never set T and keep full RAW.
    if (command == 'T') {
        if (value == "OFF") {
            rawRssiThreshold = -128;
        } else {
            if (value.size() < 3 || value.size() > 4 || value[0] != '-' ||
                !std::all_of(value.begin() + 1, value.end(), [](char c) { return c >= '0' && c <= '9'; })) {
                printError("RSSI_THRESHOLD"); return;
            }
            const int threshold = std::atoi(value.c_str());
            if (threshold < -110 || threshold > -30) { printError("RSSI_THRESHOLD"); return; }
            rawRssiThreshold = threshold;
        }
        ookQuiet.reset();
        if (subGhzService) subGhzService->requestRawQuietRecovery(false);
        printOk(); return;
    }

    if (command == 'F' || command == 'f') {
        handleFrequencyCommand(value);
        return;
    }

    if (command == 'P' || command == 'p') {
        handlePresetCommand(value);
        return;
    }

    if (command == 'X' || command == 'x') {
        handleRxModeCommand(value);
        return;
    }

    if (command == 'l') {
        if (value == "00" || value == "01" || value == "02") {
            printOk();
        } else {
            printError("LED");
        }
        return;
    }

    if (command == 'B' || command == 'b') {
        if (value == "00") {
            printOk();
        } else {
            printError("BOOT");
        }
        return;
    }

    if (command == 'W' || command == 'w') {
        handleSweepCommand(value);
        return;
    }

    if (command == 'G' || command == 'g') {
        handleRawSendCommand(value);
        return;
    }

    printError("UNKNOWN");
}

void SubGhzRawCdcAdapter::handleFrequencyCommand(const std::string& value) {
    if (!hardwareReady) {
        printError("CC1101");
        return;
    }

    float mhz = 0.0f;
    if (!parseFrequency(value, mhz)) {
        printError("FREQ");
        return;
    }

    runtimeConfig->frequencyMhz = mhz;
    const bool wasReporting = rxReporting;
    stopRxReporting();
    subGhzService->tune(mhz);
    subGhzService->applySniffProfile(mhz);
    if (wasReporting) startRxReporting();
    if (wasReporting && !rxReporting) {
        printError(subGhzService->rawStartError() ? subGhzService->rawStartError() : "RXSTART:MEM");
        return;
    }
    printOk();
}

void SubGhzRawCdcAdapter::handlePresetCommand(const std::string& value) {
    if (!hardwareReady) {
        printError("CC1101");
        return;
    }

    float mhz = 0.0f;
    if (!parseFrequency(value, mhz)) {
        printError("FREQ");
        return;
    }

    runtimeConfig->frequencyMhz = mhz;
    const bool wasReporting = rxReporting;
    stopRxReporting();
    subGhzService->tune(runtimeConfig->frequencyMhz);
    subGhzService->applySniffProfile(runtimeConfig->frequencyMhz);
    if (wasReporting) startRxReporting();
    if (wasReporting && !rxReporting) {
        printError(subGhzService->rawStartError() ? subGhzService->rawStartError() : "RXSTART:MEM");
        return;
    }
    printOk();
}

void SubGhzRawCdcAdapter::handleRxModeCommand(const std::string& value) {
    if (value.empty()) {
        hostSerial->print("X:");
        hostSerial->println(rxReporting ? (rxExtended ? (rxRecovery ? "23" : "22") : "21") : "00");
        return;
    }

    if (value == "00") {
        stopRxReporting();
        printOk();
        return;
    }

    if (value == "21" || value == "22" || value == "23") {
        if (!hardwareReady) {
            printError("CC1101");
            return;
        }

        // X21 remains byte-for-byte compatible for legacy Linux tools.
        stopRxReporting();
        rxExtended = value != "21";
        rxRecovery = value == "23";
        raw2Active = false;
        raw2Invalid = false;
        raw2Durations.clear();
        startRxReporting();
        if (!rxReporting) {
            printError(subGhzService->rawStartError() ? subGhzService->rawStartError() : "RXSTART:MEM");
            return;
        }
        printOk();
        return;
    }

    printError("X");
}

void SubGhzRawCdcAdapter::handleRawSendCommand(const std::string& value) {
    if (!hardwareReady) {
        printError("CC1101");
        return;
    }

    std::vector<int32_t> timings;
    if (!parseTimings(value, timings)) {
        printError("G");
        return;
    }
    normalizeTxPolarity(timings);

    uint64_t totalUs = 0;
    for (int32_t timing : timings) {
        totalUs += static_cast<uint32_t>(timing < 0 ? -timing : timing);
    }

    bool wasReporting = rxReporting;
    stopRxReporting();
    bool sent = subGhzService->sendRawTimingsRmt(timings, runtimeConfig->frequencyMhz);
    subGhzService->applySniffProfile(runtimeConfig->frequencyMhz);
    if (wasReporting) {
        startRxReporting();
    }

    if (sent) {
        hostSerial->print("OK:TX:COUNT:");
        hostSerial->print(std::to_string(timings.size()).c_str());
        hostSerial->print(":US:");
        hostSerial->println(std::to_string(static_cast<uint32_t>(std::min<uint64_t>(totalUs, 0xFFFFFFFFULL))).c_str());
    } else {
        printError("TX");
    }
}

void SubGhzRawCdcAdapter::handleSweepCommand(const std::string& value) {
    if (!hardwareReady) { printError("CC1101"); return; }
    SubGhzTransformer::SweepPlan plan;
    if (!SubGhzTransformer::parseSweepPlan(value.c_str(), plan)) { printError("SWEEP"); return; }

    // The CC1101 has one receiver. RSSI sweeping and RAW RMT capture cannot
    // run simultaneously. Preserve the tuned frequency and prior RX mode.
    const bool resumeRaw = rxReporting;
    stopRxReporting();
    hostSerial->print("SWEEP:");
    hostSerial->println(std::to_string(plan.count).c_str());
    for (uint16_t i = 0; i < plan.count; ++i) {
        const uint32_t khz = plan.startKHz + static_cast<uint32_t>(i) * plan.stepKHz;
        const float mhz = khz / 1000.0f;
        subGhzService->tune(mhz);
        delay(2); // Frequency synthesizer settle before sampling RSSI.
        const int rssi = subGhzService->measurePeakRssi(2);
        char line[45];
        snprintf(line, sizeof(line), "POINT:%lu:%d", static_cast<unsigned long>(khz), rssi);
        hostSerial->println(line);
        yield();
    }
    subGhzService->applySniffProfile(runtimeConfig->frequencyMhz);
    if (resumeRaw) startRxReporting();
    hostSerial->println("END:SWEEP");
}

void SubGhzRawCdcAdapter::pollRawRx() {
    if (rxExtended) {
        const uint32_t now = millis();
        if (uint32_t(now - lastRssiSample) >= (ookBurst ? 1u : 2u)) {
            lastRssiSample = now;
            batchRssi = subGhzService->readRssi();
            if (uint32_t(now - recentRssiAt) > (ookBurst ? 60u : 30u)) recentRssiPeak = -127;
            if (batchRssi >= recentRssiPeak) { recentRssiPeak = batchRssi; recentRssiAt = now; }
            if (raw2Active) raw2Peak = std::max(raw2Peak, batchRssi);
            if (ookBurst) subGhzService->requestRawQuietRecovery(
                ookQuiet.observe(now, batchRssi, rawRssiThreshold));
        }
        // Drain more than one RMT callback per main-loop iteration.  The ISR
        // may have queued 1024 symbols while a previous USB line was sent.
        // Keep the work bounded so incoming USB commands still get serviced.
        constexpr unsigned kMaxBatchesPerPoll = 4;
        for (unsigned batchNo = 0; batchNo < kMaxBatchesPerPoll; ++batchNo) {
            subGhzService->readRawBatch(rawBatch);
            if (rawBatch.receiveFailed) {
                printError("RXSTOP");
                stopRxReporting();
                return;
            }
            if (rawBatch.items.empty()) break;
            for (const auto& item : rawBatch.items) {
                if (ookBurst) receiveOokItem(item); else receiveRaw2Item(item);
            }
        }
        return;
    }
    std::vector<rmt_symbol_word_t> frame = subGhzService->readRawChunk();
    if (!frame.empty() && printRawFrame(frame)) {
        int rssi = subGhzService->measurePeakRssi(1);
        hostSerial->print("RSSI:");
        hostSerial->println(std::to_string(rssi).c_str());
    }
}

void SubGhzRawCdcAdapter::printRaw2Chunk(bool final, bool lost) {
    if (!raw2Active) return;
    if (!lost && raw2Durations.empty() && !final) return;

    // Formatting each timing directly to USB requires hundreds of writes per
    // fragment, starving the RMT ring reader. Reuse the buffer allocated at
    // adapter startup and submit each bounded line in one operation.
    // 128 timings x (sign + 5 digits + comma) < 900 bytes.
    char* line = rawLineBuffer;
    const unsigned part = raw2Part++;
    int written = std::snprintf(line, RAW_LINE_CAPACITY, "RAW2:%u:%u:%c:",
                                static_cast<unsigned>(raw2OutputId), part,
                                lost ? 'X' : final ? 'E' : 'M');
    if (written < 0 || static_cast<size_t>(written) >= RAW_LINE_CAPACITY) {
        raw2Durations.clear();
        printError("RAW2FORMAT");
        return;
    }
    size_t length = static_cast<size_t>(written);
    if (!lost) {
        for (size_t i = 0; i < raw2Durations.size(); ++i) {
            written = std::snprintf(line + length, RAW_LINE_CAPACITY - length,
                                    "%s%+ld", i ? "," : "",
                                    static_cast<long>(raw2Durations[i]));
            if (written < 0 || static_cast<size_t>(written) >= RAW_LINE_CAPACITY - length) {
                // An impossible oversize should fail closed rather than send
                // what looks like a complete but truncated RF transmission.
                std::snprintf(line, RAW_LINE_CAPACITY, "RAW2:%u:%u:X:",
                              static_cast<unsigned>(raw2OutputId), part);
                break;
            }
            length += static_cast<size_t>(written);
        }
    }
    if (final && !lost) {
        char tag[48];
        snprintf(tag, sizeof(tag), "RAWRSSI:%u:%d", unsigned(raw2OutputId), raw2Peak);
        hostSerial->println(tag);
    }
    hostSerial->println(line);
    raw2Durations.clear();
}

void SubGhzRawCdcAdapter::receiveRaw2Item(const SubGhzService::RawRxItem& item) {
    if (raw2Discard && item.frameId == raw2DiscardId) {
        if (item.flags & 1) raw2Discard = false;
        return;
    }
    raw2Discard = false;
    if (!raw2Active || item.frameId != raw2FrameId) {
        if (raw2Active) {
            // A missing end marker means a lost fragment: never join frames.
            printRaw2Chunk(false, true);
        }
        raw2Active = true;
        raw2FrameId = item.frameId;
        raw2OutputId = nextRaw2OutputId++;
        raw2Peak = recentRssiPeak;
        raw2Part = 0;
        raw2Invalid = false;
        raw2Durations.clear();
    }
    raw2Peak = std::max(raw2Peak, batchRssi);
    if (item.flags & 2) raw2Invalid = true;
    if (!raw2Invalid) {
        const auto append = [](uint8_t level, uint16_t duration) {
            if (!duration) return;
            const bool mark = RAW_RX_INVERT_LEVEL ? !level : level;
            raw2Durations.push_back(mark ? static_cast<int32_t>(duration) : -static_cast<int32_t>(duration));
        };
        append(item.symbol.level0, item.symbol.duration0);
        append(item.symbol.level1, item.symbol.duration1);
    }
    if (raw2Invalid) {
        printRaw2Chunk(false, true);
        raw2Active = false;
        raw2Invalid = false;
        raw2Discard = !(item.flags & 1);
        raw2DiscardId = item.frameId;
    } else if ((item.flags & 1) || raw2Durations.size() >= 128) {
        const bool final = item.flags & 1;
        // As in Workbench, decide before sending the first fragment. Once
        // published, finish the frame even if RSSI subsequently falls.
        if (raw2Part == 0 && rawRssiThreshold != -128 && raw2Peak < rawRssiThreshold) {
            raw2Durations.clear();
            raw2Active = false;
            raw2Discard = !final;
            raw2DiscardId = item.frameId;
            recentRssiPeak = -127;
            return;
        }
        printRaw2Chunk(final);
        if (final) {
            raw2Active = false;
            recentRssiPeak = -127;
        }
    }
}

void SubGhzRawCdcAdapter::emitOokBurst(const int16_t* timings, size_t count, int peak) {
    if (rawRssiThreshold != -128 && peak < rawRssiThreshold) {
        return;
    }
    // Independent transport IDs: one RMT transaction can contain several
    // clean runs. Publish only after a real boundary, never a speculative prefix.
    char* line = rawLineBuffer;
    const unsigned id = nextRaw2OutputId++;
    for (size_t offset=0, part=0; offset<count; offset+=128, ++part) {
        const size_t n=std::min<size_t>(128,count-offset);
        const bool final=offset+n==count;
        size_t used=std::snprintf(line,RAW_LINE_CAPACITY,"RAW2:%u:%u:%c:",id,unsigned(part),final?'E':'M');
        for (size_t i=0;i<n;++i) {
            const int wrote=std::snprintf(line+used,RAW_LINE_CAPACITY-used,"%s%+d",i?",":"",int(timings[offset+i]));
            if (wrote<0 || size_t(wrote)>=RAW_LINE_CAPACITY-used) {
                std::snprintf(line,RAW_LINE_CAPACITY,"RAW2:%u:%u:X:",id,unsigned(part));
                hostSerial->println(line);return;
            }
            used+=size_t(wrote);
        }
        if(final) { char tag[48]; std::snprintf(tag,sizeof(tag),"RAWRSSI:%u:%d",id,peak); hostSerial->println(tag); }
        hostSerial->println(line);
    }
}

void SubGhzRawCdcAdapter::receiveOokItem(const SubGhzService::RawRxItem& item) {
    const auto emit=[](const int16_t* p,size_t n,int peak){emitOokBurst(p,n,peak);};
    if(item.flags & 4) {
        // Quiet watchdog: queued data before the reset may include a clean
        // delimited prefix, but an unfinished tail must never be published.
        if(!(item.flags & 2) && ookHaveInput && item.frameId==ookInputId) ookBurst->discontinuity(emit);
        ookBurst->clear(); ookHaveInput=false; ookInputLost=false;
        return;
    }
    if (!ookHaveInput || item.frameId!=ookInputId) {
        if (ookHaveInput) ookBurst->lost(); // missing final event: no stitching
        ookHaveInput=true;ookInputId=item.frameId;ookInputLost=false;
        ookBurst->clear();
    }
    if (item.flags & 2) {
        ookBurst->lost();
        if (!ookInputLost) {
            ookInputLost=true;
            char line[48];std::snprintf(line,sizeof(line),"RAW2:%u:0:X:",unsigned(nextRaw2OutputId++));hostSerial->println(line);
        }
    } else {
        const auto add=[&](uint8_t level,uint16_t us){
            if(us) ookBurst->add((RAW_RX_INVERT_LEVEL?!level:level)?int32_t(us):-int32_t(us),recentRssiPeak,emit);
        };
        add(item.symbol.level0,item.symbol.duration0);
        add(item.symbol.level1,item.symbol.duration1);
        if(item.flags&1) ookBurst->finish(emit);
    }
    if(item.flags&1) {ookHaveInput=false;ookInputLost=false;ookBurst->clear();}
}

void SubGhzRawCdcAdapter::startRxReporting() {
    if (!hardwareReady) {
        return;
    }

    subGhzService->applySniffProfile(runtimeConfig->frequencyMhz);
    raw2Active = false; raw2Invalid = false; raw2Discard = false; raw2Durations.clear();
    recentRssiPeak = batchRssi = -127; lastRssiSample = recentRssiAt = millis();
    ookBurst.reset(); ookQuiet.reset(); ookHaveInput = ookInputLost = false;
    if (rxRecovery) {
        ookBurst.reset(new (std::nothrow) SubGhzOokBurst());
        if (!ookBurst) { rxReporting = false; return; }
    }
    rxReporting = subGhzService->startRawSniffer(runtimeConfig->gdo0Pin, true, bool(ookBurst));
    if (!rxReporting) ookBurst.reset();
    if (rxReporting && rxExtended) hostSerial->println(subGhzService->rawCompact() ? "RXMODE:COMPACT" : "RXMODE:FULL");
}

void SubGhzRawCdcAdapter::stopRxReporting() {
    if (!rxReporting) {
        return;
    }

    subGhzService->stopRawSniffer();
    ookBurst.reset(); ookQuiet.reset(); ookHaveInput = ookInputLost = false;
    raw2Active = false; raw2Invalid = false; raw2Discard = false; raw2Durations.clear();
    std::vector<SubGhzService::RawRxItem>().swap(rawBatch.items);
    rxReporting = false;
}

void SubGhzRawCdcAdapter::printHelp() {
    hostSerial->println("V          version");
    hostSerial->println("I          SubGHz Web Lab capabilities");
    hostSerial->println("W387,464,0.5  stepped RSSI sweep (192 points max)");
    hostSerial->println("?          help");
    hostSerial->println("F433.920   tune frequency MHz");
    hostSerial->println("P433.920   OOK/raw sniff preset");
    hostSerial->println("X00        disable RX reporting");
    hostSerial->println("X21        legacy RAW RX (independent 512-timing segments)");
    hostSerial->println("X22        RAW2 framed RX (Web Lab, complete transactions)");
    hostSerial->println("X23        RAW2 clean OOK bursts + quiet recovery");
    hostSerial->println("X          show RX reporting state");
    hostSerial->println("R          peak RSSI");
    hostSerial->println("T-85 / TOFF  RAW2 source RSSI filter");
    hostSerial->println("G+350,-1050,+350,-350  send raw timings us (15s max)");
}

void SubGhzRawCdcAdapter::printVersion() {
    hostSerial->println("V 1.0 ESP32-BitPirate SubGHz Raw CDC");
}

void SubGhzRawCdcAdapter::printOk() {
    hostSerial->println("OK");
}

void SubGhzRawCdcAdapter::printError(const char* message) {
    hostSerial->print("ERR:");
    hostSerial->println(message);
}

bool SubGhzRawCdcAdapter::printRawFrame(const std::vector<rmt_symbol_word_t>& frame) {
    auto hasDuration = [](uint32_t duration) {
        return duration != 0;
    };

    size_t durationCount = 0;
    for (const auto& symbol : frame) {
        if (hasDuration(symbol.duration0)) {
            ++durationCount;
        }
        if (hasDuration(symbol.duration1)) {
            ++durationCount;
        }
    }

    if (durationCount < 2) {
        return false;
    }

    if ((durationCount & 1U) != 0) {
        --durationCount;
    }

    if (durationCount == 0) {
        return false;
    }

    size_t emitted = 0;
    auto printDuration = [&](bool level, uint32_t duration) {
        if (duration == 0 || emitted >= durationCount) {
            return;
        }

        if (emitted > 0) {
            hostSerial->print(",");
        }

        uint32_t clamped = std::min<uint32_t>(duration, 20000000UL);
        bool mark = RAW_RX_INVERT_LEVEL ? !level : level;
        if (mark) {
            hostSerial->print("+");
            hostSerial->print(std::to_string(clamped).c_str());
        } else {
            hostSerial->print("-");
            hostSerial->print(std::to_string(clamped).c_str());
        }
        ++emitted;
    };

    hostSerial->print("RAW:");
    for (const auto& symbol : frame) {
        printDuration(symbol.level0 != 0, symbol.duration0);
        printDuration(symbol.level1 != 0, symbol.duration1);
    }
    hostSerial->println();
    return emitted > 0;
}

bool SubGhzRawCdcAdapter::parseTimings(const std::string& input, std::vector<int32_t>& timings) {
    std::string payload = stripRawPrefix(input);
    const char* p = payload.c_str();

    timings.reserve(64);
    uint64_t totalDurationUs = 0;
    while (*p != '\0') {
        while (*p == ' ' || *p == '\t' || *p == ',') {
            ++p;
        }

        if (*p == '\0') {
            break;
        }

        char* end = nullptr;
        long value = std::strtol(p, &end, 10);
        if (end == p || value == 0 || value < -20000000L || value > 20000000L) {
            return false;
        }

        // A single synchronous transmission must not lock the USB adapter
        // for minutes or hours when given malformed/imported timing data.
        totalDurationUs += static_cast<uint64_t>(value < 0 ? -value : value);
        if (totalDurationUs > MAX_TX_DURATION_US) {
            return false;
        }
        timings.push_back(static_cast<int32_t>(value));
        if (timings.size() > MAX_TX_TIMINGS) {
            return false;
        }

        p = end;
        while (*p == ' ' || *p == '\t') {
            ++p;
        }
        if (*p != '\0' && *p != ',') {
            return false;
        }
    }

    return timings.size() >= 2 && (timings.size() & 1U) == 0;
}

void SubGhzRawCdcAdapter::normalizeTxPolarity(std::vector<int32_t>& timings) {
    if (!RAW_TX_INVERT_POLARITY) {
        return;
    }

    for (int32_t& timing : timings) {
        timing = -timing;
    }
}

bool SubGhzRawCdcAdapter::parseFrequency(const std::string& input, float& mhz) {
    std::string value = trim(input);
    if (value.empty()) {
        return false;
    }

    char* end = nullptr;
    mhz = std::strtof(value.c_str(), &end);
    if (end == value.c_str() || !std::isfinite(mhz) || mhz <= 0.0f || mhz > 1000.0f) {
        return false;
    }

    while (*end != '\0') {
        if (!std::isspace(static_cast<unsigned char>(*end))) {
            return false;
        }
        ++end;
    }

    return true;
}

std::string SubGhzRawCdcAdapter::trim(const std::string& input) {
    auto begin = std::find_if_not(input.begin(), input.end(), [](unsigned char c) {
        return std::isspace(c);
    });
    auto end = std::find_if_not(input.rbegin(), input.rend(), [](unsigned char c) {
        return std::isspace(c);
    }).base();

    if (begin >= end) {
        return "";
    }

    return std::string(begin, end);
}

std::string SubGhzRawCdcAdapter::stripRawPrefix(const std::string& input) {
    std::string payload = trim(input);
    if (payload.rfind("RAW:", 0) == 0 || payload.rfind("raw:", 0) == 0) {
        return trim(payload.substr(4));
    }

    return payload;
}
