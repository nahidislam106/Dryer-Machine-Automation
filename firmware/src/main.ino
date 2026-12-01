#include <Arduino.h>
#include <WiFi.h>
#include <Firebase_ESP_Client.h>
// ==================== CONFIG (formerly config.h) ====================

// ==================== WiFi Credentials ====================
#define WIFI_SSID "Isabella"
#define WIFI_PASSWORD "warandpeace1867"

// ==================== Firebase Credentials ====================
#define FIREBASE_HOST "https://heater-909da-default-rtdb.firebaseio.com"
#define FIREBASE_AUTH "srL3Em6I30Xl0WNVQD1bQWj56SGXcGNdzigUHO2a"
// Or use API key + user auth:
// #define FIREBASE_API_KEY "YOUR_API_KEY"
// #define FIREBASE_USER_EMAIL "user@example.com"
// #define FIREBASE_USER_PASSWORD "password"

// ==================== Pin Definitions (ESP32-S3 Safe GPIOs) ====================
// Avoided: GPIO0/3/45/46 (strapping), GPIO19-20 (USB), GPIO26-37 (flash/PSRAM),
//          GPIO43-44 (serial monitor).
// Used:    4, 5, 6 (SSR / ZC / DIM) and 10, 11, 12, 13 (MAX31865)

#define SSR_PIN         4   // Heater SSR control (SSR-40DA) - Active HIGH
#define ZEROCROSS_PIN   5   // Zero-cross detection input (AC dimmer module)
#define TRIAC_PIN       6   // Triac gate trigger output (AC dimmer module)
#define SENSOR_PIN      10  // Temperature sensor CS (MAX31865) - tested pin set

// ==================== Temperature Sensor Selection ====================
// Uncomment ONE sensor type:
// #define USE_DS18B20
// #define USE_NTC_THERMISTOR
// #define USE_MAX6675
#define USE_MAX31865     // PT100 RTD + MAX31865 amplifier board

// DS18B20 settings (if used)
// #define DS18B20_RESOLUTION 12  // 9-12 bits

// NTC Thermistor settings (if used)
// #define NTC_NOMINAL_RESISTANCE 100000   // 100k at 25°C
// #define NTC_BETA_COEFFICIENT 3950
// #define NTC_SERIES_RESISTOR 10000       // 10k pull-up
// #define NTC_ADC_PIN SENSOR_PIN

// MAX31865 settings (software SPI, so any free pins work)
//   MAX31865 board -> ESP32-S3:  VIN->3V3, GND->GND, CS->GPIO10, SDI->GPIO11,
//                                CLK->GPIO12, SDO->GPIO13   (tested on bench)
// Board must be set up for your probe wiring (solder jumpers on the board):
//   2-wire / 4-wire PT100 -> MAX31865_2WIRE,  3-wire PT100 -> MAX31865_3WIRE
// RREF: 430 for PT100 boards (marked "430" / 4300 for PT1000).
#define MAX31865_CS_PIN    SENSOR_PIN   // GPIO10
#define MAX31865_SCK_PIN   12
#define MAX31865_MISO_PIN  13           // board SDO
#define MAX31865_MOSI_PIN  11           // board SDI
#define MAX31865_WIRES     MAX31865_3WIRE
#define MAX31865_RREF      430.0f
#define MAX31865_RNOMINAL  100.0f
#define TEMP_READ_INTERVAL_MS 1000   // same as the bench sketch
#define TEMP_FAIL_LIMIT       5      // consecutive bad reads before SENSOR_FAIL

// MAX6675 settings (if used)
#define MAX6675_CS_PIN   SENSOR_PIN
#define MAX6675_SCK_PIN  8
#define MAX6675_MISO_PIN 9

// ==================== Control Constants ====================
#define TARGET_TEMP_DEFAULT     25.0f   // °C
#define HYSTERESIS_DEG_C        1.0f    // °C bang-bang hysteresis
#define MIN_HEATER_SWITCH_MS    5000    // Minimum 5s between SSR toggles
#define MAX_TEMP_CUTOFF         85.0f   // °C hard safety cutoff

