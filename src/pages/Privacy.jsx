// In-app privacy policy page.

import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

function Section({ title, children }) {
  return (
    <section className="border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h2 className="font-display text-xl font-bold text-ink">{title}</h2>
      <div className="mt-2 space-y-3 text-sm leading-relaxed text-muted">{children}</div>
    </section>
  );
}

export default function Privacy() {
  return (
    <div className="mx-auto max-w-3xl px-4 pt-6 pb-8 lg:px-6" data-testid="app-privacy-page">
      <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink">
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to at a glance
      </Link>
      <div className="card mt-4 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-skyfill text-skytext">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-ink">Privacy Policy</h1>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-muted">Effective December 17, 2026</p>
          </div>
        </div>

        <div className="mt-6 space-y-6">
          <Section title="Overview">
            <p>vrtIQ is a free lift-wait app for skiers and snowboarders. It shows live lift waits, forecasts, snow data, and the best next lift. This policy explains what stays on your phone and what is sent to our servers.</p>
          </Section>

          <Section title="No account for riders">
            <p>You do not make an account to use vrtIQ. The public app does not ask for your name, email address, phone number, contacts, photos, or payment details. The public app has no ads and no third-party advertising trackers.</p>
          </Section>

          <Section title="Location and motion">
            <ul className="list-disc space-y-2 pl-5">
              <li>With your permission, the app uses your phone location to find when you enter and leave lift-terminal areas and to time your wait.</li>
              <li>While you ride, the app uses your phone barometer or GPS elevation to tell whether the chair is moving or stopped.</li>
              <li>Raw GPS coordinates, GPS trails, pressure readings, and altitude readings stay on your phone. They are not sent to our servers or stored in our database.</li>
              <li>Your ride log, wait corrections, and elevation estimates are saved on your phone. They are not uploaded to our servers.</li>
              <li>You can use the app without location permission by browsing live waits. Background location is used only if you allow it. In the installed phone app, choose <strong>Allow all the time</strong> (iPhone: <strong>Always Allow</strong>) so low-power lift-area checks can keep timing waits while the app is closed. Native tracking uses balanced accuracy outside lift areas, switches to lift-area accuracy near terminals, and goes slower when the phone is still to save battery.</li>
              <li>Browsers and installed web apps (PWAs) only provide location while the app is open. For all-the-time background timing, use the vrtIQ phone app.</li>
            </ul>
          </Section>

          <Section title="What the app sends to our servers">
            <ul className="list-disc space-y-2 pl-5">
              <li><strong>Anonymous app key:</strong> your phone creates a random key. Our server turns it into a daily rotating hash and stores only the hash, never the raw key. It is used to count app use and active riders without identifying you.</li>
              <li><strong>Anonymous wait reports:</strong> lift ID, time, wait length in seconds, the source, and whether the report was saved offline. Personal details and raw location are stripped before storage.</li>
              <li><strong>Chair motion summary:</strong> whether the chair is moving or stopped, the source (barometer or GPS), and how long that state lasted. Raw sensor readings are not sent.</li>
              <li><strong>Ride timing:</strong> lift ID and when you loaded and left the chair, stored without your anonymous app key. These rides help measure ride times and mark a lift open when riders record recent rides.</li>
              <li><strong>App state:</strong> resort ID, lift ID if any, and whether you are browsing, waiting, or riding. This helps count active riders and mark a lift open when riders record recent rides.</li>
            </ul>
          </Section>

          <Section title="Voice cues and notifications">
            <p>Voice cues and next-lift notifications are off until you turn them on. The built-in neural voices (Heart and Michael) run fully on your device with a bundled open-source Kokoro model and ONNX Runtime under <code>/app/voice/</code>. Cue text and audio stay on your phone; no cue text or audio is sent to our servers or a voice service. Made cue clips are kept on your phone so repeated cues play at once. Next-lift notifications are created locally on your device by the app, not by a push server. If you choose a device voice instead, speech is made by your phone&rsquo;s built-in speech system.</p>
          </Section>

          <Section title="Saved on your device">
            <p>Your phone keeps your app settings, selected mountains, pinned lifts, theme, voice choice, notification setting, a cached board snapshot for dead zones, cached voice clips, your ride log (including wait corrections and elevation estimates), and queued wait reports until they can sync. You can clear ride log entries in the app, or clear these by clearing the app or browser storage.</p>
          </Section>

          <Section title="Contact form">
            <p>If you send a message with the contact form on the Contact page, we receive the name, email address, and message you type. We use them only to read and answer your message. The message is saved for the site operator and may be sent by email to the operator&rsquo;s inbox. Please do not include sensitive personal information in the form.</p>
          </Section>

          <Section title="Mountain staff and admin accounts">
            <p>Mountain staff sign in to the admin page with an email address and password. Super admins can create other admin accounts with different access levels: manager, operator, or viewer. Admin accounts can edit lifts, status, route connections, and (for managers) their assigned mountain&rsquo;s settings. The login token is stored in the browser and used only to manage the admin tools allowed by that account&rsquo;s access level.</p>
          </Section>

          <Section title="Service providers">
            <p>We use service providers to run vrtIQ:</p>
            <ul className="list-disc space-y-2 pl-5">
              <li><strong>Render</strong> hosts the API. Standard request logs such as IP address, browser type, and time may be kept by the host for security and reliability.</li>
              <li><strong>GitHub Pages</strong> hosts the website and app files.</li>
              <li><strong>Turso</strong> hosts our database.</li>
              <li><strong>Resend</strong> forwards contact form messages to our inbox by email when the feature is turned on.</li>
              <li><strong>Open-Meteo, the National Weather Service, and NRCS SNOTEL</strong> provide public weather and snow data for mountain areas.</li>
            </ul>
            <p>We do not sell personal information. We share data only as needed to run these services or when the law requires it.</p>
          </Section>

          <Section title="Data retention and security">
            <p>Anonymous wait reports, snow data, and aggregate app-use counts are kept while we operate the service. Data is sent over HTTPS.</p>
          </Section>

          <Section title="Children">
            <p>vrtIQ is not directed to children under 13. We do not knowingly collect personal information from children.</p>
          </Section>

          <Section title="Changes and contact">
            <p>If this policy changes, we will update the date at the top of this page. Questions about privacy? Use the <Link to="/contact" className="font-semibold text-skytext underline underline-offset-2">contact form</Link>.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
