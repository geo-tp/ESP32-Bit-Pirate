#include <cmath>
#include <cstdlib>
#include <Transformers/SubGhzTransformer.h>
#include <sstream>
#include <algorithm>
#include <cctype>
#include <iomanip>

bool SubGhzTransformer::isValidSubGhzFile(const std::string& content) {
    if (content.empty()) return false;

    const char* p   = content.data();
    const char* end = p + content.size();

    // Skip UTF-8 BOM
    if (end - p >= 3 && (unsigned char)p[0]==0xEF && (unsigned char)p[1]==0xBB && (unsigned char)p[2]==0xBF) {
        p += 3;
    }

    // Find first line
    const char* q = p;
    while (q < end && *q != '\n' && *q != '\r') ++q;

    // Substring to find
    static constexpr char needle[] = "Filetype: Flipper SubGhz";
    constexpr size_t nlen = sizeof(needle) - 1;

    if ((size_t)(q - p) < nlen) return false;

    // Search in first line
    const char* last = q - nlen + 1;
    for (const char* s = p; s < last; ++s) {
        size_t i = 0;
        for (; i < nlen && s[i] == needle[i]; ++i) {}
        if (i == nlen) return true;
    }
    
    return false;
}

std::vector<SubGhzFileCommand> SubGhzTransformer::transformFromFileFormat(const std::string& fileContent,
                                           const std::string& sourcePath) {
    std::vector<SubGhzFileCommand> out;
    if (fileContent.empty()) return out;

    std::string protocolStr, presetStr;
    uint32_t frequency = 0;
    uint16_t te = 0;

    // Accumulateurs
    std::vector<int> bitList, bitRawList;
    std::vector<uint64_t> keyList;
    std::vector<std::string> rawDataLines;   // pour Protocol: RAW uniquement (timings signés)
    std::vector<uint8_t>     binRawBytes;    // pour Protocol: BinRAW (octets)

    // Buffer de lecture
    const char* p   = fileContent.c_str();
    const char* end = p + fileContent.size();

    while (p < end) {
        const char* lineStart = p;
        while (p < end && *p != '\n') ++p;
        const char* lineEnd = p;
        if (p < end && *p == '\n') ++p;
        if (lineEnd > lineStart && *(lineEnd - 1) == '\r') --lineEnd;

        const char* colon = lineStart;
        while (colon < lineEnd && *colon != ':') ++colon;
        if (colon == lineEnd) continue;

        std::string key(lineStart, colon - lineStart);
        std::string val(colon + 1, lineEnd - (colon + 1));
        trim(key);
        trim(val);
        if (key.empty()) continue;

        if (iequals(key, "Protocol")) {
            protocolStr = val;
        } else if (iequals(key, "Preset")) {
            presetStr = val;
        } else if (iequals(key, "Frequency")) {
            uint32_t hz = 0; if (parseUint32(val, hz)) frequency = hz;
        } else if (iequals(key, "TE")) {
            uint16_t tev = 0; if (parseUint16(val, tev)) te = tev;
        } else if (iequals(key, "Bit")) {
            int v = 0; if (parseInt(val, v)) bitList.push_back(v);
        } else if (iequals(key, "Bit_RAW")) {
            int v = 0; if (parseInt(val, v)) bitRawList.push_back(v);
        } else if (iequals(key, "Key")) {
            uint64_t k = 0; if (parseHexToU64(val, k)) keyList.push_back(k);
        } else if (iequals(key, "BinRAW")) {
            auto bytes = parseHexByteStream(val);
            if (!bytes.empty()) {
                binRawBytes.insert(binRawBytes.end(), bytes.begin(), bytes.end());
            }
        } else if (iequals(key, "RAW_Data") || iequals(key, "Data_RAW")) {
            // IMPORTANT :
            // - Bytes if Protocol: BinRAW
            // - Timings if Protocol: RAW
            if (iequals(protocolStr, "BinRAW")) {
                auto bytes = parseHexByteStream(val);
                if (!bytes.empty()) {
                    binRawBytes.insert(binRawBytes.end(), bytes.begin(), bytes.end());
                }
            } else {
                rawDataLines.push_back(val);
            }
        }
    }

    // Finalisation (ne crée plus de "compat RAW" quand Protocol != RAW)
    flushAccumulated(protocolStr, presetStr, frequency, te,
                     bitList, bitRawList, keyList,
                     rawDataLines,             // timings pour RAW
                     binRawBytes,              // octets pour BinRAW
                     out, sourcePath);

    return out;
}

