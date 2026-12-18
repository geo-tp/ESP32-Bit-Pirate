#include "InfraredToyAdapter.h"
#include "Services/InfraredService.h"
#include "Transformers/InfraredCommandLimits.h"


void InfraredToyAdapter::run(const InfraredToyConfig& config, IInput& input, IHostSerial& hostSerialRef) {
    InfraredToyAdapter::hostSerial = &hostSerialRef;
    InfraredToyAdapter::config = config;
    InfraredToyAdapter::input = &input;

    begin();

    while (true) {
        pollUsb();

        if (state == ProtocolState::SAMPLE_RX_MODE) {
            flushRxDurationsToUsb();
            captureRxFrame();
            flushRxDurationsToUsb();
        } else if (state == ProtocolState::LAB_RX_RAW) {
            flushLabRawToUsb();
            captureRxFrame();
            flushLabRawToUsb();
        } else if (state == ProtocolState::LAB_RX_DECODED) {
            pollLabDecoded();
        } else if (state == ProtocolState::LAB_RX_COMBINED) {
            pollLabCombined();
        }

        uint32_t now = millis();
        if ((uint32_t)(now - lastInputPollMs) >= INPUT_POLL_INTERVAL_MS) {
            lastInputPollMs = now;

            if (InfraredToyAdapter::input != nullptr &&
                InfraredToyAdapter::input->readChar() != KEY_NONE) {
                stopRxCapture();
                ESP.restart();
            }
        }

        yield();
    }
}

void InfraredToyAdapter::begin() {
    state = ProtocolState::COMMAND_MODE;
    txReturnState = ProtocolState::COMMAND_MODE;

    resetSequenceIndex = 0;
    txStartSequenceIndex = 0;
    lircTxPrefixIndex = 0;
    labHandshakeIndex = 0;

    ioCommandBytesRemaining = 0;
    txExpectedBytes = 0;
    txByteCount = 0;
    txHighByte = 0;

    irHardwareConfigured = false;
    rawPinsTouched = false;
    rxCaptureActive = false;
    rxFrameActive = false;
    txPendingHighByte = false;
    txControlByteConsumed = false;
    txLircDoubleBuffered = false;

    rxHead = 0;
    rxTail = 0;

    rxIdleLevel = 1;
    rxLastLevel = 1;
    rxLastEdgeUs = 0;

    rxOverflowCount = 0;

    lastInputPollMs = millis();

    hostSerial->disableReboot();
    hostSerial->setRxBufferSize(SERIAL_RX_BUFFER_SIZE);
    hostSerial->setTimeout(0);
    hostSerial->begin(115200);

    if (!allocateLazyBuffers()) {
        static constexpr char msg[] = "IR Toy adapter: buffer allocation failed\r\n";
        writeExact(reinterpret_cast<const uint8_t*>(msg), sizeof(msg) - 1, 100);

        while (true) {
            delay(1000);
        }
    }

    txDurationsUs.clear(); // Allocate only during TX, not for RX-only sessions.
    labHandshakeIndex = 0;
    labParser->reset();
    labRawExpected = 0;
}

bool InfraredToyAdapter::allocateLazyBuffers() {
    if (rxRing == nullptr) {
        rxRing = new (std::nothrow) uint16_t[RX_RING_CAPACITY];
        if (rxRing == nullptr) {
            return false;
        }
    }

    if (labParser == nullptr) {
        labParser = new (std::nothrow) InfraredLabTransformer();
    }

    return labParser != nullptr;
}

void InfraredToyAdapter::pollUsb() {
    uint8_t buffer[USB_READ_CHUNK_SIZE];

    while (hostSerial->available() > 0) {
        size_t read = 0;

        while (read < USB_READ_CHUNK_SIZE && hostSerial->available() > 0) {
            int c = hostSerial->read();
            if (c < 0) {
                break;
            }

            buffer[read++] = static_cast<uint8_t>(c);
        }

        if (read > 0) {
            handleHostBytes(buffer, read);
        }

        yield();
    }
}

bool InfraredToyAdapter::ensureIrHardwareConfigured() {
    if (irHardwareConfigured) return true;

    rawPinsTouched = true;
    gpio_set_direction(static_cast<gpio_num_t>(config.rxPin), GPIO_MODE_INPUT);
    gpio_pullup_en(static_cast<gpio_num_t>(config.rxPin));

    gpio_set_direction(static_cast<gpio_num_t>(config.txPin), GPIO_MODE_OUTPUT);
    fastWritePinLow(config.txPin);

    if (!rmtInit(config.txPin, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_2, RMT_RESOLUTION_HZ)) {
        stopRxCapture();
        return false;
    }
    if (!rmtSetCarrier(config.txPin, true, IRTOY_TX_CARRIER_ACTIVE_LEVEL, 38000, 0.33f) ||
        !rmtSetEOT(config.txPin, LOW)) {
        rmtDeinit(config.txPin);
        stopRxCapture();
        return false;
    }

    irHardwareConfigured = true;
    return true;
}