// ==================== Fan / Dimmer (phase-angle) ====================
// Fan speed (10..100) is treated as % of AC power. A lookup table converts
// power % -> firing angle, and the real mains half-period is measured at
// run time, so 50 Hz / 60 Hz both work.
#define ZC_EDGE            RISING   // use FALLING or CHANGE if ZC shows NO SIGNAL
#define DIM_ACTIVE_HIGH    true     // set false if the triac module is active-low
#define TRIAC_PULSE_US     100      // gate pulse width
// Dimmer ZC output is usually 5V: feed GPIO5 through a voltage divider (e.g. 1k/2k)

// ---- Fan slows down while the heater is idle (keeps the temperature) ----
// When the heater is enabled but its SSR is OFF because the temperature has reached
// the target (inside the hysteresis band), the fan runs at a lower power so it does
// not blow the heat away. It returns to the set speed as soon as the heater turns ON.
#define FAN_SLOW_WHEN_HEATER_IDLE  true
#define FAN_IDLE_PERCENT_OF_SET    50     // idle speed = set speed x this % (e.g. 100% -> 50%)
#define FAN_MIN_PERCENT            10     // never go below this while the fan is ON
#define FAN_RAMP_STEP_PERCENT      2      // soft speed changes: step size ...
#define FAN_RAMP_INTERVAL_MS       50     // ... every this many ms (2% per 50 ms = 1.25 s for 0-50%)

// ==================== Timing Constants ====================
#define STATUS_PUSH_INTERVAL_MS   3000   // Push status every 2-5s
#define CONTROL_POLL_INTERVAL_MS  1500   // Poll control every 1-2s
#define WIFI_TIMEOUT_MS           60000  // 60s WiFi/Firebase loss = fail-safe
#define ONLINE_PING_INTERVAL_MS   5000   // Update lastSeen every 5s

// ==================== Fan Speed Enum ====================
enum FanSpeedPercent : uint8_t {
    FAN_10  = 10,
    FAN_25  = 25,
    FAN_50  = 50,
    FAN_75  = 75,
    FAN_100 = 100
};
// ==================== END CONFIG ====================


// ==================== Sensor Library Includes ====================
#ifdef USE_DS18B20
  #include <OneWire.h>
  #include <DallasTemperature.h>
#endif

#ifdef USE_MAX6675
  #include <SPI.h>
#endif

#ifdef USE_MAX31865
  #include <Adafruit_MAX31865.h>
  // Global object, same as the bench sketch: (CS, SDI/MOSI, SDO/MISO, CLK)
  Adafruit_MAX31865 thermo = Adafruit_MAX31865(MAX31865_CS_PIN, MAX31865_MOSI_PIN,
                                               MAX31865_MISO_PIN, MAX31865_SCK_PIN);
#endif

// ==================== Firebase Objects ====================
FirebaseData fbdo;         // writes + polling
FirebaseData fbdoStream;   // dedicated stream connection (must not be shared)
FirebaseAuth auth;
FirebaseConfig fbConfig;

// ==================== Pin Setup ====================
const uint8_t SSR_PIN_NUM       = SSR_PIN;
const uint8_t ZEROCROSS_PIN_NUM = ZEROCROSS_PIN;
const uint8_t TRIAC_PIN_NUM     = TRIAC_PIN;
const uint8_t SENSOR_PIN_NUM    = SENSOR_PIN;

// ==================== Global State ====================
struct ControlState {
    float targetTemp = TARGET_TEMP_DEFAULT;
    bool heaterEnabled = false;
    bool fanOn = false;
    uint8_t fanSpeed = 50;  // 10, 25, 50, 75, 100
    bool valid = false;
    unsigned long lastReceived = 0;
} control;

struct DeviceStatus {
    float currentTemp = NAN;
    bool heaterState = false;
    bool fanState = false;
    uint8_t fanSpeed = 0;
    int wifiRssi = 0;
    unsigned long lastSeen = 0;
    String error = "";
} status;

// Run timer: "hold the target temperature for a set time, then switch off".
// Defined here, above all functions, because the Arduino IDE generates function
// prototypes at the top of the file.
struct RunTimer {
    bool initialized = false;   // first sync after boot only records the id (an old command is not replayed)
    double lastId = 0;
    bool active = false;
    unsigned long endMs = 0;
    bool pendingWrite = false;  // end action (heater/fan OFF) still has to be written to Firebase
};
static RunTimer runTimer;

// ==================== Heater Control ====================
static unsigned long lastHeaterSwitch = 0;
static bool heaterOutputState = false;

