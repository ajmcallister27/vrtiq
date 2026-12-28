// Top-level React app: providers, lazy routes, per-route metadata, presence heartbeat, and preview bridge.

import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/lib/toast';
import { AuthProvider } from '@/lib/AuthContext';
import { DeviceConditionsProvider, useDeviceConditions } from '@/lib/DeviceConditions';
import { TrackingProvider, useTracking } from '@/lib/TrackingContext';
import { ThemeProvider, useTheme } from '@/lib/ThemeContext';
import { buildPresencePayload, getVisitorKey, readPrimaryResortId, sendPresence } from '@/lib/presence';
import { isPreviewMode } from '@/lib/preview';
import { prefersLowData } from '@/lib/deviceState';
import { startVisibleTimer } from '@/lib/visibleTimer';
import { usePageSeo } from '@/lib/seo';
import {
  getBackgroundLocationState, isNativeBackgroundSupported, requestBackgroundLocationAccess,
} from '@/lib/backgroundLocation';
import TopBar from '@/components/TopBar';
import Footer from '@/components/Footer';
import Home from '@/pages/Home';
import { LoginPage } from '@/components/AuthGate';

// Keep At a glance in the first bundle. Split less common routes so the public
// app does not load admin charts or the full Lift times board up front.
const LiftBoard = lazy(() => import('@/pages/LiftBoard'));
const Rides = lazy(() => import('@/pages/Rides'));
const Privacy = lazy(() => import('@/pages/Privacy'));
const Contact = lazy(() => import('@/pages/Contact'));
const Admin = lazy(() => import('@/pages/Admin'));
const NotFound = lazy(() => import('@/pages/NotFound'));

function PageFallback() {
  return (
    <div className="mx-auto flex min-h-[45vh] max-w-5xl items-center justify-center px-4 text-base font-semibold text-muted" role="status" aria-live="polite">
      Loading…
    </div>
  );
}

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
    // Outside a ride, battery saver and slow connections stretch the heartbeat.
    const delay = riding ? 15_000 : ((batterySaver || prefersLowData()) ? 120_000 : 60_000);
    return startVisibleTimer(send, delay, { runOnVisible: true });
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

/**
 * The landing page's device demo embeds the app at /app/?preview=1. It sends
 * small control messages to switch theme, offline mode, and battery saver
 * without touching the visitor's real saved settings.
 */
function PreviewBridge() {
  const preview = isPreviewMode();
  const { setSimulatedOffline, setSimulatedBattery, simulatedOffline, batterySaver, batteryLevel } = useDeviceConditions();
  const { resolved, setPreference } = useTheme();
  useEffect(() => {
    if (!preview || typeof window === 'undefined' || window.parent === window) return undefined;
    const onMessage = (event) => {
      if (event.source !== window.parent || event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || data.type !== 'vrtiq-preview:set') return;
      if (typeof data.offline === 'boolean') setSimulatedOffline(data.offline);
      if (typeof data.batterySaver === 'boolean') setSimulatedBattery(data.batterySaver ? 15 : null);
      if (data.theme === 'light' || data.theme === 'dark' || data.theme === 'system') setPreference(data.theme);
    };
    window.addEventListener('message', onMessage);
    try {
      window.parent.postMessage({ type: 'vrtiq-preview:ready' }, window.location.origin);
    } catch { /* parent may be gone */ }
    return () => window.removeEventListener('message', onMessage);
  }, [preview, setPreference, setSimulatedBattery, setSimulatedOffline]);
  useEffect(() => {
    if (!preview || typeof window === 'undefined' || window.parent === window) return;
    try {
      window.parent.postMessage({
        type: 'vrtiq-preview:state',
        theme: resolved,
        offline: simulatedOffline,
        batterySaver: batterySaver || batteryLevel < 20,
      }, window.location.origin);
    } catch { /* parent may be gone */ }
  }, [preview, resolved, simulatedOffline, batterySaver, batteryLevel]);
  return null;
}

function AppFrame() {
  const location = useLocation();
  usePageSeo(location.pathname);
  useAutoBackgroundLocationRequest();
  useEffect(() => {
    // Open each new page at the top so At a glance starts with the best lift.
    window.scrollTo(0, 0);
  }, [location.pathname]);
  const isAdminPath = location.pathname === '/admin' || location.pathname === '/admin/' || location.pathname.startsWith('/admin/');
  const bareChrome = location.pathname === '/login' || isAdminPath;
  const publicPage = !bareChrome;
  const preview = isPreviewMode();
  usePresenceHeartbeat(publicPage && !preview);
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      {!bareChrome && <TopBar />}
      <main className="flex-1">
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/lifts" element={<LiftBoard />} />
            <Route path="/rides" element={<Rides />} />
            <Route path="/glance" element={<Navigate to="/" replace />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/admin/*" element={<Admin />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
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

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Keep the details in the console for bug reports, and show a calm screen
    // instead of a blank page if a render error happens on the mountain.
    console.error('vrtIQ app error', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas px-6 text-center text-ink" role="alert">
        <h1 className="font-display text-2xl font-bold">Something went wrong</h1>
        <p className="max-w-sm text-sm text-muted">Reload the app to get back to the lift board. Your saved choices stay on this phone.</p>
        <button type="button" onClick={() => window.location.reload()} className="btn-primary">Reload vrtIQ</button>
      </div>
    );
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <BrowserRouter basename={APP_BASENAME}>
        <ThemeProvider>
          <ToastProvider>
            <AuthProvider>
              <DeviceConditionsProvider>
                <TrackingProvider>
                  <PreviewBridge />
                  <AppFrame />
                </TrackingProvider>
              </DeviceConditionsProvider>
            </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  );
}
