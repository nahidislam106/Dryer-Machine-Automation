# Heater + AC Fan Controller — Documentation

## 1. Wiring Table

| ESP32-S3 Pin | GPIO | Component | Connection | Notes |
|-------------|------|-----------|------------|-------|
| **GPIO4** | 4 | SSR-40DA (Heater) | SSR `+` input | Active HIGH; SSR drives AC heater load |
| **GPIO5** | 5 | AC Dimmer Module | Zero-cross output → ESP32 | Zero-cross detect (RISING edge); use a voltage divider if ZC is 5V |
| **GPIO6** | 6 | AC Dimmer Module | Triac gate trigger ← ESP32 | Output to dimmer's opto-triac (MOC3021/etc.) |
| **GPIO10** | 10 | MAX31865 (PT100) | CS | Software SPI |
| **GPIO11** | 11 | MAX31865 (PT100) | SDI | |
| **GPIO12** | 12 | MAX31865 (PT100) | CLK | |
| **GPIO13** | 13 | MAX31865 (PT100) | SDO | |
| **3V3** | — | Sensor VCC | 3.3V power | All sensors |
| **GND** | — | Sensor GND | Ground | All sensors |
| **GND** | — | SSR-40DA `-` | Ground | Common ground |
| **GND** | — | AC Dimmer GND | Ground | Common ground |

### Sensor-Specific Wiring

#### DS18B20 (1-Wire)
| Sensor Pin | ESP32 Connection |
|------------|------------------|
| VDD (red) | 3V3 |
| GND (black/blue) | GND |
| DQ (yellow/white) | GPIO7 (with 4.7kΩ pull-up to 3V3) |

#### NTC Thermistor (Voltage Divider)
| Component | Connection |
|-----------|------------|
| NTC one lead | 3V3 |
| NTC other lead | GPIO7 (ADC) + 10kΩ to GND |
| Series resistor (10kΩ) | GPIO7 to GND |

#### K-Type Thermocouple + MAX6675
| MAX6675 Pin | ESP32 Connection |
|-------------|------------------|
| VCC | 3V3 |
| GND | GND |
| SCK | GPIO8 |
| CS | GPIO7 |
| SO (MISO) | GPIO9 |
| T+ / T- | Thermocouple wires |

### Power Supply
- ESP32-S3: USB-C (5V) or 3.3V regulated supply (≥500mA)
- SSR-40DA: Control side 3.3V/5V logic, load side: AC mains (heater)
- AC Dimmer Module: Typically 3.3V/5V logic side, AC mains on load side (fan)

---

## 2. Library List with Versions

### Firmware (PlatformIO / Arduino)

| Library | Version | Purpose |
|---------|---------|---------|
| Firebase ESP Client (Mobizt) | ^4.4.14 | Firebase Realtime Database (stream + REST) |
| OneWire | ^2.3.8 | 1-Wire bus for DS18B20 |
| DallasTemperature | ^3.9.1 | DS18B20 temperature reading |
| SPI (built-in) | — | MAX6675 communication |
| Arduino core (espressif32) | Latest | ESP32-S3 support |

**PlatformIO dependencies** (from `platformio.ini`):
```ini
lib_deps =
    mobizt/Firebase ESP Client@^4.4.14
    paulstoffregen/OneWire@^2.3.8
    milesburton/DallasTemperature@^3.9.1
```

### Mobile App (Expo / React Native)

| Package | Version | Purpose |
|---------|---------|---------|
| expo | ~58.0.26 | Expo SDK 58 |
| expo-router | ~58.0.32 | File-based navigation |
| firebase | ^10.12.0 | Firebase JS SDK (Realtime Database) |
| react | 19.3.0 | React 19 |
| react-native | 0.88.1 | React Native 0.88 |
| react-native-gesture-handler | ~3.3.0 | Gestures |
| react-native-reanimated | 4.7.1 | Animations |
| react-native-safe-area-context | ~5.11.1 | Safe areas |
| react-native-screens | ~4.30.1 | Native screens |
| typescript | ~6.0.3 | TypeScript |

---

## 3. Firebase Realtime Database Rules

