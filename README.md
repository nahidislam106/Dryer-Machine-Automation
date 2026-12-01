<p align="center">
  <img src="banner.png" alt="Heater Project banner" width="100%" />
</p>

# Heater Project: Dryer Machine Controller

Remote controller for a heater and an AC fan (a small drying machine). An **ESP32-S3** reads a **PT100** temperature probe, switches the heater through a solid-state relay, controls the fan speed with a phase-angle AC dimmer, and syncs with a **Firebase Realtime Database**. A **React Native (Expo)** Android app shows the live temperature and controls everything from your phone.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/nahidislam106/Heater-APK?label=APK%20release)](https://github.com/nahidislam106/Heater-APK/releases/latest)
![Platform](https://img.shields.io/badge/firmware-ESP32--S3-blue)
![Expo SDK](https://img.shields.io/badge/Expo%20SDK-58-000020)
![Android](https://img.shields.io/badge/app-Android-3DDC84)

> **WARNING: this project switches mains voltage (AC).** Read the [Safety](#safety) section before building anything. You are responsible for wiring and operating the hardware safely.

<p align="center">
  <img src="Screen%20Shot%202026-11-29%20at%2002.46.14.png" width="45%" />
  <img src="Screen%20Shot%202026-11-29%20at%2002.46.26.png" width="45%" />
</p>

## Table of contents

- [Features](#features)
- [How it works](#how-it-works)
- [Hardware](#hardware)
- [Quick start](#quick-start)
- [Firebase setup](#firebase-setup)
- [Firmware setup](#firmware-setup)
- [Mobile app](#mobile-app)
- [Publishing a release (APK)](#publishing-a-release-apk)
- [Using the app](#using-the-app)
- [Safety](#safety)
- [Configuration reference](#configuration-reference)
- [Troubleshooting](#troubleshooting)
- [Project structure](#project-structure)
- [Security notes](#security-notes)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Live temperature** from a PT100 RTD (MAX31865 amplifier), updated every few seconds.
- **Target temperature control** (20–80 °C) with hysteresis, using a solid-state relay (SSR) on the heater.
- **AC fan control** with phase-angle dimming: ON/OFF and 5 speed levels (10, 25, 50, 75, 100 % power). The mains frequency (50/60 Hz) is measured at run time.
- **Smart fan:** when the heater is enabled but idle (target reached), the fan automatically slows down (default: half speed) so it does not blow the heat away, and speeds back up when the heater turns on again. Speed changes are ramped softly.
- **Run timer:** hold the target temperature (for example 25 °C) for a set time, from 1 minute to 24 hours. When the time is over the heater and the fan switch off. The timer runs on the ESP32, so it keeps working when the app is closed.
- **Online/offline indicator** and signal strength (RSSI).
- **Fail-safes**: sensor failure, over-temperature cutoff and connection loss all switch the heater off (see [Safety](#safety)).
- **Real-time sync** with a Firebase stream, plus a polling fallback.
- Single-file firmware, works on ESP32 Arduino core 2.x and 3.x.

## How it works

```mermaid
flowchart LR
    APP["Android app<br/>Expo / React Native"] <-->|"Realtime Database"| FB[("Firebase<br/>Realtime Database")]
    FB <-->|"stream + REST"| ESP["ESP32-S3<br/>firmware"]
    PT100["PT100 probe"] --> MAX["MAX31865"] --> ESP
    ESP --> SSR["SSR-40DA"] --> HEATER["Heater (AC)"]
    ESP --> DIM["AC dimmer<br/>(ZC + triac)"] --> FAN["AC fan"]
    DIM -. "zero-cross signal" .-> ESP
```

The app writes commands to `/device/control`; the ESP32 reads them (stream + polling), runs the control loop, and publishes its state to `/device/status` every 3 seconds.

### Data model

| Path | Field | Type | Written by | Meaning |
|------|-------|------|-----------|---------|
| `/device/control` | `targetTemp` | number | app | Target temperature, 20–80 °C |
| | `heaterEnabled` | boolean | app | Heater allowed to run |
| | `fanOn` | boolean | app | Fan on/off |
| | `fanSpeed` | number | app | 10, 25, 50, 75 or 100 (% power) |
| | `timer` | object `{ seconds, id }` | app | Run timer command: `seconds` 1–86400 starts it, `0` cancels it; `id` is a unique number so the device knows it is a new command |
| `/device/status` | `currentTemp` | number | ESP32 | Measured temperature in °C (missing if there is no valid reading) |
| | `heaterState` | boolean | ESP32 | SSR output state |
| | `fanState` / `fanSpeed` | boolean / number | ESP32 | Fan state and speed |
| | `wifiRssi` | number | ESP32 | WiFi signal strength in dBm |
| | `lastSeen` | number | ESP32 | Server timestamp; the app shows *Offline* after 15 s |
| | `error` | string | ESP32 | `""`, `SENSOR_FAIL` or `OVER_TEMP` |
| | `timerLeft` | number | ESP32 | Seconds left on the run timer (`0` = no timer) |

## Hardware

![ESP32-S3 Heater and Fan Controller wiring diagram](ESP32-S3%20Heater%20and%20Fan%20Controller%20Diagram.png)

### Bill of materials

| Part | Notes |
|------|-------|
| ESP32-S3 dev board | Pinout below; at least 4 MB flash |
| PT100 RTD probe | 3-wire (2-wire/4-wire also supported) |
| MAX31865 breakout | RREF = 430 Ω for PT100 |
| SSR-40DA solid-state relay | Switches the heater; **use a heat sink** |
| AC dimmer module with zero-cross output | Triac phase control for the fan |
| AC fan | Must be suitable for phase-angle (triac) control |
| 5 V supply, fuses, enclosure, terminal blocks | Mains parts must be rated for the load |
| 1 kΩ + 2 kΩ resistors | Voltage divider for the 5 V zero-cross signal |

### Pinout (ESP32-S3)

| GPIO | Connects to | Function |
|------|-------------|----------|
| 4 | SSR-40DA input `+` | Heater on/off (HIGH = on) |
| 5 | Dimmer **ZC** (through a divider) | Zero-cross input |
| 6 | Dimmer **DIM / PWM** | Triac gate trigger |
| 10 | MAX31865 **CS** | SPI chip select |
| 11 | MAX31865 **SDI** | SPI data to the chip |
| 12 | MAX31865 **CLK** | SPI clock |
| 13 | MAX31865 **SDO** | SPI data from the chip |
| 3V3 | MAX31865 **VIN** | Sensor power |
| GND | SSR `−`, MAX31865 GND, dimmer GND | Common ground |

Low-voltage side:

```
ESP32 GPIO4  ───────────► SSR-40DA  "+"        ESP32 GND ──► SSR-40DA "−"

Dimmer ZC ──[1k]──┬─────► ESP32 GPIO5
                  └─[2k]─► GND                (5 V ZC → about 3.3 V)
Dimmer DIM ───────────────► ESP32 GPIO6
Dimmer VCC ───────────────► 5 V      Dimmer GND ──► GND
```

Mains side (high voltage, use fuses and an insulated enclosure):

```
Phase ──[Fuse]──► SSR output ──► Heater ──► Neutral
Phase ──[Fuse]──► Dimmer AC-in / AC-out ──► Fan ──► Neutral
```

For a 3-wire PT100, set the MAX31865 board's 3-wire solder jumper; the firmware defaults to `MAX31865_3WIRE` (change `MAX31865_WIRES` for 2/4-wire probes). More wiring details are in [`docs/README.md`](docs/README.md).

## Quick start

### Just install the app

1. Open the [latest release](https://github.com/nahidislam106/Heater-APK/releases/latest) and download `HeaterProject-vX.Y.Z.apk`.
2. On your Android phone, allow *Install unknown apps* for your browser or file manager when asked.
3. Open the APK and install it. Google Play Protect may warn about an unknown app: the APK is not distributed through the Play Store.

The app only works with **your own** Firebase project and device, so you still need the [Firebase setup](#firebase-setup) and [firmware](#firmware-setup) below. The Firebase config is baked into the APK at build time, so a prebuilt APK only talks to the Firebase project it was built with; to use your own project, build the app yourself with your config (see [Mobile app](#mobile-app)).

### Build everything from source

1. [Create the Firebase project](#firebase-setup).
2. [Flash the firmware](#firmware-setup).
3. [Run or build the app](#mobile-app).

## Firebase setup

1. Create a project in the [Firebase Console](https://console.firebase.google.com/) and add a **Web app** to get the config values.
2. Create a **Realtime Database** (a region near you, start in locked mode).
3. Open **Rules** and publish:

   ```json
   {
     "rules": {
       "device": {
         "status": {
           ".read": true,
           ".write": false
         },
         "control": {
           ".read": true,
           ".write": true,
           "targetTemp":    { ".validate": "newData.isNumber() && newData.val() >= 20 && newData.val() <= 80" },
           "heaterEnabled": { ".validate": "newData.isBoolean()" },
           "fanOn":         { ".validate": "newData.isBoolean()" },
           "fanSpeed":      { ".validate": "newData.isNumber() && (newData.val() == 10 || newData.val() == 25 || newData.val() == 50 || newData.val() == 75 || newData.val() == 100)" },
           "timer": {
             "seconds": { ".validate": "newData.isNumber() && newData.val() >= 0 && newData.val() <= 86400" },
             "id":      { ".validate": "newData.isNumber()" },
             "$other":  { ".validate": false }
           },
           "$other":        { ".validate": false }
         }
       },
       "$other": { ".read": false, ".write": false }
     }
   }
   ```

   The same rules are in [`database.rules.json`](database.rules.json). The ESP32 writes `/device/status` with the database secret, which bypasses these rules. See [Security notes](#security-notes) before exposing the project publicly.
4. Copy the **database secret** (Project settings → Service accounts → Database secrets) for the firmware, and the web config values for the app.

## Firmware setup

The firmware is one file: [`firmware/src/main.ino`](firmware/src/main.ino). Edit the configuration block at its top:

```cpp
#define WIFI_SSID       "YOUR_WIFI_SSID"
#define WIFI_PASSWORD   "YOUR_WIFI_PASSWORD"
#define FIREBASE_HOST   "YOUR-PROJECT-default-rtdb.firebaseio.com"   // no https://
#define FIREBASE_AUTH   "YOUR_FIREBASE_DATABASE_SECRET"
```

> Never commit real credentials. Keep your edited copy private, or use a local-only copy when you push to GitHub.

### Arduino IDE

1. Install the **esp32 by Espressif** board package (core 2.x or 3.x both work).
2. Install these libraries from the Library Manager:
   - **Firebase Arduino Client Library for ESP8266 and ESP32** (Mobizt)
   - **Adafruit MAX31865 library** and **Adafruit BusIO**
3. Select the board **ESP32S3 Dev Module** and set:
   - **Partition Scheme: `Huge APP (3MB No OTA/1MB SPIFFS)`**: with the default scheme the sketch is too big for the flash ("text section exceeds available space in board")
   - **USB CDC On Boot: Enabled** if you use the board's native USB port for the Serial Monitor
4. Upload, then open the Serial Monitor at **115200** baud.

### PlatformIO

```bash
cd firmware
pio run -t upload
pio device monitor
```

`firmware/platformio.ini` lists the libraries and a 16 MB flash layout (change `board_build.flash_size` and `board_build.partitions` if your board differs).

### Expected serial output

```
=== Heater + AC Fan Controller Starting ===
Connecting to WiFi.....
WiFi connected. IP: 192.168.x.x, RSSI: -60 dBm
Firebase stream started
=== System Ready ===
Temp: 26.50 C | Heater: OFF | Fan: OFF 0% | ZC: OK
```

## Mobile app

Requirements: **Node.js 22+**. For local APK builds also **JDK 17** and the Android SDK.

```bash
git clone https://github.com/nahidislam106/Heater-APK.git
cd Heater-APK
npm install
cp .env.example .env      # then fill in your Firebase web config
npm start                 # Expo dev server (scan the QR code with Expo Go)
```

`.env` keys (all from the Firebase web app config):

```
EXPO_PUBLIC_FIREBASE_API_KEY=
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=
EXPO_PUBLIC_FIREBASE_DATABASE_URL=
EXPO_PUBLIC_FIREBASE_PROJECT_ID=
EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=
EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=
EXPO_PUBLIC_FIREBASE_APP_ID=
```

### Build an APK locally

```bash
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
# -> android/app/build/outputs/apk/release/app-release.apk
```

The release APK is signed with the default debug key, which is fine for sideloading and testing. For the Play Store or long-term updates, create your own keystore and configure release signing in `android/app/build.gradle`. **Never commit keystores or generated APKs.**

Alternatively, use Expo's cloud build: `npx eas-cli build -p android --profile preview` (APK profile in `eas.json`).

## Publishing a release (APK)

The workflow [`.github/workflows/release-apk.yml`](.github/workflows/release-apk.yml) builds the APK on GitHub and attaches it to a GitHub Release.

1. **Add repository secrets** (Settings → Secrets and variables → Actions) with the seven `EXPO_PUBLIC_FIREBASE_*` values from your `.env`.
2. **Bump the version** in `app.json` (`version` and `android.versionCode`).
3. **Tag and push:**

   ```bash
   git tag v1.0.0
   git push origin v1.0.0
   ```

4. Wait for the **Release APK** action to finish. The release page now has `HeaterProject-v1.0.0.apk` (and release notes generated from the commits).

You can also run the workflow manually from the Actions tab: it then uploads the APK as a workflow artifact only. To release by hand, build the APK locally and either use *Releases → Draft a new release → attach the file*, or:

```bash
gh release create v1.0.0 android/app/build/outputs/apk/release/app-release.apk#HeaterProject-v1.0.0.apk --generate-notes
```

## Using the app

| Section | What it does |
|---------|--------------|
| Header | Online/Offline badge. Controls are disabled while the device is offline. |
| Current temperature | Live PT100 reading and *Heating / Idle* state. Shows `--` and an error banner when the sensor fails. |
| Target temperature | Slider, +/− buttons or direct input, 20–80 °C. |
| Heater | Enables or disables the heater. It still obeys the target temperature and safety limits. |
| AC Fan | ON/OFF and speed (10 / 25 / 50 / 75 / 100 %). While the heater is idle the fan runs slower automatically; "Device reports" shows the real speed and a note explains why. |
| Run timer | Under the target temperature: pick a time (30 min, 1, 2, 4, 8 hr or custom minutes) and press *Start: hold 25°C for 2 hr*. It turns the heater on, holds the target, shows a live countdown, and switches the heater and fan off at the end. *Stop timer* ends only the timer (the heater keeps running). Switching the heater off by hand also ends the timer. |
| Device info | WiFi signal, last seen time and how many seconds ago the device last reported. |

**Run timer notes:** the countdown is kept by the ESP32, so closing the app or switching the phone off does not stop it. If the ESP32 itself restarts, the heater is off after boot (fail-safe) and the running timer is cleared.

## Safety

This is a hobby/educational project, not a certified safety device.

- **Mains voltage can kill.** Use fuses, proper wire gauge, insulated enclosures and terminal blocks. Keep the low-voltage electronics isolated from mains. Never touch live parts. If you are not qualified, get help from someone who is.
- Test the logic with a **lamp or bulb** first, not the real heater.
- Put a **thermal fuse or a hardware thermostat** in series with the heater as an independent last line of defense; software alone is not enough.
- Mount the SSR on a **heat sink**.

Built-in software protections:

| Condition | Behavior |
|-----------|----------|
| Boot | Heater is OFF until a valid control state is received |
| Sensor failure (5 bad reads in a row) | Heater OFF, `SENSOR_FAIL` shown in the app |
| Temperature ≥ 85 °C | Heater OFF, `OVER_TEMP` shown in the app |
| No control data from Firebase for 60 s | Heater OFF (the fan keeps its last setting) |
| Heater switching | Minimum 5 s between SSR changes; hysteresis of 1 °C |

## Configuration reference

All values are in the configuration block of `firmware/src/main.ino`.

| Constant | Default | Meaning |
|----------|---------|---------|
| `MAX_TEMP_CUTOFF` | 85 °C | Hard over-temperature cutoff |
| `HYSTERESIS_DEG_C` | 1.0 °C | Heating starts below `target − 1`, stops at `target` |
| `MIN_HEATER_SWITCH_MS` | 5000 | Minimum time between SSR toggles |
| `WIFI_TIMEOUT_MS` | 60000 | Heater fail-safe when control data stops arriving |
| `STATUS_PUSH_INTERVAL_MS` | 3000 | How often status is published |
| `CONTROL_POLL_INTERVAL_MS` | 1500 | Polling fallback for control data |
| `TEMP_READ_INTERVAL_MS` / `TEMP_FAIL_LIMIT` | 1000 / 5 | Sensor read rate and failures before `SENSOR_FAIL` |
| `MAX31865_WIRES` / `MAX31865_RREF` | 3-wire / 430 | PT100 wiring mode and reference resistor |
| `ZC_EDGE` | `RISING` | Use `FALLING` or `CHANGE` if the zero-cross signal is not detected |
| `DIM_ACTIVE_HIGH` | `true` | Set `false` for an active-low triac module |
| `TRIAC_PULSE_US` | 100 | Triac gate pulse width |
| `RUN_TIMER_STOPS_FAN` | `true` | At the end of the run timer also switch the fan off (`false` = only the heater) |
| `RUN_TIMER_MAX_SECONDS` | 86400 | Longest run timer (24 h) |
| `FAN_SLOW_WHEN_HEATER_IDLE` | `true` | Slow the fan while the heater is idle (set `false` to disable) |
| `FAN_IDLE_PERCENT_OF_SET` | 50 | Idle fan speed = set speed × this % (100 % → 50 %) |
| `FAN_MIN_PERCENT` | 10 | Lowest fan power while the fan is ON |
| `FAN_RAMP_STEP_PERCENT` / `FAN_RAMP_INTERVAL_MS` | 2 / 50 | Soft fan speed changes |

## Troubleshooting

| Symptom | Likely cause and fix |
|---------|----------------------|
| `Sketch too big` / `text section exceeds available space in board` | Set **Partition Scheme** to *Huge APP (3MB No OTA/1MB SPIFFS)* |
| `Brownout detector was triggered`, reboot loop | Power problem: use a better USB cable/port or a supply with at least 1 A; add a 470–1000 µF capacitor near the board; unplug the load-side modules to find the culprit |
| Serial shows `MAX31865 fault 0x..` or `reading ... out of range`, app shows `--` | Check CS/SDI/SDO/CLK wires, 3V3 and GND, the probe, the 2/3-wire jumper and `MAX31865_WIRES` |
| `ZC: NO SIGNAL`, the fan does not respond | Check the zero-cross wiring and the divider; try `ZC_EDGE = FALLING` or `CHANGE` |
| Fan does not dim correctly | Check `DIM_ACTIVE_HIGH`; make sure the fan is suitable for triac control |
| Firebase SSL errors (`Failed to initialize the SSL layer`) | Check WiFi signal and power; keep the stream on its own `FirebaseData` object (already done in this firmware) |
| App shows *Offline* | The ESP32 has not published for more than 15 s: check WiFi, the database secret, `FIREBASE_HOST` and the rules |
| App shows "Failed to save" | The write was rejected: check the rules and that the values are in range |
| `timerAlarmWrite not declared` / `timerBegin` errors | The firmware supports both ESP32 core 2.x and 3.x; make sure you use the latest `main.ino` |

## Project structure

```
.
├── src/
│   ├── app/                # Expo Router screens (index.tsx = main screen)
│   ├── components/         # RunTimerCard (hold target temperature for a set time)
│   └── services/           # firebase.ts (database access)
├── firmware/
│   ├── src/main.ino        # complete ESP32-S3 firmware (single file)
│   └── platformio.ini
├── docs/README.md          # wiring, libraries and test checklist
├── .github/workflows/      # APK release workflow
├── app.json, eas.json      # Expo / EAS configuration
├── .env.example            # Firebase web config template
└── LICENSE
```

## Security notes

- **Rotate the database secret** if it was ever shared, pasted into a chat, or committed. Firebase Console → Project settings → Service accounts → Database secrets.
- The provided rules let **anyone who knows your database URL** read the status and change the heater settings (within the validated ranges). For real use, add **Firebase Authentication** to the app and restrict `control` writes to your user ID, for example `".write": "auth.uid === 'YOUR_UID'"`.
- The Firebase *web* config in the app is not a secret by itself; access control comes from the rules.
- `.env`, keystores and APK files are git-ignored. Keep it that way.

## Roadmap

- Firebase Authentication (email/password) and per-user rules
- WiFi provisioning from the app (no hard-coded credentials)
- Temperature/time history chart
- Push notifications on errors

## Contributing

Issues and pull requests are welcome. Please:

1. Open an issue first for larger changes.
2. Run `npm run typecheck` and `npm run lint` before sending a pull request.
3. Never include credentials, keystores or generated APKs.

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Nahid.

This software controls mains-powered equipment and is provided **as is**, without warranty. The authors are not liable for damage or injury resulting from its use.