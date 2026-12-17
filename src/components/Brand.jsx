// vrtIQ logo mark and home link used in the top bar and footer.

import React from 'react';
import { Link } from 'react-router-dom';

export function BrandMark({ size = 36, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="vrtIQ mountain logo"
      className={className}
    >
      <rect width="64" height="64" rx="16" fill="#FFFFFF" />
      <rect x="1" y="1" width="62" height="62" rx="15" fill="none" stroke="#E2E8F0" strokeWidth="2" />
      <g fill="none" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M11 47 L25 20 L34 36" />
        <path d="M34 36 L40 27 L53 47" />
        <path d="M11 47 H53" />
      </g>
    </svg>
  );
}

export function BrandWordmark({ compact = false, dark = false }) {
  return (
    <span className={`font-display font-bold tracking-tight text-ink ${compact ? 'text-xl' : 'text-2xl'}`}>
      vrt<span className="uppercase">IQ</span>
    </span>
  );
}

export default function Brand({ compact = false, dark = false, to = '/' }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2.5 shrink-0 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-skyborder" aria-label="vrtIQ home">
      <BrandMark size={compact ? 32 : 36} />
      <span className="leading-none">
        <BrandWordmark compact={compact} dark={dark} />
        {!compact && (
          <span className={`block mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted`}>
            Lift wait intelligence
          </span>
        )}
      </span>
    </Link>
  );
}
