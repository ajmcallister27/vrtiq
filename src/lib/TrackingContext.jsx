// Location tracking and lift-phase state machine for passive wait timing.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/api/client';
import { GeofenceEngine, eventSummary, STATES } from './geofence';
import { getOnboardingMode, getRoutingGoal } from './onboarding';
import { startLowPowerPositionStream } from './locationBridge';
import { startBarometerStream } from './barometerBridge';
import { ChairMotionTracker, emptyMotionSnapshot } from './motion';
import { isOfflineNow } from './deviceState';
import { useDeviceConditions } from './DeviceConditions';
import { getLatestCachedBoard } from './offlineStore';
import { pickBestOfflineLift } from './reachable';
import { buildNextLiftCue } from './cues';
import { buildLiftsById, runsToTakeForRecommendation } from './runChoice';
import { showNextLiftNotification } from './notifications';

const TrackingContext = createContext(null);

function describeState(state) {
  switch (state) {
    case STATES.IN_RESORT: return 'On mountain';
    case STATES.IN_QUEUE: return 'In lift line';
    case STATES.RIDING_LIFT: return 'Riding lift';
    case STATES.UNLOADING_TOP: return 'At the top';
    case STATES.SKIING_DOWNHILL: return 'Skiing down';
    default: return 'Outside resort';
  }
}

