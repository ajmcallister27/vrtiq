import React, { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/lib/toast';
import { AuthProvider } from '@/lib/AuthContext';
import { DeviceConditionsProvider, useDeviceConditions } from '@/lib/DeviceConditions';
import { TrackingProvider, useTracking } from '@/lib/TrackingContext';
import { buildPresencePayload, getVisitorKey, readPrimaryResortId, sendPresence } from '@/lib/presence';
import TopBar from '@/components/TopBar';
import LiftBoard from '@/pages/LiftBoard';
import Glance from '@/pages/Glance';
import Admin from '@/pages/Admin';
import NotFound from '@/pages/NotFound';
import { LoginPage } from '@/components/AuthGate';

/**
 * Sends a small anonymous heartbeat while the public app is open. It powers
 * app-use counts and the admin "who is on this lift now" view. No personal
 * details are sent, and the server stores only a daily rotating hash.
 */
function usePresenceHeartbeat(enabled) {
  const location = useLocation();
  const tracking = useTracking();
  const { isOffline, batterySaver } = useDeviceConditions();
  const [visitorKey] = useState(() => getVisitorKey());
  const snapshot = tracking.snapshot || {};
  const motion = tracking.motion || null;
  const resortId = snapshot.resort_id || readPrimaryResortId(location.search);
  const onboardingMode = tracking.onboardingMode;
  const latestRef = useRef({});
  latestRef.current = { snapshot, motion, onboardingMode, resortId };
  const riding = Boolean(snapshot.state === 'RIDING_LIFT' && snapshot.lift_id);
  const heartbeatKey = [
    snapshot.state || '',
    snapshot.lift_id || '',
    snapshot.queue_entry_utc || '',
    snapshot.load_utc || '',
    snapshot.last_wait_seconds ?? '',
    resortId || '',
    onboardingMode || '',
    motion?.state || '',
    motion?.source || '',
  ].join('|');

  useEffect(() => {
    if (!enabled || isOffline || !visitorKey) return undefined;
    const send = () => {
      if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') return;
      sendPresence(buildPresencePayload({ visitorKey, ...latestRef.current }));
    };
    send();
    // While on a chair, send more often so a stopped chair reaches the server fast.
    // Outside a ride, battery saver stretches the heartbeat to two minutes.
    const timer = setInterval(send, riding ? 15_000 : (batterySaver ? 120_000 : 60_000));
    const onVisibility = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') send();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // heartbeatKey covers the snapshot and motion fields that change the payload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, isOffline, visitorKey, heartbeatKey, riding, batterySaver]);
}

function AppFrame() {
  const location = useLocation();
  const bareChrome = location.pathname === '/glance' || location.pathname === '/login' || location.pathname === '/admin';
  const publicPage = location.pathname !== '/admin' && location.pathname !== '/login';
  usePresenceHeartbeat(publicPage);
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      {!bareChrome && <TopBar />}
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<LiftBoard />} />
          <Route path="/glance" element={<Glance />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      {!bareChrome && (
        <footer className="border-t border-line bg-white/80">
          <div className="safe-bottom mx-auto flex max-w-6xl flex-col items-center gap-2 px-4 pt-5 text-center text-xs text-muted sm:flex-row sm:justify-between sm:text-left lg:px-6">
            <span>vrtIQ · Free lift wait times for riders. No account needed.</span>
            <span className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
              <Link to="/glance" className="font-semibold hover:text-ink">Glance view</Link>
              <Link to="/admin" data-testid="footer-admin-link" className="font-semibold hover:text-ink">Admin</Link>
            </span>
          </div>
        </footer>
      )}
    </div>
  );
}

const APP_BASENAME = (() => {
  const base = String(import.meta.env.BASE_URL || '/');
  if (base === '/' || base === '') return undefined;
  return base.replace(/\/$/, '');
})();

export default function App() {
  return (
    <BrowserRouter basename={APP_BASENAME}>
      <ToastProvider>
        <AuthProvider>
          <DeviceConditionsProvider>
            <TrackingProvider>
              <AppFrame />
            </TrackingProvider>
          </DeviceConditionsProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