void InfraredToyAdapter::startRxCapture() {
    if (!ensureIrHardwareConfigured()) {
        rxCaptureActive = false;
        return;
    }

    rxIdleLevel = fastReadPin(config.rxPin);
    rxLastLevel = rxIdleLevel;
    rxLastEdgeUs = micros();

    rxFrameActive = false;
    rxCaptureActive = true;
}

void InfraredToyAdapter::stopRxCapture() {
    if (irHardwareConfigured) rmtDeinit(config.txPin);
    if (rawPinsTouched) {
        pinMode(config.txPin, INPUT);
        pinMode(config.rxPin, INPUT);
        rawPinsTouched = false;
    }
    irHardwareConfigured = false;
    rxCaptureActive = false;
    rxFrameActive = false;
}

void InfraredToyAdapter::handleHostBytes(const uint8_t* data, size_t len) {
    for (size_t i = 0; i < len; ++i) {
        uint8_t b = data[i];

        if (state == ProtocolState::LAB_IDLE ||
            state == ProtocolState::LAB_RX_RAW || state == ProtocolState::LAB_RX_DECODED || state == ProtocolState::LAB_RX_COMBINED) {
            // Binary payloads may contain the legacy IR Toy reset/TX sequences.
            // Never inspect them unless Lab mode has explicitly exited.
            if ((uint32_t)(millis() - labLastByteMs) > LAB_FRAME_TIMEOUT_MS) {
                labParser->reset();
                labHandshakeIndex = 0;
            }
            labLastByteMs = millis();
            // A browser may close the CDC port without sending EXIT (tab crash,
            // unplug, OS interruption). The firmware then remains in Lab mode.
            // Permit a fresh !IRLAB? handshake, but ONLY between binary frames:
            // never inspect the payload of a valid binary packet as text.
            if (labParser->idle() && (labHandshakeIndex || b == '!')) {
                if (trackLabHandshake(b)) {
                    enterLabMode(); // Discard any stale capture/upload state.
                    continue;
                }
                if (labHandshakeIndex) continue;
            }
            InfraredLabTransformer::Packet packet;
            if (labParser->consume(b, packet)) handleLabPacket(packet);
            continue;
        }
        if (trackResetSequence(b)) {
            resetProtocolState();
            continue;
        }

        if (state != ProtocolState::TX_RECEIVE_CHUNKS && trackTxStartSequence(b)) {
            startTransmitUpload();
            continue;
        }

        if (txControlByteConsumed) {
            continue;
        }

        if (state == ProtocolState::TX_RECEIVE_CHUNKS) {
            processTxByte(b);
        } else {
            handleCommandByte(b);
        }
    }
}

void InfraredToyAdapter::handleCommandByte(uint8_t b) {
    if (state == ProtocolState::COMMAND_MODE && trackLabHandshake(b)) {
        enterLabMode();
        return;
    }
    if (b == 'v') {
        sendVersion();
        return;
    }

    if (b == 's' || b == 'S') {
        enterSampleMode();
        return;
    }

    if (b == 0x00 && state == ProtocolState::SAMPLE_RX_MODE) {
        exitSampleMode();
    }
}

bool InfraredToyAdapter::writeExact(const uint8_t* data, size_t len, uint32_t timeoutMs) {
    size_t written = 0;
    uint32_t start = millis();

    while (written < len) {
        int space = hostSerial->availableForWrite();
        if (space > 0) {
            size_t chunk = std::min<size_t>(static_cast<size_t>(space), len - written);
            written += hostSerial->write(data + written, chunk);
        }

        if ((uint32_t)(millis() - start) > timeoutMs) {
            return false;
        }

        yield();
    }

    hostSerial->flush();
    return true;
}

void InfraredToyAdapter::sendVersion() {
    static constexpr uint8_t version[] = {'V', '2', '2', '2'};
    writeExact(version, sizeof(version), 100);
}

void InfraredToyAdapter::enterSampleMode() {
    state = ProtocolState::SAMPLE_RX_MODE;
    clearRxRing();

    static constexpr uint8_t sampleAck[] = {'S', '0', '1'};
    writeExact(sampleAck, sizeof(sampleAck), 100);

    startRxCapture();
}

void InfraredToyAdapter::exitSampleMode() {
    state = ProtocolState::COMMAND_MODE;
    clearRxRing();
    stopRxCapture();
}

void InfraredToyAdapter::resetProtocolState() {
    state = ProtocolState::COMMAND_MODE;
    txReturnState = ProtocolState::COMMAND_MODE;

    resetSequenceIndex = 0;
    txStartSequenceIndex = 0;
    lircTxPrefixIndex = 0;

    ioCommandBytesRemaining = 0;
    txExpectedBytes = 0;
    txByteCount = 0;
    txHighByte = 0;

    txPendingHighByte = false;
    txControlByteConsumed = false;
    txLircDoubleBuffered = false;

    txDurationsUs.clear();
    clearRxRing();
    labHandshakeIndex = 0;
    labParser->reset();
    labRawExpected = 0;

    rxFrameActive = false;
    stopRxCapture();
}

void InfraredToyAdapter::startTransmitUpload() {
    txReturnState = state == ProtocolState::SAMPLE_RX_MODE
        ? ProtocolState::SAMPLE_RX_MODE
        : ProtocolState::COMMAND_MODE;

    stopRxCapture();
    ensureIrHardwareConfigured();

    state = ProtocolState::TX_RECEIVE_CHUNKS;
    txExpectedBytes = 0;
    txByteCount = 0;
    txPendingHighByte = false;
    txDurationsUs.clear();

    requestTxChunk();
}

