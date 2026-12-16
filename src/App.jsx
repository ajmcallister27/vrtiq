import React from 'react';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/lib/toast';
import { AuthProvider } from '@/lib/AuthContext';
import { ModeProvider } from '@/lib/ModeContext';
import { DeviceConditionsProvider } from '@/lib/DeviceConditions';
import { TrackingProvider } from '@/lib/TrackingContext';
import TopBar from '@/components/TopBar';
import LiftBoard from '@/pages/LiftBoard';
import Glance from '@/pages/Glance';
import Simulator from '@/pages/Simulator';
import Admin from '@/pages/Admin';
import AdminResortNew from '@/pages/AdminResortNew';
import AdminResortDetail from '@/pages/AdminResortDetail';
import B2B from '@/pages/B2B';
import NotFound from '@/pages/NotFound';
import { LoginPage } from '@/components/AuthGate';

function AppFrame() {
  const location = useLocation();
  const bareChrome = location.pathname === '/glance' || location.pathname === '/login';
  return (
    <div className="min-h-screen bg-canvas text-ink">
      {!bareChrome && <TopBar />}
      <main>
        <Routes>
          <Route path="/" element={<LiftBoard />} />
          <Route path="/glance" element={<Glance />} />
          <Route path="/simulator" element={<Simulator />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/admin/resorts/new" element={<AdminResortNew />} />
          <Route path="/admin/resorts/:id" element={<AdminResortDetail />} />
          <Route path="/b2b" element={<B2B />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      {!bareChrome && (
        <footer className="border-t border-line bg-white/70">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-[11px] text-muted lg:px-6">
            <span>vrtIQ · Free, pass-agnostic lift wait intelligence. Riders never need an account.</span>
            <span className="flex flex-wrap gap-3">
              <Link to="/simulator" className="font-semibold hover:text-ink">Simulator</Link>
              <Link to="/b2b" className="font-semibold hover:text-ink">B2B analytics</Link>
              <Link to="/admin" className="font-semibold hover:text-ink">Admin portal</Link>
            </span>
          </div>
        </footer>
      )}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ModeProvider>
            <DeviceConditionsProvider>
              <TrackingProvider>
                <AppFrame />
              </TrackingProvider>
            </DeviceConditionsProvider>
          </ModeProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
