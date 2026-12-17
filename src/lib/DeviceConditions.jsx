import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/api/client';
import {
  OfflineError,
  isOfflineNow,
  readAudioEnabled,
  readSimulatedBattery,
  readSimulatedOffline,
  writeAudioEnabled,
  writeSimulatedBattery,
  writeSimulatedOffline,
} from './deviceState';
import { enqueuePendingObservation, getPendingObservations, removePendingObservations } from './offlineStore';
import {
  isEnglishVoice,
  loadSpeechVoices,
  pickVoice,
  readVoicePreference,
  sortVoicesForPicker,
  speechSupported,
  voiceKey,
  voiceOptionLabel,
  writeVoicePreference,
} from './voice';
import {
  NEURAL_VOICES,
  NEURAL_VOICE,
  isNeuralVoiceKey,
  neuralVoiceById,
  neuralVoiceIdFromKey,
  neuralVoiceKey,
  neuralVoiceOptionLabel,
  neuralSupported as detectNeuralSupport,
  onNeuralVoiceProgress,
  synthesizeNeuralVoice,
} from './neuralVoice';

const DeviceConditionsContext = createContext(null);
const OBSERVATION_BATCH_LIMIT = 500;

export function DeviceConditionsProvider({ children }) {
  const [simulatedOffline, setSimulatedOfflineState] = useState(readSimulatedOffline);
  const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [simulatedBattery, setSimulatedBatteryState] = useState(readSimulatedBattery);
  const [actualBattery, setActualBattery] = useState(null);
  const [audioEnabled, setAudioEnabledState] = useState(readAudioEnabled);
  const [pendingCount, setPendingCount] = useState(0);
  const [speechAvailable] = useState(() => speechSupported());
  const [neuralSupported] = useState(() => detectNeuralSupport());
  const [voices, setVoices] = useState(() => loadSpeechVoices());
  const [voiceLoadDone, setVoiceLoadDone] = useState(() => voices.length > 0);
  const [voicePreference, setVoicePreferenceState] = useState(() => readVoicePreference());
  const [neuralVoiceState, setNeuralVoiceState] = useState({ status: neuralSupported ? 'idle' : 'unavailable', percent: null });
  const [isPageVisible, setIsPageVisible] = useState(() => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'));
  const flushingRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const speakSeqRef = useRef(0);

  const batteryLevel = simulatedBattery ?? actualBattery ?? 92;
  const batterySaver = batteryLevel < 20;
  const isOffline = simulatedOffline || !browserOnline;
  const audioAllowed = audioEnabled && !batterySaver;

  const refreshPending = useCallback(async () => {
    const list = await getPendingObservations();
    setPendingCount(list.length);
    return list.length;
  }, []);

  const flushPendingObservations = useCallback(async ({ force = false } = {}) => {
    if (flushingRef.current) return flushingRef.current;
    const runner = (async () => {
      if (isOfflineNow()) return { flushed: 0, resolved: 0, offline: true, queued: true };
      if (batterySaver && !force) return { flushed: 0, resolved: 0, paused: true, reason: 'battery_saver' };
      const pending = await getPendingObservations();
      if (pending.length === 0) {
        setPendingCount(0);
        return { flushed: 0, resolved: 0 };
      }
      let flushed = 0;
      let resolved = 0;
      let rejected = 0;
      let duplicates = 0;
      let lastSummary = null;
      let failure = null;
      let offlineDuringSync = false;
      // Flush in chunks the API accepts (max 500 per batch). Each queued record
      // carries a stable client_observation_id (its local_id), so retries after
      // a lost response are deduplicated server-side.
      for (let offset = 0; offset < pending.length; offset += OBSERVATION_BATCH_LIMIT) {
        const chunk = pending.slice(offset, offset + OBSERVATION_BATCH_LIMIT);
        let summary;
        try {
          summary = await api.observations.batch(chunk.map((record) => ({
            ...record.payload,
            client_observation_id: record.client_observation_id || record.local_id,
          })));
        } catch (error) {
          if (error instanceof OfflineError) offlineDuringSync = true;
          failure = error?.message || 'Sync failed.';
          break;
        }
        const resolvedIndexes = new Set([...(summary.accepted_indexes || []), ...(summary.rejected_indexes || [])]);
        const resolvedIds = chunk
          .filter((_, index) => resolvedIndexes.size === 0 || resolvedIndexes.has(index))
          .map((record) => record.local_id);
        await removePendingObservations(resolvedIds);
        flushed += summary.accepted || 0;
        resolved += resolvedIds.length;
        rejected += summary.rejected || 0;
        duplicates += summary.duplicates_skipped || 0;
        lastSummary = summary;
      }
      await refreshPending();
      if (typeof window !== 'undefined' && resolved > 0) {
        window.dispatchEvent(new CustomEvent('vrtiq:synced', {
          detail: { ...(lastSummary || {}), accepted: flushed, rejected, duplicates_skipped: duplicates },
        }));
      }
      if (offlineDuringSync) {
        return { flushed, resolved, rejected, offline: true, queued: true, error: failure };
      }
      if (failure) {
        return { flushed, resolved, rejected, error: failure, summary: lastSummary };
      }
      return {
        flushed,
        resolved,
        rejected,
        duplicates_skipped: duplicates,
        summary: lastSummary,
      };
    })();
    flushingRef.current = runner.finally(() => { flushingRef.current = null; });
    return flushingRef.current;
  }, [batterySaver, refreshPending]);

  const submitObservation = useCallback(async (observation) => {
    const record = await enqueuePendingObservation(observation);
    await refreshPending();
    if (isOfflineNow()) {
      return { queued: true, reason: 'offline', local_id: record.local_id };
    }
    if (batterySaver) {
      return { queued: true, reason: 'battery_saver', local_id: record.local_id };
    }
    const result = await flushPendingObservations();
    const remaining = await getPendingObservations();
    return { queued: remaining.some((item) => item.local_id === record.local_id), local_id: record.local_id, ...result };
  }, [batterySaver, flushPendingObservations, refreshPending]);

  const setSimulatedOffline = useCallback((value) => {
    writeSimulatedOffline(Boolean(value));
    setSimulatedOfflineState(Boolean(value));
  }, []);

  const setSimulatedBattery = useCallback((level) => {
    const normalized = level === null || level === undefined ? null : Math.min(100, Math.max(5, Math.round(Number(level))));
    writeSimulatedBattery(normalized);
    setSimulatedBatteryState(normalized);
  }, []);

  const setAudioEnabled = useCallback((value) => {
    writeAudioEnabled(Boolean(value));
    setAudioEnabledState(Boolean(value));
  }, []);

  // Load device voices. Chrome fills the list asynchronously, so listen for
  // voiceschanged and also poll briefly for browsers that do not fire it.
  useEffect(() => {
    if (!speechAvailable || typeof window === 'undefined') return undefined;
    let cancelled = false;
    const synth = window.speechSynthesis;
    const refresh = () => {
      if (cancelled) return;
      const next = loadSpeechVoices();
      if (next.length > 0) {
        setVoices(next);
        setVoiceLoadDone(true);
      }
    };
    refresh();
    const handleVoicesChanged = () => refresh();
    try { synth.addEventListener?.('voiceschanged', handleVoicesChanged); } catch { /* ignore */ }
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      refresh();
      if (tries >= 12) {
        setVoiceLoadDone(true);
        clearInterval(timer);
      }
    }, 500);
    return () => {
      cancelled = true;
      clearInterval(timer);
      try { synth.removeEventListener?.('voiceschanged', handleVoicesChanged); } catch { /* ignore */ }
    };
  }, [speechAvailable]);

  // Track progress while the single bundled neural voice loads for the first time.
  useEffect(() => {
    if (!neuralSupported) return undefined;
    return onNeuralVoiceProgress((progress) => {
      setNeuralVoiceState((previous) => {
        const status = progress.ready || progress.percent === 100 ? 'ready' : 'loading';
        if (previous.status === status && previous.percent === progress.percent) return previous;
        return { status, percent: progress.ready ? 100 : progress.percent };
      });
    });
  }, [neuralSupported]);

  const pickerVoices = useMemo(() => {
    const sorted = sortVoicesForPicker(voices);
    const english = sorted.filter(isEnglishVoice);
    return english.length > 0 ? english : sorted;
  }, [voices]);
  const browserVoice = useMemo(() => pickVoice(pickerVoices, voicePreference), [pickerVoices, voicePreference]);
  const selectedProvider = voicePreference.provider === 'browser' || !neuralSupported ? 'browser' : 'kokoro';
  const selectedNeuralVoice = useMemo(
    () => neuralVoiceById(neuralVoiceIdFromKey(neuralVoiceKey(voicePreference.id || NEURAL_VOICE.id))),
    [voicePreference.id]
  );
  const selectedVoice = selectedProvider === 'kokoro'
    ? { ...selectedNeuralVoice, provider: 'kokoro', key: neuralVoiceKey(selectedNeuralVoice.id) }
    : browserVoice;
  const selectedVoiceKey = selectedProvider === 'kokoro' ? neuralVoiceKey(selectedNeuralVoice.id) : voiceKey(browserVoice);
  const voiceOptions = useMemo(() => {
    const list = [];
    if (neuralSupported) {
      for (const voice of NEURAL_VOICES) {
        list.push({
          key: neuralVoiceKey(voice.id),
          label: neuralVoiceOptionLabel(voice),
          provider: 'kokoro',
          voice: { ...voice, provider: 'kokoro' },
        });
      }
    }
    for (const voice of pickerVoices) {
      list.push({
        key: voiceKey(voice),
        label: voiceOptionLabel(voice),
        provider: 'browser',
        voice,
      });
    }
    return list;
  }, [neuralSupported, pickerVoices]);
  const voicesLoading = speechAvailable && !voiceLoadDone && pickerVoices.length === 0;

  const setSelectedVoice = useCallback((key) => {
    if (isNeuralVoiceKey(key)) {
      if (!neuralSupported) return;
      const voice = neuralVoiceById(neuralVoiceIdFromKey(key));
      const next = { provider: 'kokoro', id: voice.id, name: voice.name, uri: '', lang: voice.lang };
      writeVoicePreference(next);
      setVoicePreferenceState(next);
      return;
    }
    const found = pickerVoices.find((voice) => voiceKey(voice) === key) || pickerVoices.find((voice) => voice.name === key);
    if (!found) return;
    const next = { provider: 'browser', id: '', uri: voiceKey(found), name: found.name, lang: found.lang || '' };
    writeVoicePreference({ ...found, provider: 'browser' });
    setVoicePreferenceState(next);
  }, [neuralSupported, pickerVoices]);

  const stopSpeaking = useCallback(() => {
    speakSeqRef.current += 1;
    if (audioRef.current) {
      const current = audioRef.current;
      audioRef.current = null;
      try {
        current.onended = null;
        current.pause();
      } catch { /* ignore */ }
    }
    if (audioUrlRef.current) {
      const url = audioUrlRef.current;
      audioUrlRef.current = null;
      try {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
      } catch { /* ignore */ }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
  }, []);

  const browserSpeak = useCallback((text) => {
    if (!speechAvailable || typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    try {
      const utterance = new window.SpeechSynthesisUtterance(text);
      if (browserVoice) {
        utterance.voice = browserVoice;
        utterance.lang = browserVoice.lang || 'en-US';
      } else {
        utterance.lang = 'en-US';
      }
      utterance.rate = 1.0;
      utterance.pitch = 1;
      utterance.volume = 1;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
      return true;
    } catch {
      return false;
    }
  }, [browserVoice, speechAvailable]);

  const playBlob = useCallback(async (blob, seq, fallbackText) => {
    if (seq !== speakSeqRef.current) return false;
    if (typeof window === 'undefined' || typeof window.Audio !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return browserSpeak(fallbackText);
    }
    const url = URL.createObjectURL(blob);
    if (seq !== speakSeqRef.current) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      return false;
    }
    audioUrlRef.current = url;
    const audio = new window.Audio(url);
    audioRef.current = audio;
    const cleanup = () => {
      if (audioRef.current === audio) audioRef.current = null;
      if (audioUrlRef.current === url) {
        audioUrlRef.current = null;
        try { if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url); } catch { /* ignore */ }
      }
    };
    audio.onended = cleanup;
    try {
      await audio.play();
    } catch {
      cleanup();
      if (seq !== speakSeqRef.current) return false;
      return browserSpeak(fallbackText);
    }
    if (seq !== speakSeqRef.current) {
      try { audio.pause(); } catch { /* ignore */ }
      return false;
    }
    return true;
  }, [browserSpeak]);

  const speak = useCallback(async (text, { force = false } = {}) => {
    if (!text) return false;
    if (!force && (!audioEnabled || batterySaver)) return false;
    stopSpeaking();
    const seq = speakSeqRef.current;
    if (selectedProvider === 'kokoro' && neuralSupported) {
      setNeuralVoiceState((previous) => (previous.status === 'ready' ? previous : { status: 'loading', percent: previous.percent }));
      try {
        const blob = await synthesizeNeuralVoice(text, { voiceId: selectedNeuralVoice.id });
        if (seq !== speakSeqRef.current) return false;
        setNeuralVoiceState({ status: 'ready', percent: 100 });
        return await playBlob(blob, seq, text);
      } catch {
        if (seq !== speakSeqRef.current) return false;
        setNeuralVoiceState((previous) => ({ status: 'error', percent: previous.percent }));
        return browserSpeak(text);
      }
    }
    return browserSpeak(text);
  }, [audioEnabled, batterySaver, browserSpeak, neuralSupported, playBlob, selectedNeuralVoice.id, selectedProvider, stopSpeaking]);

  useEffect(() => () => stopSpeaking(), [stopSpeaking]);

  // Real battery API (Chrome/Android). Falls back to 92% when unavailable.
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getBattery !== 'function') return undefined;
    let cancelled = false;
    let batteryRef = null;
    const handleChange = () => {
      if (!cancelled && batteryRef) setActualBattery(Math.round(batteryRef.level * 100));
    };
    navigator.getBattery().then((battery) => {
      if (cancelled) return;
      batteryRef = battery;
      handleChange();
      battery.addEventListener('levelchange', handleChange);
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (batteryRef) batteryRef.removeEventListener('levelchange', handleChange);
    };
  }, []);

  // Browser connectivity listeners.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const goOnline = () => setBrowserOnline(true);
    const goOffline = () => setBrowserOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Page visibility: no timers or network wakeups while the app is hidden.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const handleVisibility = () => setIsPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Load pending count on mount and automatically flush when online + battery OK.
  useEffect(() => {
    refreshPending();
  }, [refreshPending]);

  useEffect(() => {
    if (!isOffline && !batterySaver && isPageVisible) {
      flushPendingObservations();
    }
  }, [isOffline, batterySaver, isPageVisible, flushPendingObservations]);

  // Low-frequency sync check only while the app is visible and battery is OK.
  // Lift observations made in the background still try to send right away.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (!isOfflineNow() && !batterySaver) flushPendingObservations();
    }, 45_000);
    return () => clearInterval(timer);
  }, [batterySaver, flushPendingObservations]);

  const value = useMemo(() => ({
    simulatedOffline,
    setSimulatedOffline,
    browserOnline,
    isOffline,
    simulatedBattery,
    setSimulatedBattery,
    actualBattery,
    batteryLevel,
    batterySaver,
    audioEnabled,
    setAudioEnabled,
    audioAllowed,
    pendingCount,
    refreshPending,
    flushPendingObservations,
    submitObservation,
    speak,
    stopSpeaking,
    speechAvailable,
    neuralSupported,
    neuralVoiceState,
    voiceLoadDone,
    voices: pickerVoices,
    voiceOptions,
    voicesLoading,
    selectedProvider,
    selectedVoice,
    selectedVoiceKey,
    setSelectedVoice,
  }), [
    simulatedOffline, setSimulatedOffline, browserOnline, isOffline, simulatedBattery, setSimulatedBattery,
    actualBattery, batteryLevel, batterySaver, audioEnabled, setAudioEnabled, audioAllowed, pendingCount,
    refreshPending, flushPendingObservations, submitObservation, speak, stopSpeaking, speechAvailable,
    neuralSupported, neuralVoiceState, voiceLoadDone, pickerVoices, voiceOptions, voicesLoading,
    selectedProvider, selectedVoice, selectedVoiceKey, setSelectedVoice,
  ]);

  return <DeviceConditionsContext.Provider value={value}>{children}</DeviceConditionsContext.Provider>;
}

export function useDeviceConditions() {
  const context = useContext(DeviceConditionsContext);
  if (!context) throw new Error('useDeviceConditions must be used inside DeviceConditionsProvider');
  return context;
}
