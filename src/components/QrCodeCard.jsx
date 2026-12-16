import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, ExternalLink, QrCode } from 'lucide-react';

export default function QrCodeCard({ token }) {
  const [svg, setSvg] = useState('');
  const [png, setPng] = useState('');
  const url = `${window.location.origin}/?seed_token=${encodeURIComponent(token.token_code)}`;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      QRCode.toString(url, { type: 'svg', margin: 1, width: 220, color: { dark: '#0F172A', light: '#FFFFFF' } }),
      QRCode.toDataURL(url, { width: 512, margin: 2, color: { dark: '#0F172A', light: '#FFFFFF' } }),
    ]).then(([svgText, pngData]) => {
      if (cancelled) return;
      setSvg(svgText);
      setPng(pngData);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [url]);

  return (
    <div className="rounded-2xl border border-line bg-white p-3.5" data-testid={`qr-card-${token.id}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted">
        <QrCode className="h-3.5 w-3.5" /> Ski-school QR
      </div>
      <div
        data-testid={`qr-svg-${token.id}`}
        className={`mx-auto mt-2.5 flex h-[180px] w-[180px] items-center justify-center overflow-hidden rounded-xl border border-line bg-white p-2 ${token.is_active ? '' : 'opacity-40 grayscale'}`}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <div className="mt-2 break-all rounded-lg bg-canvas px-2 py-1.5 font-mono text-[10px] text-muted">{url}</div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <a
          href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
          download={`vrtiq-seed-${token.token_code}.svg`}
          className="inline-flex items-center justify-center gap-1 rounded-full border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-canvas"
        >
          <Download className="h-3 w-3" /> SVG
        </a>
        <a
          href={png || '#'}
          download={`vrtiq-seed-${token.token_code}.png`}
          className="inline-flex items-center justify-center gap-1 rounded-full border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-canvas"
        >
          <Download className="h-3 w-3" /> PNG
        </a>
      </div>
      <a href={url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-full bg-canvas px-2.5 py-1.5 text-[11px] font-semibold text-skytext hover:underline">
        <ExternalLink className="h-3 w-3" /> Open seed link
      </a>
    </div>
  );
}
