// Interactive phone lab on the landing page. The phone frame shows the real
// vrtIQ app in an iframe at /app/?preview=1. Preview mode keeps demo settings
// separate from the visitor's real app data.
(function () {
  'use strict';

  var lab = document.querySelector('[data-testid="device-lab"]');
  if (!lab) return;

  var stage = lab.querySelector('[data-testid="device-lab-stage"]');
  var scaler = lab.querySelector('[data-testid="device-scaler"]');
  var shell = lab.querySelector('[data-testid="device-shell"]');
  var frame = lab.querySelector('[data-testid="device-lab-frame"]');
  var poster = lab.querySelector('[data-testid="device-lab-poster"]');
  var meta = lab.querySelector('[data-testid="device-lab-meta"]');
  var clock = lab.querySelector('.device-time');

  var DEVICES = {
    'iphone-15-pro': {
      name: 'iPhone 15 Pro',
      platform: 'ios',
      os: 'iOS 18',
      width: 393,
      height: 852,
      dpr: 3,
      bezel: 12,
      radius: 58,
      screenRadius: 46,
      statusBar: 54,
      bottomInset: 34,
      chin: 0,
      cutout: 'island',
      homeButton: false,
    },
    'pixel-8': {
      name: 'Pixel 8',
      platform: 'android',
      os: 'Android 15',
      width: 412,
      height: 915,
      dpr: 2.625,
      bezel: 10,
      radius: 42,
      screenRadius: 33,
      statusBar: 28,
      bottomInset: 24,
      chin: 0,
      cutout: 'punch',
      homeButton: false,
    },
    'galaxy-s24': {
      name: 'Galaxy S24',
      platform: 'android',
      os: 'Android 15',
      width: 360,
      height: 780,
      dpr: 3,
      bezel: 9,
      radius: 38,
      screenRadius: 30,
      statusBar: 28,
      bottomInset: 24,
      chin: 0,
      cutout: 'punch',
      homeButton: false,
    },
    'iphone-se': {
      name: 'iPhone SE',
      platform: 'ios',
      os: 'iOS 18',
      width: 375,
      height: 667,
      dpr: 2,
      bezel: 12,
      radius: 40,
      screenRadius: 4,
      statusBar: 20,
      bottomInset: 0,
      chin: 68,
      cutout: 'none',
      homeButton: true,
    },
  };

  var state = {
    device: 'iphone-15-pro',
    theme: 'light',
    offline: false,
    batterySaver: false,
    launched: false,
  };

  function formatClock() {
    var now = new Date();
    try {
      return now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    } catch (error) {
      return now.toISOString().slice(11, 16);
    }
  }

  function updateClock() {
    if (clock) clock.textContent = formatClock();
  }

  function layout() {
    var device = DEVICES[state.device];
    if (!device || !stage || !scaler) return;
    var outerWidth = device.width + device.bezel * 2;
    var outerHeight = device.height + device.bezel * 2 + device.chin;
    var stageStyle = window.getComputedStyle(stage);
    var horizontalPadding = (parseFloat(stageStyle.paddingLeft) || 0) + (parseFloat(stageStyle.paddingRight) || 0);
    var available = Math.max(200, stage.clientWidth - horizontalPadding);
    var scale = Math.min(1, available / outerWidth);
    scale = Math.max(0.5, Math.round(scale * 1000) / 1000);
    scaler.style.width = (outerWidth * scale) + 'px';
    scaler.style.height = (outerHeight * scale) + 'px';
    shell.style.setProperty('--device-scale', String(scale));
  }

  function renderDeviceChrome() {
    var device = DEVICES[state.device];
    if (!device) return;
    shell.style.setProperty('--screen-w', device.width + 'px');
    shell.style.setProperty('--screen-h', device.height + 'px');
    shell.style.setProperty('--bezel', device.bezel + 'px');
    shell.style.setProperty('--outer-radius', device.radius + 'px');
    shell.style.setProperty('--screen-radius', device.screenRadius + 'px');
    shell.style.setProperty('--status-h', device.statusBar + 'px');
    shell.style.setProperty('--bottom-h', device.bottomInset + 'px');
    shell.style.setProperty('--chin', device.chin + 'px');
    shell.dataset.platform = device.platform;
    shell.dataset.device = state.device;
    shell.dataset.cutout = device.cutout;
    shell.dataset.homeButton = device.homeButton ? 'true' : 'false';
    shell.dataset.theme = state.theme;
    shell.dataset.offline = state.offline ? 'true' : 'false';
    shell.dataset.batterySaver = state.batterySaver ? 'true' : 'false';
    lab.querySelectorAll('[data-device]').forEach(function (button) {
      if (!button.classList.contains('device-option')) return;
      var active = button.dataset.device === state.device;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    lab.querySelectorAll('[data-theme-choice]').forEach(function (button) {
      button.setAttribute('aria-pressed', button.dataset.themeChoice === state.theme ? 'true' : 'false');
    });
    lab.querySelectorAll('[data-action="offline"]').forEach(function (button) {
      button.setAttribute('aria-pressed', state.offline ? 'true' : 'false');
    });
    lab.querySelectorAll('[data-action="battery"]').forEach(function (button) {
      button.setAttribute('aria-pressed', state.batterySaver ? 'true' : 'false');
    });
    if (meta) {
      meta.textContent = device.name + ' · ' + device.width + ' × ' + device.height + ' CSS px · '
        + device.dpr + '× display · ' + device.os;
    }
    if (frame) frame.title = 'Live vrtIQ app in ' + device.name;
    layout();
  }

  function sendPreviewState() {
    if (!state.launched || !frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage({
        type: 'vrtiq-preview:set',
        theme: state.theme,
        offline: state.offline,
        batterySaver: state.batterySaver,
      }, window.location.origin);
    } catch (error) { /* the frame may still be loading */ }
  }

  function launch() {
    if (state.launched) return;
    state.launched = true;
    if (poster) poster.hidden = true;
    frame.hidden = false;
    var params = 'preview=1&theme=' + encodeURIComponent(state.theme);
    if (state.offline) params += '&offline=1';
    if (state.batterySaver) params += '&battery=15';
    frame.src = '/app/?' + params;
  }

  function resetDemo() {
    state.theme = 'light';
    state.offline = false;
    state.batterySaver = false;
    renderDeviceChrome();
    if (state.launched && frame) {
      frame.src = '/app/?preview=1&theme=light&reset=' + Date.now();
    }
  }

  lab.addEventListener('click', function (event) {
    var target = event.target && event.target.closest ? event.target.closest('button') : null;
    if (!target) return;

    if (target.classList.contains('device-option')) {
      if (DEVICES[target.dataset.device]) {
        state.device = target.dataset.device;
        renderDeviceChrome();
      }
      return;
    }
    if (target.dataset.themeChoice) {
      state.theme = target.dataset.themeChoice === 'dark' ? 'dark' : 'light';
      renderDeviceChrome();
      sendPreviewState();
      return;
    }
    var action = target.dataset.action;
    if (action === 'offline') {
      state.offline = !state.offline;
      renderDeviceChrome();
      sendPreviewState();
    } else if (action === 'battery') {
      state.batterySaver = !state.batterySaver;
      renderDeviceChrome();
      sendPreviewState();
    } else if (action === 'launch') {
      launch();
    } else if (action === 'reset') {
      resetDemo();
    }
  });

  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin) return;
    if (!frame || event.source !== frame.contentWindow) return;
    var data = event.data || {};
    if (data.type === 'vrtiq-preview:ready') {
      sendPreviewState();
      return;
    }
    if (data.type !== 'vrtiq-preview:state') return;
    var changed = false;
    if ((data.theme === 'light' || data.theme === 'dark') && data.theme !== state.theme) {
      state.theme = data.theme;
      changed = true;
    }
    if (typeof data.offline === 'boolean' && data.offline !== state.offline) {
      state.offline = data.offline;
      changed = true;
    }
    if (typeof data.batterySaver === 'boolean' && data.batterySaver !== state.batterySaver) {
      state.batterySaver = data.batterySaver;
      changed = true;
    }
    if (changed) renderDeviceChrome();
  });

  if (typeof ResizeObserver === 'function' && stage) {
    new ResizeObserver(layout).observe(stage);
  } else {
    window.addEventListener('resize', layout);
  }
  var clockTimer = null;
  function startClock() {
    if (clockTimer) window.clearInterval(clockTimer);
    clockTimer = window.setInterval(updateClock, 30000);
  }
  function stopClock() {
    if (clockTimer) {
      window.clearInterval(clockTimer);
      clockTimer = null;
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopClock();
    } else {
      updateClock();
      startClock();
    }
  });
  window.addEventListener('pagehide', stopClock);

  updateClock();
  startClock();
  renderDeviceChrome();
})();