std::string SubGhzTransformer::transformToFileFormat(const SubGhzFileCommand& cmd) {
    std::ostringstream os;

    const std::string protoStr = SubGhzProtocolEnumMapper::toString(cmd.protocol);
    const bool isRaw = (cmd.protocol == SubGhzProtocolEnum::RAW);

    // Header
    os << "Filetype: " << (isRaw ? "Flipper SubGhz RAW File" : "Flipper SubGhz Key File") << "\n";
    os << "Version: 1\n";
    if (cmd.frequency_hz)      os << "Frequency: " << cmd.frequency_hz << "\n";
    if (!cmd.preset.empty())   os << "Preset: " << cmd.preset << "\n";
    os << "Protocol: " << protoStr << "\n";
    if (cmd.te_us)             os << "TE: " << cmd.te_us << "\n";

    // RAW
    if (cmd.protocol == SubGhzProtocolEnum::RAW) {
        // Split every N timings to avoid gigantic lines 
        constexpr size_t perLine = 200;
        size_t n = 0;

        os << "RAW_Data: ";
        for (size_t i = 0; i < cmd.raw_timings.size(); ++i) {
            int32_t v = cmd.raw_timings[i];

            if (n && (n % perLine) == 0) os << "\nRAW_Data: ";
            if (n && (n % perLine) != 0) os << " ";
            os << (int)v;
            ++n;
        }
        os << "\n";
        return os.str();
    }

    // BinRAW
    if (cmd.protocol == SubGhzProtocolEnum::BinRAW) {
        if (cmd.bits) os << "Bit: " << cmd.bits << "\n";

        // Data_RAW hex bytes, split every 32 bytes
        constexpr size_t bytesPerLine = 32;
        os << "Data_RAW: ";
        for (size_t i = 0; i < cmd.bitstream_bytes.size(); ++i) {
            if (i && (i % bytesPerLine) == 0) os << "\nData_RAW: ";
            else if (i) os << " ";

            os << std::uppercase << std::hex << std::setw(2) << std::setfill('0')
               << (int)cmd.bitstream_bytes[i]
               << std::dec;
        }
        os << "\n";
        return os.str();
    }

    // RcSwitch / Princeton / Unknown (Key File style)
    if (cmd.bits) os << "Bit: " << cmd.bits << "\n";

    if (cmd.key) {
        // Key as 8 bytes big endian: "AA BB CC ..."
        uint64_t k = cmd.key;
        uint8_t b[8];
        for (int i = 7; i >= 0; --i) { b[i] = (uint8_t)(k & 0xFFu); k >>= 8; }

        os << "Key: ";
        for (int i = 0; i < 8; ++i) {
            if (i) os << " ";
            os << std::uppercase << std::hex << std::setw(2) << std::setfill('0') << (int)b[i] << std::dec;
        }
        os << "\n";
    }

    return os.str();
}

