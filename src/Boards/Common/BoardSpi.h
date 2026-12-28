#pragma once

#include <SPI.h>

// Keep target traffic off FSPI when the board's display owns SPI2.
#if defined(DEVICE_SPI_HSPI)
inline constexpr uint8_t boardSpiBus = HSPI;
inline SPIClass boardSpi{boardSpiBus};
#else
inline constexpr uint8_t boardSpiBus = FSPI;
inline SPIClass& boardSpi = SPI;
#endif
