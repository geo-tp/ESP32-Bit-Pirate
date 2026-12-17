#include "RfidService.h"

// Base

void RfidService::configure(uint8_t sda, uint8_t scl) {
    // Reinitialization must never inherit an earlier successful begin().
    _begun = false;
    _lastOperationWasMutation = false;
    _lastMutationResult = RfidResult::NotReady;

    const bool pinsChanged = !_configured || _sda != sda || _scl != scl;
    if (pinsChanged) {
        delete _rfid;
        _rfid = nullptr;
    }

    _sda = sda;
    _scl = scl;
    _configured = true;

    Wire.end();
    Wire.begin(_sda, _scl);

    if (!_rfid) {
        _rfid = new PN532(PN532::CONNECTION_TYPE::I2C);
    }
}

void RfidService::release() {
    const bool ownedBus = _configured;
    _begun = false;
    _configured = false;
    _lastOperationWasMutation = false;
    _lastMutationResult = RfidResult::NotReady;

    // Destruction releases the String capacity as well as the driver state.
    delete _rfid;
    _rfid = nullptr;

    if (ownedBus) Wire.end();
}

bool RfidService::begin() {
    if (!_configured || !_rfid) {
        return false;
    }

    if (_begun) {
        return true;
    }

    _begun = _rfid->begin(_sda, _scl);
    return _begun;
}

// Operations

RfidResult RfidService::read(int cardBaudRate, const MifareClassicKey& key) {
    _lastOperationWasMutation = false;
    if (!isReady()) return RfidResult::NotReady;
    return static_cast<RfidResult>(_rfid->read(cardBaudRate, key));
}

RfidResult RfidService::pollScan(RfidScan& scan) {
    _lastOperationWasMutation = false;
    if (!isReady()) return RfidResult::NotReady;
    return static_cast<RfidResult>(_rfid->pollScan(scan));
}

RfidResult RfidService::readSector(unsigned sector, const MifareClassicKey& key,
                                  RfidSingleSector::Snapshot& snapshot) {
    _lastOperationWasMutation = false;
    snapshot = {};
    if (!isReady()) return RfidResult::NotReady;
    return static_cast<RfidResult>(_rfid->readSector(sector, key, snapshot));
}

RfidResult RfidService::write(int cardBaudRate, const MifareClassicKey& key) {
    _lastOperationWasMutation = false;
    if (!isReady()) return RfidResult::NotReady;
    _lastMutationResult = static_cast<RfidResult>(_rfid->write(cardBaudRate, key));
    _lastOperationWasMutation = true;
    return _lastMutationResult;
}

RfidResult RfidService::pollWrite(RfidWriteSession& session) {
    _lastOperationWasMutation = false;
    if (!isReady()) return RfidResult::NotReady;
    _lastMutationResult = static_cast<RfidResult>(_rfid->pollWrite(session));
    _lastOperationWasMutation = true;
    return _lastMutationResult;
}

int RfidService::write_ndef() {
    _lastOperationWasMutation = false;
    return isReady() ? _rfid->write_ndef() : RFIDInterface::NOT_READY;
}
RfidResult RfidService::erase(const MifareClassicKey& key, bool type2Only) {
    _lastOperationWasMutation = false;
    if (!isReady()) return RfidResult::NotReady;
    _lastMutationResult = static_cast<RfidResult>(_rfid->erase(key, type2Only));
    _lastOperationWasMutation = true;
    return _lastMutationResult;
}

RfidResult RfidService::pollErase(RfidEraseSession& session) {
    _lastOperationWasMutation = false;
    if (!isReady()) return RfidResult::NotReady;
    _lastMutationResult = static_cast<RfidResult>(_rfid->pollErase(session));
    _lastOperationWasMutation = true;
    return _lastMutationResult;
}

RfidResult RfidService::pollTarget(RfidTarget& target) {
    _lastOperationWasMutation = false;
    target = {};
    if (!isReady()) return RfidResult::NotReady;
    return static_cast<RfidResult>(_rfid->pollTarget(target));
}