void SubGhzTransformer::flushAccumulated(
    const std::string& protocolStr,
    const std::string& presetStr,
    uint32_t frequency,
    uint16_t te,
    const std::vector<int>& bitList,
    const std::vector<int>& bitRawList,
    const std::vector<uint64_t>& keyList,
    const std::vector<std::string>& rawDataLines,
    const std::vector<uint8_t>&     binRawBytes,
    std::vector<SubGhzFileCommand>& out,
    const std::string& sourcePath
) {
    const auto protocol = detectProtocol(protocolStr);
    const auto preset   = mapPreset(presetStr);

    // BINRAW
    if (protocol == SubGhzProtocolEnum::BinRAW) {
        if (!binRawBytes.empty()) {
            SubGhzFileCommand cmd;
            cmd.protocol        = SubGhzProtocolEnum::BinRAW;
            cmd.preset          = preset;
            cmd.frequency_hz    = frequency;
            cmd.te_us           = te;
            cmd.bitstream_bytes = binRawBytes;

            // Number of bits to send
            if (!bitList.empty())       cmd.bits = (uint16_t)std::max(0, bitList.back());
            else if (!bitRawList.empty()) cmd.bits = (uint16_t)std::max(0, bitRawList.back());
            else                          cmd.bits = (uint16_t)(binRawBytes.size() * 8);

            cmd.source_file     = sourcePath;
            out.emplace_back(std::move(cmd));
        }
        return;
    }

    // RAW
    if (protocol == SubGhzProtocolEnum::RAW) {
        if (!rawDataLines.empty()) {
            SubGhzFileCommand cmd;
            cmd.protocol      = SubGhzProtocolEnum::RAW;
            cmd.preset        = preset;
            cmd.frequency_hz  = frequency;
            cmd.te_us         = te;
            cmd.raw_timings   = parseRawTimingsJoined(rawDataLines);
            cmd.source_file   = sourcePath;
            if (!cmd.raw_timings.empty()) {
                out.emplace_back(std::move(cmd));
            }
        }
        return;
    }

    //  RcSwitch
    const bool protoKeyed =
        (protocol == SubGhzProtocolEnum::RcSwitch) ||
        (protocol == SubGhzProtocolEnum::Princeton) ||
        (protocol == SubGhzProtocolEnum::Unknown);

    if (!protoKeyed) {
        return;
    }

    // If we have keys, create one command per key
    if (!keyList.empty()) {
        uint16_t inferredBits = 0;
        if (!bitList.empty())      inferredBits = (uint16_t)std::max(0, bitList.back());
        else if (!bitRawList.empty()) inferredBits = (uint16_t)std::max(0, bitRawList.back());
        else {
            for (uint64_t k : keyList) {
                uint16_t b = 0;
                while ((k >> b) && b < 64) ++b;
                inferredBits = std::max(inferredBits, (uint16_t)std::max(1, (int)b));
            }
        }

        for (uint64_t k : keyList) {
            SubGhzFileCommand cmd;
            cmd.protocol      = (protocol == SubGhzProtocolEnum::Unknown)
                                ? SubGhzProtocolEnum::RcSwitch
                                : protocol;
            cmd.preset        = preset;
            cmd.frequency_hz  = frequency;
            cmd.te_us         = te;
            cmd.key           = k;
            cmd.bits          = inferredBits ? inferredBits : 24;
            cmd.source_file   = sourcePath;
            out.emplace_back(std::move(cmd));
        }
        return;
    }

    // No key, but bits
    if (!bitList.empty() || !bitRawList.empty()) {
        const int b = !bitList.empty() ? bitList.back() : bitRawList.back();
        SubGhzFileCommand cmd;
        cmd.protocol      = (protocol == SubGhzProtocolEnum::Unknown)
                            ? SubGhzProtocolEnum::RcSwitch
                            : protocol;
        cmd.preset        = preset;
        cmd.frequency_hz  = frequency;
        cmd.te_us         = te;
        cmd.bits          = (uint16_t)std::max(0, b);
        cmd.key           = 0;
        cmd.source_file   = sourcePath;
        out.emplace_back(std::move(cmd));
    }
}

std::vector<std::string>
SubGhzTransformer::extractSummaries(const std::vector<SubGhzFileCommand>& cmds) {
    std::vector<std::string> out;
    out.reserve(cmds.size());
    for (const auto& c : cmds) {
        std::ostringstream os;
        os << "[";
        switch (c.protocol) {
            case SubGhzProtocolEnum::RAW:     os << "RAW"; break;
            case SubGhzProtocolEnum::BinRAW:  os << "BinRAW"; break;
            case SubGhzProtocolEnum::RcSwitch:os << "RcSwitch"; break;
            case SubGhzProtocolEnum::Princeton:os << "Princeton"; break;
            default: os << "Unknown"; break;
        }
        os << "] " << (c.preset.empty() ? "<no preset>" : c.preset)
           << " @ " << c.frequency_hz << "Hz";

        if (c.protocol == SubGhzProtocolEnum::RAW) {
            os << " timings=" << c.raw_timings.size();
        } else if (c.protocol == SubGhzProtocolEnum::BinRAW) {
            os << " bytes=" << c.bitstream_bytes.size();
        } else {
            if (c.bits) os << " bits=" << c.bits;
            if (c.key)  os << " key=0x" << std::hex << c.key << std::dec;
            if (c.te_us) os << " te=" << c.te_us << "us";
        }
        out.push_back(os.str());
    }
    return out;
}

