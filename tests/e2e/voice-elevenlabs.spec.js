import { test, expect } from '@playwright/test';

const CONFIG = {
  provider: 'elevenlabs',
  configured: true,
  model_id: 'eleven_v4_turbo',
  voices: [
    { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', description: 'Warm, steady narrator' },
    { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica', description: 'Warm, expressive' },
  ],
};

test('ElevenLabs voices are listed first, play remote audio, save the choice, and fall back to the device voice', async ({ page }) => {
  await page.addInitScript(() => {
    const voices = [
      { name: 'eSpeak English', lang: 'en-US', voiceURI: 'espeak-en', default: true, localService: true },
      { name: 'Microsoft Aria Online (Natural)', lang: 'en-US', voiceURI: 'aria-natural', default: false, localService: false },
      { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', default: false, localService: true },
      { name: 'Google Deutsch', lang: 'de-DE', voiceURI: 'google-de', default: false, localService: false },
    ];
    window.__spoken = [];
    window.__played = [];
    window.__paused = false;
    const mockSynth = {
      getVoices: () => voices,
      speak: (utterance) => { window.__spoken.push({ text: utterance.text, voice: utterance.voice?.voiceURI || '' }); },
      cancel: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    class MockUtterance {
      constructor(text) {
        this.text = text;
        this.voice = null;
        this.lang = '';
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;
      }
    }
    class MockAudio {
      constructor(src) {
        this.src = src;
        this.onended = null;
        window.__audio = this;
      }
      play() {
        window.__played.push(this.src);
        return Promise.resolve();
      }
      pause() {
        window.__paused = true;
      }
    }
    let objectUrlCount = 0;
    URL.createObjectURL = () => {
      objectUrlCount += 1;
      return `blob:mock-voice-${objectUrlCount}`;
    };
    URL.revokeObjectURL = () => {};
    Object.defineProperty(window, 'speechSynthesis', { value: mockSynth, configurable: true });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: MockUtterance, configurable: true, writable: true });
    Object.defineProperty(window, 'Audio', { value: MockAudio, configurable: true, writable: true });
  });

  let failSpeak = false;
  const speakRequests = [];
  await page.route('**/api/v1/voice/config', (route) => route.fulfill({ json: CONFIG }));
  await page.route('**/api/v1/voice/speak', async (route) => {
    speakRequests.push(route.request().postDataJSON());
    if (failSpeak) {
      await route.fulfill({ status: 502, json: { error: 'The voice service could not make audio. Using the device voice instead.' } });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.from([1, 2, 3, 4]) });
  });

  await page.goto('/');
  await page.getByTestId('onboarding-fallback').click();
  await expect(page.getByTestId('recommendation-lift-name')).toBeVisible();
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-panel')).toBeVisible();

  const voiceSelect = page.getByTestId('voice-select');
  await expect(voiceSelect).toHaveValue('elevenlabs:JBFqnCBsd6RMkjVDRZzb');
  await expect(voiceSelect.locator('optgroup')).toHaveCount(2);
  expect(await voiceSelect.locator('optgroup').evaluateAll((groups) => groups.map((group) => group.label))).toEqual([
    'ElevenLabs realistic voices',
    'Device voices',
  ]);
  await expect(voiceSelect.locator('option')).toHaveCount(5);
  await expect(voiceSelect.locator('option[value="elevenlabs:JBFqnCBsd6RMkjVDRZzb"]')).toHaveText('George — Warm, steady narrator');
  await expect(voiceSelect.locator('option[value="elevenlabs:cgSgspJ2msm6clMCkdW9"]')).toHaveText('Jessica — Warm, expressive');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('realistic voice from ElevenLabs');
  await expect(page.getByTestId('voice-panel')).toContainText('ElevenLabs');

  // Test the next-lift cue through the server voice endpoint.
  await page.getByTestId('voice-test-next').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the next-lift cue');
  expect(speakRequests).toHaveLength(1);
  expect(speakRequests[0].voice_id).toBe('JBFqnCBsd6RMkjVDRZzb');
  expect(speakRequests[0].text).toContain('next for a');
  expect(await page.evaluate(() => window.__played)).toEqual(['blob:mock-voice-1']);
  expect(await page.evaluate(() => window.__spoken)).toEqual([]);

  // Pick another ElevenLabs voice and test the no-open-lift cue.
  await voiceSelect.selectOption('elevenlabs:cgSgspJ2msm6clMCkdW9');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_provider'))).toBe('elevenlabs');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_id'))).toBe('cgSgspJ2msm6clMCkdW9');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_uri'))).toBeNull();
  await expect(page.getByTestId('voice-quality-hint')).toContainText('Jessica');
  await page.getByTestId('voice-test-no-lift').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the no-open-lift cue');
  expect(speakRequests).toHaveLength(2);
  expect(speakRequests[1].voice_id).toBe('cgSgspJ2msm6clMCkdW9');
  expect(speakRequests[1].text).toContain('No open lift meets your goal right now.');
  expect(await page.evaluate(() => window.__played.length)).toBe(2);

  // The selected ElevenLabs voice survives a reload.
  await page.reload();
  await expect(page.getByTestId('lift-card-armstrong-express')).toBeVisible();
  await page.getByTestId('voice-settings-toggle').click();
  await expect(page.getByTestId('voice-select')).toHaveValue('elevenlabs:cgSgspJ2msm6clMCkdW9');
  await expect(page.getByTestId('voice-quality-hint')).toContainText('Jessica');

  // If the voice service fails, the device voice speaks the cue instead.
  failSpeak = true;
  await page.getByTestId('voice-test-next').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the next-lift cue');
  const spoken = await page.evaluate(() => window.__spoken);
  expect(spoken).toHaveLength(1);
  expect(spoken[0].text).toContain('next for a');
  expect(spoken[0].voice).toBe('aria-natural');

  // Stop pauses remote audio.
  failSpeak = false;
  await page.getByTestId('voice-test-no-lift').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the no-open-lift cue');
  await expect.poll(() => page.evaluate(() => window.__played.length)).toBe(1);
  await page.getByTestId('voice-stop').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Voice stopped');
  expect(await page.evaluate(() => window.__paused)).toBe(true);

  // Choosing a device voice returns to browser speech and saves it as a browser choice.
  await page.getByTestId('voice-select').selectOption('samantha');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_provider'))).toBe('browser');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_uri'))).toBe('samantha');
  expect(await page.evaluate(() => localStorage.getItem('vrtiq_voice_id'))).toBeNull();
  await page.getByTestId('voice-test-next').click();
  await expect(page.getByTestId('voice-test-status')).toContainText('Playing the next-lift cue');
  const lastSpoken = await page.evaluate(() => window.__spoken[window.__spoken.length - 1]);
  expect(lastSpoken.voice).toBe('samantha');
});
