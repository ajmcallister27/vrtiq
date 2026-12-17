// Tests: pure reel planning (script checks, pause cuts, caption timing, ASS file).

import { describe, expect, it } from 'vitest';
import {
  analyzeSpeechAndCuts,
  assColor,
  buildReelAss,
  formatAssTime,
  normalizeReelScript,
  planReelTimeline,
  splitCaptionChunks,
  wrapCaption,
} from '../../backend/server/lib/reelPlan.js';

const STYLES = [
  { id: 'alpine', label: 'Alpine lime', accent: '#E8FF47' },
  { id: 'ice', label: 'Ice blue', accent: '#7DD3FC' },
];

describe('reel script and caption helpers', () => {
  it('normalizes a script from lines or a newline string and clamps options', () => {
    const script = normalizeReelScript({
      title: '  3 things   before you park  ',
      lines: 'First line.\n\n Second line. \n',
      cta: 'Open the app.',
      style: 'ice',
      hookSeconds: 99,
      resortId: 'alpental',
    }, STYLES);
    expect(script).toEqual({
      title: '3 things before you park',
      lines: ['First line.', 'Second line.'],
      cta: 'Open the app.',
      style: 'ice',
      hookSeconds: 6,
      resortId: 'alpental',
    });
    expect(normalizeReelScript({ title: 'Hi', lines: ['One'], style: 'unknown' }, STYLES).style).toBe('alpine');
    expect(normalizeReelScript({ title: 'Hi', lines: ['One'] }, STYLES).resortId).toBe('both');
  });

  it('rejects missing titles, missing lines, and too many lines', () => {
    expect(() => normalizeReelScript({ title: '', lines: ['One'] })).toThrow(/hook title/i);
    expect(() => normalizeReelScript({ title: 'Hook', lines: [] })).toThrow(/at least one script line/i);
    const many = normalizeReelScript({ title: 'Hook', lines: Array.from({ length: 12 }, (_, index) => `Line ${index}`) });
    expect(many.lines).toHaveLength(8);
  });

  it('splits lines into short uppercase caption chunks', () => {
    expect(splitCaptionChunks('Before you park at Alpental')).toEqual(['BEFORE YOU PARK', 'AT ALPENTAL']);
    expect(splitCaptionChunks('Open vrtIQ free at vrtiq.com/app')).toEqual(['OPEN VRTIQ FREE', 'AT VRTIQ.COM/APP']);
    expect(splitCaptionChunks('One two three four five six')).toEqual(['ONE TWO THREE', 'FOUR FIVE SIX']);
    expect(splitCaptionChunks('Supercalifragilisticexpialidocious word')).toEqual(['SUPERCALIFRAGILISTICEXPIALIDOCIOUS', 'WORD']);
  });

  it('wraps long text into short lines', () => {
    expect(wrapCaption('CHECK WHICH CHAIRS ARE OPEN', 14)).toEqual(['CHECK WHICH', 'CHAIRS ARE', 'OPEN']);
    expect(wrapCaption('SHORT', 14)).toEqual(['SHORT']);
  });

  it('converts colours and times to ASS format', () => {
    expect(assColor('#E8FF47')).toBe('&H0047FFE8');
    expect(assColor('#7DD3FC')).toBe('&H00FCD37D');
    expect(assColor('bad')).toBe('&H00FFFFFF');
    expect(formatAssTime(0)).toBe('0:00:00.00');
    expect(formatAssTime(65.432)).toBe('0:01:05.43');
    expect(formatAssTime(3661.5)).toBe('1:01:01.50');
  });
});

describe('pause analysis and cuts', () => {
  it('keeps short breaths, trims long pauses, and trims leading and trailing dead air', () => {
    const result = analyzeSpeechAndCuts({
      duration: 10,
      silences: [{ start: 0, end: 1.0 }, { start: 4, end: 6 }, { start: 9.2, end: 10 }],
    });
    expect(result.trimmed).toBe(true);
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0].start).toBeCloseTo(0.82, 2);
    expect(result.segments[0].end).toBeCloseTo(4.12, 2);
    expect(result.segments[1].start).toBeCloseTo(5.9, 2);
    expect(result.segments[1].end).toBeCloseTo(9.42, 2);
    expect(result.totalDuration).toBeCloseTo(6.82, 2);
    expect(result.speech[0].start).toBeCloseTo(0.18, 2);
    expect(result.speech[1].start).toBeGreaterThan(result.speech[0].end);
  });

  it('keeps the whole clip when there are no silences or only silence', () => {
    const none = analyzeSpeechAndCuts({ duration: 8, silences: [] });
    expect(none.segments).toEqual([{ start: 0, end: 8 }]);
    expect(none.totalDuration).toBe(8);
    expect(none.trimmed).toBe(false);

    const allSilent = analyzeSpeechAndCuts({ duration: 8, silences: [{ start: 0, end: 8 }] });
    expect(allSilent.segments).toEqual([{ start: 0, end: 8 }]);
    expect(allSilent.totalDuration).toBe(8);
  });

  it('rejects an unreadable duration', () => {
    expect(() => analyzeSpeechAndCuts({ duration: 0, silences: [] })).toThrow(/length could not be read/i);
  });
});

