// Small iconv-lite replacement for the Cloudflare Worker bundle.
// Wrangler disables iconv-lite's Node stream helpers, which makes the original
// module throw when body-parser loads. JSON bodies only need UTF-8 and the
// common single-byte encodings, which Buffer handles directly.

'use strict';

function normalize(encoding) {
  return String(encoding || 'utf-8').trim().toLowerCase().replace(/_/g, '-');
}

function encodingExists(encoding) {
  const name = normalize(encoding);
  return name === 'utf-8' || name === 'utf8'
    || name === 'ascii' || name === 'us-ascii'
    || name === 'latin1' || name === 'iso-8859-1' || name === 'binary'
    || name === 'utf-16le' || name === 'utf16le' || name === 'ucs2' || name === 'ucs-2';
}

function decode(buffer, encoding) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const name = normalize(encoding);
  if (name === 'latin1' || name === 'iso-8859-1' || name === 'binary') return bytes.toString('latin1');
  if (name === 'utf-16le' || name === 'utf16le' || name === 'ucs2' || name === 'ucs-2') return bytes.toString('utf16le');
  return bytes.toString('utf8');
}

function encode(value, encoding) {
  const text = String(value == null ? '' : value);
  const name = normalize(encoding);
  if (name === 'latin1' || name === 'iso-8859-1' || name === 'binary') return Buffer.from(text, 'latin1');
  if (name === 'ascii' || name === 'us-ascii') return Buffer.from(text, 'ascii');
  if (name === 'utf-16le' || name === 'utf16le' || name === 'ucs2' || name === 'ucs-2') return Buffer.from(text, 'utf16le');
  return Buffer.from(text, 'utf8');
}

function getDecoder(encoding) {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return '';
    },
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const all = Buffer.concat(chunks);
      chunks.length = 0;
      return decode(all, encoding);
    },
  };
}

module.exports = { encodingExists, decode, encode, getDecoder };
module.exports.default = module.exports;
