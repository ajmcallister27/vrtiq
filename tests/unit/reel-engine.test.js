// Tests: real ffmpeg reel render from a synthetic clip (skipped if ffmpeg is missing).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasVideoTooling, probeVideo, renderReel, resolveVideoTools } from '../../backend/server/lib/reelEngine.js';

const toolingAvailable = await hasVideoTooling();

function makeToneClip(ffmpeg, outputPath) {
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=9',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=9',
    '-filter_complex', "[1:a]volume=enable='between(t,2.2,3.5)+between(t,5.8,7.0)':volume=0[a]",
    '-map', '0:v', '-map', '[a]', '-shortest',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    outputPath,
  ], { timeout: 60_000 });
}

describe.skipIf(!toolingAvailable)('reel engine renders a vertical reel', () => {
  let tempDir;
  let inputPath;

  beforeAll(async () => {
    const { ffmpeg } = await resolveVideoTools();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrtiq-reel-engine-'));
    inputPath = path.join(tempDir, 'source.mp4');
    makeToneClip(ffmpeg, inputPath);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('cuts pauses, lays out 9:16, adds audio and a cover image', async () => {
    const workDir = path.join(tempDir, 'work');
    const stages = [];
    const result = await renderReel({
      inputPath,
      workDir,
      script: {
        title: '3 THINGS BEFORE YOU PARK',
        lines: [
          'Before you park at Alpental, open vrtIQ.',
          'Check which chairs are open and if wind is holding anything.',
        ],
        cta: 'Open vrtIQ free at vrtiq dot com slash app.',
        style: 'alpine',
        hookSeconds: 3,
      },
      onProgress: (stage) => stages.push(stage),
    });

    expect(stages).toContain('Finding pauses and dead air');
    expect(stages).toContain('Rendering the vertical reel');
    expect(result.sourceDuration).toBeCloseTo(9, 0);
    expect(result.duration).toBeLessThan(7.9);
    expect(result.duration).toBeGreaterThan(5.5);
    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);
    expect(result.trimmed).toBe(true);
    expect(fs.existsSync(result.reelPath)).toBe(true);
    expect(fs.statSync(result.reelPath).size).toBeGreaterThan(50_000);
    expect(fs.existsSync(result.coverPath)).toBe(true);
    expect(fs.statSync(result.coverPath).size).toBeGreaterThan(5_000);

    const output = await probeVideo(result.reelPath);
    expect(output.width).toBe(1080);
    expect(output.height).toBe(1920);
    expect(output.hasAudio).toBe(true);
    expect(output.duration).toBeCloseTo(result.duration, 1);

    const ass = fs.readFileSync(path.join(workDir, 'subs.ass'), 'utf8');
    expect(ass).toContain('BEFORE YOU PARK');
    expect(ass).toContain('OPEN VRTIQ FREE');
    expect(ass).toContain(',Cta,,');
    expect(fs.readFileSync(path.join(workDir, 'filter.txt'), 'utf8')).toContain('gblur');
  }, 180_000);
});