describe('reel timeline planning', () => {
  const title = 'WAIT NOW VS ARRIVAL';
  const beats = ['Short line one.', 'This is a much longer second line that takes more time.', 'Open the app.'];

  it('times captions across the edited timeline and snaps a change to a pause', () => {
    const plan = planReelTimeline({
      duration: 10,
      silences: [{ start: 2, end: 5 }],
      title,
      beats,
      hookSeconds: 3,
      lastIsCta: true,
    });
    expect(plan.totalDuration).toBeCloseTo(7.22, 2);
    expect(plan.events.length).toBeGreaterThanOrEqual(beats.length);
    expect(plan.events[0].start).toBe(0);
    expect(plan.events[plan.events.length - 1].end).toBeCloseTo(plan.totalDuration, 2);
    // Caption changes at the pause after the cut (output time of speech 2 start).
    expect(plan.boundaries[0]).toBeCloseTo(2.18, 1);
    for (let index = 1; index < plan.events.length; index += 1) {
      expect(plan.events[index].start).toBeGreaterThanOrEqual(plan.events[index - 1].start);
    }
    const ctaEvents = plan.events.filter((event) => event.isCta);
    expect(ctaEvents.length).toBeGreaterThan(0);
    expect(ctaEvents.every((event) => event.lineIndex === 2)).toBe(true);
    expect(plan.hook).toEqual({ text: title, start: 0, end: 3 });
  });

  it('rejects clips that are too long or too short after cuts', () => {
    expect(() => planReelTimeline({ duration: 95, silences: [], title, beats }))
      .toThrow(/95 seconds/);
    try {
      planReelTimeline({ duration: 95, silences: [], title, beats });
    } catch (error) {
      expect(error.code).toBe('too_long');
    }
    try {
      planReelTimeline({ duration: 2, silences: [], title, beats });
      throw new Error('expected a failure');
    } catch (error) {
      expect(error.code).toBe('too_short');
    }
    // Long dead air can bring a raw clip under the limit.
    const trimmed = planReelTimeline({
      duration: 110,
      silences: [{ start: 0, end: 50 }],
      title,
      beats,
      maxSeconds: 90,
    });
    expect(trimmed.totalDuration).toBeLessThan(90);
  });

  it('distributes captions across a clip with no pauses', () => {
    const plan = planReelTimeline({ duration: 12, silences: [], title, beats });
    expect(plan.totalDuration).toBe(12);
    expect(plan.boundaries).toHaveLength(2);
    expect(plan.boundaries[0]).toBeGreaterThan(1);
    expect(plan.boundaries[1]).toBeGreaterThan(plan.boundaries[0]);
    expect(plan.events.at(-1).end).toBe(12);
  });

  it('builds an ASS overlay with hook, captions, CTA, brand, and safe text', () => {
    const plan = planReelTimeline({
      duration: 10,
      silences: [{ start: 2, end: 5 }],
      title: 'HOOK {SAFE}',
      beats,
      hookSeconds: 3,
      lastIsCta: true,
    });
    const ass = buildReelAss({ plan, style: STYLES[0] });
    expect(ass).toContain('[V4+ Styles]');
    expect(ass).toContain('Style: Hook,Anton,118,&H0047FFE8');
    expect(ass).toContain('Style: Caption,Poppins ExtraBold,78');
    expect(ass).toContain('Style: Cta,Poppins ExtraBold,78,&H0047FFE8');
    expect(ass).toContain('Dialogue: 1,0:00:00.00,0:00:03.00,Hook');
    expect(ass).toContain('HOOK (SAFE)');
    expect(ass).toContain('StyleName'.length ? 'Dialogue: 2,' : 'Dialogue: 2,');
    expect(ass).toContain(',Cta,,');
    expect(ass).toContain('Dialogue: 3,0:00:00.00,');
    expect(ass).toContain('vrtIQ');
    expect(ass).not.toContain('HOOK {SAFE}');
    for (const line of ass.split('\n').filter((item) => item.startsWith('Dialogue:'))) {
      const parts = line.split(',');
      const start = parts[1];
      const end = parts[2];
      expect(start < end).toBe(true);
    }
  });
});