inline void setHeaterSSR(bool on) {
    digitalWrite(SSR_PIN_NUM, on ? HIGH : LOW);
    heaterOutputState = on;
    status.heaterState = on;
}

// ==================== Fan Phase-Angle Control ====================
#define TRIAC_ACTIVE_LEVEL   (DIM_ACTIVE_HIGH ? HIGH : LOW)
#define TRIAC_INACTIVE_LEVEL (DIM_ACTIVE_HIGH ? LOW : HIGH)

static hw_timer_t *triacTimer = nullptr;
static volatile uint8_t  fanPowerPercent = 0;      // 0-100, set by updateFan()
static volatile uint32_t halfPeriodUs = 10000;     // measured, 50Hz => 10 ms
static volatile uint32_t lastZcUs = 0;
static uint16_t fireFrac[101];                     // power % -> firing delay (0..10000 of half-cycle)

// Fires when the delay after zero-cross expires: short gate pulse on the triac
void IRAM_ATTR onTriacTimer() {
    digitalWrite(TRIAC_PIN_NUM, TRIAC_ACTIVE_LEVEL);
    delayMicroseconds(TRIAC_PULSE_US);
    digitalWrite(TRIAC_PIN_NUM, TRIAC_INACTIVE_LEVEL);
}

// Works on ESP32 Arduino core 2.x and 3.x
#if ESP_ARDUINO_VERSION_MAJOR >= 3
static void IRAM_ATTR armTriacTimer(uint32_t us) {
    timerWrite(triacTimer, 0);
    timerAlarm(triacTimer, us, false, 0);
}
static void setupTriacTimer() {
    triacTimer = timerBegin(1000000);              // 1 MHz = 1 us per tick
    timerAttachInterrupt(triacTimer, &onTriacTimer);
}
#else
static void IRAM_ATTR armTriacTimer(uint32_t us) {
    timerWrite(triacTimer, 0);
    timerAlarmWrite(triacTimer, us, false);
    timerAlarmEnable(triacTimer);
}
static void setupTriacTimer() {
    triacTimer = timerBegin(0, 80, true);          // 80MHz / 80 = 1 MHz
    timerAttachInterrupt(triacTimer, &onTriacTimer, true);
}
#endif

// Runs on every half-cycle zero-cross
void IRAM_ATTR onZeroCross() {
    uint32_t now = (uint32_t)esp_timer_get_time();
    uint32_t dt  = now - lastZcUs;
    if (dt < 4000) return;                         // ignore noise / bounce
    lastZcUs = now;
    if (dt > 7000 && dt < 12000) halfPeriodUs = (halfPeriodUs * 7 + dt) / 8;  // smoothed

    digitalWrite(TRIAC_PIN_NUM, TRIAC_INACTIVE_LEVEL);   // make sure gate is off
    uint8_t p = fanPowerPercent;
    if (p == 0) return;                            // 0% = off

    uint32_t d = (uint32_t)fireFrac[p] * halfPeriodUs / 10000UL;
    if (d < 50) d = 50;
    uint32_t maxD = halfPeriodUs - 600;
    if (d > maxD) d = maxD;
    armTriacTimer(d);
}

// Power % -> firing angle table (resistive-load phase-control curve)
void buildFireTable() {
    for (int p = 0; p <= 100; p++) {
        double target = p / 100.0, lo = 0, hi = M_PI;
        for (int i = 0; i < 30; i++) {
            double a = (lo + hi) / 2;
            double P = 1.0 - a / M_PI + sin(2 * a) / (2 * M_PI);
            if (P > target) lo = a; else hi = a;
        }
        fireFrac[p] = (uint16_t)(((lo + hi) / 2) / M_PI * 10000.0);
    }
}

