import { afterEach, describe, expect, it } from 'vitest';
import {
  elevenVoiceIdFromKey,
  elevenVoiceKey,
  elevenVoiceOptionLabel,
  isElevenVoiceKey,
  isNaturalVoice,
  pickVoice,
  readVoicePreference,
  sortVoicesForPicker,
  voiceKey,
  voiceOptionLabel,
  writeVoicePreference,
} from '../../src/lib/voice.js';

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
    expect(english.some((voice) => voice.voiceURI === 'de')).toBe(false);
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

  it('labels ElevenLabs voices and builds stable keys', () => {
    const voice = { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', description: 'Warm narrator' };
    expect(elevenVoiceKey(voice.id)).toBe('elevenlabs:JBFqnCBsd6RMkjVDRZzb');
    expect(isElevenVoiceKey('elevenlabs:abc')).toBe(true);
    expect(isElevenVoiceKey('browser-uri')).toBe(false);
    expect(elevenVoiceIdFromKey('elevenlabs:abc')).toBe('abc');
    expect(elevenVoiceOptionLabel(voice)).toBe('George — Warm narrator');
    expect(elevenVoiceOptionLabel({ id: 'x', name: 'Solo' })).toBe('Solo');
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

  it('remembers an ElevenLabs voice choice and clears the browser voice URI', () => {
    const map = makeStorage();
    writeVoicePreference({ provider: 'browser', voiceURI: 'samantha', name: 'Samantha', lang: 'en-US' });
    expect(readVoicePreference()).toMatchObject({ provider: 'browser', uri: 'samantha', name: 'Samantha' });

    writeVoicePreference({ provider: 'elevenlabs', id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George' });
    expect(map.get('vrtiq_voice_provider')).toBe('elevenlabs');
    expect(map.get('vrtiq_voice_id')).toBe('JBFqnCBsd6RMkjVDRZzb');
    expect(map.get('vrtiq_voice_uri')).toBeUndefined();
    expect(readVoicePreference()).toMatchObject({ provider: 'elevenlabs', id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', uri: '' });
  });

  it('treats older saved browser voices as browser choices', () => {
    const map = makeStorage();
    map.set('vrtiq_voice_uri', 'aria');
    map.set('vrtiq_voice_name', 'Aria');
    expect(readVoicePreference()).toMatchObject({ provider: 'browser', uri: 'aria', name: 'Aria' });
    expect(readVoicePreference().id).toBe('');
  });
});
