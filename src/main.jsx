// React entry point: preview storage, theme boot, and manual service-worker registration.

import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { installPreviewStorage, isPreviewMode } from './lib/preview';
import './index.css';

// The landing page device demo runs the app with ?preview=1. Keep its settings
// in memory so trying the demo does not change the real app on this browser.
installPreviewStorage();
// Register the offline service worker for the real app only. The landing page
// demo does not need it and should not install a worker in the iframe.
if (!isPreviewMode()) registerSW({ immediate: true });

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