// ==================== Sensor Reading ====================
float readTemperature() {
    #ifdef USE_DS18B20
        static OneWire oneWire(SENSOR_PIN_NUM);
        static DallasTemperature sensors(&oneWire);
        static bool initialized = false;
        if (!initialized) {
            sensors.begin();
            sensors.setResolution(DS18B20_RESOLUTION);
            initialized = true;
        }
        sensors.requestTemperatures();
        float temp = sensors.getTempCByIndex(0);
        if (temp == DEVICE_DISCONNECTED_C || isnan(temp)) return NAN;
        return temp;

    #elif defined(USE_NTC_THERMISTOR)
        // NTC voltage divider reading
        int adc = analogRead(NTC_ADC_PIN);
        if (adc <= 0 || adc >= 4095) return NAN;
        float resistance = (float)NTC_SERIES_RESISTOR * (4095.0 / adc - 1.0);
        float tempK = 1.0 / (1.0 / (25.0 + 273.15) + log(resistance / NTC_NOMINAL_RESISTANCE) / NTC_BETA_COEFFICIENT);
        return tempK - 273.15;

    #elif defined(USE_MAX31865)
        static unsigned long lastDiag = 0;
        float t = thermo.temperature(MAX31865_RNOMINAL, MAX31865_RREF);
        uint8_t fault = thermo.readFault();
        if (fault) {
            thermo.clearFault();
            if (millis() - lastDiag >= 2000) {
                lastDiag = millis();
                Serial.printf("MAX31865 fault 0x%02X (check probe wiring / 2-3 wire jumper)\n", fault);
            }
            return NAN;
        }
        if (isnan(t) || t < -100.0f || t > 500.0f) {
            if (millis() - lastDiag >= 2000) {
                lastDiag = millis();
                Serial.printf("MAX31865 reading %.1f C is out of range (check CS/SDI/SDO/CLK wires, 3V3, jumpers)\n", t);
            }
            return NAN;
        }
        return t;

    #elif defined(USE_MAX6675)
        static bool spiInit = false;
        if (!spiInit) {
            SPI.begin(MAX6675_SCK_PIN, MAX6675_MISO_PIN, -1, MAX6675_CS_PIN);
            pinMode(MAX6675_CS_PIN, OUTPUT);
            digitalWrite(MAX6675_CS_PIN, HIGH);
            spiInit = true;
        }
        digitalWrite(MAX6675_CS_PIN, LOW);
        delay(1);
        uint16_t data = SPI.transfer16(0x00);
        digitalWrite(MAX6675_CS_PIN, HIGH);

        if (data & 0x0004) return NAN; // Thermocouple open
        return (data >> 3) * 0.25; // 0.25°C resolution

    #else
        return NAN;
    #endif
}

// ==================== Run Timer (hold target temperature for a set time) ====================
// The app sends   /device/control/timer = { seconds: 1..86400, id: <unique number> }
// together with heaterEnabled = true. The ESP32 counts the time itself, so it keeps
// working when the app is closed. The normal temperature control keeps holding the
// target the whole time. When the time is over: heater OFF (and fan OFF), and the
// new values are written back to /device/control so the app follows.
// seconds = 0 with a new id cancels the timer (the heater keeps running).
#define RUN_TIMER_MAX_SECONDS  86400UL
#define RUN_TIMER_STOPS_FAN    true     // at the end also switch the fan OFF

static void handleRunTimerCommand(double seconds, double id) {
    if (!runTimer.initialized) {
        runTimer.initialized = true;
        runTimer.lastId = id;
        return;
    }
    if (id == runTimer.lastId) return;          // already handled
    runTimer.lastId = id;
    if (seconds >= 1 && seconds <= RUN_TIMER_MAX_SECONDS) {
        runTimer.active = true;
        runTimer.endMs = millis() + (unsigned long)seconds * 1000UL;
        Serial.printf("Run timer started: %.0f s at target %.1f C\n", seconds, control.targetTemp);
    } else {
        runTimer.active = false;
        Serial.println("Run timer cancelled");
    }
}

static uint32_t runTimerSecondsLeft() {
    if (!runTimer.active) return 0;
    long ms = (long)(runTimer.endMs - millis());   // safe when millis() wraps around
    return ms > 0 ? (uint32_t)((ms + 999) / 1000) : 0;
}

// Called every loop: ends the timer and writes the result back to Firebase.
void checkRunTimer() {
    unsigned long now = millis();

    if (runTimer.active && (long)(now - runTimer.endMs) >= 0) {
        runTimer.active = false;
        control.heaterEnabled = false;
        #if RUN_TIMER_STOPS_FAN
            control.fanOn = false;
        #endif
        runTimer.pendingWrite = true;
        Serial.println("Run timer finished -> heater OFF");
    }

    static unsigned long lastTry = 0;
    if (runTimer.pendingWrite && Firebase.ready() && now - lastTry >= 2000) {
        lastTry = now;
        FirebaseJson j;
        j.set("heaterEnabled", false);
        #if RUN_TIMER_STOPS_FAN
            j.set("fanOn", false);
        #endif
        if (Firebase.RTDB.updateNode(&fbdo, "/device/control", &j)) {
            runTimer.pendingWrite = false;
        }
    }
}

