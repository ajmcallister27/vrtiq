import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowRight, BatteryCharging, CloudOff, FlaskConical, Loader2,
  MapPin, Play, Radio, RefreshCw, RotateCcw, Snowflake, TimerReset, Users, Volume2, Wifi, WifiOff,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/api/client';
import {
  GeofenceEngine, STATES, eventSummary, geometryBounds, geometryCentroid, pointInPolygon,
} from '@/lib/geofence';
import { isOfflineNow } from '@/lib/deviceState';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { buildOutboundWaitObservation, getSeedSession } from '@/lib/seedSession';
import { getOnboardingMode, getRoutingGoal, resetOnboardingForDemo, setOnboardingMode } from '@/lib/onboarding';
import { GOAL_LABELS, LIFT_TYPE_LABELS } from '@/lib/format';

const SIM_CLOCK_OFFSET_MS = -11 * 60_000; // keeps the whole simulated run inside live-window and future tolerances

function insideAnyLiftZone(lng, lat, lifts) {
  return lifts.some((lift) =>
    pointInPolygon(lng, lat, lift.queue_entry_geofence)
    || pointInPolygon(lng, lat, lift.chair_load_geofence)
    || pointInPolygon(lng, lat, lift.top_unload_geofence)
  );
}

function findResortEntryPoint(resort, lifts) {
  const bounds = geometryBounds(resort.perimeter_polygon);
  const centroid = geometryCentroid(resort.perimeter_polygon);
  if (!bounds || !centroid) return null;
  const candidates = [];
  const steps = 8;
  for (let row = 1; row <= steps; row += 1) {
    for (let col = 1; col <= steps; col += 1) {
      const lng = bounds.minLng + ((bounds.maxLng - bounds.minLng) * col) / (steps + 1);
      const lat = bounds.minLat + ((bounds.maxLat - bounds.minLat) * row) / (steps + 1);
      if (!pointInPolygon(lng, lat, resort.perimeter_polygon)) continue;
      if (insideAnyLiftZone(lng, lat, lifts)) continue;
      const dist = Math.hypot(lng - centroid.lng, lat - centroid.lat);
      candidates.push({ lng, lat, dist });
    }
  }
  candidates.sort((a, b) => a.dist - b.dist);
  if (candidates[0]) return { lng: candidates[0].lng, lat: candidates[0].lat };
  if (!insideAnyLiftZone(centroid.lng, centroid.lat, lifts)) return centroid;
  return null;
}

function makeLog(line, timestamp) {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, line, at: timestamp || new Date().toISOString() };
}

