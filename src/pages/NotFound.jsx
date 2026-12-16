import React from 'react';
import { Link } from 'react-router-dom';
import { Mountain } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <div className="card p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-skyfill text-skytext"><Mountain className="h-6 w-6" /></div>
        <h1 className="mt-4 font-display text-2xl font-bold text-ink">Page not found</h1>
        <p className="mt-1 text-sm text-muted">That route is off the trail map. Return to the Lift Time Board to check waits and next-run routing.</p>
        <Link to="/" className="mt-5 inline-flex rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">Back to Lift Time Board</Link>
      </div>
    </div>
  );
}