void InfraredToyAdapter::requestTxChunk() {
    if (state != ProtocolState::TX_RECEIVE_CHUNKS) {
        return;
    }

    size_t remaining = MAX_TX_BYTES > txByteCount ? MAX_TX_BYTES - txByteCount : 0;
    txExpectedBytes = static_cast<uint8_t>(std::min<size_t>(static_cast<size_t>(TX_CHUNK_SIZE), remaining));

    if (txExpectedBytes == 0) {
        finishTransmit(false);
        return;
    }

    writeExact(&txExpectedBytes, 1, 100);
}

void InfraredToyAdapter::processTxByte(uint8_t b) {
    if (txExpectedBytes == 0) {
        requestTxChunk();
        return;
    }

    --txExpectedBytes;
    ++txByteCount;

    if (!txPendingHighByte) {
        txPendingHighByte = true;
        txHighByte = b;
    } else {
        txPendingHighByte = false;

        uint16_t ticks = (static_cast<uint16_t>(txHighByte) << 8) | b;
        if (ticks == IRTOY_END_MARKER) {
            if (txLircDoubleBuffered) {
                uint8_t ready = TX_CHUNK_SIZE;
                writeExact(&ready, 1, 100);
            }

            finishTransmit(true);
            return;
        }

        txDurationsUs.push_back(convertIrToyTicksToUs(ticks));
    }

    if (txExpectedBytes == 0) {
        requestTxChunk();
    }
}

void InfraredToyAdapter::finishTransmit(bool success) {
    state = ProtocolState::TX_TRANSMITTING;

    if (success && !txDurationsUs.empty()) {
        transmitUploadedDurations();
    }

    uint16_t emittedCount = static_cast<uint16_t>(std::min<size_t>(txByteCount, 0xFFFF));
    uint8_t txCountResponse[3] = {
        't',
        static_cast<uint8_t>((emittedCount >> 8) & 0xFF),
        static_cast<uint8_t>(emittedCount & 0xFF)
    };

    writeExact(txCountResponse, sizeof(txCountResponse), 100);

    if (success) {
        static constexpr uint8_t complete = 'C';
        yield();
        writeExact(&complete, 1, 100);
    }

    txDurationsUs.clear();
    txExpectedBytes = 0;
    txByteCount = 0;
    txHighByte = 0;
    txPendingHighByte = false;
    txLircDoubleBuffered = false;

    state = success ? txReturnState : ProtocolState::COMMAND_MODE;

    if (state == ProtocolState::SAMPLE_RX_MODE) {
        startRxCapture();
    }
}

bool InfraredToyAdapter::transmitUploadedDurations(uint32_t timeoutMs) {
    if (!ensureIrHardwareConfigured()) return false;

    std::vector<rmt_data_t> symbols;
    symbols.reserve(txDurationsUs.size());

    bool pulse = true;
    for (uint32_t us : txDurationsUs) {
        appendTxDuration(symbols, pulse, us);
        pulse = !pulse;
    }

    return !symbols.empty() &&
           rmtWrite(config.txPin, symbols.data(), symbols.size(), timeoutMs);
}

void InfraredToyAdapter::captureRxFrame() {
    if (state != ProtocolState::SAMPLE_RX_MODE && state != ProtocolState::LAB_RX_RAW) {
        return;
    }

    if (!irHardwareConfigured || !rxCaptureActive) {
        startRxCapture();
        return;
    }

    uint32_t nowUs = micros();
    uint8_t level = fastReadPin(config.rxPin);

    if (level != rxLastLevel) {
        uint32_t durationUs = nowUs - rxLastEdgeUs;
        bool previousWasPulse = rxLastLevel != rxIdleLevel;

        if (!rxFrameActive) {
            if (previousWasPulse) {
                rxFrameActive = true;
                pushRxDurationUs(durationUs);
            }
        } else {
            pushRxDurationUs(durationUs);
        }

        rxLastLevel = level;
        rxLastEdgeUs = nowUs;
        return;
    }

    if (rxFrameActive &&
        level == rxIdleLevel &&
        (uint32_t)(nowUs - rxLastEdgeUs) >= RMT_RX_TIMEOUT_US) {
        pushRxDuration(IRTOY_END_MARKER);
        rxFrameActive = false;
        rxLastEdgeUs = nowUs;
    }
}

bool InfraredToyAdapter::pushRxDurationUs(uint32_t us) {
    static constexpr uint32_t maxTicks = 0xFFFE;
    static constexpr uint32_t maxUs = maxTicks * IRTOY_UNIT_US;

    if (us > maxUs) {
        ++rxOverflowCount; // Mark this capture incomplete for Lab clients.
        pushRxDuration(IRTOY_END_MARKER);
        return false;
    }

    pushRxDuration(convertUsToIrToyTicks(us));
    return true;
}

