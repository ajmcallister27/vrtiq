// Pure planning for the reel editor: script checks, pause detection cuts,
// caption timing, and the ASS overlay file. No ffmpeg or database calls live
// here so the timing rules can be tested on their own.

export const MIN_REEL_SECONDS = 3;
export const MAX_REEL_SECONDS = 90;
export const MAX_SCRIPT_LINES = 8;

function fail(message, code = 'reel_plan_error') {
  return Object.assign(new Error(message), { statusCode: 400, code });
}

function clean(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Clean and check the reel script that drives captions and the hook. */
export function normalizeReelScript(input, styles = []) {
  const source = input && typeof input === 'object' ? input : {};
  const rawLines = Array.isArray(source.lines)
    ? source.lines
    : String(source.lines ?? '').split(/\r?\n/);
  const lines = rawLines.map(clean).filter(Boolean).slice(0, MAX_SCRIPT_LINES).map((line) => line.slice(0, 220));
  const title = clean(source.title).slice(0, 90);
  const cta = clean(source.cta).slice(0, 220);
  if (title.length < 2) throw fail('Add a short hook title (2 to 90 characters).');
  if (lines.length === 0) throw fail('Add at least one script line.');
  const styleIds = (Array.isArray(styles) ? styles : []).map((style) => style.id);
  const style = styleIds.includes(source.style) ? source.style : (styleIds[0] || 'alpine');
  const hookSeconds = clamp(Number(source.hookSeconds) || 3, 1.5, 6);
  const resortId = ['alpental', 'snoqualmie-west', 'both'].includes(source.resortId) ? source.resortId : 'both';
  return { title, lines, cta, style, hookSeconds, resortId };
}

/** Split one script line into short caption chunks for fast reading. */
export function splitCaptionChunks(line, { maxWords = 3, maxChars = 18 } = {}) {
  const words = clean(line).split(' ').filter(Boolean);
  const chunks = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    const wordCount = candidate.split(' ').length;
    if (current && (wordCount > maxWords || candidate.length > maxChars)) {
      chunks.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks.map((chunk) => chunk.toUpperCase());
}

/** Wrap a caption chunk into lines that fit the 1080-wide frame. */
export function wrapCaption(text, maxChars = 18) {
  const words = clean(text).split(' ').filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && candidate.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function mergeRanges(ranges) {
  const sorted = ranges.slice().sort((a, b) => a.start - b.start);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + 0.01) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/**
 * Turn raw silence spans into kept video segments and speech spans mapped onto
 * the edited timeline. Short pauses stay; long dead air is cut out.
 */
export function analyzeSpeechAndCuts({ duration, silences = [] }) {
  const dur = Number(duration);
  if (!Number.isFinite(dur) || dur <= 0) throw fail('The video length could not be read.', 'video_unreadable');
  const spans = mergeRanges(
    (Array.isArray(silences) ? silences : [])
      .map((item) => ({
        start: clamp(Number(item?.start), 0, dur),
        end: clamp(Number(item?.end), 0, dur),
      }))
      .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end - item.start > 0.05)
      .map((item) => ({ start: item.start, end: Math.min(dur, item.end) }))
  );

  // Speech is everything between silences.
  const speechRaw = [];
  let cursor = 0;
  for (const silence of spans) {
    if (silence.start - cursor > 0.06) speechRaw.push({ start: cursor, end: silence.start });
    cursor = Math.max(cursor, silence.end);
  }
  if (dur - cursor > 0.06) speechRaw.push({ start: cursor, end: dur });
  const speechSource = speechRaw.filter((span) => span.end - span.start >= 0.08);

  // No speech pauses found (for example, music only). Keep the whole clip.
  if (speechSource.length === 0) {
    return {
      segments: [{ start: 0, end: dur }],
      speech: [{ start: 0, end: dur }],
      totalDuration: dur,
      trimmed: false,
    };
  }

  // Keep a short lead-in, a short tail, and small breaths between phrases.
  let segments = [];
  speechSource.forEach((span, index) => {
    const start = Math.max(0, span.start - (index === 0 ? 0.18 : 0.10));
    const end = Math.min(dur, span.end + (index === speechSource.length - 1 ? 0.22 : 0.12));
    const last = segments[segments.length - 1];
    if (last && start <= last.end + 0.01) last.end = Math.max(last.end, end);
    else segments.push({ start, end });
  });
  segments = segments.filter((segment) => segment.end - segment.start >= 0.08);
  if (segments.length === 0) segments = [{ start: 0, end: dur }];

  const mapTime = (time) => {
    let output = 0;
    for (const segment of segments) {
      if (time <= segment.start) break;
      output += Math.min(time, segment.end) - segment.start;
    }
    return output;
  };

  const speech = speechSource
    .map((span) => ({ start: mapTime(span.start), end: mapTime(span.end) }))
    .filter((span) => span.end - span.start > 0.03);
  const totalDuration = segments.reduce((sum, segment) => sum + (segment.end - segment.start), 0);
  return {
    segments,
    speech: speech.length > 0 ? speech : [{ start: 0, end: totalDuration }],
    totalDuration,
    trimmed: totalDuration < dur - 0.15,
  };
}

/** Pick caption change points near natural pauses, close to the text-length share. */
function chooseBoundaries(beats, speech, totalDuration) {
  const count = beats.length;
  if (count <= 1) return [];
  const weights = beats.map((beat) => Math.max(4, beat.length));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const targets = [];
  let running = 0;
  for (let index = 0; index < count - 1; index += 1) {
    running += weights[index];
    targets.push((totalDuration * running) / totalWeight);
  }

  const candidates = speech.slice(1).map((span) => Math.max(0.2, span.start - 0.04));
  const used = new Set();
  const boundaries = [];
  let previous = 0;

  for (const target of targets) {
    let chosen = null;
    let bestDiff = 3.6;
    for (const candidate of candidates) {
      if (used.has(candidate)) continue;
      if (candidate <= previous + 0.45) continue;
      if (candidate >= totalDuration - 0.3) continue;
      const diff = Math.abs(candidate - target);
      if (diff < bestDiff) {
        bestDiff = diff;
        chosen = candidate;
      }
    }
    if (chosen === null) {
      chosen = clamp(target, previous + 0.5, Math.max(previous + 0.5, totalDuration - 0.3));
    }
    if (chosen <= previous + 0.05) chosen = Math.min(previous + 0.25, totalDuration - 0.05);
    boundaries.push(chosen);
    used.add(chosen);
    previous = chosen;
  }
  return boundaries;
}

/**
 * Full edit plan for one reel: cuts, hook timing, and timed caption chunks.
 * Throws a 400 error with code `too_long` or `too_short` when the clip cannot
 * meet the reel limits after pause cuts.
 */
export function planReelTimeline({
  duration,
  silences = [],
  title,
  beats = [],
  hookSeconds = 3,
  maxSeconds = MAX_REEL_SECONDS,
  minSeconds = MIN_REEL_SECONDS,
  lastIsCta = false,
}) {
  const cleanBeats = beats.map(clean).filter(Boolean);
  if (cleanBeats.length === 0) throw fail('The script needs at least one caption line.');
  const audio = analyzeSpeechAndCuts({ duration, silences });
  const totalDuration = Number(audio.totalDuration.toFixed(3));

  if (totalDuration > maxSeconds + 0.05) {
    throw fail(
      `After cutting long pauses, this clip is ${Math.round(totalDuration)} seconds. Reels for Facebook must be ${maxSeconds} seconds or less. Trim the recording and upload it again.`,
      'too_long'
    );
  }
  if (totalDuration < minSeconds - 0.05) {
    throw fail(`This clip is ${totalDuration.toFixed(1)} seconds after edits. Record at least ${minSeconds} seconds.`, 'too_short');
  }

  const boundaries = chooseBoundaries(cleanBeats, audio.speech, totalDuration);
  const count = cleanBeats.length;
  const events = [];
  for (let lineIndex = 0; lineIndex < count; lineIndex += 1) {
    const windowStart = lineIndex === 0 ? 0 : boundaries[lineIndex - 1];
    const windowEnd = lineIndex === count - 1 ? totalDuration : boundaries[lineIndex];
    const chunks = splitCaptionChunks(cleanBeats[lineIndex]);
    if (chunks.length === 0) continue;
    const chunkWeights = chunks.map((chunk) => chunk.length + 2);
    const totalWeight = chunkWeights.reduce((sum, weight) => sum + weight, 0);
    let time = windowStart;
    chunks.forEach((chunk, chunkIndex) => {
      const isLast = chunkIndex === chunks.length - 1;
      const length = Math.max(0.08, ((windowEnd - windowStart) * chunkWeights[chunkIndex]) / totalWeight);
      const start = Number(time.toFixed(3));
      const end = Number((isLast ? windowEnd : Math.min(windowEnd, time + length)).toFixed(3));
      time = isLast ? windowEnd : Math.min(windowEnd, time + length);
      if (end - start < 0.04) return;
      events.push({
        text: chunk,
        lines: wrapCaption(chunk),
        start,
        end,
        lineIndex,
        chunkIndex,
        firstOfLine: chunkIndex === 0,
        isCta: lastIsCta && lineIndex === count - 1,
      });
    });
  }

  const hookEnd = Number(clamp(Math.max(1.2, hookSeconds), 1.2, Math.max(1.2, totalDuration - 0.05)).toFixed(3));
  return {
    segments: audio.segments,
    speech: audio.speech,
    totalDuration,
    trimmed: audio.trimmed,
    boundaries,
    hook: { text: clean(title).toUpperCase(), start: 0, end: hookEnd },
    events,
  };
}

function parseHexColor(hex) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || ''));
  if (!match) return { r: 255, g: 255, b: 255 };
  const value = match[1];
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

