import React from 'react';
import { LocateFixed, ShieldCheck, BatteryCharging, ChevronRight, MapPinOff } from 'lucide-react';
import { BrandMark, BrandWordmark } from './Brand';

const POINTS = [
  {
    icon: LocateFixed,
    title: 'Location only checks lift-terminal zones',
    body: 'Low-power location checks only test resort and lift-terminal geofences, so you never remove gloves to time a line. The web app checks while it is open; the native app can keep low-power checks on in the background. No GPS trail is stored.',
  },
  {
    icon: ShieldCheck,
    title: 'Zero personal GPS history',
    body: 'Every wait is anonymized at the lift level. No account, user ID, device ID, or raw GPS trail is stored.',
  },
  {
    icon: MapPinOff,
    title: 'A full board without location',
    body: 'Choose fallback mode to use forecasted and live board data, the glance view, and routing without sharing location.',
  },
];

export default function PrivacyModal({ onChoose }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/55 p-3 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="privacy-title" data-testid="privacy-modal">
      <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-xl overflow-y-auto rounded-3xl border border-line bg-white shadow-2xl sm:max-h-[calc(100dvh-3rem)]">
        <div className="border-b border-line bg-gradient-to-br from-skyfill/80 via-white to-white px-5 py-5 sm:px-7">
          <div className="flex items-center gap-2.5">
            <BrandMark size={38} />
            <BrandWordmark />
            <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">
              <BatteryCharging className="h-3.5 w-3.5" />
              Hands-free · No login
            </span>
          </div>
          <h1 id="privacy-title" className="mt-4 font-display text-2xl font-bold leading-tight text-ink sm:text-3xl">
            See lift waits without taking off your gloves.
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            vrtIQ turns low-power geofence checkpoints into live and forecasted wait times. Before we ask for location, here is exactly what runs.
          </p>
        </div>

        <div className="space-y-3 px-5 py-5 sm:px-7">
          {POINTS.map(({ icon: Icon, title, body }, index) => (
            <div key={title} className="flex gap-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white">
                <Icon className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-ink">
                  <span className="text-[11px] font-semibold text-muted">0{index + 1}</span>
                  {title}
                </div>
                <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2 border-t border-line bg-canvas/60 px-5 py-4 sm:px-7">
          <button
            type="button"
            data-testid="onboarding-enable"
            onClick={() => onChoose('location')}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-ink px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-skyborder"
          >
            <LocateFixed className="h-4 w-4" />
            Enable Location Detection
          </button>
          <button
            type="button"
            data-testid="onboarding-fallback"
            onClick={() => onChoose('fallback')}
            className="flex w-full items-center justify-center gap-2 rounded-full border border-line bg-white px-5 py-3 text-sm font-semibold text-ink transition hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-skyborder"
          >
            Use Without Location Detection
            <ChevronRight className="h-4 w-4 text-muted" />
          </button>
          <p className="pt-1 text-center text-[11px] text-muted">Free to riders. Pass-agnostic. You can change this choice later from the simulator.</p>
        </div>
      </div>
    </div>
  );
}
