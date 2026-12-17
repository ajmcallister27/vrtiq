// First-run and location settings dialog that explains data use and location choices.

import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Activity, LocateFixed, ShieldCheck, BatteryCharging, ChevronRight, MapPinOff, X, Clock3 } from 'lucide-react';
import { BrandMark, BrandWordmark } from './Brand';
import { isNativeBackgroundSupported } from '@/lib/backgroundLocation';

const POINTS = [
  {
    icon: MapPinOff,
    title: 'Works without location too',
    body: 'You can see live waits, forecasts, snow conditions, and the best lift without sharing your location.',
  },
  {
    icon: ShieldCheck,
    title: 'Nothing personal is stored',
    body: 'Wait times and visits are saved only as anonymous counts. No account, name, contact details, or device ID is kept. The visit count code changes each day.',
  },
  {
    icon: Activity,
    title: 'Sensor readings stay on your phone',
    body: 'While you ride, the app uses your phone barometer (or elevation) to tell if the chair is moving or stopped. It sends only moving or stopped and how long it lasted. Raw readings are not saved.',
  },
];

export default function PrivacyModal({ onChoose, onClose }) {
  const native = isNativeBackgroundSupported();
  useEffect(() => {
    if (!onClose) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/55 p-3 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="privacy-title" data-testid="privacy-modal">
      <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-xl overflow-y-auto rounded-3xl border border-line bg-surface shadow-2xl sm:max-h-[calc(100dvh-3rem)]">
        <div className="relative border-b border-line bg-gradient-to-br from-skyfill/80 via-surface to-surface px-5 py-5 sm:px-7">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close location settings"
              className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <BrandMark size={38} />
            <BrandWordmark />
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted">
              <BatteryCharging className="h-3.5 w-3.5" />
              Free · No account
            </span>
          </div>
          <h1 id="privacy-title" className="mt-4 font-display text-2xl font-bold leading-tight text-ink sm:text-3xl">
            Let vrtIQ time lift waits for you.
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            vrtIQ turns anonymous location checkpoints near lift lines into live wait times and forecasts. Your position is checked near the mountain only, and raw coordinates stay on your phone.
          </p>
        </div>

        <div className="px-5 py-5 sm:px-7">
          <div data-testid="background-location-prompt" className="rounded-2xl border border-skyborder bg-skyfill/70 p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink text-onink">
                <Clock3 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-ink">Allow location all the time</h2>
                {native ? (
                  <p className="mt-1 text-sm leading-relaxed text-ink/80">
                    When your phone asks for location, choose <strong>Allow all the time</strong> (iPhone: <strong>Always Allow</strong>).
                    That lets vrtIQ keep low-power lift-area timing on in the background when the app is closed, so waits are
                    collected even when you are not looking at the app. You can change this any time in phone settings.
                  </p>
                ) : (
                  <p className="mt-1 text-sm leading-relaxed text-ink/80">
                    Tap <strong>Allow location</strong> and choose <strong>Allow</strong> when your browser asks. Browsers and installed
                    web apps only share location while the app is open, so background timing needs the vrtIQ phone app. You can still
                    browse waits and get voice cues in the browser.
                  </p>
                )}
                <ul className="mt-2 space-y-1 text-xs font-medium text-ink/80">
                  {native ? (
                    <>
                      <li>• Android: Location → Allow all the time</li>
                      <li>• iPhone: Location → Always Allow</li>
                      <li>• Timing goes slower outside lift areas and pauses when the phone is still.</li>
                    </>
                  ) : (
                    <>
                      <li>• Open the installed app for the best experience.</li>
                      <li>• Keep the app open while you ride to collect waits and hear voice cues.</li>
                      <li>• No raw location history is saved or sent.</li>
                    </>
                  )}
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-3 space-y-3">
            {POINTS.map(({ icon: Icon, title, body }, index) => (
              <div key={title} className="flex gap-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink">
                  <Icon className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-ink">
                    <span className="text-[11px] font-semibold text-muted">0{index + 2}</span>
                    {title}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2 border-t border-line bg-canvas/60 px-5 py-4 sm:px-7">
          <button
            type="button"
            data-testid="onboarding-enable"
            onClick={() => onChoose('location')}
            className="btn-primary w-full"
          >
            <LocateFixed className="h-4 w-4" />
            {native ? 'Turn on location all the time' : 'Allow location'}
          </button>
          <button
            type="button"
            data-testid="onboarding-fallback"
            onClick={() => onChoose('fallback')}
            className="btn-secondary w-full"
          >
            Continue without location
            <ChevronRight className="h-4 w-4 text-muted" />
          </button>
          <p className="pt-1 text-center text-[11px] text-muted">
            Free for everyone. Read our <Link to="/privacy" className="font-semibold underline underline-offset-2 hover:text-ink">Privacy Policy</Link> or change this later in Location settings.
          </p>
        </div>
      </div>
    </div>
  );
}