/** Convert #RRGGBB to an opaque ASS colour (&HAABBGGRR). */
export function assColor(hex) {
  const { r, g, b } = parseHexColor(hex);
  const part = (number) => number.toString(16).toUpperCase().padStart(2, '0');
  return `&H00${part(b)}${part(g)}${part(r)}`;
}

export function formatAssTime(seconds) {
  const totalCentis = Math.max(0, Math.round(Number(seconds) * 100));
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const pad = (value) => String(value).padStart(2, '0');
  return `${hours}:${pad(mins)}:${pad(secs)}.${pad(centis)}`;
}

function escapeAssText(value) {
  return String(value ?? '')
    .replace(/\\/g, '/')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, ' ');
}

/** Build the complete ASS subtitle file burned into the reel. */
export function buildReelAss({ plan, style, watermark = 'vrtIQ' }) {
  const accent = assColor(style?.accent || '#E8FF47');
  const total = Math.max(0.1, plan.totalDuration);
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Hook,Anton,118,${accent},&H000000FF,&H000C0C0C,&H99000000,0,0,0,0,100,100,0,0,1,10,4,8,70,70,150,1`,
    'Style: Caption,Poppins ExtraBold,78,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,9,4,2,55,55,380,1',
    `Style: Cta,Poppins ExtraBold,78,${accent},&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,9,4,2,55,55,380,1`,
    'Style: Brand,Poppins Bold,38,&H26FFFFFF,&H000000FF,&H80000000,&H00000000,0,0,0,0,100,100,0,0,1,3,1,7,48,48,56,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const hookEnd = Math.min(plan.hook?.end ?? 3, total);
  const hookLines = wrapCaption(escapeAssText(plan.hook?.text || '').toUpperCase(), 15);
  if (hookLines.length > 0 && hookEnd > 0.2) {
    lines.push(`Dialogue: 1,${formatAssTime(0)},${formatAssTime(hookEnd)},Hook,,0,0,0,,{\\fad(120,200)}${hookLines.join('\\N')}`);
  }

  for (const event of plan.events || []) {
    const start = Math.max(0, Number(event.start) || 0);
    const end = Math.min(total, Number(event.end) || 0);
    if (end - start < 0.05) continue;
    const text = escapeAssText((event.lines && event.lines.length ? event.lines : wrapCaption(event.text)).join('\n')).replace(/\n/g, '\\N');
    const styleName = event.isCta ? 'Cta' : 'Caption';
    const tags = event.firstOfLine
      ? '{\\fad(40,20)\\fscx105\\fscy105\\t(0,70,\\fscx100\\fscy100)}'
      : '{\\fad(30,10)}';
    lines.push(`Dialogue: 2,${formatAssTime(start)},${formatAssTime(end)},${styleName},,0,0,0,,${tags}${text}`);
  }

  if (watermark) {
    lines.push(`Dialogue: 3,${formatAssTime(0)},${formatAssTime(total)},Brand,,0,0,0,,{\\fad(250,0)}${escapeAssText(watermark)}`);
  }
  return `${lines.join('\n')}\n`;
}