void InfraredToyAdapter::appendTxDuration(std::vector<rmt_data_t>& symbols, bool pulse, uint32_t us) {
    uint8_t level = pulse ? 1 : 0;

    while (us > 0) {
        uint32_t chunkUs = std::min<uint32_t>(us, RMT_MAX_DURATION_US);
        uint16_t chunkTicks = convertUsToRmtTicksClamped(chunkUs);

        us -= chunkUs;

        if (symbols.empty() || symbols.back().duration1 != 0) {
            rmt_data_t symbol{};
            symbol.level0 = level;
            symbol.duration0 = chunkTicks;
            symbol.level1 = level;
            symbol.duration1 = 0;
            symbols.push_back(symbol);
        } else {
            symbols.back().level1 = level;
            symbols.back().duration1 = chunkTicks;
        }
    }
}

void InfraredToyAdapter::flushRxDurationsToUsb() {
    while (!rxRingEmpty() && hostSerial->availableForWrite() >= 2) {
        uint16_t value = popRxDuration();
        writeBe16(value);
    }
}

uint16_t InfraredToyAdapter::convertUsToIrToyTicks(uint32_t us) {
    uint32_t ticks = (us + (IRTOY_UNIT_US / 2)) / IRTOY_UNIT_US;

    if (ticks == 0) {
        ticks = 1;
    }

    if (ticks > 0xFFFE) {
        ticks = 0xFFFE;
    }

    return static_cast<uint16_t>(ticks);
}

uint32_t InfraredToyAdapter::convertIrToyTicksToUs(uint16_t ticks) {
    return static_cast<uint32_t>(ticks) * IRTOY_UNIT_US;
}

uint16_t InfraredToyAdapter::convertUsToRmtTicksClamped(uint32_t us) {
    uint32_t ticks = (us + (RMT_TICK_US - 1)) / RMT_TICK_US;

    if (ticks == 0) {
        ticks = 1;
    }

    if (ticks > RMT_MAX_DURATION_TICKS) {
        ticks = RMT_MAX_DURATION_TICKS;
    }

    return static_cast<uint16_t>(ticks);
}

bool InfraredToyAdapter::trackResetSequence(uint8_t b) {
    static constexpr std::array<uint8_t, 7> resetSequence = {
        0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00, 0x00
    };

    if (b == resetSequence[resetSequenceIndex]) {
        ++resetSequenceIndex;

        if (resetSequenceIndex == resetSequence.size()) {
            resetSequenceIndex = 0;
            return true;
        }

        return false;
    }

    resetSequenceIndex = (b == resetSequence[0]) ? 1 : 0;
    return false;
}

bool InfraredToyAdapter::trackTxStartSequence(uint8_t b) {
    static constexpr std::array<uint8_t, 3> lircTxPrefixSequence = {
        0x24, 0x25, 0x26
    };

    static constexpr std::array<uint8_t, 4> kernelTxStartSequence = {
        0x26, 0x24, 0x25, 0x03
    };

    txControlByteConsumed = false;

    if (ioCommandBytesRemaining > 0) {
        --ioCommandBytesRemaining;
        txControlByteConsumed = true;
        return false;
    }

    if (b == 0x30 || b == 0x31) {
        ioCommandBytesRemaining = 2;
        txControlByteConsumed = true;
        return false;
    }

    if (lircTxPrefixIndex < lircTxPrefixSequence.size() &&
        b == lircTxPrefixSequence[lircTxPrefixIndex]) {
        ++lircTxPrefixIndex;
        txControlByteConsumed = true;

        if (lircTxPrefixIndex == lircTxPrefixSequence.size()) {
            return false;
        }
    } else if (b != 0x03) {
        lircTxPrefixIndex = (b == lircTxPrefixSequence[0]) ? 1 : 0;
    }

    if (b == 0x03 && lircTxPrefixIndex == lircTxPrefixSequence.size()) {
        lircTxPrefixIndex = 0;
        txStartSequenceIndex = 0;
        txLircDoubleBuffered = true;
        return true;
    }

    if (b == kernelTxStartSequence[txStartSequenceIndex]) {
        ++txStartSequenceIndex;

        if (txStartSequenceIndex == kernelTxStartSequence.size()) {
            txStartSequenceIndex = 0;
            lircTxPrefixIndex = 0;
            txLircDoubleBuffered = false;
            return true;
        }

        return false;
    }

    txStartSequenceIndex = (b == kernelTxStartSequence[0]) ? 1 : 0;
    return false;
}

void InfraredToyAdapter::writeBe16(uint16_t value) {
    uint8_t out[2] = {
        static_cast<uint8_t>((value >> 8) & 0xFF),
        static_cast<uint8_t>(value & 0xFF)
    };

    hostSerial->write(out, sizeof(out));
}

bool InfraredToyAdapter::rxRingEmpty() {
    return rxHead == rxTail;
}

void InfraredToyAdapter::clearRxRing() {
    rxHead = 0;
    rxTail = 0;
}

void InfraredToyAdapter::pushRxDuration(uint16_t value) {
    if (rxRing == nullptr) {
        return;
    }

    size_t next = (rxHead + 1) % RX_RING_CAPACITY;

    if (next == rxTail) {
        rxTail = (rxTail + 1) % RX_RING_CAPACITY;
        ++rxOverflowCount;
    }

    rxRing[rxHead] = value;
    rxHead = next;
}

