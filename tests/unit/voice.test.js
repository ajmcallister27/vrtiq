import { describe, expect, it } from 'vitest';
import {
  isNaturalVoice,
  pickVoice,
  sortVoicesForPicker,
  voiceKey,
  voiceOptionLabel,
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
});