// ==================== Firebase Helpers ====================
void pushStatus() {
    if (!Firebase.ready()) return;

    FirebaseJson json;
    // Temperature key is omitted when there is no valid reading (app shows "--"),
    // never a fake 0.
    if (!isnan(status.currentTemp)) {
        json.set("currentTemp", status.currentTemp);
    }
    json.set("heaterState", status.heaterState);
    json.set("fanState", status.fanState);
    json.set("fanSpeed", status.fanSpeed);
    json.set("timerLeft", (int)runTimerSecondsLeft());
    json.set("wifiRssi", status.wifiRssi);
    json.set("lastSeen", millis()); // Will be overwritten by server timestamp
    json.set("error", status.error);

    // Use server timestamp for lastSeen
    FirebaseJson timestampJson;
    timestampJson.set(".sv", "timestamp");

    if (Firebase.RTDB.setJSON(&fbdo, "/device/status", &json)) {
        // Update lastSeen with server timestamp
        Firebase.RTDB.setJSON(&fbdo, "/device/status/lastSeen", &timestampJson);
    } else {
        Serial.printf("Status push failed: %s\n", fbdo.errorReason().c_str());
    }
}

void pollControl() {
    if (!Firebase.ready()) return;

    if (Firebase.RTDB.getJSON(&fbdo, "/device/control")) {
        FirebaseJson &json = fbdo.jsonObject();
        FirebaseJsonData data;

        json.get(data, "targetTemp");
        if (data.success) control.targetTemp = data.to<float>();

        json.get(data, "heaterEnabled");
        if (data.success && !runTimer.pendingWrite) control.heaterEnabled = data.to<bool>();

        json.get(data, "fanOn");
        if (data.success && !runTimer.pendingWrite) control.fanOn = data.to<bool>();

        json.get(data, "fanSpeed");
        if (data.success) control.fanSpeed = data.to<int>();

        double timerSeconds = 0, timerId = 0;
        json.get(data, "timer/seconds");
        if (data.success) timerSeconds = data.to<double>();
        json.get(data, "timer/id");
        if (data.success) timerId = data.to<double>();
        handleRunTimerCommand(timerSeconds, timerId);

        control.valid = true;
        control.lastReceived = millis();
    }
}

void streamCallback(FirebaseStream stream) {
    if (stream.dataPath() == "/" && stream.dataType() == "json") {
        // Initial snapshot / whole-node update
        FirebaseJson *j = stream.jsonObjectPtr();
        FirebaseJsonData d;
        if (j) {
            if (j->get(d, "targetTemp") && d.success)    control.targetTemp = d.to<float>();
            if (j->get(d, "heaterEnabled") && d.success && !runTimer.pendingWrite) control.heaterEnabled = d.to<bool>();
            if (j->get(d, "fanOn") && d.success && !runTimer.pendingWrite) control.fanOn = d.to<bool>();
            if (j->get(d, "fanSpeed") && d.success)      control.fanSpeed = d.to<int>();
            control.lastReceived = millis();
        }
    } else if (stream.dataPath() == "/targetTemp") {
        control.targetTemp = stream.to<float>();
        control.lastReceived = millis();
    } else if (stream.dataPath() == "/heaterEnabled") {
        if (!runTimer.pendingWrite) control.heaterEnabled = stream.to<bool>();
        control.lastReceived = millis();
    } else if (stream.dataPath() == "/fanOn") {
        if (!runTimer.pendingWrite) control.fanOn = stream.to<bool>();
        control.lastReceived = millis();
    } else if (stream.dataPath() == "/fanSpeed") {
        control.fanSpeed = stream.to<int>();
        control.lastReceived = millis();
    }
    control.valid = true;
}

void streamTimeoutCallback(bool timeout) {
    if (timeout) {
        Serial.println("Firebase stream timeout, will resume...");
    }
}

