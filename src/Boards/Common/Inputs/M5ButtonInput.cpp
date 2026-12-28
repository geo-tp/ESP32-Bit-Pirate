#if defined(DEVICE_STICKS3) || defined(DEVICE_CHAIN_CAPTAIN)

#include "M5ButtonInput.h"

M5ButtonInput::M5ButtonInput(m5::Button_Class& nextButton) : nextButton(nextButton) {}

char M5ButtonInput::mapButton() {
    M5.update();

    if (M5.BtnA.wasPressed()) return KEY_OK;
    if (M5.BtnB.wasPressed()) return KEY_ARROW_LEFT;
    if (nextButton.wasPressed()) return KEY_ARROW_RIGHT;

    return KEY_NONE;
}

char M5ButtonInput::readChar() {
    return mapButton();
}

char M5ButtonInput::handler() {
    char c = KEY_NONE;
    while ((c = mapButton()) == KEY_NONE) {
        delay(10);
    }
    return c;
}

void M5ButtonInput::waitPress(uint32_t timeoutMs) {
    uint32_t start = millis();
    for (;;) {
        char c = mapButton();
        if (c != KEY_NONE) {
            return;
        }

        if (timeoutMs > 0 && (millis() - start) >= timeoutMs) {
            return;
        }
        delay(5);
    }
}

#endif
