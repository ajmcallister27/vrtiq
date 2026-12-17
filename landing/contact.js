// Landing contact form: send message, timeout handling, and status messages.

(function () {
  'use strict';

  var form = document.querySelector('[data-testid="contact-form"]');
  if (!form) return;

  var status = document.querySelector('[data-testid="contact-status"]');
  var submit = form.querySelector('button[type="submit"]');
  var meta = document.querySelector('meta[name="vrtiq-api-base"]');
  var apiBase = String((meta && meta.content) || 'https://vrtiq.onrender.com/api/v1').replace(/\/+$/, '');
  var idleLabel = submit ? submit.textContent : 'Send message';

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

    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    try {
      var response = await fetch(apiBase + '/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      var body = null;
      try { body = await response.json(); } catch (error) { body = null; }
      if (!response.ok) {
        throw new Error((body && body.error) || 'Could not send your message. Please try again.');
      }
      form.reset();
      showStatus('success', (body && body.message) || 'Thanks. Your message was sent to the vrtIQ team.');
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
      clearTimeout(timer);
      if (submit) {
        submit.disabled = false;
        submit.textContent = idleLabel;
      }
    }
  });
})();
