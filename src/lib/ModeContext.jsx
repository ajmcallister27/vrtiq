import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const ModeContext = createContext(null);
const MODE_KEY = 'vrtiq_mode';

function readInitialMode() {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(MODE_KEY) : null;
    return stored === 'snowboard' ? 'snowboard' : 'ski';
  } catch {
    return 'ski';
  }
}

export function ModeProvider({ children }) {
  const [mode, setModeState] = useState(readInitialMode);

  const setMode = useCallback((next) => {
    const normalized = next === 'snowboard' ? 'snowboard' : 'ski';
    setModeState(normalized);
    try { localStorage.setItem(MODE_KEY, normalized); } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    const handler = (event) => setModeState(event.detail === 'snowboard' ? 'snowboard' : 'ski');
    window.addEventListener('vrtiq:mode', handler);
    return () => window.removeEventListener('vrtiq:mode', handler);
  }, []);

  const value = useMemo(() => ({ mode, setMode, isSnowboard: mode === 'snowboard' }), [mode, setMode]);
  return <ModeContext.Provider value={value}>{children}</ModeContext.Provider>;
}

export function useMode() {
  const context = useContext(ModeContext);
  if (!context) throw new Error('useMode must be used inside ModeProvider');
  return context;
}
