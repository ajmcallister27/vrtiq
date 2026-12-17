// React hook that subscribes to PWA install state.

import { useEffect, useState } from 'react';
import { getPwaInstallState, initPwaInstall, subscribePwaInstall } from './pwa';

export function usePwaInstall() {
  const [state, setState] = useState(getPwaInstallState);
  useEffect(() => {
    initPwaInstall();
    const update = () => setState(getPwaInstallState());
    update();
    return subscribePwaInstall(update);
  }, []);
  return state;
}