uint16_t InfraredToyAdapter::popRxDuration() {
    if (rxRing == nullptr) {
        return IRTOY_END_MARKER;
    }

    uint16_t value = rxRing[rxTail];
    rxTail = (rxTail + 1) % RX_RING_CAPACITY;
    return value;
}

// Lab command/response IDs. Packet names and payloads are documented in
// InfraredLabTransformer; legacy IR Toy never sees these packets.
namespace {
constexpr uint8_t LAB_CAPS = 0x01;
constexpr uint8_t LAB_RAW_START = 0x02;
constexpr uint8_t LAB_DECODE_START = 0x03;
constexpr uint8_t LAB_RX_STOP = 0x04;
constexpr uint8_t LAB_TX_PROTOCOL = 0x05;
constexpr uint8_t LAB_TX_RAW_BEGIN = 0x06;
constexpr uint8_t LAB_TX_RAW_CHUNK = 0x07;
constexpr uint8_t LAB_TX_RAW_COMMIT = 0x08;
constexpr uint8_t LAB_EXIT = 0x09;
constexpr uint8_t LAB_TX_RAW_ABORT = 0x0A;
constexpr uint8_t LAB_TX_PROTOCOL_NAME = 0x0B;
constexpr uint8_t LAB_PROTOCOL_LIST = 0x0C;
constexpr uint8_t LAB_COMBINED_START = 0x0D;
constexpr uint8_t LAB_COMBINED_HEADER = 0x92;
constexpr uint8_t LAB_COMBINED_CHUNK = 0x93;
constexpr uint8_t LAB_RAW_EVENT = 0x90;
constexpr uint8_t LAB_DECODE_EVENT = 0x91;
constexpr uint8_t LAB_OK = 0;
constexpr uint8_t LAB_BAD_ARGUMENT = 1;
constexpr uint8_t LAB_BAD_STATE = 2;
constexpr uint8_t LAB_TX_FAILED = 3;
constexpr uint8_t LAB_NO_MEMORY = 4;
}

bool InfraredToyAdapter::trackLabHandshake(uint8_t b) {
    // Deliberately avoid all IR Toy command bytes and start-of-TX prefixes.
    static constexpr uint8_t hello[] = {'!', 'I', 'R', 'L', 'A', 'B', '?'};
    if (b == hello[labHandshakeIndex]) {
        ++labHandshakeIndex;
        if (labHandshakeIndex == sizeof(hello)) {
            labHandshakeIndex = 0;
            return true;
        }
    } else {
        labHandshakeIndex = (b == hello[0]) ? 1 : 0;
    }
    return false;
}

void InfraredToyAdapter::enterLabMode() {
    stopRxCapture();
    clearRxRing();
    releaseLabService();
    txDurationsUs.clear();
    labParser->reset();
    labRawExpected = 0;
    labSeenOverflow = rxOverflowCount;
    labOutputDropped = false;
    labLastByteMs = millis();
    labEventSequence = 0;
    state = ProtocolState::LAB_IDLE;
    static constexpr uint8_t ack[] = {'I', 'R', 'L', 'A', 'B', '1', '\n'};
    writeExact(ack, sizeof(ack), 100);
}

void InfraredToyAdapter::exitLabMode() {
    stopLabReceiver();
    releaseLabService();
    txDurationsUs.clear();
    labRawExpected = 0;
    labParser->reset();
    labHandshakeIndex = 0;
    resetProtocolState();
}

bool InfraredToyAdapter::sendLabPacket(uint8_t command, uint8_t sequence,
                                        const uint8_t* payload, uint16_t length) {
    uint8_t frame[InfraredLabTransformer::MAX_FRAME];
    const size_t size = InfraredLabTransformer::encode(command, sequence, payload, length,
                                                    frame, sizeof(frame));
    return size && writeExact(frame, size, 100);
}

void InfraredToyAdapter::sendLabStatus(const InfraredLabTransformer::Packet& packet,
                                        uint8_t status) {
    sendLabPacket(static_cast<uint8_t>(packet.command | 0x80), packet.sequence, &status, 1);
}

void InfraredToyAdapter::stopLabReceiver() {
    if (state == ProtocolState::LAB_RX_RAW) {
        stopRxCapture();
        clearRxRing();
    } else if ((state == ProtocolState::LAB_RX_DECODED || state == ProtocolState::LAB_RX_COMBINED) && labService) {
        labService->stopReceiver();
    }
    if (state == ProtocolState::LAB_RX_RAW || state == ProtocolState::LAB_RX_DECODED || state == ProtocolState::LAB_RX_COMBINED) {
        state = ProtocolState::LAB_IDLE;
    }
}

void InfraredToyAdapter::releaseLabService() {
    if (labService) {
        labService->stopReceiver();
        delete labService;
        labService = nullptr;
    }
}

bool InfraredToyAdapter::ensureLabService() {
    if (labService) return true;
    // Allocate only when the browser actually requests a decoded IR service.
    labService = new (std::nothrow) InfraredService();
    if (!labService) return false;
    labService->configure(config.txPin, config.rxPin);
    return true;
}

