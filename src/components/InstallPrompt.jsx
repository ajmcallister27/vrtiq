// Install card and top-bar button for installing vrtIQ as a PWA.

import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Download, Share2, Smartphone } from 'lucide-react';
import { promptPwaInstall } from '@/lib/pwa';
import { usePwaInstall } from '@/lib/usePwaInstall';

export default function InstallPrompt({ compact = false }) {
  const navigate = useNavigate();
  const { canInstall, installed, ios } = usePwaInstall();
  const [message, setMessage] = useState('');
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    const openHelp = () => setShowHelp(true);
    window.addEventListener('vrtiq:install-help', openHelp);
    if (window.location.hash === '#install-card') {
      openHelp();
      const timer = setTimeout(() => {
        document.getElementById('install-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 0);
      return () => { clearTimeout(timer); window.removeEventListener('vrtiq:install-help', openHelp); };
    }
    return () => window.removeEventListener('vrtiq:install-help', openHelp);
  }, []);

  if (installed) {
    if (compact) return null;
    return (
      <div id="install-card" className="card flex items-center gap-3 p-4" data-testid="install-installed">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-walkontext" />
        <div>
          <div className="text-sm font-bold text-ink">vrtIQ is installed</div>
          <div className="text-xs text-muted">It opens straight to your at-a-glance board.</div>
        </div>
      </div>
    );
  }

  const handleInstall = async () => {
    setMessage('');
    if (canInstall) {
      const result = await promptPwaInstall();
      if (result.outcome === 'accepted') {
        setMessage('Installing vrtIQ…');
      } else if (result.outcome === 'dismissed') {
        setMessage('No problem. You can install any time from this page.');
      } else {
        setShowHelp(true);
      }
      return;
    }
    setShowHelp(true);
  };

  if (compact) {
    const handleCompact = async () => {
      if (canInstall) {
        await promptPwaInstall();
        return;
      }
      const card = document.getElementById('install-card');
      if (card) {
        window.dispatchEvent(new Event('vrtiq:install-help'));
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        // The full install card lives with the other controls on the Settings tab.
        navigate('/lifts?tab=settings#install-card');
      }
    };
    return (
      <button
        type="button"
        data-testid="topbar-install-button"
        onClick={handleCompact}
        className="btn-primary !min-h-[44px] !px-3.5 !py-2 !text-xs"
      >
        <Download className="h-3.5 w-3.5" />
        Install
      </button>
    );
  }

  return (
    <div id="install-card" className="card p-4 sm:p-5" data-testid="install-prompt">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-skyfill text-skytext">
          <Smartphone className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-ink">Install vrtIQ</div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Add vrtIQ to your home screen. It opens straight to your at-a-glance board like an app and works offline.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" data-testid="install-button" onClick={handleInstall} className="btn-primary !min-h-[44px] !px-4 !py-2">
              <Download className="h-4 w-4" />
              {canInstall ? 'Install vrtIQ' : ios ? 'How to install on iPhone' : 'How to install'}
            </button>
            {message && <span className="text-xs font-semibold text-skytext" data-testid="install-status">{message}</span>}
          </div>
          {(ios || showHelp) && (
            <div className="mt-3 rounded-xl border border-line bg-canvas/70 p-3 text-xs leading-relaxed text-muted" data-testid="install-help">
              {ios ? (
                <p className="flex items-start gap-2">
                  <Share2 className="mt-0.5 h-4 w-4 shrink-0 text-skytext" />
                  <span>On iPhone or iPad: tap the <strong>Share</strong> button in Safari, then choose <strong>Add to Home Screen</strong> and tap <strong>Add</strong>.</span>
                </p>
              ) : (
                <span>
                  Open your browser menu and choose <strong>Install app</strong> or <strong>Add to Home Screen</strong>. In Chrome or Edge on Android or a computer, the browser install prompt may also appear in the address bar.
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