std::vector<int32_t> SubGhzTransformer::symbolsToSignedTimings(const std::vector<rmt_symbol_word_t>& items, uint32_t rx_tick_per_us) const {
    std::vector<int32_t> timings;
    if (items.empty()) return timings;

    if (!rx_tick_per_us) rx_tick_per_us = 1;

    timings.reserve(items.size() * 2);

    for (const auto& s : items) {
        if (s.duration0) {
            uint32_t us0 = (s.duration0 + (rx_tick_per_us / 2)) / rx_tick_per_us;
            if (us0) timings.push_back(s.level0 ? (int32_t)us0 : -(int32_t)us0);
        }
        if (s.duration1) {
            uint32_t us1 = (s.duration1 + (rx_tick_per_us / 2)) / rx_tick_per_us;
            if (us1) timings.push_back(s.level1 ? (int32_t)us1 : -(int32_t)us1);
        }
    }

    return timings;
}

std::vector<rmt_symbol_word_t> SubGhzTransformer::repeatFrameWithGap(
    const std::vector<rmt_symbol_word_t>& frame,
    uint32_t rx_tick_per_us,
    int repeatCount,
    uint32_t gap_us,
    size_t maxFrameSymbolsForRepeat
) const {
    std::vector<rmt_symbol_word_t> out;

    if (frame.empty()) return out;
    if (repeatCount <= 1) return frame;
    if (rx_tick_per_us == 0) rx_tick_per_us = 1;

    // Only repeat small frames
    if (frame.size() >= maxFrameSymbolsForRepeat) {
        return frame;
    }

    // Convert gap to ticks
    uint32_t gap_ticks = gap_us * rx_tick_per_us;

    // RMT duration field limit
    const uint32_t MAX_TICKS = 32767;

    auto appendLowGap = [&](uint32_t ticks) {
        while (ticks) {
            uint32_t chunk = (ticks > MAX_TICKS) ? MAX_TICKS : ticks;

            rmt_symbol_word_t g{};
            g.level0 = 0;
            g.duration0 = chunk;
            g.level1 = 0;
            g.duration1 = 0;

            out.push_back(g);
            ticks -= chunk;
        }
    };

    // Reserve enough space for repeated frames + gaps
    out.reserve(frame.size() * repeatCount + 8);

    for (int i = 0; i < repeatCount; ++i) {
        out.insert(out.end(), frame.begin(), frame.end());
        if (i != repeatCount - 1) {
            appendLowGap(gap_ticks);
        }
    }

    return out;
}

std::string SubGhzTransformer::mapPreset(const std::string& presetStr) {
    std::string p; p = presetStr;
    return p;
}

std::vector<int32_t> SubGhzTransformer::parseRawTimingsJoined(const std::vector<std::string>& lines) {
    std::vector<int32_t> out;
    out.reserve(1024);
    for (const auto& lnRaw : lines) {
        std::string ln = lnRaw;
        // Replace tabs with spaces for simplification
        std::replace(ln.begin(), ln.end(), '\t', ' ');
        std::istringstream iss(ln);
        std::string tok;
        while (iss >> tok) {
            int v=0;
            if (parseInt(tok, v)) {
                if (v != 0) { // ignore 0 terminator-style if present
                    out.push_back(v);
                }
            }
        }
    }
    return out;
}

std::vector<uint8_t> SubGhzTransformer::parseHexByteStream(const std::string& hexLine) {
    // Accept "A1 b2 0C" etc
    std::vector<uint8_t> out;
    std::istringstream iss(hexLine);
    std::string tok;
    while (iss >> tok) {
        uint64_t v64=0;
        if (!parseHexToU64(tok, v64) || v64 > 0xFFull) {
            return {};
        }
        out.push_back(static_cast<uint8_t>(v64));
    }
    return out;
}

SubGhzProtocolEnum SubGhzTransformer::detectProtocol(const std::string& protocolStr) {
    if (iequals(protocolStr, "RAW")) return SubGhzProtocolEnum::RAW;
    if (iequals(protocolStr, "BinRAW")) return SubGhzProtocolEnum::BinRAW;
    if (iequals(protocolStr, "RcSwitch") || iequals(protocolStr, "RCSwitch")) return SubGhzProtocolEnum::RcSwitch;
    if (startsWith(protocolStr, "Princeton")) return SubGhzProtocolEnum::Princeton;
    return SubGhzProtocolEnum::Unknown;
}

void SubGhzTransformer::trim(std::string& s) {
    size_t i = 0; while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r')) ++i;
    size_t j = s.size(); while (j > i && (s[j-1] == ' ' || s[j-1] == '\t' || s[j-1] == '\r')) --j;
    s.assign(s.begin() + i, s.begin() + j);
}

