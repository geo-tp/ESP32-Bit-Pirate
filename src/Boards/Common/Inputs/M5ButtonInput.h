#pragma once

#if defined(DEVICE_STICKS3) || defined(DEVICE_CHAIN_CAPTAIN)

#include <M5Unified.h>
#include <Arduino.h>
#include "Interfaces/IInput.h"
#include "Data/InputKeys.h"

class M5ButtonInput : public IInput {
public:
    explicit M5ButtonInput(m5::Button_Class& nextButton);

    char handler() override;     // Lecture bloquante
    char readChar() override;    // Lecture non bloquante
    void waitPress(uint32_t timeoutMs) override;   // Attend une pression

private:
    m5::Button_Class& nextButton;
    char mapButton();
};

#endif
