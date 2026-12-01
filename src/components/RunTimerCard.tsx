import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, StyleSheet, Alert, Vibration, Platform } from 'react-native';
import { firebaseService } from '@/services/firebase';

const COLORS = {
  surface: '#161B22',
  background: '#0D1117',
  text: '#E6EDF3',
  textSecondary: '#8B949E',
  textMuted: '#6E7681',
  border: '#30363D',
  accent: '#F78166',
  error: '#F85149',
};

const PRESETS = [
  { label: '30 min', minutes: 30 },
  { label: '1 hr', minutes: 60 },
  { label: '2 hr', minutes: 120 },
  { label: '4 hr', minutes: 240 },
  { label: '8 hr', minutes: 480 },
];
const MAX_MINUTES = 1440; // 24 h, same limit as the device and the database rules

function pad(n: number) {
  return n.toString().padStart(2, '0');
}

function formatTime(total: number) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function formatMinutes(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

type Props = {
  targetTemp: number; // current target temperature (°C)
  left?: number; // seconds left, reported by the device
  leftAt: number; // when `left` was received (ms since epoch)
  isOnline: boolean;
};

export default function RunTimerCard({ targetTemp, left, leftAt, isOnline }: Props) {
  const [minutes, setMinutes] = useState<number | null>(null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  // The device confirms a new timer within a few seconds; until then show our own countdown
  const [local, setLocal] = useState<{ startedAt: number; endsAt: number } | null>(null);
  const [cancelledAt, setCancelledAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Tick every second (the time is kept in state, never read while rendering)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Seconds left according to the device, counted down between its reports
  const reported = left ?? 0;
  const statusRemaining = reported > 0 ? Math.max(0, reported - Math.floor((now - leftAt) / 1000)) : 0;
  const cancelledRecently = cancelledAt !== null && now - cancelledAt < 8000;

  let remaining = 0;
  if (statusRemaining > 0 && !cancelledRecently) {
    remaining = statusRemaining;
  } else if (local && now - local.startedAt < 12000) {
    remaining = Math.max(0, Math.ceil((local.endsAt - now) / 1000));
  }
  const active = remaining > 0;

  const pickPreset = (m: number) => {
    setMinutes(m);
    setCustom('');
  };

  const onCustomChange = (text: string) => {
    const clean = text.replace(/[^0-9]/g, '').slice(0, 4);
    setCustom(clean);
    const n = parseInt(clean, 10);
    setMinutes(!isNaN(n) && n >= 1 && n <= MAX_MINUTES ? n : null);
  };

  const start = async () => {
    if (!minutes || !isOnline) return;
    setBusy(true);
    try {
      await firebaseService.startRunTimer(targetTemp, minutes * 60);
      const t = Date.now();
      setCancelledAt(null);
      setLocal({ startedAt: t, endsAt: t + minutes * 60000 });
      Vibration.vibrate(Platform.OS === 'ios' ? 10 : 15);
    } catch {
      Alert.alert('Error', 'Failed to start the timer. Check connection.');
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!isOnline) return;
    setBusy(true);
    try {
      await firebaseService.cancelRunTimer();
      setCancelledAt(Date.now());
      setLocal(null);
      Vibration.vibrate(Platform.OS === 'ios' ? 10 : 15);
    } catch {
      Alert.alert('Error', 'Failed to stop the timer. Check connection.');
    } finally {
      setBusy(false);
    }
  };

  const canStart = isOnline && !busy && minutes !== null;

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title}>⏱ Run timer</Text>
        <Text style={styles.subtitle}>Hold the target temperature for a set time, then switch the heater and fan off</Text>
      </View>

      {active ? (
        <View>
          <Text style={styles.countLabel}>Holding {targetTemp}°C. Heater and fan switch off in</Text>
          <Text style={styles.countdown}>{formatTime(remaining)}</Text>
          <TouchableOpacity
            style={[styles.stopButton, (!isOnline || busy) && styles.disabled]}
            onPress={stop}
            disabled={!isOnline || busy}
            activeOpacity={0.7}
          >
            <Text style={styles.stopText}>Stop timer</Text>
          </TouchableOpacity>
          <Text style={styles.note}>Stopping the timer keeps the heater running at {targetTemp}°C.</Text>
        </View>
      ) : (
        <View>
          <View style={styles.chips}>
            {PRESETS.map((p) => {
              const selected = minutes === p.minutes && custom === '';
              return (
                <TouchableOpacity
                  key={p.minutes}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => pickPreset(p.minutes)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{p.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.customRow}>
            <Text style={styles.customLabel}>Custom (minutes)</Text>
            <TextInput
              style={styles.input}
              value={custom}
              onChangeText={onCustomChange}
              keyboardType="number-pad"
              placeholder={`1–${MAX_MINUTES}`}
              placeholderTextColor={COLORS.textMuted}
              maxLength={4}
            />
          </View>

          <TouchableOpacity
            style={[styles.startButton, !canStart && styles.disabled]}
            onPress={start}
            disabled={!canStart}
            activeOpacity={0.8}
          >
            <Text style={styles.startText}>
              {minutes ? `Start: hold ${targetTemp}°C for ${formatMinutes(minutes)}` : 'Choose a time'}
            </Text>
          </TouchableOpacity>
          <Text style={styles.note}>
            {isOnline
              ? 'Turns the heater on and runs on the device, so it keeps working when the app is closed.'
              : 'Device offline. The timer needs the device.'}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
  },
  header: { marginBottom: 16 },
  title: { fontSize: 16, fontWeight: '600', color: COLORS.text, letterSpacing: -0.3 },
  subtitle: { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipSelected: { borderColor: COLORS.accent, backgroundColor: COLORS.background },
  chipText: { fontSize: 13, color: COLORS.textSecondary, fontWeight: '500' },
  chipTextSelected: { color: COLORS.accent },
  customRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  customLabel: { fontSize: 13, color: COLORS.textSecondary },
  input: {
    width: 110,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.background,
    color: COLORS.text,
    fontSize: 16,
    textAlign: 'center',
  },
  startButton: { paddingVertical: 14, borderRadius: 12, alignItems: 'center', backgroundColor: COLORS.accent },
  startText: { fontSize: 14, fontWeight: '700', color: '#0D1117' },
  countLabel: { fontSize: 13, color: COLORS.textSecondary, textAlign: 'center' },
  countdown: {
    fontSize: 44,
    fontWeight: '200',
    textAlign: 'center',
    marginVertical: 12,
    letterSpacing: 1,
    color: COLORS.accent,
  },
  stopButton: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.error,
  },
  stopText: { fontSize: 14, fontWeight: '600', color: COLORS.error },
  note: { fontSize: 12, color: COLORS.textMuted, textAlign: 'center', marginTop: 10 },
  disabled: { opacity: 0.4 },
});