std::string SubGhzTransformer::trim_copy(const std::string& s) {
    std::string t = s; trim(t); return t;
}

bool SubGhzTransformer::startsWith(const std::string& s, const char* prefix) {
    const size_t n = std::char_traits<char>::length(prefix);
    return s.size() >= n && std::equal(prefix, prefix + n, s.begin());
}

bool SubGhzTransformer::iequals(const std::string& a, const std::string& b) {
    if (a.size() != b.size()) return false;
    for (size_t i=0;i<a.size();++i) if (std::tolower(a[i]) != std::tolower(b[i])) return false;
    return true;
}

bool SubGhzTransformer::parseKeyValueLine(const std::string& line, std::string& keyOut, std::string& valOut) {
    auto pos = line.find(':');
    if (pos == std::string::npos) return false;
    keyOut = trim_copy(line.substr(0, pos));
    valOut = trim_copy(line.substr(pos + 1));
    return true;
}

bool SubGhzTransformer::parseUint32(const std::string& s, uint32_t& out) {
    if (s.empty()) return false;
    char* end = nullptr;
    unsigned long v = std::strtoul(s.c_str(), &end, 10);
    if (end == s.c_str() || *end != '\0') return false;
    out = static_cast<uint32_t>(v);
    return true;
}

bool SubGhzTransformer::parseUint16(const std::string& s, uint16_t& out) {
    uint32_t tmp; if (!parseUint32(s, tmp) || tmp > 0xFFFFu) return false;
    out = static_cast<uint16_t>(tmp); return true;
}

bool SubGhzTransformer::parseInt(const std::string& s, int& out) {
    if (s.empty()) return false;
    char* end = nullptr;
    long v = std::strtol(s.c_str(), &end, 10);
    if (end == s.c_str() || *end != '\0') return false;
    out = static_cast<int>(v); return true;
}

bool SubGhzTransformer::parseHexToU64(const std::string& hexIn, uint64_t& out) {
    // Allow "0x...", "A1B2..." et espaces
    std::string s; s.reserve(hexIn.size());
    for (char c: hexIn) {
        if (c==' ' || c=='\t') continue;
        s.push_back(c);
    }
    if (s.size() >= 2 && s[0]=='0' && (s[1]=='x' || s[1]=='X')) s = s.substr(2);
    if (s.empty()) return false;
    // Valide chars
    for (char c: s) {
        if (!std::isxdigit(static_cast<unsigned char>(c))) return false;
    }
    char* end = nullptr;
    // strtoull base 16
    unsigned long long v = std::strtoull(s.c_str(), &end, 16);
    if (end == s.c_str() || *end != '\0') return false;
    out = static_cast<uint64_t>(v);
    return true;
}

static bool supportedSweepFrequency(uint32_t khz) {
    return (khz >= 300000 && khz <= 348000) ||
           (khz >= 387000 && khz <= 464000) ||
           (khz >= 779000 && khz <= 928000);
}

bool SubGhzTransformer::parseSweepPlan(const char* input, SweepPlan& plan) {
    if (!input) return false;
    float nums[3] = {};
    const char* p = input;
    for (int i = 0; i < 3; ++i) {
        char* end = nullptr;
        nums[i] = std::strtof(p, &end);
        if (end == p || !std::isfinite(nums[i])) return false;
        if (i < 2) {
            if (*end != ',') return false;
            p = end + 1;
        } else if (*end != '\0') return false;
    }
    if (nums[0] < 300 || nums[1] > 928 || nums[2] < .025f || nums[2] > 5.0f || nums[1] <= nums[0]) return false;
    const uint32_t start = static_cast<uint32_t>(std::lround(nums[0] * 1000.f));
    const uint32_t stop = static_cast<uint32_t>(std::lround(nums[1] * 1000.f));
    const uint32_t step = static_cast<uint32_t>(std::lround(nums[2] * 1000.f));
    if (step < 25 || !supportedSweepFrequency(start) || !supportedSweepFrequency(stop)) return false;
    const uint32_t count = (stop - start) / step + 1;
    if (count < 2 || count > SweepPlan::MAX_POINTS) return false;
    // Each point must stay in one continuous supported CC1101 band.
    for (uint32_t i = 0; i < count; ++i) {
        if (!supportedSweepFrequency(start + i * step)) return false;
    }
    plan = {start, step, static_cast<uint16_t>(count)};
    return true;
}
