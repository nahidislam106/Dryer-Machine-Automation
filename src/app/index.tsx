import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity, Alert, ActivityIndicator, ScrollView, SafeAreaView, StatusBar, RefreshControl, Platform, Vibration, TextInput, useWindowDimensions } from 'react-native';
import { firebaseService, DeviceStatus } from '@/services/firebase';
import RunTimerCard from '@/components/RunTimerCard';

const FAN_SPEEDS = [10, 25, 50, 75, 100] as const;
const MIN_TEMP = 20;
const MAX_TEMP = 80;
const TEMP_STEP = 1;

const COLORS = {
  background: '#0D1117',
  surface: '#161B22',
  surfaceElevated: '#1C2128',
  primary: '#58A6FF',
  accent: '#F78166',
  success: '#3FB950',
  warning: '#D29922',
  error: '#F85149',
  text: '#E6EDF3',
  textSecondary: '#8B949E',
  textMuted: '#6E7681',
  border: '#30363D',
  borderFocus: '#58A6FF',
};

export default function Index() {
  const { width } = useWindowDimensions();
  const isSmallScreen = width < 360;
  const scale = Math.min(width / 375, 1.15);

  const spacing = (base: number) => Math.round(base * scale);
  const fontSize = (base: number) => Math.round(base * scale);

  const [status, setStatus] = useState<DeviceStatus | null>(null);
  const [isOnline, setIsOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [targetTemp, setTargetTemp] = useState(25);
  const [heaterEnabled, setHeaterEnabled] = useState(false);
  const [fanOn, setFanOn] = useState(false);
  const [fanSpeed, setFanSpeed] = useState(50);
  const [saving, setSaving] = useState<string | null>(null);
  const [tempInput, setTempInput] = useState('25');
  const lastTargetTempRef = useRef(targetTemp);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [statusAt, setStatusAt] = useState(0); // when the last status arrived (for the run timer countdown)

  // ticks every second so "Updated … s ago" stays current
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const styles = useMemo(() => createStyles(scale, spacing, fontSize, width), [scale, spacing, fontSize, width]);

  useEffect(() => {
    firebaseService.startListening();

    const unsubscribeStatus = firebaseService.onStatusChange((newStatus) => {
      setStatus(newStatus);
      setStatusAt(Date.now());
      setLoading(false);
      setRefreshing(false);
    });

    // Real control values from the database (heater, fan, speed, target temperature)
    const unsubscribeControl = firebaseService.onControlChange((c) => {
      if (!c) return;
      if (typeof c.heaterEnabled === 'boolean') setHeaterEnabled(c.heaterEnabled);
      if (typeof c.fanOn === 'boolean') setFanOn(c.fanOn);
      if (typeof c.fanSpeed === 'number') setFanSpeed(c.fanSpeed);
      if (typeof c.targetTemp === 'number') {
        const t = Math.round(c.targetTemp);
        setTargetTemp(t);
        setTempInput(t.toString());
        lastTargetTempRef.current = t;
      }
    });

    const unsubscribeOnline = firebaseService.onOnlineChange(setIsOnline);

    return () => {
      unsubscribeStatus();
      unsubscribeControl();
      unsubscribeOnline();
      firebaseService.stopListening();
    };
  }, []);

  const handleSave = useCallback(async (fn: () => Promise<void>, key: string) => {
    if (!isOnline) return;
    setSaving(key);
    try {
      await fn();
      Vibration.vibrate(Platform.OS === 'ios' ? 10 : 15);
    } catch (e) {
      Alert.alert('Error', 'Failed to save. Check connection.');
      Vibration.vibrate(Platform.OS === 'ios' ? [0, 50, 0, 50] : 100);
    } finally {
      setSaving(null);
    }
  }, [isOnline]);

  const adjustTargetTemp = (delta: number) => {
    const newTemp = Math.max(MIN_TEMP, Math.min(MAX_TEMP, targetTemp + delta));
    setTargetTemp(newTemp);
    setTempInput(newTemp.toString());
    lastTargetTempRef.current = newTemp;
    handleSave(() => firebaseService.setTargetTemp(newTemp), 'targetTemp');
  };

  const handleTempInputChange = (text: string) => {
    const num = parseInt(text, 10);
    if (!isNaN(num) && num >= MIN_TEMP && num <= MAX_TEMP) {
      setTempInput(text);
      setTargetTemp(num);
      lastTargetTempRef.current = num;
      handleSave(() => firebaseService.setTargetTemp(num), 'targetTemp');
    } else if (text === '' || text === '-') {
      setTempInput(text);
    }
  };

  const handleTempInputBlur = () => {
    if (tempInput === '' || tempInput === '-') {
      setTempInput(targetTemp.toString());
    }
  };

  const toggleHeater = () => {
    const newValue = !heaterEnabled;
    setHeaterEnabled(newValue);
    handleSave(async () => {
      // switching the heater off by hand also ends a running run timer
      if (!newValue && (status?.timerLeft ?? 0) > 0) await firebaseService.cancelRunTimer();
      await firebaseService.setHeaterEnabled(newValue);
    }, 'heaterEnabled');
  };

  const toggleFan = () => {
    const newValue = !fanOn;
    setFanOn(newValue);
    handleSave(() => firebaseService.setFanOn(newValue), 'fanOn');
  };

  const changeFanSpeed = (speed: number) => {
    setFanSpeed(speed);
    handleSave(() => firebaseService.setFanSpeed(speed), 'fanSpeed');
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await new Promise(resolve => setTimeout(resolve, 500));
    setRefreshing(false);
  }, []);

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loadingText}>Connecting to device…</Text>
        </View>
      </SafeAreaView>
    );
  }

  const isHeating = status?.heaterState ?? false;
  // No valid reading (sensor failure / missing) -> null, shown as "--"
  const currentTemp =
    typeof status?.currentTemp === 'number' && status.error !== 'SENSOR_FAIL' ? status.currentTemp : null;
  const error = status?.error ?? '';
  const tempDiff = currentTemp !== null ? Math.abs(currentTemp - targetTemp) : 0;

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: spacing(40) }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[COLORS.primary]}
            progressBackgroundColor={COLORS.surface}
          />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={[styles.appTitle, { fontSize: fontSize(isSmallScreen ? 22 : 26) }]}>Dryer Machine Controller</Text>
            <Text style={[styles.appSubtitle, { fontSize: fontSize(11) }]}>ESP32-S3 • AC Fan</Text>
          </View>
          <View style={[styles.statusBadge, isOnline ? styles.statusOnline : styles.statusOffline]}>
            <View style={[styles.statusDot, isOnline ? styles.dotOnline : styles.dotOffline, { width: spacing(8), height: spacing(8), borderRadius: spacing(4) }]} />
            <Text style={[styles.statusText, { fontSize: fontSize(12) }]}>{isOnline ? 'Online' : 'Offline'}</Text>
          </View>
        </View>

        {/* Error Banner */}
        {!!error && (
          <View style={styles.errorBanner}>
            <View style={styles.errorContent}>
              <Text style={styles.errorIcon}>⚠</Text>
              <Text style={[styles.errorMessage, { fontSize: fontSize(14) }]}>{error === 'OVER_TEMP' ? 'Over-temperature cutoff' : 'Temperature sensor not responding (check PT100 / MAX31865)'}</Text>
            </View>
          </View>
        )}

        {/* Main Temperature Display */}
        <View style={styles.mainTempCard}>
          <View style={styles.tempHeader}>
            <Text style={[styles.tempLabel, { fontSize: fontSize(11) }]}>Current Temperature</Text>
            <View style={[styles.heatingIndicator, isHeating && styles.heatingActive, { borderRadius: spacing(12), paddingHorizontal: spacing(10), paddingVertical: spacing(4) }]}>
              <View style={[styles.flameIcon, { width: spacing(20), height: spacing(20), borderRadius: spacing(10) }]}>
                <Text style={styles.flameText}>🔥</Text>
              </View>
              <Text style={[styles.heatingText, { fontSize: fontSize(11) }]}>{isHeating ? 'Heating' : 'Idle'}</Text>
            </View>
          </View>
          <View style={styles.tempDisplay}>
            <Text style={[styles.currentTempValue, { fontSize: fontSize(isSmallScreen ? 72 : 88), lineHeight: fontSize(isSmallScreen ? 80 : 96) }]}>{currentTemp !== null ? currentTemp.toFixed(1) : '--'}</Text>
            <Text style={[styles.tempUnit, { fontSize: fontSize(isSmallScreen ? 22 : 28), marginTop: spacing(isSmallScreen ? 12 : 16) }]}>°C</Text>
          </View>
          <View style={styles.tempTargetRow}>
            <Text style={[styles.targetLabel, { fontSize: fontSize(11) }]}>Target</Text>
            <View style={styles.targetValueContainer}>
              <Text style={[styles.targetTempValue, { fontSize: fontSize(24) }]}>{targetTemp}°C</Text>
              <View style={[styles.tempDiffBar, { width: spacing(80), height: spacing(6), borderRadius: spacing(3) }]}>
                <View
                  style={[
                    styles.tempDiffFill,
                    {
                      width: `${Math.min(100, (tempDiff / 60) * 100)}%`,
                      backgroundColor: tempDiff > 5 ? COLORS.warning : COLORS.success,
                    },
                  ]}
                />
              </View>
            </View>
          </View>
        </View>

        {/* Target Temperature Control */}
        <View style={styles.controlCard}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { fontSize: fontSize(16) }]}>Target Temperature</Text>
            <Text style={[styles.cardSubtitle, { fontSize: fontSize(11) }]}>Range: {MIN_TEMP}–{MAX_TEMP}°C</Text>
          </View>

          {/* Slider */}
          <View style={styles.sliderContainer}>
            <View style={styles.sliderTrack}>
              <View
                style={[
                  styles.sliderProgress,
                  { width: `${((targetTemp - MIN_TEMP) / (MAX_TEMP - MIN_TEMP)) * 100}%` },
                ]}
              />
              <View
                style={[
                  styles.sliderThumb,
                  { left: `${((targetTemp - MIN_TEMP) / (MAX_TEMP - MIN_TEMP)) * 100}%`, width: spacing(26), height: spacing(26), borderRadius: spacing(13), transform: [{ translateX: -spacing(13) }] },
                ]}
              >
                <Text style={[styles.sliderThumbText, { fontSize: fontSize(10) }]}>{targetTemp}</Text>
              </View>
            </View>
            <View style={styles.sliderLabels}>
              <Text style={[styles.sliderLabel, { fontSize: fontSize(10) }]}>{MIN_TEMP}°C</Text>
              <Text style={[styles.sliderLabel, { fontSize: fontSize(10) }]}>{MAX_TEMP}°C</Text>
            </View>
          </View>

          {/* Fine Control Row */}
          <View style={styles.fineControlRow}>
            <TouchableOpacity
              style={[
                styles.fineButton,
                targetTemp <= MIN_TEMP && styles.fineButtonDisabled,
                { width: spacing(48), height: spacing(48), borderRadius: spacing(24) },
              ]}
              onPress={() => adjustTargetTemp(-TEMP_STEP)}
              disabled={!isOnline || saving === 'targetTemp' || targetTemp <= MIN_TEMP}
              activeOpacity={0.8}
              accessibilityLabel="Decrease temperature"
            >
              <Text style={[styles.fineButtonText, { fontSize: fontSize(22) }]}>−</Text>
            </TouchableOpacity>

            <View style={styles.inputContainer}>
              <TextInput
                style={[styles.tempInput, { width: spacing(80), height: spacing(48), borderRadius: spacing(12), fontSize: fontSize(22), paddingHorizontal: spacing(8) }]}
                value={tempInput}
                onChangeText={handleTempInputChange}
                onBlur={handleTempInputBlur}
                keyboardType="numeric"
                maxLength={3}
                textAlign="center"
                editable={isOnline}
                placeholder={targetTemp.toString()}
              />
              <Text style={[styles.inputUnit, { fontSize: fontSize(18), marginBottom: spacing(4) }]}>°C</Text>
            </View>

            <TouchableOpacity
              style={[
                styles.fineButton,
                targetTemp >= MAX_TEMP && styles.fineButtonDisabled,
                { width: spacing(48), height: spacing(48), borderRadius: spacing(24) },
              ]}
              onPress={() => adjustTargetTemp(TEMP_STEP)}
              disabled={!isOnline || saving === 'targetTemp' || targetTemp >= MAX_TEMP}
              activeOpacity={0.8}
              accessibilityLabel="Increase temperature"
            >
              <Text style={[styles.fineButtonText, { fontSize: fontSize(22) }]}>+</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Run timer: hold the target temperature for a set time */}
        <RunTimerCard targetTemp={targetTemp} left={status?.timerLeft} leftAt={statusAt} isOnline={isOnline} />

        {/* Heater Control */}
        <View style={styles.controlCard}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { fontSize: fontSize(16) }]}>Heater</Text>
            <Text style={[styles.cardSubtitle, { fontSize: fontSize(11) }]}>Master switch with hysteresis control</Text>
          </View>

          <View style={styles.heaterRow}>
            <View style={styles.heaterInfo}>
              <Text style={[styles.heaterStatusLabel, { fontSize: fontSize(11) }]}>Status</Text>
              <View style={styles.heaterStatusRow}>
                <View style={[styles.statusPill, isHeating ? styles.statusPillActive : styles.statusPillInactive, { paddingHorizontal: spacing(14), paddingVertical: spacing(6), borderRadius: spacing(12) }]}>
                  <Text style={[styles.statusPillText, { fontSize: fontSize(12) }]}>{isHeating ? 'HEATING' : 'IDLE'}</Text>
                </View>
                <View style={[styles.pulseDot, isHeating && styles.pulseActive, { width: spacing(10), height: spacing(10), borderRadius: spacing(5) }]} />
              </View>
            </View>

            <Switch
              value={heaterEnabled}
              onValueChange={toggleHeater}
              disabled={!isOnline || saving === 'heaterEnabled'}
              trackColor={{ false: COLORS.border, true: COLORS.primary }}
              thumbColor={heaterEnabled ? COLORS.primary : COLORS.border}
            />
          </View>
        </View>

        {/* Fan Control */}
        <View style={styles.controlCard}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { fontSize: fontSize(16) }]}>AC Fan</Text>
            <Text style={[styles.cardSubtitle, { fontSize: fontSize(11) }]}>Phase-angle speed control</Text>
          </View>

          <View style={styles.fanPowerRow}>
            <View style={styles.fanPowerInfo}>
              <Text style={[styles.fanPowerLabel, { fontSize: fontSize(11) }]}>Power</Text>
              <Text style={[styles.fanPowerValue, { fontSize: fontSize(17) }]}>{fanOn ? 'ON' : 'OFF'}</Text>
            </View>
            <Switch
              value={fanOn}
              onValueChange={toggleFan}
              disabled={!isOnline || saving === 'fanOn'}
              trackColor={{ false: COLORS.border, true: COLORS.accent }}
              thumbColor={fanOn ? COLORS.accent : COLORS.border}
            />
          </View>

          {fanOn && (
            <View style={styles.fanSpeedSection}>
              <Text style={[styles.speedLabel, { fontSize: fontSize(11) }]}>Speed</Text>
              <View style={[styles.speedButtons, { gap: spacing(8) }]}>
                    <>
                      {FAN_SPEEDS.map((speed) => (
                        <TouchableOpacity
                          key={speed}
                          style={[
                            styles.speedButton,
                            fanSpeed === speed ? styles.speedButtonActive : styles.speedButtonInactive,
                            { minWidth: spacing(56), height: spacing(44), borderRadius: spacing(12) },
                          ]}
                          onPress={() => changeFanSpeed(speed)}
                          disabled={!isOnline || saving === 'fanSpeed'}
                          activeOpacity={0.9}
                          accessibilityLabel={`Set fan to ${speed} percent`}
                        >
                          <Text style={[
                            styles.speedButtonText,
                            fanSpeed === speed ? styles.speedButtonTextActive : styles.speedButtonTextInactive,
                            { fontSize: fontSize(13) },
                          ]}>
                            {speed}%
                          </Text>
                          <View style={[
                            styles.speedIndicator,
                            fanSpeed === speed && styles.speedIndicatorActive,
                            { width: spacing(6), height: spacing(6), borderRadius: spacing(3), bottom: spacing(4) },
                          ]} />
                        </TouchableOpacity>
                      ))}
                    </>
                  </View>

              {/* Visual Speed Bar */}
              <View style={styles.speedBarContainer}>
                <View style={[styles.speedBarTrack, { height: spacing(8), borderRadius: spacing(4) }]}>
                  <View
                    style={[
                      styles.speedBarFill,
                      { width: `${fanSpeed}%`, height: '100%', borderRadius: spacing(4) },
                    ]}
                  />
                </View>
                <View style={styles.speedBarLabels}>
                  <Text style={[styles.speedBarLabel, { fontSize: fontSize(10) }]}>Low</Text>
                  <Text style={[styles.speedBarLabel, { fontSize: fontSize(10) }]}>High</Text>
                </View>
              </View>

              {status && (
                <View style={styles.currentSpeedRow}>
                  <Text style={[styles.currentSpeedLabel, { fontSize: fontSize(12) }]}>Device reports</Text>
                  <Text style={[styles.currentSpeedValue, { fontSize: fontSize(17) }]}>{status.fanSpeed}%</Text>
                </View>
              )}

              {status && status.fanSpeed > 0 && status.fanSpeed < fanSpeed && (
                <Text style={[styles.ecoNote, { fontSize: fontSize(11) }]}>
                  Auto: the fan is slowed while the heater is idle, to hold the temperature
                </Text>
              )}
            </View>
          )}
        </View>

        {/* Device Info */}
        {status && (
          <View style={styles.controlCard}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { fontSize: fontSize(16) }]}>Device Info</Text>
            </View>
            <View style={[styles.infoGrid, { gap: spacing(12) }]}>
              <View style={[styles.infoCard, { minWidth: '30%', backgroundColor: COLORS.background, borderRadius: spacing(12), padding: spacing(16) }]}>
                <Text style={[styles.infoCardLabel, { fontSize: fontSize(10) }]}>WiFi Signal</Text>
                <View style={styles.infoCardValueRow}>
                  <Text style={[styles.infoCardValue, { fontSize: fontSize(15) }]}>{status.wifiRssi} dBm</Text>
                  <View style={styles.signalBars}>
                    <>
                      {[1, 2, 3, 4].map((bar) => (
                        <View
                          key={bar}
                          style={[
                            styles.signalBar,
                            status.wifiRssi > -55 - bar * 10 ? styles.signalBarActive : styles.signalBarInactive,
                            { width: spacing(3), borderRadius: spacing(1.5) },
                          ]}
                        />
                      ))}
                    </>
                  </View>
                </View>
              </View>
              <View style={[styles.infoCard, { minWidth: '30%', backgroundColor: COLORS.background, borderRadius: spacing(12), padding: spacing(16) }]}>
                <Text style={[styles.infoCardLabel, { fontSize: fontSize(10) }]}>Last Seen</Text>
                <Text style={[styles.infoCardValue, { fontSize: fontSize(15) }]}>
                  {new Date(status.lastSeen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </Text>
              </View>
              <View style={[styles.infoCard, { minWidth: '30%', backgroundColor: COLORS.background, borderRadius: spacing(12), padding: spacing(16) }]}>
                <Text style={[styles.infoCardLabel, { fontSize: fontSize(10) }]}>Updated</Text>
                <Text style={[styles.infoCardValue, { fontSize: fontSize(15) }]}>
                  {Math.max(0, Math.floor((nowMs - status.lastSeen) / 1000))}s ago
                </Text>
              </View>
            </View>
          </View>
        )}

        {!isOnline && (
          <View style={styles.offlineCard}>
            <Text style={styles.offlineIcon}>📡</Text>
            <Text style={[styles.offlineTitle, { fontSize: fontSize(16) }]}>Device Offline</Text>
            <Text style={[styles.offlineText, { fontSize: fontSize(13) }]}>Last seen over 15s ago. Controls disabled.</Text>
          </View>
        )}

        <View style={styles.bottomSpacer} />
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(scale: number, spacing: (base: number) => number, fontSize: (base: number) => number, width: number) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: COLORS.background,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: spacing(16),
      paddingTop: spacing(16),
    },
    loadingContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing(16),
    },
    loadingText: {
      fontSize: fontSize(16),
      color: COLORS.textSecondary,
    },

    // Header
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing(20),
      paddingHorizontal: spacing(4),
    },
    headerLeft: {
      flex: 1,
    },
    appTitle: {
      fontWeight: '700',
      color: COLORS.text,
      letterSpacing: -0.5,
    },
    appSubtitle: {
      color: COLORS.textMuted,
      marginTop: spacing(2),
      fontWeight: '400',
    },
    statusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing(8),
      paddingHorizontal: spacing(12),
      paddingVertical: spacing(6),
      borderRadius: spacing(20),
      borderWidth: 1,
    },
    statusOnline: {
      backgroundColor: 'rgba(63, 185, 80, 0.15)',
      borderColor: COLORS.success,
    },
    statusOffline: {
      backgroundColor: 'rgba(248, 81, 73, 0.15)',
      borderColor: COLORS.error,
    },
    statusDot: {
      borderRadius: spacing(4),
    },
    dotOnline: {
      backgroundColor: COLORS.success,
    },
    dotOffline: {
      backgroundColor: COLORS.error,
    },
    statusText: {
      fontWeight: '600',
      color: COLORS.text,
    },

    // Error Banner
    errorBanner: {
      backgroundColor: 'rgba(248, 81, 73, 0.15)',
      borderWidth: 1,
      borderColor: COLORS.error,
      borderRadius: spacing(12),
      padding: spacing(16),
      marginBottom: spacing(16),
    },
    errorContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing(12),
    },
    errorIcon: {
      fontSize: fontSize(20),
    },
    errorMessage: {
      flex: 1,
      fontWeight: '500',
      color: COLORS.error,
    },

    // Main Temp Card
    mainTempCard: {
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: spacing(20),
      padding: spacing(24),
      marginBottom: spacing(16),
    },
    tempHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing(8),
    },
    tempLabel: {
      fontWeight: '600',
      color: COLORS.textSecondary,
      letterSpacing: 0.5,
      textTransform: 'uppercase',
    },
    heatingIndicator: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing(6),
      borderRadius: spacing(12),
      backgroundColor: 'rgba(247, 129, 102, 0.15)',
    },
    heatingActive: {
      backgroundColor: 'rgba(247, 129, 102, 0.25)',
    },
    flameIcon: {
      borderRadius: spacing(10),
      backgroundColor: 'rgba(247, 129, 102, 0.2)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    flameText: {
      fontSize: fontSize(12),
    },
    heatingText: {
      fontWeight: '600',
      color: COLORS.accent,
    },
    tempDisplay: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      marginVertical: spacing(8),
    },
    currentTempValue: {
      fontWeight: '200',
      color: COLORS.text,
      letterSpacing: -3,
    },
    tempUnit: {
      fontWeight: '300',
      color: COLORS.textSecondary,
      marginLeft: spacing(4),
    },
    tempTargetRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: spacing(16),
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
    },
    targetLabel: {
      fontWeight: '600',
      color: COLORS.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    targetValueContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing(12),
    },
    targetTempValue: {
      fontWeight: '500',
      color: COLORS.primary,
    },
    tempDiffBar: {
      borderRadius: spacing(3),
      backgroundColor: COLORS.border,
      overflow: 'hidden',
    },
    tempDiffFill: {
      height: '100%',
      borderRadius: spacing(3),
    },

    // Control Cards
    controlCard: {
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: spacing(16),
      padding: spacing(20),
      marginBottom: spacing(16),
    },
    cardHeader: {
      marginBottom: spacing(20),
    },
    cardTitle: {
      fontWeight: '600',
      color: COLORS.text,
      letterSpacing: -0.3,
    },
    cardSubtitle: {
      color: COLORS.textMuted,
      marginTop: spacing(2),
    },

    // Slider
    sliderContainer: {
      marginBottom: spacing(16),
    },
    sliderTrack: {
      height: spacing(6),
      borderRadius: spacing(3),
      backgroundColor: COLORS.border,
      position: 'relative',
    },
    sliderProgress: {
      height: '100%',
      borderRadius: spacing(3),
      backgroundColor: COLORS.primary,
    },
    sliderThumb: {
      position: 'absolute',
      top: -spacing(10),
      borderRadius: spacing(13),
      backgroundColor: COLORS.primary,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: COLORS.primary,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.4,
      shadowRadius: 8,
      elevation: 4,
    },
    sliderThumbText: {
      fontWeight: '700',
      color: COLORS.background,
    },
    sliderLabels: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: spacing(8),
    },
    sliderLabel: {
      color: COLORS.textMuted,
      fontWeight: '500',
    },

    // Fine Control Row
    fineControlRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing(16),
    },
    fineButton: {
      borderRadius: spacing(24),
      backgroundColor: '#21262D',
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    fineButtonDisabled: {
      opacity: 0.3,
      borderColor: '#21262D',
    },
    fineButtonText: {
      fontWeight: '300',
      color: COLORS.primary,
      lineHeight: 24,
    },
    inputContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing(4),
    },
    tempInput: {
      borderRadius: spacing(12),
      backgroundColor: '#21262D',
      borderWidth: 1,
      borderColor: COLORS.border,
      fontWeight: '500',
      color: COLORS.text,
      textAlign: 'center',
      textAlignVertical: 'center',
      lineHeight: fontSize(22),
    },
    inputUnit: {
      fontWeight: '400',
      color: COLORS.textSecondary,
    },

    // Heater Row
    heaterRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing(16),
    },
    heaterInfo: {
      flex: 1,
    },
    heaterStatusLabel: {
      fontWeight: '600',
      color: COLORS.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: spacing(4),
    },
    heaterStatusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing(8),
    },
    statusPill: {
      borderRadius: spacing(12),
    },
    statusPillActive: {
      backgroundColor: 'rgba(247, 129, 102, 0.2)',
      borderWidth: 1,
      borderColor: COLORS.accent,
    },
    statusPillInactive: {
      backgroundColor: 'rgba(139, 148, 158, 0.15)',
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    statusPillText: {
      fontWeight: '600',
      color: COLORS.text,
    },
    ecoNote: {
      color: COLORS.textMuted,
      marginTop: spacing(10),
      textAlign: 'center',
    },
    pulseDot: {
      borderRadius: spacing(5),
      backgroundColor: COLORS.accent,
      opacity: 0.3,
    },
    pulseActive: {
      opacity: 1,
    },

    // Info Row
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingTop: spacing(12),
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
    },
    infoItem: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing(6),
    },
    infoIcon: {
      fontSize: fontSize(14),
    },
    infoText: {
      color: COLORS.textSecondary,
      fontWeight: '500',
    },

    // Fan Power Row
    fanPowerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing(16),
    },
    fanPowerInfo: {
      flex: 1,
    },
    fanPowerLabel: {
      fontWeight: '600',
      color: COLORS.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: spacing(4),
    },
    fanPowerValue: {
      fontWeight: '600',
      color: COLORS.text,
    },

    // Fan Speed Section
    fanSpeedSection: {
      paddingTop: spacing(8),
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
    },
    speedLabel: {
      fontWeight: '600',
      color: COLORS.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: spacing(12),
    },
    speedButtons: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing(8),
      marginBottom: spacing(16),
      justifyContent: 'center',
    },
    speedButton: {
      flex: 1,
      minWidth: spacing(56),
      height: spacing(44),
      borderRadius: spacing(12),
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    speedButtonActive: {
      backgroundColor: COLORS.accent,
      shadowColor: COLORS.accent,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.3,
      shadowRadius: 8,
      elevation: 4,
    },
    speedButtonInactive: {
      backgroundColor: '#21262D',
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    speedButtonText: {
      fontWeight: '600',
    },
    speedButtonTextActive: {
      color: COLORS.background,
    },
    speedButtonTextInactive: {
      color: COLORS.text,
    },
    speedIndicator: {
      position: 'absolute',
      borderRadius: spacing(3),
      backgroundColor: 'transparent',
    },
    speedIndicatorActive: {
      backgroundColor: COLORS.background,
    },

    // Speed Bar
    speedBarContainer: {
      marginBottom: spacing(12),
    },
    speedBarTrack: {
      borderRadius: spacing(4),
      backgroundColor: COLORS.border,
      overflow: 'hidden',
    },
    speedBarFill: {
      height: '100%',
      borderRadius: spacing(4),
      backgroundColor: COLORS.accent,
    },
    speedBarLabels: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: spacing(6),
    },
    speedBarLabel: {
      color: COLORS.textMuted,
      fontWeight: '500',
    },

    // Current Speed Row
    currentSpeedRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: spacing(12),
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
    },
    currentSpeedLabel: {
      color: COLORS.textSecondary,
    },
    currentSpeedValue: {
      fontWeight: '600',
      color: COLORS.accent,
    },

    // Info Grid
    infoGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: spacing(12),
    },
    infoCard: {
      flex: 1,
      minWidth: '30%',
      backgroundColor: COLORS.background,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: spacing(12),
      padding: spacing(16),
    },
    infoCardLabel: {
      fontWeight: '600',
      color: COLORS.textMuted,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      marginBottom: spacing(8),
    },
    infoCardValueRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    infoCardValue: {
      fontWeight: '600',
      color: COLORS.text,
    },
    signalBars: {
      flexDirection: 'row',
      gap: spacing(2),
      alignItems: 'flex-end',
    },
    signalBar: {
      borderRadius: spacing(1.5),
    },
    signalBarActive: {
      backgroundColor: COLORS.primary,
    },
    signalBarInactive: {
      backgroundColor: COLORS.border,
    },

    // Offline Card
    offlineCard: {
      backgroundColor: 'rgba(210, 153, 34, 0.1)',
      borderWidth: 1,
      borderColor: COLORS.warning,
      borderRadius: spacing(16),
      padding: spacing(24),
      alignItems: 'center',
      marginTop: spacing(8),
    },
    offlineIcon: {
      fontSize: fontSize(32),
      marginBottom: spacing(8),
    },
    offlineTitle: {
      fontWeight: '600',
      color: COLORS.warning,
      marginBottom: spacing(4),
    },
    offlineText: {
      color: COLORS.textSecondary,
      textAlign: 'center',
    },

    bottomSpacer: {
      height: spacing(20),
    },
  });
}