RfidResult RfidService::clone(bool checkSak, const RfidTarget* confirmed) {
    _lastOperationWasMutation = false;
    if (!isReady()) return RfidResult::NotReady;
    return static_cast<RfidResult>(_rfid->clone(checkSak, confirmed));
}

// Getters

std::string RfidService::uid() const         { return _rfid ? std::string(_rfid->printableUID.uid.c_str()) : std::string(); }
std::string RfidService::sak() const         { return _rfid ? std::string(_rfid->printableUID.sak.c_str()) : std::string(); }
std::string RfidService::atqa() const        { return _rfid ? std::string(_rfid->printableUID.atqa.c_str()) : std::string(); }
std::string RfidService::piccType() const    { return _rfid ? std::string(_rfid->printableUID.picc_type.c_str()) : std::string(); }
std::string RfidService::allPages() const    { return std::string(readDump()); }
std::string_view RfidService::readDump() const {
    if (!_rfid || !_rfid->strAllPages.length()) return {};
    return {_rfid->strAllPages.c_str(), _rfid->strAllPages.length()};
}

// Setters

void RfidService::setUid(const std::string& uidHex) {
    if (!_rfid) return;
    _rfid->clearSectorReport();
    // Fill printable fields
    _rfid->printableUID.uid  = uidHex.c_str();
}

void RfidService::setSak(const std::string& sakHex) {
    if (!_rfid) return;
    _rfid->clearSectorReport();
    _rfid->printableUID.sak = sakHex.c_str();     // e.g. "08"
}

void RfidService::setAtqa(const std::string& atqaHex) {
    if (!_rfid) return;
    _rfid->clearSectorReport();
    _rfid->printableUID.atqa = atqaHex.c_str();    // e.g. "00 04"
}

// Pages

int  RfidService::totalPages() const         { return _rfid ? _rfid->totalPages : 0; }
int  RfidService::dataPages() const          { return _rfid ? _rfid->dataPages : 0; }
unsigned RfidService::readRetries() const   { return _rfid ? _rfid->readRetries() : 0; }
std::string RfidService::readDiagnostics() const {
    return _rfid ? std::string(_rfid->readDiagnostics().c_str()) : std::string();
}
std::vector<RfidSectorResult> RfidService::sectorResults() const {
    return isReady() ? _rfid->sectorResults() : std::vector<RfidSectorResult>{};
}
bool RfidService::pageReadOk() const {
    return dataReadResult() == RfidResult::Success;
}

RfidResult RfidService::dataReadResult() const {
    return _rfid ? static_cast<RfidResult>(_rfid->pageReadStatus) : RfidResult::NotReady;
}

// Helpers

std::string RfidService::statusMessage(RfidResult result) const {
    std::string message(RFIDInterface::statusMessage(static_cast<int>(result)).c_str());
    if (_rfid && _lastOperationWasMutation && result == _lastMutationResult &&
        result != RfidResult::Success) {
        const auto detail = _rfid->mutationFailure();
        if (detail.length()) message += " (" + std::string(detail.c_str()) + ")";
    }
    return message;
}

void RfidService::loadDump(const std::string& dump) {
    if (!_rfid) return;
    _rfid->clearSectorReport();
    if (!dump.empty() && dump.back() == '\n') {
        _rfid->strAllPages = dump.c_str();
    } else {
        _rfid->strAllPages = (dump + "\n").c_str();
    }
}

void RfidService::parseData() {
    if (_rfid) _rfid->parse_data();
}

std::vector<std::string> RfidService::getTagTypes() const {
    return { " MIFARE / ISO14443A", " FeliCa" };
}

std::vector<std::string> RfidService::getMifareFamily() const {
    return  { " MIFARE Classic (16 bytes)", " NTAG/Ultralight (4 bytes)" };
}

