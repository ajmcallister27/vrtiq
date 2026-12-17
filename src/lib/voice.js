// Voice preference and ranking helpers for spoken lift cues.
// The app's default voice is the bundled offline Kokoro neural voice. Device
// voices stay available as a fallback and as a user choice.

import { NEURAL_VOICE, NEURAL_VOICE_ID } from './neuralVoice.js';

export const VOICE_URI_KEY = 'vrtiq_voice_uri';
export const VOICE_NAME_KEY = 'vrtiq_voice_name';
export const VOICE_LANG_KEY = 'vrtiq_voice_lang';
export const VOICE_PROVIDER_KEY = 'vrtiq_voice_provider';
export const VOICE_ID_KEY = 'vrtiq_voice_id';

const NATURAL_PATTERN = /natural|neural|enhanced|premium|siri/i;
const PREMIUM_NAME_PATTERN = /aria|guy|jenny|ava|andrew|emma|brian|sonia|ryan|libby|samantha|alex|karen|daniel|moira|tessa|zoe/i;
const ROBOTIC_PATTERN = /compact|espeak|whisper|festival/i;

function safeGet(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null || value === undefined || value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch {
    // Storage can be unavailable in private or embedded contexts.
  }
}

export function voiceKey(voice) {
  if (!voice) return '';
  return String(voice.voiceURI || voice.name || '');
}

export function isEnglishVoice(voice) {
  return /^en(\b|[-_])/i.test(String(voice?.lang || ''));
}

export function isNaturalVoice(voice) {
  const label = `${voice?.name || ''} ${voice?.voiceURI || ''}`;
  return NATURAL_PATTERN.test(label) || /google/i.test(label);
}

export function voiceQualityScore(voice) {
  if (!voice) return -Infinity;
  const label = `${voice.name || ''} ${voice.voiceURI || ''}`;
  let score = 0;
  if (isEnglishVoice(voice)) score += 100;
  if (/^en[-_]us/i.test(String(voice.lang || ''))) score += 15;
  if (/natural/i.test(label)) score += 90;
  if (/neural/i.test(label)) score += 75;
  if (/enhanced|premium/i.test(label)) score += 65;
  if (/online/i.test(label)) score += 25;
  if (voice.localService === false) score += 15;
  if (/google/i.test(label)) score += 40;
  if (PREMIUM_NAME_PATTERN.test(label)) score += 25;
  if (ROBOTIC_PATTERN.test(label)) score -= 70;
  if (voice.default) score += 2;
  return score;
}

/** English voices first, best-quality voice first, then alphabetical. */
export function sortVoicesForPicker(voices) {
  const list = (Array.isArray(voices) ? voices : []).filter((voice) => voice && voice.name);
  return [...list].sort((a, b) => {
    const englishDiff = Number(isEnglishVoice(b)) - Number(isEnglishVoice(a));
    if (englishDiff !== 0) return englishDiff;
    const scoreDiff = voiceQualityScore(b) - voiceQualityScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return String(a.name).localeCompare(String(b.name));
  });
}

export function readVoicePreference() {
  const uri = safeGet(VOICE_URI_KEY) || '';
  const id = safeGet(VOICE_ID_KEY) || '';
  const name = safeGet(VOICE_NAME_KEY) || '';
  const lang = safeGet(VOICE_LANG_KEY) || '';
  const savedProvider = safeGet(VOICE_PROVIDER_KEY) || '';
  const legacyCloudChoice = savedProvider === 'elevenlabs';
  // Older builds saved 'piper:…' voice ids. They now use the Kokoro voices.
  let provider = savedProvider === 'kokoro' || savedProvider === 'piper'
    ? 'kokoro'
    : savedProvider === 'browser' ? 'browser' : '';
  if (!provider && !legacyCloudChoice && (uri || name || id)) provider = 'browser';
  const knownId = savedProvider === 'kokoro' && id ? id : NEURAL_VOICE_ID;
  return { provider, id: provider === 'kokoro' ? knownId : '', uri, name, lang };
}

export function writeVoicePreference(voice) {
  if (!voice) return;
  const provider = voice.provider === 'kokoro' || voice.provider === 'piper' || voice.provider === 'neural' || (voice.id && !voice.voiceURI)
    ? 'kokoro'
    : 'browser';
  safeSet(VOICE_PROVIDER_KEY, provider);
  if (provider === 'kokoro') {
    safeSet(VOICE_ID_KEY, voice.id || NEURAL_VOICE_ID);
    safeSet(VOICE_NAME_KEY, voice.name || NEURAL_VOICE.name);
    safeSet(VOICE_URI_KEY, '');
    safeSet(VOICE_LANG_KEY, 'en-US');
    return;
  }
  safeSet(VOICE_ID_KEY, '');
  safeSet(VOICE_URI_KEY, voiceKey(voice));
  safeSet(VOICE_NAME_KEY, voice?.name || '');
  safeSet(VOICE_LANG_KEY, voice?.lang || '');
}

export function pickVoice(voices, preference = {}) {
  const list = Array.isArray(voices) ? voices.filter((voice) => voice && voice.name) : [];
  if (list.length === 0) return null;
  if (preference?.uri || preference?.name) {
    const found = list.find((voice) => (
      (preference.uri && voiceKey(voice) === preference.uri)
      || (preference.name && voice.name === preference.name && (!preference.lang || voice.lang === preference.lang))
      || (preference.name && voice.name === preference.name)
    ));
    if (found) return found;
  }
  return sortVoicesForPicker(list)[0] || null;
}

export function voiceOptionLabel(voice) {
  if (!voice) return '';
  const tags = [];
  if (/natural/i.test(voice.name)) tags.push('natural');
  else if (/neural/i.test(voice.name)) tags.push('neural');
  else if (/enhanced|premium/i.test(voice.name)) tags.push('enhanced');
  else if (/google/i.test(voice.name)) tags.push('natural');
  const language = String(voice.lang || '').replace('_', '-');
  const tagText = tags.length > 0 ? ` · ${tags.join(', ')}` : '';
  return `${voice.name}${tagText} (${language})`;
}

export function loadSpeechVoices() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    return Array.isArray(list) ? list.filter((voice) => voice && voice.name) : [];
  } catch {
    return [];
  }
}

export function speechSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
}
