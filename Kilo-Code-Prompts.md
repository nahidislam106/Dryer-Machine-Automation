# Kilo Code prompt: Run timer (hold the target temperature for a set time)

The firmware (`main.ino`) and the Firebase rules (`database.rules.json`) are already finished and tested.
Use this prompt only if you want Kilo Code to add the **app side** to your own repo instead of copying my files.

## Design

One timer, tied to the target temperature (no separate heater/fan timers):

- The app writes ONE update to `/device/control`: `{ targetTemp, heaterEnabled: true, timer: { seconds, id } }`. `id` = `Date.now()` (unique, so the device knows it is a new command). `timer.seconds = 0` with a new `id` cancels the timer.
- The ESP32 counts the time (works with the app closed). At the end it switches the heater and fan OFF and writes that to `/device/control`.
- The ESP32 reports `timerLeft` (seconds) in `/device/status`.

## Before you start (you)

1. If you already ran the earlier Kilo prompts (Timers tab, heater/fan timers), undo them: `git revert` those commits, or delete `src/app/(tabs)/`, `src/components/TimerCard.tsx`, `src/services/timers.ts` and move `index.tsx` back to `src/app/index.tsx`.
2. Replace the firmware with `main.ino` (keep your WiFi/Firebase values in the 4 `#define` lines).
3. Publish `database.rules.json` in Firebase Console -> Realtime Database -> Rules.

## PROMPT (app side)

````
You are working in an Expo SDK 58 / React Native 0.88 / expo-router project (TypeScript strict). Read AGENTS.md first; check the Expo SDK 58 docs before using any Expo API. Make small, targeted edits. Keep the dark visual style. Do not add npm packages. Do not touch firmware/ or database.rules.json.

FEATURE: a "Run timer" that holds the target temperature for a set time, then the device switches the heater and fan off. It lives in the main screen directly BELOW the "Target Temperature" card. There are NO separate heater/fan timers.

CONTEXT
- src/app/index.tsx is the main screen. src/services/firebase.ts is the Firebase service (it uses update() on ref(database, '/device/control')).
- The ESP32 reports DeviceStatus.timerLeft (seconds left, number, 0 or missing = no timer), updated about every 3 seconds.
- Command: update(ref(database, '/device/control'), { targetTemp, heaterEnabled: true, timer: { seconds, id: Date.now() } }). Cancel: update(..., { timer: { seconds: 0, id: Date.now() } }).

TASKS
1. src/services/firebase.ts: add `timerLeft?: number` to DeviceStatus. Add two methods to firebaseService:
   - async startRunTimer(targetTemp: number, seconds: number): one update() call with { targetTemp, heaterEnabled: true, timer: { seconds: Math.round(seconds), id: Date.now() } }.
   - async cancelRunTimer(): update() with { timer: { seconds: 0, id: Date.now() } }.
2. Create src/components/RunTimerCard.tsx (default export). Props: targetTemp: number; left?: number; leftAt: number (ms epoch when `left` was received); isOnline: boolean.
   Idle UI: title "⏱ Run timer", subtitle "Hold the target temperature for a set time, then switch the heater and fan off"; preset chips 30 min, 1 hr, 2 hr, 4 hr, 8 hr; a "Custom (minutes)" numeric TextInput (digits only, 1..1440); a Start button labelled "Start: hold {targetTemp}°C for {duration}" (or "Choose a time"), disabled when no valid time or offline; a note "Turns the heater on and runs on the device, so it keeps working when the app is closed." (offline: "Device offline. The timer needs the device.").
   Running UI: text "Holding {targetTemp}°C. Heater and fan switch off in", a large HH:MM:SS countdown, a red-outline "Stop timer" button (calls cancelRunTimer), note "Stopping the timer keeps the heater running at {targetTemp}°C."
   Countdown: statusRemaining = left > 0 ? max(0, left - floor((now - leftAt)/1000)) : 0. After pressing Start show a local optimistic countdown for up to 12 s until the device reports left > 0. After pressing Stop ignore left > 0 for 8 s. A timer is active when remaining > 0.
   LINT RULES (React Compiler + eslint-config-expo): never call Date.now() while rendering; keep `now` in state: const [now, setNow] = useState(() => Date.now()) and update it with setInterval inside useEffect (clean up). Do not read or write ref.current during render.
3. src/app/index.tsx:
   - import RunTimerCard from '@/components/RunTimerCard'.
   - add state: const [statusAt, setStatusAt] = useState(0); and call setStatusAt(Date.now()) inside the firebaseService.onStatusChange callback (next to setStatus).
   - render <RunTimerCard targetTemp={targetTemp} left={status?.timerLeft} leftAt={statusAt} isOnline={isOnline} /> directly after the "Target Temperature Control" card and before the "Heater Control" card.
   - in toggleHeater: when switching the heater OFF and (status?.timerLeft ?? 0) > 0, first await firebaseService.cancelRunTimer(), then setHeaterEnabled(false).
   - make sure the screen follows /device/control (firebaseService.onControlChange sets heaterEnabled, fanOn, fanSpeed and targetTemp state). If that function does not exist, add it (onValue on ref(database, '/device/control'), callback gets snapshot.val(), returns the unsubscribe function) and use it in the same useEffect as the status subscription.
4. Run and fix until clean: npx tsc --noEmit (no output), npx expo lint (0 errors), npx expo export --platform android --output-dir /tmp/export-check (must print "Exported"; the project needs a .env: if missing, temporarily copy .env.example to .env and delete it afterwards; never commit .env). Delete /tmp/export-check.
5. README.md: in Features describe the Run timer (hold the target temperature for 1 minute to 24 hours, then heater and fan switch off, runs on the ESP32); in "Using the app" add a "Run timer" row; remove any text about heater/fan timers running inside the app.

DONE WHEN: the Run timer card appears below Target Temperature, the three checks pass, and no other screen or file changed. Show the list of changed files.
````

## Test checklist (you)

- [ ] Rules published, `main.ino` flashed (Serial shows `Run timer started: 7200 s at target 25.0 C`).
- [ ] Set target 25, choose 2 min, press Start: heater switch turns on, countdown runs.
- [ ] Close the app completely, wait: after 2 minutes heater switch is OFF (and fan OFF).
- [ ] Stop timer: heater keeps running at the target.
- [ ] Turning the heater off by hand during the timer ends the timer.
- [ ] Temperature control still holds the target (heater cycles with the hysteresis), fan slows down while the heater is idle.