void InfraredToyAdapter::startLabRawRx() {
    stopLabReceiver();
    releaseLabService();
    clearRxRing();
    labSeenOverflow = rxOverflowCount;
    state = ProtocolState::LAB_RX_RAW;
    startRxCapture();
}

bool InfraredToyAdapter::startLabDecodedRx(bool combined) {
    stopLabReceiver();
    if (!ensureLabService()) return false;
    state = combined ? ProtocolState::LAB_RX_COMBINED : ProtocolState::LAB_RX_DECODED;
    labService->startReceiver();
    return true;
}

bool InfraredToyAdapter::sendLabProtocol(const uint8_t* data, uint16_t len) {
    if (len != 8 || labRawExpected) return false;
    const int16_t protocol = InfraredLabTransformer::readI16(data);
    if (protocol < 0 || protocol >= static_cast<int16_t>(_RAW)) return false;
    const InfraredCommand command(static_cast<InfraredProtocolEnum>(protocol),
        InfraredLabTransformer::readI16(data + 2),
        InfraredLabTransformer::readI16(data + 4),
        InfraredLabTransformer::readI16(data + 6));
    if (!InfraredCommandLimits::valid(command)) return false;

    const auto previous = state;
    if (previous == ProtocolState::LAB_RX_RAW) stopRxCapture();
    if (!ensureLabService()) {
        if (previous == ProtocolState::LAB_RX_RAW) startRxCapture();
        return false;
    }
    if ((previous == ProtocolState::LAB_RX_DECODED || previous == ProtocolState::LAB_RX_COMBINED)) labService->stopReceiver();
    const bool sent = labService->sendInfraredCommand(command);
    if ((previous == ProtocolState::LAB_RX_DECODED || previous == ProtocolState::LAB_RX_COMBINED)) labService->startReceiver();
    if (previous == ProtocolState::LAB_RX_RAW) {
        releaseLabService();
        startRxCapture();
    }
    return sent;
}

bool InfraredToyAdapter::transmitLabRaw() {
    if (labRawExpected == 0 || txDurationsUs.size() != labRawExpected) return false;
    uint64_t totalUs = 0;
    for (uint32_t us : txDurationsUs) totalUs += us;
    if (totalUs > 5000000) return false;
    const auto previous = state;
    if (previous == ProtocolState::LAB_RX_RAW) stopRxCapture();
    releaseLabService();
    if (!ensureIrHardwareConfigured()) {
        if (previous == ProtocolState::LAB_RX_RAW) startRxCapture();
        if (previous == ProtocolState::LAB_RX_DECODED || previous == ProtocolState::LAB_RX_COMBINED) {
            if (ensureLabService()) labService->startReceiver();
            else state = ProtocolState::LAB_IDLE;
        }
        return false;
    }
    // Unlike legacy IR Toy (fixed 38 kHz), Lab supports the requested carrier.
    const bool sent = rmtSetCarrier(config.txPin, true, IRTOY_TX_CARRIER_ACTIVE_LEVEL,
                                    labRawCarrierHz, 0.33f) && transmitUploadedDurations(6000);
    stopRxCapture(); // Revert carrier to the legacy default on next initialization.
    if (previous == ProtocolState::LAB_RX_RAW) startRxCapture();
    if ((previous == ProtocolState::LAB_RX_DECODED || previous == ProtocolState::LAB_RX_COMBINED)) {
        if (ensureLabService()) labService->startReceiver();
        else state = ProtocolState::LAB_IDLE;
    }
    return sent;
}

