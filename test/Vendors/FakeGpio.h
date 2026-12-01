#pragma once

#include <array>
#include <cstdint>

// Hardware seam used to exercise the production PinService lifecycle natively.
constexpr int INPUT = 1, OUTPUT = 2, INPUT_PULLUP = 3, INPUT_PULLDOWN = 4;
constexpr int HIGH = 1, LOW = 0, ESP_OK = 0;
constexpr int GPIO_PULLUP_ONLY = 1, GPIO_PULLDOWN_ONLY = 2, GPIO_FLOATING = 0;
inline void gpio_set_pull_mode(uint8_t, int) {}
using gpio_num_t = uint8_t;
struct gpio_io_config_t { bool oe = false; bool ie = true; };
namespace fake_gpio {
inline std::array<int, 256> modes{};
inline std::array<bool, 256> attached{};
inline std::array<bool, 256> inputEnabled{};
inline unsigned detachCalls = 0, modeCalls = 0, writeCalls = 0;
inline bool attachSucceeds = true, writeSucceeds = true;
inline void reset() {
    modes.fill(INPUT); attached.fill(false); inputEnabled.fill(true);
    detachCalls = modeCalls = writeCalls = 0;
    attachSucceeds = writeSucceeds = true;
}
}
inline void pinMode(uint8_t pin, int mode) { fake_gpio::modes[pin] = mode; ++fake_gpio::modeCalls; }
inline void digitalWrite(uint8_t, int) {}
inline int gpio_get_level(gpio_num_t) { return 0; }
inline int gpio_get_io_config(gpio_num_t pin, gpio_io_config_t* config) {
    config->ie = fake_gpio::inputEnabled[pin];
    config->oe = fake_gpio::modes[pin] == OUTPUT || fake_gpio::attached[pin];
    return ESP_OK;
}
inline int analogRead(uint8_t) { return 0; }
inline bool ledcAttach(uint8_t pin, uint32_t, uint8_t) {
    fake_gpio::attached[pin] = fake_gpio::attachSucceeds;
    return fake_gpio::attachSucceeds;
}
inline bool ledcWrite(uint8_t pin, uint32_t) {
    ++fake_gpio::writeCalls;
    return fake_gpio::attached[pin] && fake_gpio::writeSucceeds;
}
inline bool ledcDetach(uint8_t pin) {
    fake_gpio::attached[pin] = false; ++fake_gpio::detachCalls;
    return true;
}
inline long map(long value, long inMin, long inMax, long outMin, long outMax) {
    return (value - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}
