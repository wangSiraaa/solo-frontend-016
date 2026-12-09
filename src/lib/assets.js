// Static asset serving with byte-instrumented script tracking.
//
// The acceptance requirement: when a printer window first enters and has not
// selected a batch, the payload of scripts it fetches must be <= 180 KiB.
//
// We serve JS through this module and record the exact bytes delivered per
// script name into the store, so the landing page can assert the budget.
import fs from 'node:fs';
import path from 'node:path';
import { sendBytes } from './http.js';

const EXT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export function contentTypeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return EXT_TYPES[ext] || 'application/octet-stream';
}

// Keep a cache of file bytes so byte counts are stable and identical to what
// goes over the wire.
const byteCache = new Map();

export function readAsset(publicDir, relPath) {
  // relPath is already validated by the caller (no traversal).
  const abs = path.join(publicDir, relPath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  const cacheKey = abs;
  let entry = byteCache.get(cacheKey);
  if (!entry) {
    const buf = fs.readFileSync(abs);
    entry = { buf, size: buf.length, mtime: fs.statSync(abs).mtimeMs };
    byteCache.set(cacheKey, entry);
  }
  return entry;
}

export function sendAsset(res, asset, file) {
  sendBytes(res, 200, asset.buf, { contentType: contentTypeFor(file) });
}

// Serve a JS bundle and record its byte size against the printer script budget.
export function serveScript(store, res, publicDir, relPath, { track = true } = {}) {
  const asset = readAsset(publicDir, relPath);
  if (!asset) return false;
  if (track) store.recordScript(relPath, asset.size);
  sendBytes(res, 200, asset.buf, { contentType: 'text/javascript; charset=utf-8' });
  return true;
}
