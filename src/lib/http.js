// Small HTTP helpers: routing, JSON, cookies, body parsing.
import { URL } from 'node:url';

export function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

export function sendText(res, status, text, contentType = 'text/html; charset=utf-8') {
  res.writeHead(status, {
    'content-type': contentType,
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

export function sendBytes(res, status, buf, { contentType = 'application/pdf', filename, disposition = 'inline' } = {}) {
  const headers = {
    'content-type': contentType,
    'cache-control': 'no-store',
    'content-length': buf.length,
  };
  if (filename) {
    headers['content-disposition'] = `${disposition}; filename="${filename}"`;
  }
  res.writeHead(status, headers);
  res.end(buf);
}

export function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

export function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setCookie(res, name, value, opts = {}) {
  const bits = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (opts.maxAge) bits.push(`Max-Age=${opts.maxAge}`);
  const prev = res.getHeader('set-cookie');
  const arr = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
  arr.push(bits.join('; '));
  res.setHeader('set-cookie', arr);
}

export async function readJson(req) {
  return await readBody(req, 'json');
}

export async function readBody(req, kind = 'json') {
  const chunks = [];
  let size = 0;
  const LIMIT = 30 * 1024 * 1024;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > LIMIT) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (kind === 'json') {
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      throw Object.assign(new Error('invalid json body'), { status: 400 });
    }
  }
  return raw;
}

export function matchPath(pathname, pattern) {
  // pattern like '/api/printer/batch/:id'
  const pparts = pattern.split('/').filter(Boolean);
  const parts = pathname.split('/').filter(Boolean);
  if (pparts.length !== parts.length) return null;
  const params = {};
  for (let i = 0; i < pparts.length; i++) {
    const seg = pparts[i];
    if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(parts[i]);
    else if (seg !== parts[i]) return null;
  }
  return params;
}

export function parseUrl(req) {
  return new URL(req.url, `http://${req.headers.host || 'localhost'}`);
}