// ==================== Heater Control Logic ====================
void updateHeater() {
    // Safety: Sensor failure
    if (isnan(status.currentTemp)) {
        if (heaterOutputState) setHeaterSSR(false);
        status.error = "SENSOR_FAIL";   // always reported so the app shows it
        return;
    }

    // Safety: Over-temperature cutoff
    if (status.currentTemp >= MAX_TEMP_CUTOFF) {
        if (heaterOutputState) setHeaterSSR(false);
        status.error = "OVER_TEMP";
        return;
    }

    // Safety: WiFi/Firebase lost > 60s
    if (millis() - control.lastReceived > WIFI_TIMEOUT_MS) {
        if (heaterOutputState) {
            setHeaterSSR(false);
            // Keep fan running at last setting
        }
        return;
    }

    // Clear error if conditions resolved
    if (status.error == "SENSOR_FAIL" || status.error == "OVER_TEMP") {
        status.error = "";
    }

    // Heater disabled by user
    if (!control.heaterEnabled) {
        if (heaterOutputState && millis() - lastHeaterSwitch >= MIN_HEATER_SWITCH_MS) {
            setHeaterSSR(false);
            lastHeaterSwitch = millis();
        }
        return;
    }

    // Bang-bang control with hysteresis
    float temp = status.currentTemp;
    float target = control.targetTemp;
    float hyst = HYSTERESIS_DEG_C;

    bool shouldHeat = (temp < target - hyst);
    bool shouldStop = (temp >= target);

    unsigned long now = millis();
    if (shouldHeat && !heaterOutputState && now - lastHeaterSwitch >= MIN_HEATER_SWITCH_MS) {
        setHeaterSSR(true);
        lastHeaterSwitch = now;
    } else if (shouldStop && heaterOutputState && now - lastHeaterSwitch >= MIN_HEATER_SWITCH_MS) {
        setHeaterSSR(false);
        lastHeaterSwitch = now;
    }
}

// ==================== Fan Control Logic ====================
// Speed the fan should run at right now (percent of AC power)
static int desiredFanPercent() {
    if (!control.fanOn) return 0;

    int percent = control.fanSpeed;

    #if FAN_SLOW_WHEN_HEATER_IDLE
        // Heater is wanted (enabled, sensor OK, no error) but currently idle because
        // the temperature is inside the hysteresis band: slow the fan to hold the heat.
        bool heaterIdle = control.heaterEnabled
                          && !heaterOutputState
                          && !isnan(status.currentTemp)
                          && status.error.length() == 0
                          && status.currentTemp >= control.targetTemp - HYSTERESIS_DEG_C;
        if (heaterIdle) {
            percent = percent * FAN_IDLE_PERCENT_OF_SET / 100;
            if (percent < FAN_MIN_PERCENT) percent = FAN_MIN_PERCENT;
        }
    #endif

    return constrain(percent, 0, 100);
}

void updateFan() {
    static int rampPercent = 0;
    static unsigned long lastRamp = 0;

    int desired = desiredFanPercent();

    status.fanState = control.fanOn;
    status.fanSpeed = desired;   // what the app shows as "Device reports"

    if (!control.fanOn) {
        rampPercent = 0;
        fanPowerPercent = 0;
        digitalWrite(TRIAC_PIN_NUM, TRIAC_INACTIVE_LEVEL);
        return;
    }

    // Change the speed gradually so the motor does not jerk
    unsigned long now = millis();
    if (now - lastRamp >= FAN_RAMP_INTERVAL_MS) {
        lastRamp = now;
        if (rampPercent < desired) {
            rampPercent += FAN_RAMP_STEP_PERCENT;
            if (rampPercent > desired) rampPercent = desired;
        } else if (rampPercent > desired) {
            rampPercent -= FAN_RAMP_STEP_PERCENT;
            if (rampPercent < desired) rampPercent = desired;
        }
    }
    fanPowerPercent = (uint8_t)rampPercent;
}

