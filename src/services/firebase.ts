import { initializeApp } from 'firebase/app';
import { getDatabase, ref, onValue, update } from 'firebase/database';

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  databaseURL: process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);
const database = getDatabase(app);

export interface DeviceStatus {
  currentTemp: number;
  heaterState: boolean;
  fanState: boolean;
  fanSpeed: number;
  wifiRssi: number;
  lastSeen: number;
  error: string;
  timerLeft?: number; // seconds left on the run timer (0 or missing = no timer)
}

export interface DeviceControl {
  targetTemp: number;
  heaterEnabled: boolean;
  fanOn: boolean;
  fanSpeed: number;
}

type ControlCallback = (control: Partial<DeviceControl> | null) => void;
type StatusCallback = (status: DeviceStatus | null) => void;
type OnlineCallback = (isOnline: boolean) => void;

let statusUnsubscribe: (() => void) | null = null;
let onlineCheckInterval: ReturnType<typeof setInterval> | null = null;
let currentStatus: DeviceStatus | null = null;
let statusCallbacks: StatusCallback[] = [];
let onlineCallbacks: OnlineCallback[] = [];

function notifyStatusCallbacks() {
  statusCallbacks.forEach((cb) => cb(currentStatus));
}

function notifyOnlineCallbacks(isOnline: boolean) {
  onlineCallbacks.forEach((cb) => cb(isOnline));
}

function checkOnlineStatus() {
  if (!currentStatus) {
    notifyOnlineCallbacks(false);
    return;
  }
  const now = Date.now();
  const isOnline = now - currentStatus.lastSeen <= 15000;
  notifyOnlineCallbacks(isOnline);
}

export const firebaseService = {
  startListening() {
    if (statusUnsubscribe) return;

    const statusRef = ref(database, '/device/status');
    statusUnsubscribe = onValue(statusRef, (snapshot) => {
      const val = snapshot.val();
      currentStatus = val as DeviceStatus | null;
      notifyStatusCallbacks();
      checkOnlineStatus();
    });

    onlineCheckInterval = setInterval(checkOnlineStatus, 5000);
    checkOnlineStatus();
  },

  stopListening() {
    if (statusUnsubscribe) {
      statusUnsubscribe();
      statusUnsubscribe = null;
    }
    if (onlineCheckInterval) {
      clearInterval(onlineCheckInterval);
      onlineCheckInterval = null;
    }
    currentStatus = null;
    notifyStatusCallbacks();
    notifyOnlineCallbacks(false);
  },

  onStatusChange(callback: StatusCallback) {
    statusCallbacks.push(callback);
    if (currentStatus !== null) {
      callback(currentStatus);
    }
    return () => {
      statusCallbacks = statusCallbacks.filter((cb) => cb !== callback);
    };
  },

  onOnlineChange(callback: OnlineCallback) {
    onlineCallbacks.push(callback);
    checkOnlineStatus();
    return () => {
      onlineCallbacks = onlineCallbacks.filter((cb) => cb !== callback);
    };
  },

  getCurrentStatus(): DeviceStatus | null {
    return currentStatus;
  },

  isOnline(): boolean {
    if (!currentStatus) return false;
    return Date.now() - currentStatus.lastSeen <= 15000;
  },

  // Follow /device/control so the switches, fan speed and target temperature always
  // show the real values (also when they are changed by a timer or another phone).
  onControlChange(callback: ControlCallback) {
    const controlRef = ref(database, '/device/control');
    return onValue(controlRef, (snapshot) => callback(snapshot.val()));
  },

  async setTargetTemp(temp: number) {
    const controlRef = ref(database, '/device/control');
    await update(controlRef, { targetTemp: temp });
  },

  // Run timer: hold the target temperature for `seconds`, then the device switches
  // the heater (and fan) off by itself. It runs on the ESP32, so it keeps working
  // when the app is closed. Turns the heater on and starts the timer in ONE write.
  async startRunTimer(targetTemp: number, seconds: number) {
    const controlRef = ref(database, '/device/control');
    await update(controlRef, {
      targetTemp,
      heaterEnabled: true,
      timer: { seconds: Math.round(seconds), id: Date.now() }, // unique id = new command
    });
  },

  // Cancel the timer only (the heater keeps running at the target temperature).
  async cancelRunTimer() {
    const controlRef = ref(database, '/device/control');
    await update(controlRef, { timer: { seconds: 0, id: Date.now() } });
  },

  async setHeaterEnabled(enabled: boolean) {
    const controlRef = ref(database, '/device/control');
    await update(controlRef, { heaterEnabled: enabled });
  },

  async setFanOn(on: boolean) {
    const controlRef = ref(database, '/device/control');
    await update(controlRef, { fanOn: on });
  },

  async setFanSpeed(speed: number) {
    const controlRef = ref(database, '/device/control');
    await update(controlRef, { fanSpeed: speed });
  },
};

export { database };