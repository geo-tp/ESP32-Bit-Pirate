#ifdef DEVICE_CHAIN_CAPTAIN

#include "ChainCaptainBoard.h"
#include <utility/M5IOE1_Class.hpp>

void ChainCaptainBoard::initialize() {
    auto cfg = M5.config();
    cfg.fallback_board = m5::board_t::board_M5ChainCaptain;
    cfg.internal_spk = false;
    cfg.internal_mic = false;
    cfg.output_power = true; // Grove and Chain 5 V outputs
    M5.begin(cfg);

    if (M5.getBoard() == m5::board_t::board_M5ChainCaptain) {
        // PYG2 switches the shared supply for the IR transmitter and receiver.
        auto& expander = M5.getIOExpander(0);
        constexpr auto irPower = m5::M5IOE1_Class::gpio2;
        expander.setHighImpedance(irPower, false);
        expander.setDirection(irPower, true);
        expander.digitalWrite(irPower, true);
    }

    deviceView.setRotation(0);
    deviceView.logo();
    deviceInput.waitPress(3000);
    deviceView.clear();
}

IDeviceView& ChainCaptainBoard::getDeviceView() {
    return deviceView;
}

IInput& ChainCaptainBoard::getDeviceInput() {
    return deviceInput;
}

IHostSerial& ChainCaptainBoard::getHostSerial() {
    return hostSerial;
}

#endif
