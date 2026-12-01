#pragma once
#include "Vendors/FakeGpio.h"
inline int GPIO = 0;
inline void gpio_ll_input_enable(int*, uint32_t pin) { fake_gpio::inputEnabled[pin] = true; }
inline void gpio_ll_input_disable(int*, uint32_t pin) { fake_gpio::inputEnabled[pin] = false; }
