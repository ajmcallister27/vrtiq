// Landing contact form: send message, timeout handling, and status messages.

(function () {
  'use strict';

  var form = document.querySelector('[data-testid="contact-form"]');
  if (!form) return;

  var status = document.querySelector('[data-testid="contact-status"]');
  var submit = form.querySelector('button[type="submit"]');
  var meta = document.querySelector('meta[name="vrtiq-api-base"]');
  var primaryBase = String((meta && meta.content) || 'https://vrtiq.onrender.com/api/v1').replace(/\/+$/, '');
  var backupMeta = document.querySelector('meta[name="vrtiq-api-backup"]');
  var backupBase = String((backupMeta && backupMeta.content) || 'https://vrtiq-api.vrtiq-backup.workers.dev/api/v1').replace(/\/+$/, '');
  var apiBases = [primaryBase, backupBase].filter(function (base, index, list) { return base && list.indexOf(base) === index; });
  var PRIMARY_RETRY_MS = 2 * 60 * 1000;
  var primaryUnavailableUntil = 0;
  var idleLabel = submit ? submit.textContent : 'Send message';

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

  async function sendToBase(base, payload) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 12000);
    try {
      var response = await fetch(base + '/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      var body = null;
      try { body = await response.json(); } catch (error) { body = null; }
      return { response: response, body: body };
    } finally {
      clearTimeout(timer);
    }
  }

  function showStatus(kind, message) {
    if (!status) return;
    status.className = 'contact-status ' + (kind === 'success' ? 'is-success' : 'is-error');
    status.textContent = message;
    status.hidden = false;
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (!form.reportValidity()) return;

    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Sending…';
    }
    if (status) {
      status.hidden = true;
      status.textContent = '';
    }

    var data = new FormData(form);
    var payload = {
      name: String(data.get('name') || '').trim(),
      email: String(data.get('email') || '').trim(),
      message: String(data.get('message') || '').trim(),
      website: String(data.get('website') || '').trim(),
    };

    var bases = orderedBases();
    try {
      for (let index = 0; index < bases.length; index += 1) {
        var base = bases[index];
        var hasNext = index < bases.length - 1;
        try {
          var result = await sendToBase(base, payload);
          if (result.response.status >= 500 && result.response.status <= 599 && hasNext) {
            markBaseFailed(base);
            continue;
          }
          if (!result.response.ok) {
            throw new Error((result.body && result.body.error) || 'Could not send your message. Please try again.');
          }
          markBaseWorked(base);
          form.reset();
          showStatus('success', (result.body && result.body.message) || 'Thanks. Your message was sent to the vrtIQ team.');
          break;
        } catch (error) {
          var retryable = error && (error.name === 'AbortError' || error instanceof TypeError);
          if (retryable && hasNext) {
            markBaseFailed(base);
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      var message = 'Could not send your message. Please try again.';
      if (error && error.name === 'AbortError') {
        message = 'The request took too long. Check your connection and try again.';
      } else if (error instanceof TypeError) {
        message = 'Could not reach the server. Check your connection and try again.';
      } else if (error && error.message) {
        message = error.message;
      }
      showStatus('error', message);
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = idleLabel;
      }
    }
  });
})();
