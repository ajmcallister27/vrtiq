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
import {
  completeRide, correctRide, createRide, deleteRide, findRideForLift, getActiveRide, getRidesSnapshot,
} from './rideLog';

const TrackingContext = createContext(null);
const EMPTY_ZONES = { resorts: [], lifts: [], connections: [] };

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

function elevationFeet(baseFeet, topFeet) {
  const base = Number(baseFeet);
  const top = Number(topFeet);
  if (!Number.isFinite(base) || !Number.isFinite(top)) return null;
  return Math.max(0, Math.round(top - base));
}

export function TrackingProvider({ children }) {
  const { submitObservation, speak } = useDeviceConditions();
  const [onboardingMode, setOnboardingModeState] = useState(getOnboardingMode);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);
  const [snapshot, setSnapshot] = useState({ state: STATES.OUTSIDE_RESORT, resort_id: null, lift_id: null, needs_accurate_location: false });
  const [zones, setZones] = useState(EMPTY_ZONES);
  const [events, setEvents] = useState([]);
  const [motion, setMotion] = useState(emptyMotionSnapshot);
  const [engineReady, setEngineReady] = useState(false);
  const zonesRef = useRef(EMPTY_ZONES);
  const sampleRef = useRef(null);
  const activeRideIdRef = useRef(null);
  const lastSampleRef = useRef(null);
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

  const updateSnapshot = useCallback((next) => {
    setSnapshot((previous) => (
      previous.state === next.state
      && previous.resort_id === next.resort_id
      && previous.lift_id === next.lift_id
      && previous.queue_side === next.queue_side
      && previous.queue_entry_utc === next.queue_entry_utc
      && previous.load_utc === next.load_utc
      && previous.last_wait_seconds === next.last_wait_seconds
      && previous.needs_accurate_location === next.needs_accurate_location
      && previous.manual === next.manual
      && previous.ride_gain_m === next.ride_gain_m
        ? previous
        : next
    ));
  }, []);

  const startRideFromEvent = useCallback((event, { manageRideLog = true } = {}) => {
    if (!manageRideLog) return;
    const lift = zonesRef.current.lifts.find((item) => item.id === event.lift_id);
    const resort = zonesRef.current.resorts.find((item) => item.id === event.resort_id);
    const previousActive = getActiveRide();
    if (previousActive) {
      completeRide(previousActive.id, { ended_by: 'new_ride' });
    }
    const ride = createRide({
      resort_id: event.resort_id || lift?.resort_id || null,
      resort_name: event.resort_name || resort?.name || '',
      lift_id: event.lift_id,
      lift_name: event.lift_name || lift?.name || 'Unknown lift',
      status: 'riding',
      source: event.manual ? 'manual' : 'automatic',
      queue_entry_utc: event.queue_entry_utc || null,
      load_utc: event.load_utc || event.at,
      detected_wait_seconds: event.type === 'wait_observation' ? event.wait_seconds : null,
      wait_seconds: event.wait_seconds ?? null,
      wait_source: event.wait_seconds !== null && event.wait_seconds !== undefined && event.type === 'wait_observation' ? 'auto' : null,
      elevation_gain_m: event.elevation_gain_m ?? null,
    });
    activeRideIdRef.current = ride.id;
  }, []);

  const finishRideFromEvent = useCallback((event, { manageRideLog = true } = {}) => {
    if (!manageRideLog) return;
    const rides = getRidesSnapshot();
    const active = (activeRideIdRef.current && rides.find((ride) => ride.id === activeRideIdRef.current && ride.status === 'riding'))
      || findRideForLift(event.lift_id, event.at)
      || getActiveRide();
    if (active) {
      completeRide(active.id, {
        top_unload_utc: event.at,
        detected_wait_seconds: event.wait_seconds ?? active.detected_wait_seconds,
        wait_seconds: event.wait_seconds ?? null,
        wait_source: event.wait_seconds !== null && event.wait_seconds !== undefined ? 'auto' : active.wait_source,
        detected_ride_seconds: event.ride_seconds ?? null,
        ride_seconds: event.ride_seconds ?? null,
        ride_source: event.ride_seconds !== null && event.ride_seconds !== undefined ? 'auto' : active.ride_source,
        elevation_gain_m: event.elevation_gain_m ?? active.elevation_gain_m,
        ended_by: event.reason || 'top_unload',
      });
    } else {
      createRide({
        resort_id: event.resort_id || null,
        resort_name: event.resort_name || '',
        lift_id: event.lift_id || null,
        lift_name: event.lift_name || 'Unknown lift',
        status: 'completed',
        source: event.manual ? 'manual' : 'automatic',
        queue_entry_utc: event.queue_entry_utc || null,
        load_utc: event.load_utc || event.at,
        top_unload_utc: event.at,
        detected_wait_seconds: event.wait_seconds ?? null,
        wait_seconds: event.wait_seconds ?? null,
        wait_source: event.wait_seconds !== null && event.wait_seconds !== undefined ? 'auto' : null,
        detected_ride_seconds: event.ride_seconds ?? null,
        ride_seconds: event.ride_seconds ?? null,
        ride_source: event.ride_seconds !== null && event.ride_seconds !== undefined ? 'auto' : null,
        elevation_gain_m: event.elevation_gain_m ?? null,
        ended_by: event.reason || 'top_unload',
      });
    }
    activeRideIdRef.current = null;
  }, []);

  const applyResult = useCallback(async (result, { sample = null, manageRideLog = true } = {}) => {
    const { submitObservation: submitObservationNow, speak: speakNow } = depsRef.current;
    updateSnapshot(result.snapshot);
    if (result.events.length === 0) return;
    const summary = eventSummary(result.events);
    setEvents((previous) => [...summary.map((line, index) => ({ id: `${Date.now()}-${index}-${Math.random()}`, line })), ...previous].slice(0, 8));

    const { lifts } = zonesRef.current;
    for (const event of result.events) {
      if (event.type === 'wait_observation') {
        const lift = lifts.find((item) => item.id === event.lift_id);
        if (lift) {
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
        startRideFromEvent(event, { manageRideLog });
      }

      if (event.type === 'ride_started') {
        startRideFromEvent(event, { manageRideLog });
      }

      if (event.type === 'ride_ended' && manageRideLog) {
        const rides = getRidesSnapshot();
        const active = activeRideIdRef.current
          ? rides.find((ride) => ride.id === activeRideIdRef.current && ride.status === 'riding')
          : null;
        if (active) {
          completeRide(active.id, {
            ended_by: event.reason || 'ended',
            ...(event.elevation_gain_m !== undefined ? { elevation_gain_m: event.elevation_gain_m } : {}),
          });
        }
        activeRideIdRef.current = null;
      }

      if (event.type === 'top_unloaded') {
        finishRideFromEvent(event, { manageRideLog });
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
    return sample;
  }, [finishRideFromEvent, startRideFromEvent, updateSnapshot]);

  const handleSample = useCallback(async (sample) => {
    if (!sampleRef.current) return;
    const result = sampleRef.current.process(sample);
    lastSampleRef.current = result.sample || sample;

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

    await applyResult(result, { sample });
  }, [applyResult, publishMotion]);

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
  // The engine sets needs_accurate_location when a fix lands near or inside a resort.
  const needsAccurateLocation = onboardingMode === 'location'
    && snapshot.needs_accurate_location === true;

  // Load zones and create the geofence engine once for each location session.
  // Changing GPS accuracy later must keep this engine so the resort, lift
  // timers, and wait estimate do not reset.
  useEffect(() => {
    let cancelled = false;
    if (onboardingMode !== 'location') {
      sampleRef.current = null;
      zonesRef.current = EMPTY_ZONES;
      setZones(EMPTY_ZONES);
      lastSampleRef.current = null;
      activeRideIdRef.current = null;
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
        const loadedZones = await api.trackingZones();
        const normalizedZones = {
          resorts: loadedZones?.resorts || [],
          lifts: loadedZones?.lifts || [],
          connections: loadedZones?.connections || [],
        };
        if (cancelled) return;
        zonesRef.current = normalizedZones;
        setZones(normalizedZones);
        const engine = new GeofenceEngine({ resorts: normalizedZones.resorts, lifts: normalizedZones.lifts });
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

  // Rider correction for the live card: switch lift, start a manual queue, or
  // put the rider on a chosen chair. Wait and elevation estimates stay local.
  const fixCurrent = useCallback(async ({
    liftId, phase = 'riding', waitMinutes = null, rideMinutes = null,
    estimatedBaseElevationFt = null, estimatedTopElevationFt = null, estimateBasis = null, note = '',
  } = {}) => {
    const engine = sampleRef.current;
    if (!engine || !liftId) return;
    const lift = zonesRef.current.lifts.find((item) => item.id === liftId);
    const resort = zonesRef.current.resorts.find((item) => item.id === lift?.resort_id);
    if (!lift) return;
    const parsedWait = waitMinutes === '' || waitMinutes === null || waitMinutes === undefined ? null : Number(waitMinutes);
    const waitSeconds = Number.isFinite(parsedWait) ? Math.max(0, Math.round(parsedWait * 60)) : null;
    const parsedRide = rideMinutes === '' || rideMinutes === null || rideMinutes === undefined ? null : Number(rideMinutes);
    const rideSeconds = Number.isFinite(parsedRide) ? Math.max(0, Math.round(parsedRide * 60)) : null;
    const baseFt = estimatedBaseElevationFt === '' || estimatedBaseElevationFt === null || estimatedBaseElevationFt === undefined ? null : Number(estimatedBaseElevationFt);
    const topFt = estimatedTopElevationFt === '' || estimatedTopElevationFt === null || estimatedTopElevationFt === undefined ? null : Number(estimatedTopElevationFt);
    const verticalFeet = elevationFeet(baseFt, topFt);
    const previousActive = getActiveRide();
    const previousActiveId = activeRideIdRef.current;
    const altitude = Number(lastSampleRef.current?.altitude);
    const result = engine.startManualState(lift.id, {
      phase,
      atMs: Date.now(),
      altitude: Number.isFinite(altitude) ? altitude : null,
      waitSeconds: phase === 'riding' ? waitSeconds : null,
    });
    const started = result.events.find((event) => event.type === 'ride_started');

    if (phase === 'queue') {
      if (previousActive && previousActive.id === previousActiveId) deleteRide(previousActive.id);
      activeRideIdRef.current = null;
    } else if (started) {
      if (previousActive && previousActive.id === previousActiveId) {
        correctRide(previousActive.id, {
          lift_id: lift.id,
          lift_name: lift.name,
          resort_id: lift.resort_id,
          resort_name: resort?.name || previousActive.resort_name,
          wait_seconds: waitSeconds ?? started.wait_seconds ?? null,
          ride_seconds: rideSeconds,
          estimated_base_elevation_ft: baseFt,
          estimated_top_elevation_ft: topFt,
          estimate_basis: estimateBasis || (verticalFeet !== null ? 'elevation' : 'timer'),
          note,
          source: 'manual',
        });
        activeRideIdRef.current = previousActive.id;
      } else {
        const ride = createRide({
          resort_id: lift.resort_id,
          resort_name: resort?.name || '',
          lift_id: lift.id,
          lift_name: lift.name,
          status: 'riding',
          source: 'manual',
          queue_entry_utc: started.queue_entry_utc,
          load_utc: started.load_utc,
          detected_wait_seconds: null,
          wait_seconds: waitSeconds ?? started.wait_seconds ?? null,
          wait_source: waitSeconds !== null ? 'user' : (started.wait_seconds !== null ? 'auto' : null),
          detected_ride_seconds: null,
          ride_seconds: rideSeconds,
          ride_source: rideSeconds !== null ? 'user' : null,
          elevation_gain_m: null,
          estimated_base_elevation_ft: baseFt,
          estimated_top_elevation_ft: topFt,
          estimated_vertical_feet: verticalFeet,
          estimate_basis: waitSeconds !== null || verticalFeet !== null ? (estimateBasis || (verticalFeet !== null ? 'elevation' : 'timer')) : (estimateBasis || null),
          note,
          corrected: waitSeconds !== null || verticalFeet !== null || Boolean(note),
        });
        activeRideIdRef.current = ride.id;
      }
    }
    await applyResult(result, { sample: lastSampleRef.current, manageRideLog: false });
  }, [applyResult]);

  const finishCurrentRide = useCallback(async () => {
    const engine = sampleRef.current;
    if (!engine) return;
    const result = engine.finishCurrentRide({ atMs: Date.now() });
    if (result.events.length === 0) return;
    await applyResult(result, { sample: lastSampleRef.current });
  }, [applyResult]);

  const clearCurrent = useCallback(async () => {
    const engine = sampleRef.current;
    if (!engine) return;
    const activeId = activeRideIdRef.current;
    const active = activeId ? getRidesSnapshot().find((ride) => ride.id === activeId) : getActiveRide();
    if (active && active.status === 'riding') deleteRide(active.id);
    activeRideIdRef.current = null;
    const result = engine.clearCurrentState({ atMs: Date.now() });
    await applyResult(result, { sample: lastSampleRef.current, manageRideLog: false });
  }, [applyResult]);

  const currentLift = snapshot.lift_id ? zones.lifts.find((lift) => lift.id === snapshot.lift_id) || null : null;
  const currentResort = snapshot.resort_id ? zones.resorts.find((resort) => resort.id === snapshot.resort_id) || null : null;

  const value = useMemo(() => ({
    onboardingMode,
    status,
    error,
    snapshot,
    zones,
    currentLift,
    currentResort,
    events,
    motion,
    statusLabel: describeState(snapshot.state),
    fixCurrent,
    finishCurrentRide,
    clearCurrent,
  }), [onboardingMode, status, error, snapshot, zones, currentLift, currentResort, events, motion, fixCurrent, finishCurrentRide, clearCurrent]);

  return <TrackingContext.Provider value={value}>{children}</TrackingContext.Provider>;
}

export function useTracking() {
  const context = useContext(TrackingContext);
  if (!context) throw new Error('useTracking must be used inside TrackingProvider');
  return context;
}