export function TrackingProvider({ children }) {
  const { submitObservation, speak } = useDeviceConditions();
  const [onboardingMode, setOnboardingModeState] = useState(getOnboardingMode);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);
  const [snapshot, setSnapshot] = useState({ state: STATES.OUTSIDE_RESORT, resort_id: null, lift_id: null, needs_accurate_location: false });
  const [events, setEvents] = useState([]);
  const [motion, setMotion] = useState(emptyMotionSnapshot);
  const [engineReady, setEngineReady] = useState(false);
  const zonesRef = useRef({ resorts: [], lifts: [] });
  const sampleRef = useRef(null);
  const motionRef = useRef(emptyMotionSnapshot());
  const motionSessionRef = useRef(null);
  const motionPublishAtRef = useRef(0);
  const depsRef = useRef({ submitObservation, speak });
  depsRef.current = { submitObservation, speak };

  const publishMotion = useCallback((next, { force = false } = {}) => {
    if (!next && !force) return;
    const value = next || emptyMotionSnapshot();
    const previous = motionRef.current;
    const stateChanged = value.state !== previous.state || value.source !== previous.source;
    const nowMs = Date.now();
    motionRef.current = value;
    if (force || stateChanged || nowMs - motionPublishAtRef.current >= 1500) {
      motionPublishAtRef.current = nowMs;
      setMotion(value);
    }
  }, []);

  useEffect(() => {
    const handler = (event) => setOnboardingModeState(event.detail || null);
    window.addEventListener('vrtiq:onboarding', handler);
    return () => window.removeEventListener('vrtiq:onboarding', handler);
  }, []);

  const handleSample = useCallback(async (sample) => {
    const { submitObservation: submitObservationNow, speak: speakNow } = depsRef.current;
    if (!sampleRef.current) return;
    const result = sampleRef.current.process(sample);
    // Most samples do not change the rider state. Keep the same snapshot object
    // so the app does not re-render every few seconds while standing still.
    setSnapshot((previous) => {
      const next = result.snapshot;
      return previous.state === next.state
        && previous.resort_id === next.resort_id
        && previous.lift_id === next.lift_id
        && previous.queue_side === next.queue_side
        && previous.queue_entry_utc === next.queue_entry_utc
        && previous.load_utc === next.load_utc
        && previous.last_wait_seconds === next.last_wait_seconds
        && previous.needs_accurate_location === next.needs_accurate_location
        ? previous
        : next;
    });

    // Without a barometer, GPS altitude is the fallback for chair motion.
    const session = motionSessionRef.current;
    if (session && !session.barometer && result.snapshot.state === STATES.RIDING_LIFT) {
      const altitudeMeters = Number(sample?.altitude ?? sample?.altitudeM ?? sample?.elevationM);
      const rawTs = sample?.timestamp ?? sample?.at ?? Date.now();
      const timestampMs = typeof rawTs === 'number' ? rawTs : new Date(rawTs).getTime();
      if (Number.isFinite(altitudeMeters) && altitudeMeters !== null) {
        const next = session.tracker.addSample({
          altitudeMeters,
          timestampMs: Number.isFinite(timestampMs) ? timestampMs : Date.now(),
          source: 'gps',
        });
        publishMotion(next);
      }
    }

    if (result.events.length === 0) return;
    const summary = eventSummary(result.events);
    setEvents((previous) => [...summary.map((line, index) => ({ id: `${Date.now()}-${index}-${Math.random()}`, line })), ...previous].slice(0, 8));

    const { lifts } = zonesRef.current;
    for (const event of result.events) {
      if (event.type === 'wait_observation') {
        const lift = lifts.find((item) => item.id === event.lift_id);
        if (!lift) continue;
        const observation = {
          lift_id: lift.id,
          observed_at_utc: event.at,
          wait_seconds: Math.round(event.wait_seconds),
          source: 'passive_geofence',
          ...(event.queue_side ? { queue_side: event.queue_side } : {}),
          is_offline_backfill: isOfflineNow(),
        };
        submitObservationNow(observation);
      }

      if (event.type === 'top_unloaded') {
        const downhill = result.events.find((item) => item.type === 'downhill_started');
        const goal = getRoutingGoal();
        let recommendation = null;
        try {
          // Limit next-lift choices to lifts reachable from the lift just
          // ridden, using the connections and next-lift modes set in admin.
          recommendation = await api.routing.recommend({
            from_lift_id: event.lift_id,
            goal,
            count: 1,
          });
        } catch {
          // Offline: use the saved board and the same reachability rules so a
          // rider is never sent to a mountain they cannot reach from here.
          try {
            const cached = await getLatestCachedBoard();
            if (cached?.data) {
              recommendation = pickBestOfflineLift({
                zones: zonesRef.current,
                board: cached.data,
                fromLiftId: event.lift_id,
                goal,
              });
            }
          } catch { /* keep the run hands-free */ }
        }
        if (!recommendation) continue;
        const primary = recommendation.primary || null;
        // Add the run to take from this lift to the next lift, picked from the
        // saved board runs and the rider's terrain goal.
        let alertPrimary = primary;
        if (primary) {
          try {
            const cached = await getLatestCachedBoard();
            const liftsById = buildLiftsById(cached?.data?.resorts || []);
            const runsToTake = runsToTakeForRecommendation({
              primary, fromLiftId: event.lift_id, liftsById, goal,
            });
            if (runsToTake.length > 0) alertPrimary = { ...primary, runs_to_take: runsToTake };
          } catch { /* keep the basic alert */ }
        }
        const cue = buildNextLiftCue({ primary: alertPrimary, fromLiftName: event.lift_name, resortName: event.resort_name });
        speakNow(cue);
        showNextLiftNotification(alertPrimary, { fromLiftName: event.lift_name, fromResortName: event.resort_name });
        setEvents((previous) => [{ id: `route-${Date.now()}`, line: `Next run: ${cue}` }, ...previous].slice(0, 8));
        if (primary) {
          submitObservationNow({
            kind: 'downhill_arrival',
            lift_id: primary.lift_id,
            arrived_at_utc: new Date().toISOString(),
            velocity_mps: downhill?.velocity_mps ?? 8,
            source: 'passive_geofence',
            is_offline_backfill: isOfflineNow(),
          });
        }
      }
    }
  }, [publishMotion]);

  // Listen to the phone barometer (or GPS altitude as a fallback) only while
  // the rider is on a chair. Raw readings stay on the phone; the app sends
  // only moving/stopped to the server.
  const rideLiftId = snapshot.state === STATES.RIDING_LIFT ? snapshot.lift_id : null;
  useEffect(() => {
    const clearSession = () => {
      const active = motionSessionRef.current;
      if (active?.stop) {
        try { active.stop(); } catch { /* ignore */ }
      }
      motionSessionRef.current = null;
      motionRef.current = emptyMotionSnapshot();
      motionPublishAtRef.current = 0;
      setMotion(emptyMotionSnapshot());
    };
    if (onboardingMode !== 'location' || !rideLiftId) {
      clearSession();
      return undefined;
    }
    let cancelled = false;
    motionSessionRef.current = {
      tracker: new ChairMotionTracker({ source: 'gps' }),
      source: 'gps',
      barometer: false,
      stop: null,
    };
    setMotion(emptyMotionSnapshot());
    (async () => {
      const stop = await startBarometerStream(
        ({ pressureHpa, timestampMs }) => {
          const active = motionSessionRef.current;
          if (cancelled || !active || !active.barometer) return;
          const next = active.tracker.addSample({ pressureHpa, timestampMs, source: 'barometer' });
          publishMotion(next);
        },
        () => { /* fall back to GPS altitude */ }
      );
      if (cancelled) {
        try { await stop?.(); } catch { /* ignore */ }
        return;
      }
      if (stop) {
        motionSessionRef.current = {
          tracker: new ChairMotionTracker({ source: 'barometer' }),
          source: 'barometer',
          barometer: true,
          stop,
        };
        motionRef.current = emptyMotionSnapshot();
        setMotion(emptyMotionSnapshot());
      }
    })();
    return () => {
      cancelled = true;
      clearSession();
    };
  }, [onboardingMode, rideLiftId, publishMotion]);

  // Coarse location outside resorts, accurate location near and inside resorts.
  // The engine asks for accurate fixes when a coarse fix lands near a resort.
  const needsAccurateLocation = onboardingMode === 'location'
    && (snapshot.state !== STATES.OUTSIDE_RESORT || snapshot.needs_accurate_location === true);

  // Load zones and create the geofence engine once for each location session.
  // Changing GPS accuracy later must keep this engine so the resort, lift
  // timers, and wait estimate do not reset.
  useEffect(() => {
    let cancelled = false;
    if (onboardingMode !== 'location') {
      sampleRef.current = null;
      zonesRef.current = { resorts: [], lifts: [] };
      setEngineReady(false);
      setSnapshot({ state: STATES.OUTSIDE_RESORT, resort_id: null, lift_id: null, needs_accurate_location: false });
      setStatus(onboardingMode === 'fallback' ? 'manual' : 'idle');
      setError(null);
      return undefined;
    }

    setEngineReady(false);
    setStatus('starting');
    setError(null);
    (async () => {
      try {
        const zones = await api.trackingZones();
        if (cancelled) return;
        zonesRef.current = zones;
        const engine = new GeofenceEngine({ resorts: zones.resorts, lifts: zones.lifts });
        sampleRef.current = engine;
        setSnapshot(engine.getSnapshot());
        setEngineReady(true);
      } catch (zonesError) {
        if (cancelled) return;
        sampleRef.current = null;
        setStatus('error');
        setError(zonesError.message || 'Could not start passive location detection.');
      }
    })();

    return () => { cancelled = true; };
  }, [onboardingMode]);

  // Start the position stream, and restart only the stream when the accuracy
  // tier changes. The status stays active while the stream swaps so the UI
  // does not flash.
  useEffect(() => {
    if (onboardingMode !== 'location' || !engineReady) return undefined;
    let cancelled = false;
    let stopStream = null;
    (async () => {
      try {
        const stop = await startLowPowerPositionStream(handleSample, (streamError) => {
          if (!cancelled) setError(streamError.message);
        }, { highAccuracy: needsAccurateLocation });
        if (cancelled) {
          try { await stop?.(); } catch { /* ignore */ }
          return;
        }
        stopStream = stop;
        setStatus('active');
      } catch (streamError) {
        if (!cancelled) {
          setStatus('error');
          setError(streamError.message || 'Could not start passive location detection.');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (stopStream) {
        try { stopStream(); } catch { /* ignore */ }
        stopStream = null;
      }
    };
  }, [onboardingMode, engineReady, needsAccurateLocation, handleSample]);

  const value = useMemo(() => ({
    onboardingMode,
    status,
    error,
    snapshot,
    events,
    motion,
    statusLabel: describeState(snapshot.state),
  }), [onboardingMode, status, error, snapshot, events, motion]);

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const context = useContext(TrackingContext);
  if (!context) throw new Error('useTracking must be used inside TrackingProvider');
  return context;
}