void InfraredToyAdapter::handleLabPacket(const InfraredLabTransformer::Packet& packet) {
    const uint8_t* data = packet.payload.data();
    const uint16_t size = packet.size;
    switch (packet.command) {
        case LAB_CAPS: {
            if (size) return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            // Status, flags: raw RX, decoded RX, protocol TX, raw TX, native details.
            // Max packet payload, max raw TX durations, IR Toy tick (microseconds).
            uint8_t caps[] = {0, 0x7F, 0x00, 0, 0, 0, 0, 21, 0, 0};
            InfraredLabTransformer::writeU16(caps + 3, InfraredLabTransformer::MAX_PAYLOAD);
            InfraredLabTransformer::writeU16(caps + 5, LAB_MAX_RAW_DURATIONS);
            caps[9] = InfraredLabTransformer::VERSION;
            sendLabPacket(packet.command | 0x80, packet.sequence, caps, sizeof(caps));
            return;
        }
        case LAB_RAW_START:
            if (size || labRawExpected) return sendLabStatus(packet, LAB_BAD_STATE);
            startLabRawRx();
            if (!rxCaptureActive) {
                state = ProtocolState::LAB_IDLE;
                return sendLabStatus(packet, LAB_TX_FAILED);
            }
            return sendLabStatus(packet, LAB_OK);
        case LAB_DECODE_START:
            if (size || labRawExpected) return sendLabStatus(packet, LAB_BAD_STATE);
            return sendLabStatus(packet, startLabDecodedRx() ? LAB_OK : LAB_NO_MEMORY);
        case LAB_COMBINED_START:
            if (size || labRawExpected) return sendLabStatus(packet, LAB_BAD_STATE);
            return sendLabStatus(packet, startLabDecodedRx(true) ? LAB_OK : LAB_NO_MEMORY);
        case LAB_RX_STOP:
            if (size) return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            stopLabReceiver();
            releaseLabService();
            return sendLabStatus(packet, LAB_OK);
        case LAB_PROTOCOL_LIST: {
            // Optional Infrared Lab extension. Paged replies avoid a large
            // protocol-name allocation on memory-constrained ESP32 boards.
            if (size != 1) return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            uint8_t names[InfraredLabTransformer::MAX_PAYLOAD] = {};
            const size_t used = InfraredLabTransformer::protocolPage(data[0], names, sizeof(names));
            if (!used) return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            sendLabPacket(packet.command | 0x80, packet.sequence, names,
                          static_cast<uint16_t>(used));
            return;
        }
        case LAB_TX_PROTOCOL:
            return sendLabStatus(packet, sendLabProtocol(data, size) ? LAB_OK : LAB_TX_FAILED);
        case LAB_TX_PROTOCOL_NAME: {
            // Let a web client send the firmware's MakeHex name without
            // hardcoding the numeric InfraredProtocolEnum values in JS.
            if (size < 8 || data[0] == 0 || data[0] > 32 ||
                size != static_cast<uint16_t>(1 + data[0] + 6))
                return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            const std::string name(reinterpret_cast<const char*>(data + 1), data[0]);
            const auto protocol = InfraredProtocolMapper::toEnum(name);
            if (protocol == _RAW || protocol == _IR_UNKNOWN)
                return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            uint8_t parameters[8];
            InfraredLabTransformer::writeU16(parameters, static_cast<uint16_t>(protocol));
            for (uint8_t i = 0; i < 6; ++i) parameters[2 + i] = data[1 + data[0] + i];
            return sendLabStatus(packet,
                                 sendLabProtocol(parameters, sizeof(parameters)) ? LAB_OK : LAB_TX_FAILED);
        }
        case LAB_TX_RAW_BEGIN: {
            if (size != 6 || labRawExpected) return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            const uint32_t frequency = InfraredLabTransformer::readU32(data);
            const uint16_t count = InfraredLabTransformer::readU16(data + 4);
            if (frequency < 20000 || frequency > 100000 || count == 0 ||
                count > LAB_MAX_RAW_DURATIONS)
                return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            txDurationsUs.clear();
            labRawExpected = count;
            labRawCarrierHz = frequency;
            return sendLabStatus(packet, LAB_OK);
        }
        case LAB_TX_RAW_CHUNK: {
            if (!labRawExpected || size < 6 || (size - 2) % 4) {
                return sendLabStatus(packet, LAB_BAD_STATE);
            }
            const uint16_t offset = InfraredLabTransformer::readU16(data);
            const uint16_t count = (size - 2) / 4;
            if (offset != txDurationsUs.size() ||
                txDurationsUs.size() + count > labRawExpected)
                return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            for (uint16_t i = 0; i < count; ++i) {
                const uint32_t us = InfraredLabTransformer::readU32(data + 2 + 4 * i);
                if (us == 0 || us > 1000000) {
                    txDurationsUs.clear();
                    labRawExpected = 0;
                    return sendLabStatus(packet, LAB_BAD_ARGUMENT);
                }
                txDurationsUs.push_back(us);
            }
            return sendLabStatus(packet, LAB_OK);
        }
        case LAB_TX_RAW_COMMIT: {
            if (size || !labRawExpected) return sendLabStatus(packet, LAB_BAD_STATE);
            const bool sent = transmitLabRaw();
            txDurationsUs.clear();
            labRawExpected = 0;
            return sendLabStatus(packet, sent ? LAB_OK : LAB_TX_FAILED);
        }
        case LAB_TX_RAW_ABORT:
            if (size) return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            txDurationsUs.clear();
            labRawExpected = 0;
            return sendLabStatus(packet, LAB_OK);
        case LAB_EXIT:
            if (size) return sendLabStatus(packet, LAB_BAD_ARGUMENT);
            sendLabStatus(packet, LAB_OK);
            exitLabMode();
            return;
        default:
            return sendLabStatus(packet, LAB_BAD_ARGUMENT);
    }
}

void InfraredToyAdapter::flushLabRawToUsb() {
    if (state != ProtocolState::LAB_RX_RAW || rxRingEmpty()) return;
    // Binary event: flags, number of 21-us ticks, LE16 tick values (FFFF=end).
    // Adapt to 64-byte USB FIFO availability; requiring a 105-byte FIFO
    // would prevent the stream from ever draining on some CDC backends.
    const int available = hostSerial->availableForWrite();
    if (available < 13) return; // 9-byte frame + 2-byte header + 1 sample.
    const size_t maxCount = std::min<size_t>(48, (available - 11) / 2);
    uint8_t data[2 + 48 * 2] = {};
    if (labOutputDropped) data[0] |= 2;
    if (rxOverflowCount != labSeenOverflow) {
        data[0] = 1; // At least one sample was lost; signal is not trustworthy.
        labSeenOverflow = rxOverflowCount;
    }
    uint8_t count = 0;
    while (count < maxCount && !rxRingEmpty()) {
        const auto ticks = popRxDuration();
        InfraredLabTransformer::writeU16(data + 2 + count * 2, ticks);
        ++count;
        if (ticks == IRTOY_END_MARKER) break;
    }
    data[1] = count;
    labOutputDropped = !sendLabPacket(LAB_RAW_EVENT, labEventSequence++, data,
                                       static_cast<uint16_t>(2 + count * 2));
}