The app does not use Firebase Authentication and the ESP32 writes with the database secret
(which bypasses the rules), so the rules below match how the project works. They are also
in `database.rules.json` in the repository root.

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
        "$other": { ".validate": false }
      }
    },
    "$other": { ".read": false, ".write": false }
  }
}
```

Paste them in Firebase Console -> Realtime Database -> Rules -> Publish.
Anyone who knows your database URL can change the heater settings with these rules; see the
Security notes in the main README for how to harden this.

---

## 4. Test Checklist

### Pre-Deployment
- [ ] Firmware compiles without errors (`pio run -e esp32s3`)
- [ ] All pin assignments in `config.h` match physical wiring
- [ ] Correct sensor type selected in `config.h` (uncomment one)
- [ ] WiFi credentials and Firebase keys filled in `config.h`
- [ ] `.env` file in app has correct Firebase config
- [ ] Firebase Database rules deployed

### Sensor Reading
- [ ] DS18B20: Reads valid temperature (±0.5°C accuracy)
- [ ] NTC: ADC reads in range 100–4000, converts to correct °C
- [ ] MAX6675: Reads thermocouple, no "open circuit" error (bit 2 = 0)
- [ ] Sensor failure detection: Disconnect sensor → app shows `SENSOR_FAIL`, heater OFF

### Heater Hysteresis Control
- [ ] Set target 25°C, current 20°C → heater ON (SSR LED lit)
- [ ] Temp rises to 25°C → heater OFF
- [ ] Temp drops to 24°C → heater ON (hysteresis 1°C)
- [ ] Minimum 5s between SSR toggles (no rapid cycling)
- [ ] Heater master switch OFF → heater OFF immediately (after 5s min)
- [ ] Heater stays OFF at boot until first valid control received

### Fan Speed Control
- [ ] Fan OFF → triac never fires (measure with oscilloscope or LED on gate)
- [ ] Fan ON, speed 10% → firing delay ~8500µs (50Hz) / ~7000µs (60Hz)
- [ ] Fan ON, speed 25% → firing delay ~6500µs
- [ ] Fan ON, speed 50% → firing delay ~4000µs
- [ ] Fan ON, speed 75% → firing delay ~2000µs
- [ ] Fan ON, speed 100% → firing delay ~500µs (near zero-cross)
- [ ] Speed buttons disabled when fan OFF
- [ ] Fan keeps last speed when WiFi lost (fail-safe)

### Safety / Fail-Safes
- [ ] Over-temp: Heat sensor to ≥85°C → heater OFF, error `OVER_TEMP`
- [ ] Sensor disconnect → heater OFF, error `SENSOR_FAIL`
- [ ] WiFi off / Firebase unreachable >60s → heater OFF, fan maintains last setting
- [ ] Power cycle ESP32 → heater stays OFF until app sends control

### App Integration
- [ ] App shows live current temperature (updates every ~3s)
- [ ] Target temp ± buttons work (20–80°C)
- [ ] Heater switch toggles `heaterEnabled` in Firebase
- [ ] Heater status indicator shows HEATING/IDLE correctly
- [ ] Fan ON/OFF switch works
- [ ] 5 speed buttons work when fan ON
- [ ] Online badge green when `lastSeen` <15s, red when offline
- [ ] Error banner shows `OVER_TEMP` / `SENSOR_FAIL`
- [ ] All controls disabled when device offline
- [ ] Device info shows RSSI and last seen timestamp

### End-to-End
- [ ] Set target 30°C, watch heater cycle on/off around target
- [ ] Change fan speed, verify fan audibly changes
- [ ] Pull WiFi plug → app shows offline, heater cuts after 60s
- [ ] Reconnect WiFi → app recovers, control resumes
- [ ] Run for 30+ minutes stable, no crashes or memory leaks

---

## 5. Troubleshooting Quick Reference

| Symptom | Likely Cause | Fix |
|---------|--------------|-----|
| Heater never turns on | `control.valid` false at boot | Wait for first Firebase poll/stream |
| Heater rapid cycles | Hysteresis too small / sensor noise | Increase `HYSTERESIS_DEG_C` to 1.5–2.0 |
| Fan doesn't change speed | Zero-cross not detected | Check ZEROCROSS_PIN wiring, INPUT_PULLUP |
| Triac fires randomly | Timer not disabled after fire | Verify `timerAlarmDisable` in ISR |
| Firebase stream fails | Auth / rules / network | Check serial for `fbdo.errorReason()` |
| Sensor reads NaN | Wrong sensor type selected | Match `#define USE_*` to hardware |
| App shows offline | `lastSeen` not updating | Verify ESP32 pushes status every 3s |
| Over-temp triggers early | MAX_TEMP_CUTOFF too low | Adjust for your heater's max safe temp |

---

*Generated for Heater + AC Fan Controller project*