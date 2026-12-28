#pragma once

#ifdef DEVICE_CHAIN_CAPTAIN

#include "Boards/Common/Inputs/M5ButtonInput.h"
#include "Boards/Common/Serial/BoardHostSerial.h"
#include "Boards/Common/Views/M5DeviceView.h"

class ChainCaptainBoard final {
public:
    void initialize();
    IDeviceView& getDeviceView();
    IInput& getDeviceInput();
    IHostSerial& getHostSerial();

private:
    BoardHostSerial hostSerial;
    M5DeviceView deviceView;
    M5ButtonInput deviceInput{M5.BtnC};
};

#endif
