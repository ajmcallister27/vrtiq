import React from 'react';
import { Activity, LocateFixed, ShieldCheck, BatteryCharging, ChevronRight, MapPinOff, X } from 'lucide-react';
import { BrandMark, BrandWordmark } from './Brand';

const POINTS = [
  {
    icon: LocateFixed,
    title: 'Location is checked only near lifts',
    body: 'The app checks whether you are near a lift line while it is open. On your phone it keeps timing waits in the background at low power: coarse checks outside resorts, accurate checks near terminals, and slower checks when the phone is still. It does not save a location history or follow you between mountains.',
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
  {
    icon: MapPinOff,
    title: 'Works without location too',
    body: 'You can see live waits, forecasts, and snow conditions without sharing your location.',
  },
];

export default function PrivacyModal({ onChoose, onClose }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/55 p-3 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="privacy-title" data-testid="privacy-modal">
      <div className="max-h-[calc(100dvh-1.5rem)] w-full max-w-xl overflow-y-auto rounded-3xl border border-line bg-white shadow-2xl sm:max-h-[calc(100dvh-3rem)]">
        <div className="relative border-b border-line bg-gradient-to-br from-skyfill/80 via-white to-white px-5 py-5 sm:px-7">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close location settings"
              className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white text-muted transition hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <BrandMark size={38} />
            <BrandWordmark />
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">
              <BatteryCharging className="h-3.5 w-3.5" />
              Free · No account
            </span>
          </div>
          <h1 id="privacy-title" className="mt-4 font-display text-2xl font-bold leading-tight text-ink sm:text-3xl">
            See lift waits without taking off your gloves.
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            vrtIQ turns anonymous location checkpoints near lift lines into live wait times and forecasts. Here is what happens before you choose.
          </p>
        </div>

        <div className="space-y-3 px-5 py-5 sm:px-7">
          {POINTS.map(({ icon: Icon, title, body }, index) => (
            <div key={title} className="flex gap-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white">
                <Icon className="h-4 w-4" />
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
            className="btn-primary w-full"
          >
            <LocateFixed className="h-4 w-4" />
            Turn on location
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
            Free for everyone. You can change this choice later in Location settings.
          </p>
        </div>
      </div>
    </div>
  );
}
