// App-wide device state: offline, battery, audio, voices, and queued report sync.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/api/client';
import {
  OfflineError,
  isOfflineNow,
  readAudioEnabled,
  readSimulatedBattery,
  prefersMeteredNetwork,
  readSimulatedOffline,
  writeAudioEnabled,
  writeSimulatedBattery,
  writeSimulatedOffline,
} from './deviceState';
import { isPreviewMode } from './preview';
import { startVisibleTimer } from './visibleTimer';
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
  cachedNeuralVoice,
  isNeuralVoiceKey,
  neuralVoiceById,
  neuralVoiceIdFromKey,
  neuralVoiceKey,
  neuralVoiceOptionLabel,
  neuralSupported as detectNeuralSupport,
  onNeuralVoiceProgress,
  prepareNeuralVoice,
  synthesizeNeuralVoice,
} from './neuralVoice';

const DeviceConditionsContext = createContext(null);
const OBSERVATION_BATCH_LIMIT = 500;

// A short silent WAV. Playing it inside a tap unlocks one reusable audio element
// on iPhone and Android, so cues can play later, even after a long voice load.
const SILENT_AUDIO_URI = (() => {
  if (typeof window === 'undefined') return '';
  try {
    const sampleRate = 8000;
    const samples = 400;
    const buffer = new ArrayBuffer(44 + samples);
    const view = new DataView(buffer);
    const write = (offset, text) => {
      for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    write(0, 'RIFF');
    view.setUint32(4, 36 + samples, true);
    write(8, 'WAVE');
    write(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    write(36, 'data');
    view.setUint32(40, samples, true);
    new Uint8Array(buffer, 44).fill(128);
    let binary = '';
    for (let i = 0; i < buffer.byteLength; i += 1) binary += String.fromCharCode(view.getUint8(i));
    return `data:audio/wav;base64,${window.btoa(binary)}`;
  } catch {
    return '';
  }
})();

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
  const [neuralVoiceState, setNeuralVoiceState] = useState({
    status: neuralSupported
      ? ((isPreviewMode() || prefersMeteredNetwork() || (readSimulatedBattery() ?? 92) < 20) ? 'idle' : 'loading')
      : 'unavailable',
    percent: null,
    voiceId: null,
  });
  const [preparedCueKeys, setPreparedCueKeys] = useState(() => new Set());
  const [isPageVisible, setIsPageVisible] = useState(() => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'));
  const readyVoiceRef = useRef('');
  const flushingRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const audioUnlockRef = useRef(null);
  const unlockPendingRef = useRef(null);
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
    let timer = null;
    // Most browsers already have voices at startup. Only poll when the list is
    // still empty, and stop as soon as voices arrive.
    if (loadSpeechVoices().length === 0) {
      let tries = 0;
      timer = setInterval(() => {
        tries += 1;
        refresh();
        if (tries >= 12 || loadSpeechVoices().length > 0) {
          setVoiceLoadDone(true);
          clearInterval(timer);
          timer = null;
        }
      }, 500);
    }
    return () => {
      cancelled = true;
      if (timer !== null) clearInterval(timer);
      try { synth.removeEventListener?.('voiceschanged', handleVoicesChanged); } catch { /* ignore */ }
    };
  }, [speechAvailable]);

  // Track progress while the single bundled neural voice loads for the first time.
  useEffect(() => {
    if (!neuralSupported) return undefined;
    return onNeuralVoiceProgress((progress) => {
      if (progress.ready && progress.voiceId) readyVoiceRef.current = progress.voiceId;
      setNeuralVoiceState((previous) => {
        if (progress.voiceId && previous.voiceId && progress.voiceId !== previous.voiceId) return previous;
        // Progress from later cue jobs must not hide that the voice is ready.
        if (previous.status === 'ready') return previous;
        const status = progress.ready ? 'ready' : 'loading';
        const percent = progress.ready ? 100 : progress.percent;
        const voiceId = progress.voiceId || previous.voiceId;
        if (previous.status === status && previous.percent === percent && previous.voiceId === voiceId) return previous;
        return { status, percent, voiceId };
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

  // Start loading the selected neural voice after the first screen settles.
  // The start cue is made in advance too, so tapping "Start voice cues" is
  // instant. Skip the automatic 92 MB load on mobile data, slow links, data
  // saver, battery saver, hidden pages, and the landing page device preview.
  const preloadVoiceId = neuralSupported && selectedProvider === 'kokoro' ? selectedNeuralVoice.id : '';
  const skipNeuralPreload = batterySaver || isPreviewMode() || prefersMeteredNetwork();
  useEffect(() => {
    if (!preloadVoiceId) return undefined;
    if (skipNeuralPreload || !isPageVisible) {
      setNeuralVoiceState((previous) => (
        previous.status === 'ready' && previous.voiceId === preloadVoiceId
          ? previous
          : { status: 'idle', percent: null, voiceId: preloadVoiceId }
      ));
      return undefined;
    }
    if (readyVoiceRef.current === preloadVoiceId) {
      setNeuralVoiceState((previous) => (
        previous.status === 'ready' && previous.voiceId === preloadVoiceId
          ? previous
          : { status: 'ready', percent: 100, voiceId: preloadVoiceId }
      ));
      return undefined;
    }
    let cancelled = false;
    let idleHandle = null;
    let timeoutHandle = null;
    const start = () => {
      if (cancelled) return;
      setNeuralVoiceState((previous) => {
        if (previous.status === 'loading' && previous.voiceId === preloadVoiceId) return previous;
        return { status: 'loading', percent: null, voiceId: preloadVoiceId };
      });
      // Try even when offline: the browser cache and service worker can serve
      // the voice files already. When the connection returns, retry on error.
      prepareNeuralVoice(preloadVoiceId).then((ready) => {
        if (cancelled) return;
        if (ready) readyVoiceRef.current = preloadVoiceId;
        setNeuralVoiceState((previous) => (
          ready
            ? { status: 'ready', percent: 100, voiceId: preloadVoiceId }
            : { status: 'error', percent: previous.voiceId === preloadVoiceId ? previous.percent : null, voiceId: preloadVoiceId }
        ));
      });
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      idleHandle = window.requestIdleCallback(start, { timeout: 3000 });
    } else {
      timeoutHandle = setTimeout(start, 1200);
    }
    return () => {
      cancelled = true;
      if (idleHandle !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
    };
    // isOffline is a retry trigger when the connection comes back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preloadVoiceId, isOffline, skipNeuralPreload, isPageVisible]);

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

  const markCueReady = useCallback((key) => {
    setPreparedCueKeys((previous) => (previous.has(key) ? previous : new Set(previous).add(key)));
  }, []);

  // Make a cue in advance (for example the next-lift cue on the board), so a
  // tap on Test or a real lift cue plays at once. Does nothing until the voice
  // is loaded, and shares one worker job for the same text.
  const prefetchNeuralCue = useCallback((text) => {
    const clean = String(text || '').trim();
    if (!clean || selectedProvider !== 'kokoro' || !neuralSupported || neuralVoiceState.status !== 'ready') {
      return Promise.resolve(false);
    }
    const voiceId = selectedNeuralVoice.id;
    const key = `${voiceId}:${clean}`;
    if (cachedNeuralVoice(clean, { voiceId })) {
      markCueReady(key);
      return Promise.resolve(true);
    }
    return synthesizeNeuralVoice(clean, { voiceId })
      .then(() => { markCueReady(key); return true; })
      .catch(() => false);
  }, [markCueReady, neuralSupported, neuralVoiceState.status, selectedNeuralVoice.id, selectedProvider]);

  const isCueReady = useCallback((text) => {
    const clean = String(text || '').trim();
    return Boolean(clean) && preparedCueKeys.has(`${selectedNeuralVoice.id}:${clean}`);
  }, [preparedCueKeys, selectedNeuralVoice.id]);

  const ensureAudioElement = useCallback(() => {
    if (audioRef.current) return audioRef.current;
    if (typeof window === 'undefined' || typeof window.Audio !== 'function') return null;
    try {
      const audio = new window.Audio();
      audio.preload = 'auto';
      try { audio.setAttribute('playsinline', ''); } catch { /* ignore */ }
      audioRef.current = audio;
      return audio;
    } catch {
      return null;
    }
  }, []);

  // Call from a tap or click. One reusable element stays unlocked, so cues
  // that finish after an async model step can still play on mobile browsers.
  const unlockAudio = useCallback(() => {
    const audio = ensureAudioElement();
    if (!audio || !SILENT_AUDIO_URI) return false;
    if (audioUnlockRef.current === audio) return true;
    try {
      audio.onended = null;
      audio.onerror = null;
      audio.src = SILENT_AUDIO_URI;
      if (typeof audio.load === 'function') audio.load();
      try { audio.muted = false; audio.volume = 1; } catch { /* ignore */ }
      const attempt = audio.play();
      audioUnlockRef.current = audio;
      unlockPendingRef.current = new Promise((resolve) => { setTimeout(resolve, 70); });
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch((error) => {
          // Replacing the source right away can abort the silent clip. That
          // still counts as a user tap. A real block clears the unlock flag.
          if (error?.name !== 'AbortError' && audioUnlockRef.current === audio) audioUnlockRef.current = null;
        });
      }
      return true;
    } catch {
      return false;
    }
  }, [ensureAudioElement]);

  // The first tap or key press anywhere unlocks audio, so a later automatic
  // cue does not need another gesture on mobile browsers.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const prime = () => unlockAudio();
    window.addEventListener('pointerdown', prime, { capture: true, once: true });
    window.addEventListener('touchstart', prime, { capture: true, once: true, passive: true });
    window.addEventListener('keydown', prime, { capture: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', prime, true);
      window.removeEventListener('touchstart', prime, true);
      window.removeEventListener('keydown', prime, true);
    };
  }, [unlockAudio]);

  const stopSpeaking = useCallback(() => {
    speakSeqRef.current += 1;
    if (audioRef.current) {
      const current = audioRef.current;
      try {
        current.onended = null;
        current.onerror = null;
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
    if (typeof window === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return browserSpeak(fallbackText);
    }
    const audio = ensureAudioElement();
    if (!audio) return browserSpeak(fallbackText);
    // Let the silent unlock clip start before swapping in the new cue.
    if (unlockPendingRef.current) {
      const pendingUnlock = unlockPendingRef.current;
      unlockPendingRef.current = null;
      await pendingUnlock;
      if (seq !== speakSeqRef.current) return false;
    }
    const url = URL.createObjectURL(blob);
    if (seq !== speakSeqRef.current) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      return false;
    }
    audioUrlRef.current = url;
    const cleanup = () => {
      if (audioUrlRef.current === url) {
        audioUrlRef.current = null;
        try { if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url); } catch { /* ignore */ }
      }
    };
    audio.onended = cleanup;
    audio.onerror = cleanup;
    audio.src = url;
    try { if (typeof audio.load === 'function') audio.load(); } catch { /* ignore */ }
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
  }, [browserSpeak, ensureAudioElement]);

  const speak = useCallback(async (text, { force = false } = {}) => {
    if (!text) return false;
    if (!force && (!audioEnabled || batterySaver)) return false;
    stopSpeaking();
    unlockAudio();
    const seq = speakSeqRef.current;
    if (selectedProvider === 'kokoro' && neuralSupported) {
      setNeuralVoiceState((previous) => (
        previous.status === 'ready' && previous.voiceId === selectedNeuralVoice.id
          ? previous
          : { status: 'loading', percent: previous.voiceId === selectedNeuralVoice.id ? previous.percent : null, voiceId: selectedNeuralVoice.id }
      ));
      try {
        const blob = await synthesizeNeuralVoice(text, { voiceId: selectedNeuralVoice.id });
        if (seq !== speakSeqRef.current) return false;
        readyVoiceRef.current = selectedNeuralVoice.id;
        markCueReady(`${selectedNeuralVoice.id}:${String(text || '').trim()}`);
        setNeuralVoiceState({ status: 'ready', percent: 100, voiceId: selectedNeuralVoice.id });
        return await playBlob(blob, seq, text);
      } catch {
        if (seq !== speakSeqRef.current) return false;
        setNeuralVoiceState((previous) => ({ status: 'error', percent: previous.percent, voiceId: selectedNeuralVoice.id }));
        return browserSpeak(text);
      }
    }
    return browserSpeak(text);
  }, [audioEnabled, batterySaver, browserSpeak, markCueReady, neuralSupported, playBlob, selectedNeuralVoice.id, selectedProvider, stopSpeaking, unlockAudio]);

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
    if (typeof document === 'undefined' || batterySaver) return undefined;
    return startVisibleTimer(() => {
      if (document.visibilityState === 'hidden') return;
      if (!isOfflineNow()) flushPendingObservations();
    }, 45_000);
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
    unlockAudio,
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
    prefetchNeuralCue,
    isCueReady,
  }), [
    simulatedOffline, setSimulatedOffline, browserOnline, isOffline, simulatedBattery, setSimulatedBattery,
    actualBattery, batteryLevel, batterySaver, audioEnabled, setAudioEnabled, audioAllowed, pendingCount,
    refreshPending, flushPendingObservations, submitObservation, speak, stopSpeaking, unlockAudio, speechAvailable,
    neuralSupported, neuralVoiceState, voiceLoadDone, pickerVoices, voiceOptions, voicesLoading,
    selectedProvider, selectedVoice, selectedVoiceKey, setSelectedVoice, prefetchNeuralCue, isCueReady,
  ]);

  return <DeviceConditionsContext.Provider value={value}>{children}</DeviceConditionsContext.Provider>;
}

export function useDeviceConditions() {
  const context = useContext(DeviceConditionsContext);
  if (!context) throw new Error('useDeviceConditions must be used inside DeviceConditionsProvider');
  return context;
}
