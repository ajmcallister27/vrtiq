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
import { NEURAL_VOICE, NEURAL_VOICE_ID, NEURAL_VOICE_KEY, isNeuralVoiceKey, neuralVoiceOptionLabel } from '../../src/lib/piper.js';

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
    expect(label).toContain('John');
    expect(label.toLowerCase()).toContain('neural');
    expect(label.toLowerCase()).toContain('offline');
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

    writeVoicePreference({ provider: 'piper', id: NEURAL_VOICE_ID, name: 'John' });
    expect(map.get('vrtiq_voice_provider')).toBe('piper');
    expect(map.get('vrtiq_voice_id')).toBe(NEURAL_VOICE_ID);
    expect(map.get('vrtiq_voice_uri')).toBeUndefined();
    expect(readVoicePreference()).toMatchObject({ provider: 'piper', id: NEURAL_VOICE_ID, name: 'John', uri: '' });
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