namespace {
// Existing decoded payload, reused verbatim as optional combined metadata.
size_t encodeDecoded(const InfraredCommand& cmd, bool dropped, uint8_t* data) {
    // flags (repeat/truncated), mapped protocol, device/subdevice/function,
    // native bit length, native value LE64, name length, state length, bytes.
    data[0] = (cmd.isDecodedRepeat() ? 1 : 0) |
              (cmd.isDecodedStateTruncated() ? 2 : 0);
    InfraredLabTransformer::writeU16(data + 1, static_cast<uint16_t>(cmd.getProtocol()));
    InfraredLabTransformer::writeU16(data + 3, static_cast<uint16_t>(cmd.getDevice()));
    InfraredLabTransformer::writeU16(data + 5, static_cast<uint16_t>(cmd.getSubdevice()));
    InfraredLabTransformer::writeU16(data + 7, static_cast<uint16_t>(cmd.getFunction()));
    InfraredLabTransformer::writeU16(data + 9, cmd.getDecodedBits());
    const uint64_t value = cmd.getDecodedRawData();
    for (uint8_t i = 0; i < 8; ++i) data[11 + i] = static_cast<uint8_t>(value >> (8 * i));
    const std::string name = cmd.getDisplayProtocolName();
    const auto& decoded = cmd.getDecodedState();
    const size_t nameSize = std::min<size_t>(name.size(), 48);
    if (name.size() > nameSize) data[0] |= 4;
    if (dropped) data[0] |= 8;
    const size_t stateSize = std::min<size_t>(decoded.size(), 96);
    data[19] = static_cast<uint8_t>(nameSize);
    data[20] = static_cast<uint8_t>(stateSize);
    for (size_t i = 0; i < nameSize; ++i) data[21 + i] = static_cast<uint8_t>(name[i]);
    for (size_t i = 0; i < stateSize; ++i) data[21 + nameSize + i] = decoded[i];
    return 21 + nameSize + stateSize;
}
}

void InfraredToyAdapter::pollLabDecoded() {
    if (state != ProtocolState::LAB_RX_DECODED || !labService) return;
    const auto cmd = labService->receiveInfraredCommand();
    if (!cmd.hasNativeDecode() &&
        (cmd.getProtocol() == _RAW || cmd.getProtocol() == _IR_UNKNOWN)) return;

    uint8_t data[21 + 48 + InfraredCommand::MAX_DECODED_STATE_BYTES] = {};
    const size_t size = encodeDecoded(cmd, labOutputDropped, data);
    labOutputDropped = !sendLabPacket(LAB_DECODE_EVENT, labEventSequence++, data,
                                      static_cast<uint16_t>(size));
}

void InfraredToyAdapter::pollLabCombined() {
    if (state != ProtocolState::LAB_RX_COMBINED || !labService) return;
    std::vector<uint16_t> timings;
    InfraredCommand command;
    if (!labService->receiveCombined(timings, command)) return;
    // Bound a complete frame. Do not silently truncate a replayable signal.
    if (timings.size() > 1024) { labOutputDropped = true; return; }
    uint8_t header[5 + 21 + 48 + InfraredCommand::MAX_DECODED_STATE_BYTES] = {};
    InfraredLabTransformer::writeU16(header, static_cast<uint16_t>(timings.size()));
    InfraredLabTransformer::writeU16(header + 2, InfraredService::combinedTickUs());
    header[4] = labOutputDropped ? 1 : 0;
    const bool known = command.hasNativeDecode() ||
        (command.getProtocol() != _RAW && command.getProtocol() != _IR_UNKNOWN);
    const size_t metadata = known ? encodeDecoded(command, false, header + 5) : 0;
    const uint8_t frameId = labEventSequence++;
    if (!sendLabPacket(LAB_COMBINED_HEADER, frameId, header, 5 + metadata)) {
        labOutputDropped = true;
        return;
    }
    // Each chunk carries the header sequence and offset. A lost chunk cannot
    // be mistaken for a complete frame or joined to the next frame.
    for (size_t offset = 0; offset < timings.size();) {
        constexpr size_t maxChunk = (InfraredLabTransformer::MAX_PAYLOAD - 3) / 2;
        const size_t count = std::min(maxChunk, timings.size() - offset);
        uint8_t chunk[3 + maxChunk * 2];
        chunk[0] = frameId;
        InfraredLabTransformer::writeU16(chunk + 1, static_cast<uint16_t>(offset));
        for (size_t i = 0; i < count; ++i)
            InfraredLabTransformer::writeU16(chunk + 3 + i * 2, timings[offset + i]);
        if (!sendLabPacket(LAB_COMBINED_CHUNK, labEventSequence++, chunk, 3 + count * 2)) {
            labOutputDropped = true;
            return;
        }
        offset += count;
    }
    labOutputDropped = false;
}
