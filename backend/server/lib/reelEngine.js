// Reel editing engine. Takes a raw talking-head video plus a script and
// produces a 1080x1920 MP4 for Facebook and Instagram Reels:
//   - cuts long pauses and dead air at the start and end
//   - fills 9:16 (center crop for vertical clips, blurred fill for wide clips)
//   - burns in a hook title, timed caption chunks from the script, and brand
//   - evens out and normalizes speech audio
//   - writes a cover image

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSocialDefaults, findReelStyle } from './socialDefaults.js';
import { planReelTimeline, buildReelAss } from './reelPlan.js';

const FONTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/fonts');
const MAX_SOURCE_SECONDS = 420;
const SILENCE_NOISE = '-33dB';
const SILENCE_MIN_SECONDS = 0.35;

export class ReelError extends Error {
  constructor(message, code = 'reel_failed') {
    super(message);
    this.name = 'ReelError';
    this.code = code;
    this.statusCode = 400;
  }
}

function execCapture(command, args, { cwd, env, timeoutMs = 9 * 60_000, maxBuffer = 16 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: 'utf8', cwd, env, timeout: timeoutMs, maxBuffer }, (error, stdout, stderr) => {
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        error,
        stdout: stdout || '',
        stderr: stderr || '',
      });
    });
  });
}

// ffmpeg and ffprobe come from the backend package (ffmpeg-static and
// ffprobe-static). Load them lazily so routes that never edit a reel do not
// need the binaries, and fall back to tools on PATH when available.
let ffmpegResolved;
let ffprobeResolved;

async function ffmpegBinary() {
  if (ffmpegResolved !== undefined) return ffmpegResolved;
  let candidate = 'ffmpeg';
  try {
    const mod = await import('ffmpeg-static');
    const value = mod?.default || mod;
    if (typeof value === 'string' && value) candidate = value;
  } catch { /* use ffmpeg on PATH */ }
  ffmpegResolved = candidate;
  return candidate;
}

async function ffprobeBinary() {
  if (ffprobeResolved !== undefined) return ffprobeResolved;
  let candidate = 'ffprobe';
  try {
    const mod = await import('ffprobe-static');
    const value = mod?.default || mod;
    if (value?.path) candidate = value.path;
  } catch { /* use ffprobe on PATH */ }
  ffprobeResolved = candidate;
  return candidate;
}

/** Paths to the ffmpeg and ffprobe binaries in use. */
export async function resolveVideoTools() {
  const [ffmpeg, ffprobe] = await Promise.all([ffmpegBinary(), ffprobeBinary()]);
  return { ffmpeg, ffprobe };
}

/** True when both video tools can be started on this machine. */
export async function hasVideoTooling() {
  const { ffmpeg, ffprobe } = await resolveVideoTools();
  const [a, b] = await Promise.all([
    execCapture(ffmpeg, ['-version'], { timeoutMs: 10_000 }),
    execCapture(ffprobe, ['-version'], { timeoutMs: 10_000 }),
  ]);
  return a.code === 0 && b.code === 0;
}

function lastLines(text, count = 3) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-count)
    .join(' ')
    .slice(0, 400);
}