function Panel({ icon: Icon, title, subtitle, children, className = '' }) {
  return (
    <section className={`card p-4 sm:p-5 ${className}`}>
      <div className="mb-3 flex items-start gap-2.5">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-ink text-white">
          <Icon className="h-4 w-4" />
        </div>
        <div>
          <h2 className="font-display text-base font-bold text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-muted">{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export default function Simulator() {
  const {
    simulatedOffline, setSimulatedOffline, isOffline, batteryLevel, batterySaver, actualBattery,
    setSimulatedBattery, pendingCount, flushPendingObservations, submitObservation, speak, audioAllowed,
  } = useDeviceConditions();

  const [zones, setZones] = useState(null);
  const [zonesError, setZonesError] = useState(null);
  const [resortId, setResortId] = useState('alpental');
  const [liftId, setLiftId] = useState('');
  const [snapshot, setSnapshot] = useState({ state: STATES.OUTSIDE_RESORT, resort_id: null, lift_id: null });
  const [simNowMs, setSimNowMs] = useState(() => Date.now() + SIM_CLOCK_OFFSET_MS);
  const [logs, setLogs] = useState([]);
  const [currentStep, setCurrentStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [lastWaitResult, setLastWaitResult] = useState(null);
  const [lastObservation, setLastObservation] = useState(null);
  const [lastRoute, setLastRoute] = useState(null);
  const [audioCue, setAudioCue] = useState(null);
  const [lastArrivalResult, setLastArrivalResult] = useState(null);
  const [stalenessResult, setStalenessResult] = useState(null);
  const [stalenessError, setStalenessError] = useState(null);
  const [stalenessBusy, setStalenessBusy] = useState(false);
  const [stressResult, setStressResult] = useState(null);
  const [stressError, setStressError] = useState(null);
  const [stressBusy, setStressBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [onboardingMode, setOnboardingModeState] = useState(getOnboardingMode);

  const engineRef = useRef(null);
  const simNowRef = useRef(Date.now() + SIM_CLOCK_OFFSET_MS);

  const loadZones = useCallback(async () => {
    setZonesError(null);
    try {
      const data = await api.trackingZones();
      setZones(data);
      setResortId((previous) => (data.resorts.some((resort) => resort.id === previous) ? previous : (data.resorts[0]?.id || '')));
    } catch (error) {
      setZonesError(error?.message || 'Could not load resort geofences.');
    }
  }, []);

  useEffect(() => { loadZones(); }, [loadZones]);

  useEffect(() => {
    const handler = (event) => setOnboardingModeState(event.detail || null);
    window.addEventListener('vrtiq:onboarding', handler);
    return () => window.removeEventListener('vrtiq:onboarding', handler);
  }, []);

  const resort = useMemo(() => zones?.resorts?.find((item) => item.id === resortId) || null, [zones, resortId]);
  const resortLifts = useMemo(() => (zones?.lifts || []).filter((lift) => lift.resort_id === resortId), [zones, resortId]);

  useEffect(() => {
    if (!resort) return;
    if (resortLifts.length === 0) { setLiftId(''); return; }
    if (!resortLifts.some((lift) => lift.id === liftId)) {
      const preferred = resortLifts.find((lift) => lift.status === 'open') || resortLifts[0];
      setLiftId(preferred.id);
    }
  }, [resort, resortLifts, liftId]);

  const lift = useMemo(() => resortLifts.find((item) => item.id === liftId) || null, [resortLifts, liftId]);

  const points = useMemo(() => {
    if (!resort || !lift) return null;
    const entry = findResortEntryPoint(resort, resortLifts);
    const queue = geometryCentroid(lift.queue_entry_geofence);
    const load = geometryCentroid(lift.chair_load_geofence);
    const top = geometryCentroid(lift.top_unload_geofence);
    if (!entry || !queue || !load || !top) return null;
    const baseAlt = Number(resort.base_elevation_ft || 0) * 0.3048;
    const loadAlt = baseAlt + 25;
    const topAlt = Math.max(loadAlt + 30, baseAlt + Number(lift.vertical_feet || 300) * 0.3048);
    return { entry, queue, load, top, baseAlt, loadAlt, topAlt };
  }, [resort, lift, resortLifts]);

  const appendLogs = useCallback((lines, at) => {
    if (!lines || lines.length === 0) return;
    setLogs((previous) => [...lines.map((line) => makeLog(line, at)).reverse(), ...previous].slice(0, 60));
  }, []);

  const resetJourney = useCallback((reason = 'Journey reset.') => {
    if (zones && resort) {
      engineRef.current = new GeofenceEngine({ resorts: zones.resorts, lifts: zones.lifts });
      const next = engineRef.current.getSnapshot();
      setSnapshot(next);
    }
    const nextTime = Date.now() + SIM_CLOCK_OFFSET_MS;
    simNowRef.current = nextTime;
    setSimNowMs(nextTime);
    setCurrentStep(0);
    setLastWaitResult(null);
    setLastObservation(null);
    setLastRoute(null);
    setAudioCue(null);
    setLastArrivalResult(null);
    setLogs((previous) => [makeLog(reason), ...previous].slice(0, 60));
  }, [zones, resort]);

  // Rebuild the engine whenever the zones, resort, or lift changes.
  useEffect(() => {
    if (!zones || !resort || !lift) return;
    engineRef.current = new GeofenceEngine({ resorts: zones.resorts, lifts: zones.lifts });
    const next = engineRef.current.getSnapshot();
    setSnapshot(next);
    const nextTime = Date.now() + SIM_CLOCK_OFFSET_MS;
    simNowRef.current = nextTime;
    setSimNowMs(nextTime);
    setCurrentStep(0);
    setLastWaitResult(null);
    setLastObservation(null);
    setLastRoute(null);
    setAudioCue(null);
    setLastArrivalResult(null);
    setStalenessResult(null);
    setStalenessError(null);
    setLogs([makeLog(`Simulator ready for ${lift.name} at ${resort.name}.`)]);
  }, [zones, resort, lift]);

  const advanceClock = (nextMs) => {
    simNowRef.current = nextMs;
    setSimNowMs(nextMs);
  };

  const processPoint = useCallback((point, timestampMs, altitude, speedMps = 0) => {
    if (!engineRef.current || !point) return null;
    const result = engineRef.current.process({
      lat: point.lat,
      lng: point.lng,
      altitude,
      timestamp: timestampMs,
      speedMps,
    });
    setSnapshot(result.snapshot);
    return result;
  }, []);

  const submitWaitFromEvents = useCallback(async (events, at) => {
    const waitEvent = events.find((event) => event.type === 'wait_observation');
    const outlier = events.find((event) => event.type === 'outlier_rejected');
    if (outlier) {
      setLastWaitResult({ outlier: true, wait_seconds: outlier.wait_seconds, reason: outlier.reason });
      appendLogs([`Wait discarded as outlier: ${outlier.wait_seconds}s (${outlier.reason}).`], at);
      return;
    }
    if (!waitEvent) return;
    const observation = buildOutboundWaitObservation({
      lift,
      wait_seconds: waitEvent.wait_seconds,
      observed_at_utc: waitEvent.at,
      source: 'simulator',
      is_offline_backfill: isOfflineNow(),
      seedSession: getSeedSession(),
    });
    setLastObservation(observation);
    const result = await submitObservation(observation);
    setLastWaitResult({ outlier: false, wait_seconds: waitEvent.wait_seconds, ...result });
    if (result.queued) {
      appendLogs([`Queued outbound observation (${result.reason === 'offline' ? 'airplane mode' : result.reason === 'battery_saver' ? 'battery saver' : 'pending sync'}).`], at);
    } else if (result.resolved || result.flushed) {
      appendLogs([`Observation synced (${waitEvent.wait_seconds}s wait, zero PII).`], at);
    } else if (result.error) {
      appendLogs([`Observation not synced yet: ${result.error}`], at);
    }
  }, [appendLogs, lift, submitObservation]);

  const runStep = async (stepNumber) => {
    if (!engineRef.current || !points || !resort || !lift || busy) return;
    setBusy(true);
    try {
      if (stepNumber === 1) {
        // Fresh run: entering the perimeter auto-starts the session.
        engineRef.current.resetAll();
        const ts = Date.now() + SIM_CLOCK_OFFSET_MS + 1000;
        advanceClock(ts);
        const result = processPoint(points.entry, ts, points.baseAlt, 0);
        appendLogs(eventSummary(result.events), new Date(ts).toISOString());
        setCurrentStep(1);
      } else if (stepNumber === 2) {
        if (engineRef.current.state === STATES.OUTSIDE_RESORT) {
          appendLogs(['Enter the resort perimeter first (step 1).']);
        } else {
          const ts = simNowRef.current + 1000;
          advanceClock(ts);
          const result = processPoint(points.queue, ts, points.baseAlt, 0);
          appendLogs(eventSummary(result.events).length ? eventSummary(result.events) : ['Queue entry was not detected at the corral centroid.'], new Date(ts).toISOString());
          if (result.snapshot.state === STATES.IN_QUEUE) setCurrentStep(2);
        }
      } else if (stepNumber === 3) {
        if (engineRef.current.state !== STATES.IN_QUEUE) {
          appendLogs(['Enter the lift queue first (step 2), then walk away to test false-positive rejection.']);
        } else {
          const ts = simNowRef.current + 45_000;
          advanceClock(ts);
          const result = processPoint(points.entry, ts, points.baseAlt, 0);
          appendLogs(eventSummary(result.events), new Date(ts).toISOString());
          setCurrentStep(3);
        }
      } else if (stepNumber === 4) {
        const waitMs = 90_000 + ((lift.id.length * 1700 + 4321) % 105_000);
        if (engineRef.current.state === STATES.IN_QUEUE && engineRef.current.queueEntryAtMs) {
          const loadAt = Math.max(simNowRef.current + 1000, engineRef.current.queueEntryAtMs + waitMs);
          advanceClock(loadAt);
          const result = processPoint(points.load, loadAt, points.loadAlt, 2.4);
          appendLogs(eventSummary(result.events), new Date(loadAt).toISOString());
          await submitWaitFromEvents(result.events, new Date(loadAt).toISOString());
          if (result.snapshot.state === STATES.RIDING_LIFT) setCurrentStep(4);
        } else {
          appendLogs(['Corral timer inactive — re-entering the queue automatically, then boarding the chairlift.']);
          const queueAt = simNowRef.current + 1000;
          advanceClock(queueAt);
          const queueResult = processPoint(points.queue, queueAt, points.baseAlt, 0);
          appendLogs(eventSummary(queueResult.events), new Date(queueAt).toISOString());
          const loadAt = queueAt + waitMs;
          advanceClock(loadAt);
          const loadResult = processPoint(points.load, loadAt, points.loadAlt, 2.4);
          appendLogs(eventSummary(loadResult.events), new Date(loadAt).toISOString());
          await submitWaitFromEvents(loadResult.events, new Date(loadAt).toISOString());
          if (loadResult.snapshot.state === STATES.RIDING_LIFT) setCurrentStep(4);
        }
      } else if (stepNumber === 5) {
        if (engineRef.current.state !== STATES.RIDING_LIFT) {
          appendLogs(['Board the chairlift first (step 4), then reach the top unload terminal.']);
        } else {
          const rideMs = Math.min(10.5, Math.max(1, Number(lift.ride_time_minutes) || 5)) * 60_000;
          const topAt = simNowRef.current + rideMs;
          advanceClock(topAt);
          const result = processPoint(points.top, topAt, points.topAlt, 8.4);
          appendLogs(eventSummary(result.events), new Date(topAt).toISOString());
          const downhill = result.events.find((event) => event.type === 'downhill_started');
          setCurrentStep(5);

          const arrivalAt = new Date(Math.min(topAt, Date.now() + 20_000)).toISOString();
          try {
            const recommendation = await api.routing.recommend({ resort_id: resort.id, goal: getRoutingGoal(), count: 1, preview: true });
            setLastRoute(recommendation);
            const primary = recommendation.primary;
            const cue = primary
              ? `${lift.name} is ${lastWaitResult?.wait_seconds ? Math.max(1, Math.round(lastWaitResult.wait_seconds / 60)) : 0} minutes. Take ${primary.lift_name} next for a ${primary.predicted_arrival_wait_minutes}-minute wait.`
              : `${lift.name} unloaded. ${recommendation.message}`;
            const spoke = speak(cue);
            setAudioCue({ text: cue, spoke });
            appendLogs([`Next-run route: ${primary ? `${primary.lift_name} (${primary.predicted_arrival_wait_minutes} min)` : recommendation.message}`], new Date(topAt).toISOString());
            if (primary) {
              const arrivalObservation = {
                kind: 'downhill_arrival',
                lift_id: primary.lift_id,
                arrived_at_utc: arrivalAt,
                velocity_mps: downhill?.velocity_mps ?? 8.4,
                source: 'simulator',
                is_offline_backfill: isOfflineNow(),
              };
              const arrivalResult = await submitObservation(arrivalObservation);
              setLastArrivalResult(arrivalResult);
            }
          } catch (error) {
            const cue = `${lift.name} unloaded. Routing will resume when you are back online.`;
            setAudioCue({ text: cue, spoke: speak(cue) });
            setLastRoute(null);
            appendLogs([`Routing unavailable: ${error?.message || 'offline'}`], new Date(topAt).toISOString());
          }
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    resetJourney(`Journey reset for ${lift?.name || 'selected lift'}.`);
  };

  const handleAirplaneToggle = async () => {
    const next = !simulatedOffline;
    setSimulatedOffline(next);
    if (!next) {
      setSyncMessage('Reconnected. Flushing pending observations…');
      const result = await flushPendingObservations();
      const syncedCount = result.resolved || result.flushed || 0;
      setSyncMessage(syncedCount > 0
        ? `Auto-sync complete: ${syncedCount} observation${syncedCount === 1 ? '' : 's'} flushed.`
        : 'Back online. No pending observations to flush.');
      if (syncedCount > 0) {
        appendLogs([`Observation synced (${syncedCount} queued observation${syncedCount === 1 ? '' : 's'} flushed after reconnect, zero PII).`], new Date().toISOString());
      }
    } else {
      setSyncMessage('Airplane mode on. Board data stays cached; new observations queue locally.');
    }
  };

  const handleSyncNow = async () => {
    const result = await flushPendingObservations();
    if (result.offline) setSyncMessage('Still offline — observations stay queued.');
    else if (result.paused) setSyncMessage('Battery below 20% — uploads paused until the battery recovers.');
    else if (result.error) setSyncMessage(`Sync failed: ${result.error}`);
    else setSyncMessage(result.resolved > 0 ? `Synced ${result.resolved} pending observation${result.resolved === 1 ? '' : 's'}.` : 'Nothing pending to sync.');
  };

  const handleBatteryChange = (event) => {
    const next = Number(event.target.value);
    setSimulatedBattery(next);
    setSyncMessage(next < 20 ? 'Battery saver active: background uploads and audio cues are paused.' : 'Battery saver off. Pending uploads resume automatically.');
  };

  const handleStaleness = async () => {
    if (!lift || !resort) return;
    if (isOffline) { setStalenessError('Staleness time-travel needs a connection to recalculate states.'); return; }
    setStalenessBusy(true);
    setStalenessError(null);
    try {
      const result = await api.simulator.staleness({ lift_id: lift.id });
      setStalenessResult(result);
    } catch (error) {
      setStalenessResult(null);
      setStalenessError(error?.message || 'Could not fast-forward the observations.');
    } finally {
      setStalenessBusy(false);
    }
  };

  const handleStressTest = async () => {
    if (!resort) return;
    if (isOffline) { setStressError('The 100-rider stress test needs a connection.'); return; }
    setStressBusy(true);
    setStressError(null);
    try {
      const result = await api.routing.recommend({ resort_id: resort.id, goal: 'balanced', count: 100, preview: true });
      setStressResult(result);
    } catch (error) {
      setStressError(error?.message || 'Stress test failed.');
      setStressResult(null);
    } finally {
      setStressBusy(false);
    }
  };

  const handleOnboardingChange = (mode) => {
    setOnboardingMode(mode);
    setOnboardingModeState(mode);
  };

  const steps = [
    { number: 1, testId: 'sim-step-perimeter', label: 'Enter Resort Perimeter', hint: 'Auto-starts the ride session', icon: MapPin },
    { number: 2, testId: 'sim-step-queue', label: 'Enter Lift Queue Corral', hint: 'Starts the queue timer', icon: TimerReset },
    { number: 3, testId: 'sim-step-walkaway', label: 'Walk Away (No Uphill Gain)', hint: 'Verifies false-positive rejection', icon: ArrowRight },
    { number: 4, testId: 'sim-step-board', label: 'Board Chairlift (+Uphill Elevation)', hint: 'Computes wait, strips PII, sends observation', icon: Snowflake },
    { number: 5, testId: 'sim-step-top', label: 'Reach Top Unload Terminal', hint: 'Triggers next-run routing + audio cue', icon: Volume2 },
  ];

  const chartData = stressResult?.distribution || [];

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">
            <FlaskConical className="h-3.5 w-3.5" />
            Admin / Dev simulator
          </div>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Mountain &amp; Telemetry Simulator</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Validate passive geofencing, dead-zone caching, cold-weather battery saving, the 15-minute staleness cutoff, and 100-rider anti-herding routing without driving to a resort.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/" className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-canvas">Open board</Link>
          <Link to="/admin" className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">Admin portal</Link>
        </div>
      </div>

      {zonesError && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-peakfill px-4 py-3 text-sm font-medium text-peaktext">
          <span>{zonesError}</span>
          <button type="button" onClick={loadZones} className="rounded-full bg-white px-3 py-1.5 text-xs font-bold">Retry</button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Panel icon={Play} title="Virtual Rider Journey" subtitle="Inject simulated GPS checkpoints into the same geofence state machine used by the consumer app.">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-muted">
                Resort
                <select
                  data-testid="sim-resort-select"
                  value={resortId}
                  onChange={(event) => { setResortId(event.target.value); setCurrentStep(0); }}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink focus:border-skyborder focus:outline-none"
                >
                  {(zones?.resorts || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-muted">
                Lift
                <select
                  data-testid="sim-lift-select"
                  value={liftId}
                  onChange={(event) => { setLiftId(event.target.value); setCurrentStep(0); }}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink focus:border-skyborder focus:outline-none"
                >
                  {resortLifts.map((item) => (
                    <option key={item.id} value={item.id}>{item.name} · {item.status.replace('_', ' ')}</option>
                  ))}
                </select>
              </label>
            </div>

            {lift && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-medium text-muted">
                <span className="rounded-full bg-canvas px-2.5 py-1 ring-1 ring-line">{LIFT_TYPE_LABELS[lift.lift_type] || lift.lift_type}</span>
                <span className="rounded-full bg-canvas px-2.5 py-1 ring-1 ring-line">{Number(resort?.base_elevation_ft || 0).toLocaleString()} ft base</span>
                <span className="rounded-full bg-canvas px-2.5 py-1 ring-1 ring-line">{Number(resort?.summit_elevation_ft || 0).toLocaleString()} ft summit</span>
                <button type="button" data-testid="sim-reset" onClick={handleReset} className="ml-auto inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas">
                  <RotateCcw className="h-3.5 w-3.5" /> Reset journey
                </button>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-2">
              {steps.map(({ number, testId, label, hint, icon: Icon }) => (
                <button
                  key={number}
                  type="button"
                  data-testid={testId}
                  disabled={!points || busy}
                  onClick={() => runStep(number)}
                  className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    currentStep === number
                      ? 'border-skyborder bg-skyfill text-skytext'
                      : 'border-line bg-white text-ink hover:border-skyborder hover:bg-skyfill/30'
                  }`}
                >
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${currentStep === number ? 'bg-skytext text-white' : 'bg-ink text-white'}`}>
                    {busy && currentStep === number ? <Loader2 className="h-4 w-4 animate-spin" /> : number}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{number}. {label}</span>
                    <span className="block text-xs font-medium text-muted">{hint}</span>
                  </span>
                  <Icon className="h-4 w-4 shrink-0 text-muted" />
                </button>
              ))}
            </div>

            {/* Live state */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-line bg-canvas/70 p-3.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Geofence state machine</div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span data-testid="sim-state" className="rounded-full bg-ink px-3 py-1 font-mono text-xs font-bold text-white">{snapshot.state}</span>
                  <span className="text-xs font-medium text-muted">Sim clock {new Date(simNowMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span>
                </div>
                <div className="mt-2 text-xs text-muted">
                  {snapshot.lift_id ? `Tracking ${snapshot.lift_id}` : 'No active lift timer'}
                  {snapshot.queue_entry_utc && snapshot.state === STATES.IN_QUEUE ? ` · queued at ${new Date(snapshot.queue_entry_utc).toLocaleTimeString()}` : ''}
                </div>
              </div>
              <div className="rounded-2xl border border-line bg-canvas/70 p-3.5">
                <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Last wait observation</div>
                <div data-testid="sim-wait-result" className="mt-1.5 text-sm font-bold text-ink">
                  {lastWaitResult
                    ? lastWaitResult.outlier
                      ? `Rejected outlier (${lastWaitResult.reason})`
                      : `${lastWaitResult.wait_seconds}s observed · ${lastWaitResult.queued ? `queued (${lastWaitResult.reason})` : lastWaitResult.error ? 'not synced yet' : 'synced to forecast engine'}`
                    : 'Run steps 2–4 to record a wait.'}
                </div>
                {lastObservation && (
                  <pre data-testid="sim-payload-preview" className="mt-2 max-h-28 overflow-auto rounded-lg bg-ink p-2 text-[10px] leading-relaxed text-slate-100">{JSON.stringify(lastObservation, null, 2)}</pre>
                )}
              </div>
            </div>

            {(lastRoute || audioCue) && (
              <div className="mt-3 rounded-2xl border border-sky-200 bg-skyfill/50 p-3.5" data-testid="sim-route-result">
                <div className="text-[11px] font-bold uppercase tracking-wide text-skytext">Next-run routing + helmet audio</div>
                {lastRoute?.primary ? (
                  <div className="mt-1 text-sm font-bold text-ink">
                    {lastRoute.primary.lift_name} · {lastRoute.primary.predicted_arrival_wait_minutes} min projected wait · {lastRoute.primary.reason}
                  </div>
                ) : lastRoute ? (
                  <div className="mt-1 text-sm font-semibold text-ink">{lastRoute.message}</div>
                ) : null}
                {audioCue && (
                  <div className="mt-1.5 flex items-start gap-2 text-xs font-medium text-ink" data-testid="sim-audio-cue">
                    <Volume2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-skytext" />
                    <span>
                      “{audioCue.text}” · {audioCue.spoke ? 'spoken via helmet audio' : batterySaver ? 'audio paused for battery saver' : 'speech synthesis unavailable or muted'}
                      {lastArrivalResult ? ` · downhill arrival ${lastArrivalResult.queued ? 'queued' : 'sent'}` : ''}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted">Event log</span>
                <span className="text-[11px] text-muted">Goal for step 5: {GOAL_LABELS[getRoutingGoal()]}</span>
              </div>
              <div data-testid="sim-event-log" className="max-h-52 space-y-1.5 overflow-auto rounded-2xl border border-line bg-canvas/60 p-3 font-mono text-[11px] leading-relaxed text-slate-700">
                {logs.length === 0 ? (
                  <div className="text-muted">No events yet. Start with step 1.</div>
                ) : logs.map((log) => (
                  <div key={log.id} data-testid="sim-log-line" className="flex gap-2">
                    <span className="shrink-0 text-slate-400">{new Date(log.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                    <span>{log.line}</span>
                  </div>
                ))}
              </div>
            </div>
          </Panel>

          <Panel icon={Users} title="100-Rider Anti-Herding Stress Test" subtitle="Simulates 100 riders unloading at the top simultaneously. Capacity-weighted routing updates effective_wait after every assignment.">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="sim-stress-button"
                onClick={handleStressTest}
                disabled={stressBusy || !resort}
                className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {stressBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />}
                Run 100-rider stress test
              </button>
              {stressResult && (
                <span className="text-xs font-semibold text-muted">
                  {stressResult.message} · rolling {stressResult.window_minutes}-minute window · preview only, active riders unchanged
                </span>
              )}
            </div>
            {stressError && <p className="mt-3 text-sm font-medium text-peaktext">{stressError}</p>}
            {stressResult && (
              <div data-testid="sim-stress-result" className="mt-4">
                {chartData.length === 0 ? (
                  <p className="text-sm font-medium text-muted">No open lifts qualified for this run.</p>
                ) : (
                  <>
                    <div className="h-60 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                          <XAxis dataKey="lift_name" tick={{ fontSize: 11, fill: '#64748B' }} interval={0} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                          <Tooltip formatter={(value) => [`${value} riders`, 'Assigned']} contentStyle={{ borderRadius: 12, borderColor: '#E2E8F0', fontSize: 12 }} />
                          <Bar dataKey="riders" radius={[8, 8, 0, 0]}>
                            {chartData.map((entry, index) => (
                              <Cell key={entry.lift_id} fill={['#0F172A', '#0284C7', '#38BDF8', '#15803D', '#B45309'][index % 5]} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="mt-3 space-y-2">
                      {chartData.map((entry) => (
                        <div key={entry.lift_id} data-testid={`stress-row-${entry.lift_id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas/60 px-3 py-2 text-sm">
                          <span className="font-bold text-ink">{entry.lift_name}</span>
                          <span className="font-semibold tabular-nums text-ink">{entry.riders} riders <span className="text-muted">({entry.share_pct}%)</span></span>
                          <span className="text-xs text-muted">
                            {entry.predicted_arrival_wait_minutes} min base + load → {entry.effective_wait_after_minutes} min effective · {entry.uphill_capacity_per_hour}/hr
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </Panel>
        </div>

        {/* Edge conditions */}
        <div className="space-y-4">
          <Panel icon={CloudOff} title="Edge Conditions" subtitle="Change device conditions to verify offline caching, battery saving, and staleness fallback.">
            <div className="rounded-2xl border border-line bg-canvas/60 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-ink">Simulated Airplane Mode</div>
                  <div className="text-xs text-muted">Dead-zone queue in IndexedDB, auto-sync on reconnect</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={simulatedOffline}
                  aria-label="Toggle simulated airplane mode"
                  data-testid="sim-airplane-toggle"
                  onClick={handleAirplaneToggle}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition ${simulatedOffline ? 'bg-ink' : 'bg-slate-300'}`}
                >
                  <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${simulatedOffline ? 'left-6' : 'left-1'}`} />
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs font-semibold">
                <span data-testid="sim-network-status" className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${isOffline ? 'bg-peakfill text-peaktext' : 'bg-walkon text-walkontext'}`}>
                  {isOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
                  {isOffline ? 'Offline · cached board' : 'Online'}
                </span>
                <span data-testid="sim-pending-count" className="rounded-full border border-line bg-white px-2.5 py-1 text-muted">{pendingCount} pending</span>
                <button type="button" data-testid="sim-sync-now" onClick={handleSyncNow} className="ml-auto inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-ink hover:bg-canvas">
                  <RefreshCw className="h-3 w-3" /> Sync now
                </button>
              </div>
              {syncMessage && <p data-testid="sim-sync-message" className="mt-2 text-xs font-medium leading-relaxed text-muted">{syncMessage}</p>}
            </div>

            <div className="mt-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-ink">Simulated Battery</div>
                  <div className="text-xs text-muted">Below 20% pauses uploads + audio</div>
                </div>
                <span data-testid="sim-battery-value" className={`rounded-full px-2.5 py-1 text-xs font-bold ${batterySaver ? 'bg-peakfill text-peaktext' : 'bg-walkon text-walkontext'}`}>{batteryLevel}%</span>
              </div>
              <input
                type="range"
                min="5"
                max="100"
                step="1"
                value={batteryLevel}
                data-testid="sim-battery-slider"
                aria-label="Simulated battery level"
                onChange={handleBatteryChange}
                className="mt-3 w-full accent-[#0F172A]"
              />
              <div className="mt-1 flex items-center justify-between text-[10px] font-medium text-muted">
                <span>5%</span>
                <span>20% cutoff</span>
                <span>100%</span>
              </div>
              {batterySaver && (
                <div data-testid="sim-battery-status" className="mt-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-modfill px-3 py-2 text-xs font-semibold text-modtext">
                  <BatteryCharging className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Cold-Weather Battery Saver Active (&lt;20%). Background uploads and audio cues are paused; the board stays live and checkpoints keep local timestamps.
                </div>
              )}
              {actualBattery !== null && (
                <button type="button" onClick={() => { setSimulatedBattery(null); setSyncMessage('Using the device battery reading again.'); }} className="mt-2 text-[11px] font-semibold text-skytext hover:underline">
                  Use device battery reading ({actualBattery}%)
                </button>
              )}
            </div>

            <div className="mt-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
              <div className="text-sm font-bold text-ink">15-Minute Time-Travel</div>
              <div className="mt-0.5 text-xs text-muted">Simulates aging recent observations for {lift?.name || 'the selected lift'} by 16 minutes inside a rolled-back preview. Live readings become predictive forecasts without changing live data.</div>
              <button
                type="button"
                data-testid="sim-staleness-button"
                onClick={handleStaleness}
                disabled={stalenessBusy || !lift}
                className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {stalenessBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <TimerReset className="h-4 w-4" />}
                Fast-forward 16 min · test staleness
              </button>
              {stalenessResult && (
                <div data-testid="sim-staleness-result" className="mt-2.5 rounded-xl border border-sky-200 bg-skyfill/60 px-3 py-2 text-xs font-semibold text-skytext">
                  {stalenessResult.before_mode || 'predictive_forecast'} → {stalenessResult.after_mode} · shifted {stalenessResult.shifted_observations} observation{stalenessResult.shifted_observations === 1 ? '' : 's'} · now {stalenessResult.state.displayed_wait_minutes} min at {stalenessResult.state.confidence_score * 100}% confidence
                </div>
              )}
              {stalenessResult?.before_mode === 'predictive_forecast' && (
                <p className="mt-1.5 text-[11px] font-medium text-muted">This lift was already forecasting. Pick a live lift such as Armstrong Express, Chair 2, or Julie’s to watch live → forecast.</p>
              )}
              {stalenessError && <p className="mt-2 text-xs font-medium text-peaktext">{stalenessError}</p>}
            </div>
          </Panel>

          <Panel icon={Radio} title="Onboarding & Dev Toolbar" subtitle="Switch consumer tracking mode or replay the privacy modal.">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="sim-onboarding-location"
                onClick={() => handleOnboardingChange('location')}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold ${onboardingMode === 'location' ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-white text-ink'}`}
              >
                Use location mode
              </button>
              <button
                type="button"
                data-testid="sim-onboarding-fallback"
                onClick={() => handleOnboardingChange('fallback')}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold ${onboardingMode === 'fallback' ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-white text-ink'}`}
              >
                Use fallback mode
              </button>
            </div>
            <button
              type="button"
              data-testid="sim-replay-onboarding"
              onClick={() => { resetOnboardingForDemo(); setOnboardingModeState(null); }}
              className="mt-2 w-full rounded-xl border border-line bg-white px-3 py-2 text-xs font-semibold text-muted hover:text-ink"
            >
              Reset privacy onboarding
            </button>
            {onboardingMode === 'location' && (
              <p className="mt-2 flex items-start gap-1.5 text-[11px] font-medium text-muted">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Real browser geolocation asks for permission and runs a low-power watch. Use the journey stepper for deterministic geofence tests.
              </p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
