import { afterEach, describe, expect, it } from 'vitest';
import {
  isNaturalVoice,
  pickVoice,
  readVoicePreference,
  sortVoicesForPicker,
  voiceKey,
  voiceOptionLabel,
  writeVoicePreference,
} from '../../src/lib/voice.js';
import { NEURAL_VOICES, NEURAL_VOICE, NEURAL_VOICE_ID, NEURAL_VOICE_KEY, isNeuralVoiceKey, neuralVoiceIdFromKey, neuralVoiceKey, neuralVoiceOptionLabel } from '../../src/lib/neuralVoice.js';

const VOICES = [
  { name: 'eSpeak English', lang: 'en-US', voiceURI: 'espeak', default: true, localService: true },
  { name: 'Microsoft Aria Online (Natural)', lang: 'en-US', voiceURI: 'aria', default: false, localService: false },
  { name: 'Google Deutsch', lang: 'de-DE', voiceURI: 'de', default: false, localService: false },
  { name: 'Samantha', lang: 'en-US', voiceURI: 'samantha', default: false, localService: true },
];

describe('voice helpers', () => {
  it('ranks natural English voices above robotic and non-English voices', () => {
    const sorted = sortVoicesForPicker(VOICES);
    expect(sorted[0].voiceURI).toBe('aria');
    const english = sorted.filter((voice) => voice.lang.startsWith('en'));
    expect(english[english.length - 1].voiceURI).toBe('espeak');
    expect(sorted.some((voice) => voice.voiceURI === 'de')).toBe(true);
  });

  it('picks the saved voice when present and falls back to the best natural voice', () => {
    expect(pickVoice(VOICES, { uri: 'samantha' }).voiceURI).toBe('samantha');
    expect(pickVoice(VOICES, { uri: 'missing' }).voiceURI).toBe('aria');
    expect(pickVoice([], {})).toBeNull();
  });

  it('labels natural voices and exposes stable keys', () => {
    expect(isNaturalVoice(VOICES[1])).toBe(true);
    expect(isNaturalVoice(VOICES[0])).toBe(false);
    expect(voiceKey(VOICES[1])).toBe('aria');
    expect(voiceOptionLabel(VOICES[1])).toContain('natural');
  });

  it('exposes the offline neural voice key and label', () => {
    expect(isNeuralVoiceKey(NEURAL_VOICE_KEY)).toBe(true);
    expect(isNeuralVoiceKey('samantha')).toBe(false);
    const label = neuralVoiceOptionLabel(NEURAL_VOICE);
    expect(label).toContain('Heart');
    expect(label.toLowerCase()).toContain('offline');
    expect(NEURAL_VOICE_KEY).toBe('kokoro:af_heart');
    expect(NEURAL_VOICES.map((voice) => voice.id)).toEqual(['af_heart', 'am_michael']);
    expect(neuralVoiceKey('am_michael')).toBe('kokoro:am_michael');
    expect(neuralVoiceIdFromKey('kokoro:am_michael')).toBe('am_michael');
    expect(neuralVoiceIdFromKey('piper:en_US-john-medium')).toBe('af_heart');
  });
});

describe('voice preference storage', () => {
  afterEach(() => {
    delete globalThis.localStorage;
  });

  function makeStorage() {
    const map = new Map();
    globalThis.localStorage = {
      getItem: (key) => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => map.set(key, String(value)),
      removeItem: (key) => map.delete(key),
    };
    return map;
  }

  it('remembers the offline neural voice and clears the browser voice URI', () => {
    const map = makeStorage();
    writeVoicePreference({ provider: 'browser', voiceURI: 'samantha', name: 'Samantha', lang: 'en-US' });
    expect(readVoicePreference()).toMatchObject({ provider: 'browser', uri: 'samantha', name: 'Samantha' });

    writeVoicePreference({ provider: 'kokoro', id: 'am_michael', name: 'Michael' });
    expect(map.get('vrtiq_voice_provider')).toBe('kokoro');
    expect(map.get('vrtiq_voice_id')).toBe('am_michael');
    expect(map.get('vrtiq_voice_uri')).toBeUndefined();
    expect(readVoicePreference()).toMatchObject({ provider: 'kokoro', id: 'am_michael', name: 'Michael', uri: '' });
  });

  it('migrates an old Piper choice to the new Kokoro default voice', () => {
    const map = makeStorage();
    map.set('vrtiq_voice_provider', 'piper');
    map.set('vrtiq_voice_id', 'en_US-john-medium');
    map.set('vrtiq_voice_name', 'John');
    expect(readVoicePreference()).toMatchObject({ provider: 'kokoro', id: NEURAL_VOICE_ID, uri: '' });
  });

  it('returns no provider by default so the neural voice is used', () => {
    makeStorage();
    expect(readVoicePreference()).toMatchObject({ provider: '', id: '', uri: '' });
  });

  it('migrates an old ElevenLabs choice back to the default neural voice', () => {
    const map = makeStorage();
    map.set('vrtiq_voice_provider', 'elevenlabs');
    map.set('vrtiq_voice_id', 'JBFqnCBsd6RMkjVDRZzb');
    map.set('vrtiq_voice_name', 'George');
    expect(readVoicePreference()).toMatchObject({ provider: '', id: '', uri: '' });
  });

  it('treats older saved browser voices as browser choices', () => {
    const map = makeStorage();
    map.set('vrtiq_voice_uri', 'aria');
    map.set('vrtiq_voice_name', 'Aria');
    expect(readVoicePreference()).toMatchObject({ provider: 'browser', uri: 'aria', name: 'Aria' });
    expect(readVoicePreference().id).toBe('');
  });
});
