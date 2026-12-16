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
import Admin from '@/pages/Admin';
import NotFound from '@/pages/NotFound';
import { LoginPage } from '@/components/AuthGate';

function AppFrame() {
  const location = useLocation();
  const bareChrome = location.pathname === '/glance' || location.pathname === '/login' || location.pathname === '/admin';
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