function parseRotation(stream) {
  const sideData = Array.isArray(stream.side_data_list) ? stream.side_data_list : [];
  const fromSide = sideData.find((item) => item && (item.rotation !== undefined || item.rotate !== undefined));
  const raw = fromSide?.rotation ?? fromSide?.rotate ?? stream.tags?.rotate ?? 0;
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

export async function probeVideo(filePath) {
  const result = await execCapture(await ffprobeBinary(), [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ], { timeoutMs: 30_000 });
  if (result.code !== 0) {
    throw new ReelError('The uploaded file is not a video that can be read. Upload an MP4, MOV, or WebM clip.', 'video_unreadable');
  }
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    throw new ReelError('The uploaded file is not a video that can be read.', 'video_unreadable');
  }
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const video = streams.find((stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1);
  if (!video) throw new ReelError('The uploaded file has no video track.', 'video_unreadable');
  let width = Number(video.width) || 0;
  let height = Number(video.height) || 0;
  const rotation = parseRotation(video);
  if (Math.abs(Math.round(rotation)) % 180 === 90) [width, height] = [height, width];
  const duration = Number(data.format?.duration) || Number(video.duration) || 0;
  const audioStream = streams.find((stream) => stream.codec_type === 'audio');
  if (!Number.isFinite(duration) || duration <= 0 || width <= 0 || height <= 0) {
    throw new ReelError('The video length or size could not be read. Try exporting the clip again as an MP4.', 'video_unreadable');
  }
  return {
    duration,
    width,
    height,
    rotation,
    hasAudio: Boolean(audioStream),
    audioChannels: Number(audioStream?.channels) || 0,
    videoCodec: video.codec_name || null,
  };
}

/** Find silent spans with ffmpeg's silencedetect filter. */
export async function detectSilences(filePath, { duration, hasAudio }) {
  if (!hasAudio || duration < 0.8) return [];
  const result = await execCapture(await ffmpegBinary(), [
    '-hide_banner', '-nostats', '-i', filePath,
    '-map', '0:a:0',
    '-af', `silencedetect=noise=${SILENCE_NOISE}:d=${SILENCE_MIN_SECONDS}`,
    '-f', 'null', '-',
  ], { timeoutMs: 120_000 });
  if (result.code !== 0) {
    console.warn('[vrtiq] silence detection failed; keeping the full clip.', lastLines(result.stderr, 2));
    return [];
  }
  const silences = [];
  let start = null;
  for (const line of result.stderr.split(/\r?\n/)) {
    const startMatch = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (startMatch) {
      const value = Number(startMatch[1]);
      start = Number.isFinite(value) ? Math.max(0, Math.min(duration, value)) : null;
      continue;
    }
    const endMatch = /silence_end:\s*([\d.]+)/.exec(line);
    if (endMatch && start !== null) {
      const end = Math.max(start, Math.min(duration, Number(endMatch[1]) || start));
      if (end - start > 0.05) silences.push({ start, end });
      start = null;
    }
  }
  if (start !== null && duration - start > 0.05) silences.push({ start, end: duration });
  return silences;
}

function buildFilterGraph({ plan, hasAudio }) {
  const parts = [];
  const segments = plan.segments || [];
  segments.forEach((segment, index) => {
    const start = Math.max(0, Number(segment.start) || 0).toFixed(3);
    const end = Math.max(0.05, Number(segment.end) || 0).toFixed(3);
    parts.push(`[0:v]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${index}]`);
    if (hasAudio) {
      parts.push(`[0:a]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${index}]`);
    }
  });
  if (hasAudio) {
    const pairs = segments.map((_, index) => `[v${index}][a${index}]`).join('');
    parts.push(`${pairs}concat=n=${segments.length}:v=1:a=1[vcat][acat]`);
  } else {
    const inputs = segments.map((_, index) => `[v${index}]`).join('');
    parts.push(`${inputs}concat=n=${segments.length}:v=1:a=0[vcat]`);
  }

  // Cover-crop clips that are already close to 9:16. Put other shapes on a
  // soft blurred fill so the speaker or product is never cut off.
  const ratio = plan.width && plan.height ? plan.width / plan.height : 9 / 16;
  if (ratio >= 0.5 && ratio <= 0.64) {
    parts.push('[vcat]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[layout]');
  } else {
    parts.push('[vcat]split=2[bgsrc][fgsrc]');
    parts.push('[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,gblur=sigma=32,eq=brightness=-0.22:saturation=0.85[bg]');
    parts.push('[fgsrc]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[fg]');
    parts.push('[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[layout]');
  }
  parts.push('[layout]eq=contrast=1.05:saturation=1.08,ass=filename=subs.ass:fontsdir=fonts,format=yuv420p,fps=30[vout]');

  if (hasAudio) {
    parts.push('[acat]highpass=f=70,acompressor=threshold=-18dB:ratio=3:attack=10:release=150,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[aout]');
  } else {
    parts.push(`anullsrc=r=48000:cl=stereo,atrim=0:${plan.totalDuration.toFixed(3)},asetpts=PTS-STARTPTS[aout]`);
  }
  return parts.join(';');
}

function writeFontsConfig(workDir) {
  const fontsTarget = path.join(workDir, 'fonts');
  fs.mkdirSync(fontsTarget, { recursive: true });
  for (const file of fs.readdirSync(FONTS_DIR)) {
    if (/\.(ttf|otf)$/i.test(file)) fs.copyFileSync(path.join(FONTS_DIR, file), path.join(fontsTarget, file));
  }
  const cacheDir = path.join(workDir, 'fc-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const confFile = path.join(workDir, 'fonts.conf');
  const escapeXml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  fs.writeFileSync(confFile, [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
    '<fontconfig>',
    `  <dir>${escapeXml(fontsTarget)}</dir>`,
    `  <cachedir>${escapeXml(cacheDir)}</cachedir>`,
    '</fontconfig>',
    '',
  ].join('\n'));
  return confFile;
}

/**
 * Run the full edit. Returns paths to reel.mp4 and cover.jpg inside workDir.
 * The caller owns workDir cleanup.
 */
export async function renderReel({ inputPath, workDir, script, maxSeconds, onProgress = () => {} }) {
  fs.mkdirSync(workDir, { recursive: true });
  await onProgress('Reading the video');
  const source = await probeVideo(inputPath);
  if (source.duration > MAX_SOURCE_SECONDS) {
    throw new ReelError(`This clip is ${Math.round(source.duration)} seconds long. Keep raw recordings under ${Math.round(MAX_SOURCE_SECONDS / 60)} minutes so the editor can cut them to a reel.`, 'source_too_long');
  }

  await onProgress('Finding pauses and dead air');
  const silences = await detectSilences(inputPath, source);

  await onProgress('Cutting pauses and timing captions');
  const lines = Array.isArray(script.lines) ? script.lines.filter(Boolean) : [];
  const beats = script.cta ? [...lines, script.cta] : lines;
  let plan;
  try {
    plan = planReelTimeline({
      duration: source.duration,
      silences,
      title: script.title,
      beats,
      hookSeconds: Number(script.hookSeconds) || 3,
      maxSeconds: maxSeconds || loadSocialDefaults().maxReelSeconds || 90,
      lastIsCta: Boolean(script.cta),
    });
  } catch (error) {
    throw new ReelError(error.message, error.code || 'reel_plan_error');
  }
  plan.width = source.width;
  plan.height = source.height;

  const style = findReelStyle(script.style, loadSocialDefaults().styles);
  fs.writeFileSync(path.join(workDir, 'subs.ass'), buildReelAss({ plan, style, watermark: 'vrtIQ' }));
  const fontsConf = writeFontsConfig(workDir);

  const graph = buildFilterGraph({ plan, hasAudio: source.hasAudio });
  fs.writeFileSync(path.join(workDir, 'filter.txt'), graph);
  const reelPath = path.join(workDir, 'reel.mp4');

  await onProgress('Rendering the vertical reel');
  const ffmpeg = await ffmpegBinary();
  const encode = await execCapture(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', inputPath,
    '-/filter_complex', 'filter.txt',
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24',
    '-maxrate', '6M', '-bufsize', '12M',
    '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p',
    '-r', '30', '-g', '60', '-keyint_min', '30', '-sc_threshold', '0', '-flags', '+cgop',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
    '-t', plan.totalDuration.toFixed(3),
    '-y', 'reel.mp4',
  ], {
    cwd: workDir,
    env: { ...process.env, FONTCONFIG_FILE: fontsConf },
    timeoutMs: 8 * 60_000,
  });
  if (encode.code !== 0 || !fs.existsSync(reelPath) || fs.statSync(reelPath).size < 1000) {
    console.error('[vrtiq] reel render failed:', encode.stderr || encode.error?.message || '');
    const detail = lastLines(encode.stderr, 2);
    throw new ReelError(`The video could not be rendered${detail ? ` (${detail})` : ''}. Try exporting the clip as an MP4 and upload it again.`, 'render_failed');
  }

  await onProgress('Making the cover image');
  const coverPath = path.join(workDir, 'cover.jpg');
  const coverTime = Math.min(Math.max(0.2, plan.totalDuration * 0.25), 1.5, Math.max(0.1, plan.totalDuration - 0.1));
  const cover = await execCapture(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', coverTime.toFixed(3), '-i', reelPath,
    '-frames:v', '1', '-q:v', '3', 'cover.jpg',
  ], { cwd: workDir, timeoutMs: 60_000 });
  if (cover.code !== 0 || !fs.existsSync(coverPath)) {
    await execCapture(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', reelPath, '-frames:v', '1', '-q:v', '3', 'cover.jpg',
    ], { cwd: workDir, timeoutMs: 60_000 });
  }
  if (!fs.existsSync(coverPath)) {
    throw new ReelError('The reel rendered but the cover image could not be made. Upload the clip again.', 'cover_failed');
  }

  await onProgress('Saving the reel');
  return {
    reelPath,
    coverPath,
    duration: plan.totalDuration,
    sourceDuration: source.duration,
    width: 1080,
    height: 1920,
    plan,
    trimmed: plan.trimmed,
  };
}
