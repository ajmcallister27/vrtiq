// Landing page live wait cards, visibility-aware refresh, and old app path redirects.

(function () {
  'use strict';

  // Old bookmarks from when the app lived at the site root go to /app/.
  var appPaths = ['/admin', '/glance', '/login', '/lifts', '/privacy'];
  var pathname = window.location.pathname;
  if (appPaths.some(function (path) { return pathname === path || pathname.indexOf(path + '/') === 0; })) {
    window.location.replace('/app' + pathname + window.location.search + window.location.hash);
    return;
  }
  // GitHub Pages serves this landing page for unknown paths. Send unknown
  // /app/ paths to the app home instead of showing the landing page.
  if (pathname === '/app' || pathname.indexOf('/app/') === 0) {
    window.location.replace('/app/' + window.location.search + window.location.hash);
    return;
  }

  var grid = document.querySelector('[data-testid="landing-live-grid"]');
  var updated = document.querySelector('[data-testid="landing-live-updated"]');
  var refreshButton = document.querySelector('[data-testid="landing-live-refresh"]');
  if (!grid) return;

  var meta = document.querySelector('meta[name="vrtiq-api-base"]');
  var primaryBase = String((meta && meta.content) || 'https://vrtiq.onrender.com/api/v1').replace(/\/+$/, '');
  var backupMeta = document.querySelector('meta[name="vrtiq-api-backup"]');
  var backupBase = String((backupMeta && backupMeta.content) || 'https://vrtiq-api.vrtiq-backup.workers.dev/api/v1').replace(/\/+$/, '');
  var apiBases = [primaryBase, backupBase].filter(function (base, index, list) { return base && list.indexOf(base) === index; });
  var PRIMARY_RETRY_MS = 2 * 60 * 1000;
  var primaryUnavailableUntil = 0;
  var REFRESH_MS = 60 * 1000;
  var appToken = null;
  var appTokenExpiresAt = 0;
  var loading = false;
  var timer = null;

  function orderedBases() {
    if (apiBases.length > 1 && primaryUnavailableUntil > Date.now()) {
      return apiBases.slice().reverse();
    }
    return apiBases;
  }

  function markBaseFailed(base) {
    if (base === primaryBase && primaryBase !== backupBase) primaryUnavailableUntil = Date.now() + PRIMARY_RETRY_MS;
  }

  function markBaseWorked(base) {
    if (base === primaryBase) primaryUnavailableUntil = 0;
  }

  // Try Render first, then the Cloudflare Worker backup when Render is down,
  // returns a server error, or does not answer in time.
  async function fetchJsonWithFailover(path, options, timeoutMs) {
    var bases = orderedBases();
    var lastError = null;
    for (let index = 0; index < bases.length; index += 1) {
      var base = bases[index];
      var hasNext = index < bases.length - 1;
      var controller = new AbortController();
      var timeout = setTimeout(function () { controller.abort(); }, timeoutMs || 9000);
      try {
        var response = await fetch(base + path, Object.assign({}, options, { signal: controller.signal }));
        var text = await response.text();
        var data = null;
        if (text) {
          try { data = JSON.parse(text); } catch (error) { data = { error: text }; }
        }
        if (response.status >= 500 && response.status <= 599 && hasNext) {
          markBaseFailed(base);
          lastError = new Error('Request returned ' + response.status);
          continue;
        }
        if (response.ok) markBaseWorked(base);
        return { response: response, data: data };
      } catch (error) {
        if (hasNext) {
          markBaseFailed(base);
          lastError = error;
          continue;
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    }
    throw lastError || new Error('Request failed');
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatWait(value) {
    var wait = Number(value);
    return Number.isFinite(wait) ? Math.round(wait) + ' min' : null;
  }

  function formatSnow(value) {
    var snow = Number(value);
    if (!Number.isFinite(snow)) return '—';
    return (Math.abs(snow - Math.round(snow)) < 0.05 ? String(Math.round(snow)) : snow.toFixed(1)) + ' in';
  }

  function timeLabel(iso) {
    var date = iso ? new Date(iso) : new Date();
    if (Number.isNaN(date.getTime())) date = new Date();
    try {
      return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    } catch (error) {
      return date.toISOString().slice(11, 16) + ' UTC';
    }
  }

  function setUpdated(text) {
    if (updated) updated.textContent = text;
  }

  function setLoading(isLoading) {
    loading = isLoading;
    if (refreshButton) {
      refreshButton.disabled = isLoading;
      refreshButton.classList.toggle('is-spinning', isLoading);
    }
  }

  // The API is closed to direct public calls. The landing page exchanges its
  // first-party origin for a short-lived token, cached in memory only.
  async function getAppToken(force) {
    if (!force && appToken && Date.now() < appTokenExpiresAt - 60000) return appToken;
    var result = await fetchJsonWithFailover('/app/session', {
      method: 'POST',
      headers: { Accept: 'application/json' },
    }, 9000);
    if (!result.response.ok) throw new Error('Session returned ' + result.response.status);
    if (!result.data || !result.data.token) throw new Error('Session token missing');
    appToken = result.data.token;
    appTokenExpiresAt = Date.now() + (Number(result.data.expires_in) || 1800) * 1000;
    return appToken;
  }

  async function fetchSummary(forceToken) {
    var token = await getAppToken(forceToken);
    var result = await fetchJsonWithFailover('/widget/summary', {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Vrtiq-App-Token': token },
      cache: 'no-store',
    }, 9000);
    if (result.response.status === 401 && !forceToken) {
      appToken = null;
      return fetchSummary(true);
    }
    if (!result.response.ok) throw new Error('Live board returned ' + result.response.status);
    return result.data;
  }

  function resortCard(resort, bestPickId) {
    var openCount = Number(resort.open_lifts_count) || 0;
    var totalCount = Number(resort.total_lifts_count) || 0;
    var hasOpen = openCount > 0;
    var waitText = hasOpen ? formatWait(resort.avg_wait_minutes) : null;
    var bestLift = resort.best_lift;
    var bestWait = bestLift ? formatWait(bestLift.wait_minutes) : null;
    var isBestPick = bestPickId && resort.id === bestPickId;
    var snowText = formatSnow(resort.new_snow_24h_inches);
    var statusClass = hasOpen ? 'status-open' : 'status-closed';
    var statusText = hasOpen ? 'Open now' : 'No open lifts';
    var waitValue = waitText
      ? '<span class="wait-pill">' + escapeHtml(waitText) + '</span>'
      : '<span class="wait-closed">No open lifts</span>';
    var bestLine = bestLift && bestWait
      ? 'Best right now: <strong>' + escapeHtml(bestLift.name) + '</strong> · ' + escapeHtml(bestWait)
      : (hasOpen ? 'Live wait data is still settling. Open the app for the full board.' : 'No lift is open at this mountain right now.');

    return ''
      + '<article class="live-card' + (isBestPick ? ' live-card-best' : '') + '" data-testid="landing-live-resort">'
      + '  <div class="live-card-head">'
      + '    <div>'
      + (isBestPick ? '      <span class="live-best-tag">Best pick now</span>' : '')
      + '      <h3>' + escapeHtml(resort.name) + '</h3>'
      + '    </div>'
      + '    <span class="status-pill ' + statusClass + '"><span class="status-dot" aria-hidden="true"></span>' + statusText + '</span>'
      + '  </div>'
      + '  <div class="live-stats">'
      + '    <div class="live-stat live-stat-wait"><span class="live-stat-label">Avg wait</span><strong>' + waitValue + '</strong></div>'
      + '    <div class="live-stat"><span class="live-stat-label">Lifts open</span><strong>' + escapeHtml(openCount) + ' of ' + escapeHtml(totalCount) + '</strong></div>'
      + '    <div class="live-stat"><span class="live-stat-label">New snow (24h)</span><strong>' + escapeHtml(snowText) + '</strong></div>'
      + '  </div>'
      + '  <p class="live-best-line' + (bestLift && bestWait ? '' : ' is-muted') + '">' + bestLine + '</p>'
      + '</article>';
  }

  function renderResorts(payload) {
    var resorts = Array.isArray(payload && payload.resorts) ? payload.resorts : [];
    if (resorts.length === 0) {
      grid.innerHTML = '<div class="live-message" data-testid="landing-live-empty"><strong>No mountains are on the board yet.</strong><span>Open the app to check again in a moment.</span></div>';
      return;
    }
    var bestPickId = payload && payload.best_pick_resort_id ? payload.best_pick_resort_id : null;
    grid.innerHTML = resorts.map(function (resort) { return resortCard(resort, bestPickId); }).join('');
  }

  function renderError() {
    grid.innerHTML = ''
      + '<div class="live-message" data-testid="landing-live-error">'
      + '  <strong>Live data is taking a break right now.</strong>'
      + '  <span>Open the app for the newest waits and snow.</span>'
      + '  <button type="button" class="btn btn-small btn-dark" data-testid="landing-live-retry">Try again</button>'
      + '</div>';
    var retry = grid.querySelector('[data-testid="landing-live-retry"]');
    if (retry) retry.addEventListener('click', function () { loadLiveData(); });
    setUpdated('Live data is offline');
  }

  async function loadLiveData() {
    if (loading) return;
    setLoading(true);
    if (!grid.querySelector('.live-card')) {
      grid.innerHTML = '<p class="live-loading" data-testid="landing-live-status">Loading live lift waits…</p>';
    }
    try {
      var payload = await fetchSummary(false);
      renderResorts(payload);
      grid.setAttribute('data-state', 'ready');
      setUpdated('Live · updated ' + timeLabel(payload && payload.generated_at));
    } catch (error) {
      renderError();
      grid.setAttribute('data-state', 'error');
    } finally {
      setLoading(false);
    }
  }

  if (refreshButton) {
    refreshButton.addEventListener('click', function () { loadLiveData(); });
  }

  function startTimer() {
    if (timer) window.clearInterval(timer);
    timer = window.setInterval(function () {
      if (!document.hidden) loadLiveData();
    }, REFRESH_MS);
  }

  function stopTimer() {
    if (timer) {
      window.clearInterval(timer);
      timer = null;
    }
  }

  loadLiveData();
  startTimer();
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopTimer();
    } else {
      loadLiveData();
      startTimer();
    }
  });
  window.addEventListener('pagehide', stopTimer);
})();
