import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/api/client';
import { GeofenceEngine, eventSummary, STATES } from './geofence';
import { getOnboardingMode, getRoutingGoal } from './onboarding';
import { startLowPowerPositionStream } from './locationBridge';
import { isOfflineNow } from './deviceState';
import { buildOutboundWaitObservation, getSeedSession } from './seedSession';
import { useDeviceConditions } from './DeviceConditions';

const TrackingContext = createContext(null);

function describeState(state) {
  switch (state) {
    case STATES.IN_RESORT: return 'On mountain · session active';
    case STATES.IN_QUEUE: return 'In lift queue · timing';
    case STATES.RIDING_LIFT: return 'Riding lift';
    case STATES.UNLOADING_TOP: return 'Top unload';
    case STATES.SKIING_DOWNHILL: return 'Skiing downhill';
    default: return 'Outside resort';
  }
}

export function TrackingProvider({ children }) {
  const { submitObservation, speak } = useDeviceConditions();
  const [onboardingMode, setOnboardingModeState] = useState(getOnboardingMode);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);
  const [snapshot, setSnapshot] = useState({ state: STATES.OUTSIDE_RESORT, resort_id: null, lift_id: null });
  const [events, setEvents] = useState([]);
  const stopRef = useRef(null);
  const zonesRef = useRef({ resorts: [], lifts: [] });
  const sampleRef = useRef(null);
  const depsRef = useRef({ submitObservation, speak });
  depsRef.current = { submitObservation, speak };

  useEffect(() => {
    const handler = (event) => setOnboardingModeState(event.detail || null);
    window.addEventListener('vrtiq:onboarding', handler);
    return () => window.removeEventListener('vrtiq:onboarding', handler);
  }, []);

  const handleSample = useCallback(async (sample) => {
    const { submitObservation: submitObservationNow, speak: speakNow } = depsRef.current;
    if (!sampleRef.current) return;
    const result = sampleRef.current.process(sample);
    setSnapshot(result.snapshot);
    if (result.events.length === 0) return;
    const summary = eventSummary(result.events);
    setEvents((previous) => [...summary.map((line, index) => ({ id: `${Date.now()}-${index}-${Math.random()}`, line })), ...previous].slice(0, 8));

    const { lifts } = zonesRef.current;
    for (const event of result.events) {
      if (event.type === 'wait_observation') {
        const lift = lifts.find((item) => item.id === event.lift_id);
        if (!lift) continue;
        const observation = buildOutboundWaitObservation({
          lift,
          wait_seconds: event.wait_seconds,
          observed_at_utc: event.at,
          source: 'passive_geofence',
          is_offline_backfill: isOfflineNow(),
          seedSession: getSeedSession(),
        });
        submitObservationNow(observation);
      }

      if (event.type === 'top_unloaded') {
        const downhill = result.events.find((item) => item.type === 'downhill_started');
        try {
          const recommendation = await api.routing.recommend({
            resort_id: event.resort_id,
            goal: getRoutingGoal(),
            count: 1,
          });
          const primary = recommendation.primary;
          const cue = primary
            ? `${event.lift_name} unloaded. Take ${primary.lift_name} next for a ${primary.predicted_arrival_wait_minutes}-minute wait.`
            : `${event.lift_name} unloaded. No open lift meets your goal right now.`;
          speakNow(cue);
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
        } catch {
          // Offline or routing unavailable: keep the run hands-free and local.
        }
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const stop = () => {
      if (stopRef.current) {
        try { stopRef.current(); } catch { /* ignore */ }
        stopRef.current = null;
      }
    };
    if (onboardingMode !== 'location') {
      stop();
      sampleRef.current = null;
      setStatus(onboardingMode === 'fallback' ? 'manual' : 'idle');
      setError(null);
      return undefined;
    }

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
        const stopStream = await startLowPowerPositionStream(handleSample, (streamError) => {
          if (!cancelled) setError(streamError.message);
        });
        if (cancelled) {
          stopStream?.();
          return;
        }
        stopRef.current = stopStream;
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
      stop();
    };
  }, [onboardingMode, handleSample]);

  const value = useMemo(() => ({
    onboardingMode,
    status,
    error,
    snapshot,
    events,
    statusLabel: describeState(snapshot.state),
  }), [onboardingMode, status, error, snapshot, events]);

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const context = useContext(TrackingContext);
  if (!context) throw new Error('useTracking must be used inside TrackingProvider');
  return context;
}
