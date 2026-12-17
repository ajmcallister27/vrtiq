import React, { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/lib/toast';
import { AuthProvider } from '@/lib/AuthContext';
import { DeviceConditionsProvider, useDeviceConditions } from '@/lib/DeviceConditions';
import { TrackingProvider, useTracking } from '@/lib/TrackingContext';
import { ThemeProvider } from '@/lib/ThemeContext';
import { buildPresencePayload, getVisitorKey, readPrimaryResortId, sendPresence } from '@/lib/presence';
import {
  getBackgroundLocationState, isNativeBackgroundSupported, requestBackgroundLocationAccess,
} from '@/lib/backgroundLocation';
import TopBar from '@/components/TopBar';
import Footer from '@/components/Footer';
import Home from '@/pages/Home';
import LiftBoard from '@/pages/LiftBoard';
import Privacy from '@/pages/Privacy';
import Contact from '@/pages/Contact';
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

/**
 * Once native location tracking starts, ask for "Allow all the time" right
 * away. This runs on every page so the prompt is not missed when onboarding
 * happens on At a glance.
 */
function useAutoBackgroundLocationRequest() {
  const tracking = useTracking();
  const requestedRef = useRef(false);
  useEffect(() => {
    if (!isNativeBackgroundSupported() || tracking.onboardingMode !== 'location' || tracking.status !== 'active' || requestedRef.current) return;
    requestedRef.current = true;
    (async () => {
      const state = await getBackgroundLocationState();
      if (state.granted) return;
      await requestBackgroundLocationAccess();
    })().catch(() => {});
  }, [tracking.onboardingMode, tracking.status]);
}

function AppFrame() {
  const location = useLocation();
  useAutoBackgroundLocationRequest();
  useEffect(() => {
    // Open each new page at the top so At a glance starts with the best lift.
    window.scrollTo(0, 0);
  }, [location.pathname]);
  const isAdminPath = location.pathname === '/admin' || location.pathname === '/admin/' || location.pathname.startsWith('/admin/');
  const bareChrome = location.pathname === '/login' || isAdminPath;
  const publicPage = !bareChrome;
  usePresenceHeartbeat(publicPage);
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      {!bareChrome && <TopBar />}
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/lifts" element={<LiftBoard />} />
          <Route path="/glance" element={<Navigate to="/" replace />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/admin/*" element={<Admin />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      {!bareChrome && <Footer />}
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
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <DeviceConditionsProvider>
              <TrackingProvider>
                <AppFrame />
              </TrackingProvider>
            </DeviceConditionsProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
