// Chunked media storage for rendered reels. Processed videos are split into
// fixed-size rows so they live in the existing database instead of the
// temporary Render disk. Reads support HTTP Range requests for Meta.

import { all, get, run } from './db.js';

export const MEDIA_CHUNK_BYTES = 512 * 1024;

export const REEL_VIDEO_CONTENT_TYPES = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
};

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
  if (Array.isArray(value)) return Buffer.from(value);
  return Buffer.alloc(0);
}

export async function deleteMediaFile(db, reelId, fileName) {
  await run(db, 'DELETE FROM social_media_chunks WHERE reel_id = ? AND file_name = ?', reelId, fileName);
}

export async function deleteReelMedia(db, reelId) {
  await run(db, 'DELETE FROM social_media_chunks WHERE reel_id = ?', reelId);
}

/** Store a file as 512 KB chunks. Replaces any old copy of the same file. */
export async function putMedia(db, reelId, fileName, buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  await deleteMediaFile(db, reelId, fileName);
  const chunkCount = Math.max(1, Math.ceil(bytes.length / MEDIA_CHUNK_BYTES));
  for (let index = 0; index < chunkCount; index += 1) {
    const start = index * MEDIA_CHUNK_BYTES;
    const chunk = bytes.subarray(start, Math.min(bytes.length, start + MEDIA_CHUNK_BYTES));
    await run(
      db,
      'INSERT INTO social_media_chunks (reel_id, file_name, chunk_index, bytes) VALUES (?, ?, ?, ?)',
      reelId,
      fileName,
      index,
      chunk
    );
  }
  return bytes.length;
}

export async function getMediaSize(db, reelId, fileName) {
  const row = await get(
    db,
    'SELECT COALESCE(SUM(LENGTH(bytes)), 0) AS size FROM social_media_chunks WHERE reel_id = ? AND file_name = ?',
    reelId,
    fileName
  );
  return Number(row?.size) || 0;
}

/** Read an inclusive byte range. Returns null when the file does not exist. */
export async function readMediaRange(db, reelId, fileName, start = 0, end = null) {
  const rows = await all(
    db,
    'SELECT chunk_index, bytes FROM social_media_chunks WHERE reel_id = ? AND file_name = ? ORDER BY chunk_index ASC',
    reelId,
    fileName
  );
  if (rows.length === 0) return null;
  const chunks = rows.map((row) => toBuffer(row.bytes));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const from = Math.max(0, Math.min(total - 1, Number.isFinite(start) ? Math.floor(start) : 0));
  const to = Math.max(from, Math.min(total - 1, Number.isFinite(end) && end !== null ? Math.floor(end) : total - 1));

  const firstChunk = Math.floor(from / MEDIA_CHUNK_BYTES);
  const lastChunk = Math.floor(to / MEDIA_CHUNK_BYTES);
  const parts = [];
  for (let index = firstChunk; index <= lastChunk && index < chunks.length; index += 1) {
    const chunk = chunks[index];
    const chunkStart = index * MEDIA_CHUNK_BYTES;
    const sliceStart = Math.max(0, from - chunkStart);
    const sliceEnd = Math.min(chunk.length, to - chunkStart + 1);
    if (sliceEnd > sliceStart) parts.push(chunk.subarray(sliceStart, sliceEnd));
  }
  return { buffer: Buffer.concat(parts), total };
}

export const REEL_MEDIA_FILES = {
  'reel.mp4': { file: 'reel.mp4', contentType: 'video/mp4' },
  'cover.jpg': { file: 'cover.jpg', contentType: 'image/jpeg' },
};
