# ESP32 Bit Pirate — Weekly Firmware Health

Last update: `2026-12-20T08:03:17Z`

Source: [`9447086`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/94470866b7c5b8fd00081b806e2656b2450bf44e)

Full workflow logs and artifacts: [GitHub Actions run](https://github.com/geo-tp/ESP32-Bit-Pirate/actions/runs/50599584317)

## Overall status

✅ **Current Bit Pirate firmware is healthy.**

- Boards: **19/19** build successfully
- Native tests: **✅ passed**
- Latest pioarduino: **⚠️ build incompatible**
- Direct library updates available: **4**
- Library update build regressions: **1**

## Current reference build

| Item | Value |
|---|---:|
| Environment | `s3-devkit` |
| Arduino framework | `3.3.7` |
| Platform | `Espressif 32 (55.3.37) > Espressif ESP32-S3-DevKitC-1-N8 (8 MB QD, No PSRAM)` |
| Static RAM | 88,700 B |
| Flash | 3,925,075 B |

## Supported environment builds

| Environment | Status | Static RAM | Flash |
|---|---|---:|---:|
| `custom` | ✅ | 88,932 B | 3,950,351 B |
| `cardputer` | ✅ | 91,076 B | 4,156,491 B |
| `cardputer-adv` | ✅ | 91,076 B | 4,157,447 B |
| `m5stack-sticks3` | ✅ | 92,672 B | 4,125,715 B |
| `s3-devkit` | ✅ | 88,700 B | 3,925,075 B |
| `s3-devkit-n16-r8` | ✅ | 89,156 B | 3,930,325 B |
| `s3-supermini` | ✅ | 88,788 B | 3,928,669 B |
| `m5stack-stamps3` | ✅ | 91,788 B | 4,100,867 B |
| `atom-lite-s3` | ✅ | 91,788 B | 4,103,367 B |
| `t-display-s3` | ✅ | 89,616 B | 4,096,323 B |
| `waveshare-s3-geek` | ✅ | 89,288 B | 4,090,311 B |
| `t-embed-s3` | ✅ | 89,252 B | 4,087,879 B |
| `t-embed-s3-cc1101` | ✅ | 89,252 B | 4,088,495 B |
| `t-embed-s3-cc1101plus` | ✅ | 89,252 B | 4,088,843 B |
| `xiao-esp32s3` | ✅ | 88,620 B | 3,924,151 B |
| `vision-master-t190` | ✅ | 89,544 B | 4,081,371 B |
| `heltec_wifi_lora_32_V4` | ✅ | 88,708 B | 3,927,777 B |
| `heltec_wifi_lora_32_V3` | ✅ | 88,564 B | 3,918,607 B |
| `um_pros3` | ✅ | 88,788 B | 3,928,397 B |

## Pioarduino framework compatibility

| Build | Arduino | Platform | RAM | Flash |
|---|---|---|---:|---:|
| Current pinned | `3.3.7` | `Espressif 32 (55.3.37) > Espressif ESP32-S3-DevKitC-1-N8 (8 MB QD, No PSRAM)` | 88,700 B | 3,925,075 B |
| Latest stable | `4.0.0` | `Espressif 32 (61.4.0) > Espressif ESP32-S3-DevKitC-1-N8 (8 MB QD, No PSRAM)` | n/a | n/a |

⚠️ The currently pinned framework builds, but latest stable pioarduino does not.

<details>
<summary>Latest framework build errors</summary>

```text
.pio/libdeps/s3-devkit/FastLED/src/platforms/esp/32/audio/devices/idf5_i2s_context.hpp:121:21: error: 'i2s_port_t' does not name a type; did you mean 'i2s_role_t'?
*** [.pio/build/s3-devkit/lib36e/FastLED/fl/audio_input.cpp.o] Error 1
```

</details>

## Direct dependency health

Latest versions are tested individually against the currently pinned framework.

| Library | Declared | Resolved | Latest | Test environment | Compatibility | RAM Δ | Flash Δ |
|---|---:|---:|---:|---|---|---:|---:|
| `adafruit/Adafruit Si4713 Library` | `^1.2.3` | `1.2.4` | `1.2.4` | `s3-devkit` | ✅ up to date | — | — |
| `autowp/autowp-mcp2515` | `^1.2.1` | `1.3.1` | `1.3.1` | `s3-devkit` | ✅ up to date | — | — |
| `bblanchon/ArduinoJson` | `^7.3.0` | `7.4.3` | `7.4.3` | `s3-devkit` | ✅ up to date | — | — |
| `crankyoldgit/IRremoteESP8266` | `^2.9.0` | `2.9.0` | `2.9.0` | `s3-devkit` | ✅ up to date | — | — |
| `ewpa/LibSSH-ESP32` | `^5.6.0` | `5.10.0` | `5.10.0` | `s3-devkit` | ✅ up to date | — | — |
| `fastled/FastLED` | `3.10.3` | `3.10.3` | `3.10.10` | `s3-devkit` | ⚠️ update fails to build | — | — |
| `gilman88/XModem` | `^1.0.3` | `1.0.3` | `1.0.3` | `s3-devkit` | ✅ up to date | — | — |
| `hideakitai/ESP32SPISlave` | `^0.6.8` | `0.6.9` | `0.8.0` | `s3-devkit` | ✅ update builds | +0 B | +0 B |
| `m5stack/M5Unified` | `^0.2.7` | `0.2.29` | `0.3.1` | `m5stack-stamps3` | ✅ update builds | +104 B | +2,652 B |
| `mathertel/RotaryEncoder` | `1.5.3` | `1.5.3` | `1.6.0` | `t-embed-s3` | ✅ update builds | +0 B | +52 B |
| `miq19/eModbus` | `^1.7.4` | `1.7.7` | `1.7.7` | `s3-devkit` | ✅ up to date | — | — |
| `paulstoffregen/OneWire` | `^2.3.8` | `2.3.8` | `2.3.8` | `s3-devkit` | ✅ up to date | — | — |
| `pstolarz/OneWireNg` | `^0.14.0` | `0.14.2` | `0.14.2` | `s3-devkit` | ✅ up to date | — | — |
| `sparkfun/SparkFun External EEPROM Arduino Library` | `^3.2.10` | `3.2.13` | `3.2.13` | `s3-devkit` | ✅ up to date | — | — |
| `throwtheswitch/Unity` | `^2.6.1` | `2.6.1` | `2.6.1` | `native-tests` | ✅ up to date | — | — |

### Dependency compatibility regressions

#### `fastled/FastLED`

`3.10.3` → `3.10.10`

<details>
<summary>Build errors</summary>

```text
src/Services/LedService.cpp:19:9: error: 'delay' was not declared in this scope; did you mean 'fl::delay'?
src/Services/LedService.cpp:217:13: error: 'delay' was not declared in this scope; did you mean 'fl::delay'?
src/Services/LedService.cpp:227:13: error: 'delay' was not declared in this scope; did you mean 'fl::delay'?
src/Services/LedService.cpp:234:13: error: 'delay' was not declared in this scope; did you mean 'fl::delay'?
src/Services/LedService.cpp:240:13: error: 'delay' was not declared in this scope; did you mean 'fl::delay'?
src/Services/LedService.cpp:249:13: error: 'delay' was not declared in this scope; did you mean 'fl::delay'?
*** [.pio/build/s3-devkit/src/Services/LedService.cpp.o] Error 1
```

</details>


## Git-based dependencies

| Source | Environment | Pinning |
|---|---|---|
| `https://github.com/lovyan03/LovyanGFX` | `custom` | ⚠️ unpinned HEAD |
| `https://github.com/m5stack/M5GFX.git#0.2.20` | `cardputer` | ✅ pinned ref |
| `https://github.com/m5stack/M5Unified.git#0.2.14` | `cardputer` | ✅ pinned ref |
| `https://github.com/m5stack/M5Cardputer.git#e0232804763d3e42d7e9be90e43cf6e1c9e7565b` | `cardputer` | ✅ pinned ref |
| `https://github.com/m5stack/M5GFX.git#0.2.20` | `cardputer-adv` | ✅ pinned ref |
| `https://github.com/m5stack/M5Unified.git#0.2.14` | `cardputer-adv` | ✅ pinned ref |
| `https://github.com/m5stack/M5Cardputer.git#e0232804763d3e42d7e9be90e43cf6e1c9e7565b` | `cardputer-adv` | ✅ pinned ref |
| `https://github.com/m5stack/M5GFX.git#0.2.20` | `m5stack-sticks3` | ✅ pinned ref |
| `https://github.com/m5stack/M5Unified.git#0.2.14` | `m5stack-sticks3` | ✅ pinned ref |
| `https://github.com/lovyan03/LovyanGFX` | `t-display-s3` | ⚠️ unpinned HEAD |
| `https://github.com/lovyan03/LovyanGFX` | `waveshare-s3-geek` | ⚠️ unpinned HEAD |
| `https://github.com/lovyan03/LovyanGFX` | `t-embed-s3` | ⚠️ unpinned HEAD |
| `https://github.com/lovyan03/LovyanGFX` | `t-embed-s3-cc1101` | ⚠️ unpinned HEAD |
| `https://github.com/lovyan03/LovyanGFX` | `vision-master-t190` | ⚠️ unpinned HEAD |

## PlatformIO package update report

<details>
<summary>Current / Wanted / Latest</summary>

```text
Checking

Semantic Versioning color legend:
<Major Update>  backward-incompatible updates
<Minor Update>  backward-compatible features
<Patch Update>  backward-compatible bug fixes

Package        Current    Wanted    Latest    Type     Environments
-------------  ---------  --------  --------  -------  ----------------------
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  custom
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  cardputer
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  cardputer-adv
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  m5stack-sticks3
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  s3-devkit
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  s3-devkit-n16-r8
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  s3-supermini
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  m5stack-stamps3
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  atom-lite-s3
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  t-display-s3
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  waveshare-s3-geek
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  t-embed-s3
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  t-embed-s3-cc1101
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  t-embed-s3-cc1101plus
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  xiao-esp32s3
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  vision-master-t190
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  heltec_wifi_lora_32_V4
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  heltec_wifi_lora_32_V3
ESP32SPISlave  0.6.9      0.6.9     0.8.0     Library  um_pros3
FastLED        3.10.3     3.10.3    3.10.10   Library  custom
FastLED        3.10.3     3.10.3    3.10.10   Library  cardputer
FastLED        3.10.3     3.10.3    3.10.10   Library  cardputer-adv
FastLED        3.10.3     3.10.3    3.10.10   Library  m5stack-sticks3
FastLED        3.10.3     3.10.3    3.10.10   Library  s3-devkit
FastLED        3.10.3     3.10.3    3.10.10   Library  s3-devkit-n16-r8
FastLED        3.10.3     3.10.3    3.10.10   Library  s3-supermini
FastLED        3.10.3     3.10.3    3.10.10   Library  m5stack-stamps3
FastLED        3.10.3     3.10.3    3.10.10   Library  atom-lite-s3
FastLED        3.10.3     3.10.3    3.10.10   Library  t-display-s3
FastLED        3.10.3     3.10.3    3.10.10   Library  waveshare-s3-geek
FastLED        3.10.3     3.10.3    3.10.10   Library  t-embed-s3
FastLED        3.10.3     3.10.3    3.10.10   Library  t-embed-s3-cc1101
FastLED        3.10.3     3.10.3    3.10.10   Library  t-embed-s3-cc1101plus
FastLED        3.10.3     3.10.3    3.10.10   Library  xiao-esp32s3
FastLED        3.10.3     3.10.3    3.10.10   Library  vision-master-t190
FastLED        3.10.3     3.10.3    3.10.10   Library  heltec_wifi_lora_32_V4
FastLED        3.10.3     3.10.3    3.10.10   Library  heltec_wifi_lora_32_V3
FastLED        3.10.3     3.10.3    3.10.10   Library  um_pros3
M5Unified      0.2.29     0.2.29    0.3.1     Library  m5stack-stamps3
M5Unified      0.2.29     0.2.29    0.3.1     Library  atom-lite-s3
RotaryEncoder  1.5.3      1.5.3     1.6.0     Library  t-embed-s3
RotaryEncoder  1.5.3      1.5.3     1.6.0     Library  t-embed-s3-cc1101
RotaryEncoder  1.5.3      1.5.3     1.6.0     Library  t-embed-s3-cc1101plus
```

</details>

## Native tests

✅ Native test suite passed.

## Development activity — last 7 days

- [`94470866`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/94470866b7c5b8fd00081b806e2656b2450bf44e) update supermini partitions to increase app size — geo-tp
- [`dce8e289`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/dce8e289102f5e40b540637a303735af4ca44d76) update global partitions in platformio file — geo-tp
- [`0cb91489`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/0cb91489da1444727906bc16383334b55643daf4) rename partitions csv — geo-tp
- [`06281ce5`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/06281ce5f923777ced4353a0bd4621202d380b05) revert 4MB partitions to optimize spiffs for the release — geo-tp
- [`59b9eb75`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/59b9eb757de5a9d86086d3cf37874fd7c4a19aae) define m5unified and m5cardputer lib version, update global partitions — geo-tp
- [`de6ed019`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/de6ed019f1cdd9d371ece4157fa421e11b987ecc) modify 8mb partition to leave some room for future impl — geo-tp
- [`d77d500d`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/d77d500d09da3f93a28d014e2e6e8b8e143737a0) add firmware size verification for the upstream build workflow — Geo
- [`0adeabb8`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/0adeabb80f6d23023d137a6fd8d7720c3e0de1c9) change version to 1.9 — geo-tp
- [`4983ee98`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/4983ee986615c6d60954388c88bcf8c7e8deef7f) remove useless line return — geo-tp
- [`d54372f9`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/d54372f9b562adc3c19c5dcfbaa93ca4438603e0) update infrared adapter to send raw and decoded ir frames — geo-tp
- [`ce51db4d`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/ce51db4d2a96e2f80459a30b9d57ff91d259bb5f) update subghz service for the future lab — geo-tp
- [`e9222ad6`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/e9222ad6152620d2d2802e3ce91a6b82a60d5760) update subghz service to work with the future lab — geo-tp
- [`3d05ceb8`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/3d05ceb88c8d11741f5abfeb6ef448d7d2deb069) add rfid keys — geo-tp
- [`1c277987`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/1c277987b9442076982ca81828b2ab11e8d2c183) rework rfid mode, add bruteforce cmd — geo-tp
- [`3f06ac16`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/3f06ac16159a657976c2c521f7d369748b4199fc) update pn532 lib to work with the new rfid implementation — geo-tp
- [`b5ea529f`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/b5ea529f3b6f4bb172b42ae1d21eabca9cb20f4b) update infrared usb adapter for future ir lab — geo-tp
- [`070b7338`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/070b7338107ea1021d370ea497bf25c503c6cc7e) update subghz usb adapter for future subghz lab — geo-tp
- [`39033a28`](https://github.com/geo-tp/ESP32-Bit-Pirate/commit/39033a28921d58d59c983a2af49278a6b7b8daa9) update sump logic to be able to go live capture — geo-tp

## Recent resource history

| Date | Commit | RAM | Flash | Boards | Tests |
|---|---|---:|---:|---:|---|
| 2026-11-01 | `8f42d9f` | 88,540 B | 3,805,059 B | 19/19 | ✅ |
| 2026-11-08 | `8f42d9f` | 88,540 B | 3,805,059 B | 19/19 | ✅ |
| 2026-11-15 | `8f42d9f` | 88,540 B | 3,807,775 B | 19/19 | ✅ |
| 2026-11-22 | `58df0f1` | 88,540 B | 3,832,183 B | 19/19 | ✅ |
| 2026-11-29 | `58df0f1` | 88,540 B | 3,832,183 B | 18/19 | ✅ |
| 2026-12-06 | `2c612f0` | 88,876 B | 3,852,367 B | 19/19 | ✅ |
| 2026-12-13 | `2c612f0` | 88,876 B | 3,852,367 B | 19/19 | ✅ |
| 2026-12-20 | `9447086` | 88,700 B | 3,925,075 B | 19/19 | ✅ |

---

This branch is generated automatically. Do not edit it manually.

Static RAM is PlatformIO's compile-time `.data + .bss` measurement; it is not runtime heap consumption after boot.