// ==================== Setup ====================
void setup() {
    Serial.begin(115200);
    delay(1000);
    Serial.println("\n=== Heater + AC Fan Controller Starting ===");

    // Temperature sensor (same init as the bench sketch)
    #ifdef USE_MAX31865
        thermo.begin(MAX31865_WIRES);
    #endif

    // Pin modes
    pinMode(SSR_PIN_NUM, OUTPUT);
    pinMode(TRIAC_PIN_NUM, OUTPUT);
    pinMode(ZEROCROSS_PIN_NUM, INPUT);
    digitalWrite(SSR_PIN_NUM, LOW);
    digitalWrite(TRIAC_PIN_NUM, TRIAC_INACTIVE_LEVEL);

    // Dimmer: firing table, timer, then zero-cross interrupt
    buildFireTable();
    setupTriacTimer();
    attachInterrupt(digitalPinToInterrupt(ZEROCROSS_PIN_NUM), onZeroCross, ZC_EDGE);

    // WiFi
    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    Serial.print("Connecting to WiFi");
    while (WiFi.status() != WL_CONNECTED) {
        delay(500);
        Serial.print(".");
    }
    Serial.printf("\nWiFi connected. IP: %s, RSSI: %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());

    // Firebase
    fbConfig.database_url = FIREBASE_HOST;
    fbConfig.signer.tokens.legacy_token = FIREBASE_AUTH;

    // Optional: use API key + auth
    // fbConfig.api_key = FIREBASE_API_KEY;
    // auth.user.email = FIREBASE_USER_EMAIL;
    // auth.user.password = FIREBASE_USER_PASSWORD;

    Firebase.begin(&fbConfig, &auth);
    Firebase.reconnectWiFi(true);

    // SSL buffers (helps with "Failed to initialize the SSL layer" errors)
    fbdo.setBSSLBufferSize(4096, 1024);
    fbdo.setResponseSize(4096);
    fbdoStream.setBSSLBufferSize(4096, 1024);
    fbdoStream.setResponseSize(2048);

    // Start stream for real-time control updates (own FirebaseData object)
    if (!Firebase.RTDB.beginStream(&fbdoStream, "/device/control")) {
        Serial.printf("Stream begin failed: %s\n", fbdoStream.errorReason().c_str());
    } else {
        Firebase.RTDB.setStreamCallback(&fbdoStream, streamCallback, streamTimeoutCallback);
        Serial.println("Firebase stream started");
    }

    // Initial control poll
    pollControl();

    // The first read only records the timer id, so an old command in the database is not replayed
    runTimer.initialized = true;

    // Heater stays OFF at boot until valid control state
    setHeaterSSR(false);
    lastHeaterSwitch = millis();

    Serial.println("=== System Ready ===");
}

// ==================== Main Loop ====================
static unsigned long lastStatusPush = 0;
static unsigned long lastControlPoll = 0;
static unsigned long lastOnlinePing = 0;

void loop() {
    unsigned long now = millis();

    // Read temperature sensor
    static unsigned long lastTempRead = 0;
    static int tempFailCount = 0;
    if (now - lastTempRead >= TEMP_READ_INTERVAL_MS) {
        lastTempRead = now;
        float temp = readTemperature();
        if (!isnan(temp)) {
            status.currentTemp = temp;
            tempFailCount = 0;
        } else if (++tempFailCount >= TEMP_FAIL_LIMIT) {
            status.currentTemp = NAN;   // heater is switched off in updateHeater()
            tempFailCount = TEMP_FAIL_LIMIT;
        }
    }
    status.wifiRssi = WiFi.RSSI();

    // Poll Firebase control (fallback if stream misses)
    if (now - lastControlPoll >= CONTROL_POLL_INTERVAL_MS) {
        pollControl();
        lastControlPoll = now;
    }

    // Run timer (ends the heating session after the set time)
    checkRunTimer();

    // Update heater logic
    updateHeater();

    // Update fan logic
    updateFan();

    // Push status to Firebase
    if (now - lastStatusPush >= STATUS_PUSH_INTERVAL_MS) {
        pushStatus();
        lastStatusPush = now;
    }

    // Update lastSeen (online ping)
    if (now - lastOnlinePing >= ONLINE_PING_INTERVAL_MS) {
        if (Firebase.ready()) {
            FirebaseJson ts;
            ts.set(".sv", "timestamp");
            Firebase.RTDB.setJSON(&fbdo, "/device/status/lastSeen", &ts);
        }
        lastOnlinePing = now;
    }

    // Serial status line (also shows if the zero-cross signal is present)
    static unsigned long lastLog = 0;
    if (now - lastLog >= 2000) {
        lastLog = now;
        bool zcOk = ((uint32_t)esp_timer_get_time() - lastZcUs) < 100000;
        Serial.printf("Temp: %.2f C | Heater: %s | Fan: %s %d%% | ZC: %s\n",
                      status.currentTemp, status.heaterState ? "ON" : "OFF",
                      status.fanState ? "ON" : "OFF", (int)fanPowerPercent,
                      zcOk ? "OK" : "NO SIGNAL");
    }

    // Small delay to prevent watchdog issues
    delay(10);
}
