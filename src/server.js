// HTTP entrypoint.
//
// Roles and what they may see:
//   registration  - workbench: full registry records (incl. phone/notes), lookup
//                   of actual reprint outcomes, layout/number used.
//   printer       - batch selection, per-badge previews, request reprints,
//                   batch reprint results. Credential fields only.
//   admin         - change layout, revoke a badge's print permission.
//   visitor       - download a copy of an issued reprint (credential fields only).
//
// Access is by role token in an HttpOnly cookie; each token maps to a single
// role. The server enforces the visibility rules; the browser UI also hides
// controls, but the server is the authority.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Store, toPublicBadge, toRegistryRecord } from './lib/store.js';
import * as domain from './lib/domain.js';
import {
  sendJson, sendText, sendBytes, sendError, parseCookies, setCookie,
  readJson, matchPath, parseUrl,
} from './lib/http.js';
import { readAsset, sendAsset, serveScript } from './lib/assets.js';
import { newToken } from './lib/ids.js';
import { seedStore } from '../scripts/seed.js';
import { layoutMeta, LAYOUT_IDS } from './lib/layouts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, 'public');
const repoRoot = path.resolve(here, '..');

const DATA_FILE = process.env.DATA_FILE || path.join(repoRoot, 'data', 'data.json');

export function createApp({ dataFile = DATA_FILE, seed = true } = {}) {
  const store = new Store(dataFile);
  if (seed) seedStore(store);

  // Ensure role tokens exist.
  if (!store.data.roleTokens) {
    store.data.roleTokens = {
      registration: newToken(),
      printer: newToken(),
      admin: newToken(),
      visitor: newToken(),
    };
    store.save();
  }

  const server = http.createServer((req, res) => {
    handle(req, res, store).catch((err) => {
      const status = err.status || 500;
      if (status >= 500) console.error(err);
      if (!res.headersSent) sendError(res, status, err.message || 'internal error');
      else try { res.end(); } catch {}
    });
  });
  server.store = store;
  return server;
}

function principalFrom(req, store) {
  const cookies = parseCookies(req);
  const token = cookies.role_token;
  if (!token) return null;
  const role = store.data.roleTokens ? Object.keys(store.data.roleTokens).find((r) => store.data.roleTokens[r] === token) : null;
  return role ? { role } : null;
}

function requireRole(principal, ...roles) {
  if (!principal) throw new domain.HttpError(401, 'authentication required');
  if (!roles.includes(principal.role)) throw new domain.HttpError(403, 'insufficient role');
}

// Map public paths to files in src/public. Returns null if not a public path.
function publicRel(pathname) {
  if (pathname === '/') return 'index.html';
  if (pathname.startsWith('/assets/')) {
    // fonts live in the repo, not src/public
    return pathname;
  }
  if (pathname.startsWith('/')) {
    return pathname.slice(1);
  }
  return null;
}

function safeResolve(base, rel) {
  const abs = path.join(base, rel);
  if (!abs.startsWith(base)) return null;
  return abs;
}

async function handle(req, res, store) {
  const url = parseUrl(req);
  const pathname = url.pathname;
  const method = req.method;
  const principal = principalFrom(req, store);

  // ---------- auth ----------
  if (pathname === '/api/login' && method === 'POST') {
    const body = await readJson(req);
    const role = body.role;
    if (!store.data.roleTokens[role]) throw new domain.HttpError(400, 'unknown role');
    setCookie(res, 'role_token', store.data.roleTokens[role], { maxAge: 86400 });
    return sendJson(res, 200, { role });
  }
  if (pathname === '/api/session' && method === 'GET') {
    return sendJson(res, 200, { role: principal ? principal.role : null });
  }
  if (pathname === '/api/logout' && method === 'POST') {
    setCookie(res, 'role_token', '', { maxAge: 0 });
    return sendJson(res, 200, { ok: true });
  }
  // Dev helper: expose role links (not part of the security surface; tokens are
  // still required and the server enforces roles).
  if (pathname === '/api/roles' && method === 'GET') {
    return sendJson(res, 200, {
      roles: Object.keys(store.data.roleTokens),
    });
  }

  // ---------- registration (operations workbench) ----------
  if (pathname === '/api/registration/exhibitors' && method === 'GET') {
    requireRole(principal, 'registration');
    // Operations workbench sees phone + notes.
    return sendJson(res, 200, { exhibitors: store.listExhibitors().map(toRegistryRecord) });
  }
  {
    const p = matchPath(pathname, '/api/registration/exhibitors/:id');
    if (p && method === 'GET') {
      requireRole(principal, 'registration');
      const ex = store.getExhibitor(p.id);
      if (!ex) throw new domain.HttpError(404, 'not found');
      return sendJson(res, 200, { exhibitor: toRegistryRecord(ex) });
    }
  }
  {
    const p = matchPath(pathname, '/api/registration/lookup/:badgeNo');
    if (p && method === 'GET') {
      requireRole(principal, 'registration');
      // Registration desk can see the actual layout / badge number / outcome
      // of reprints that were really processed.
      return sendJson(res, 200, {
        badgeNo: p.badgeNo,
        reprints: domain.lookupReprints(store, p.badgeNo),
      });
    }
  }

  // ---------- printer ----------
  if (pathname === '/api/printer/batches' && method === 'GET') {
    requireRole(principal, 'printer');
    // Batches list is metadata only; no credential or operations content.
    const batches = store.listBatches().map((b) => ({
      id: b.id,
      label: b.label,
      layoutDef: b.layoutDef,
      layoutVersion: b.layoutVersion,
      layoutLabel: b.layoutLabel,
      approvedAt: b.approvedAt,
      badgeCount: b.badgeNos.length,
    }));
    return sendJson(res, 200, { batches });
  }
  {
    const p = matchPath(pathname, '/api/printer/batch/:batchId');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      const view = domain.listBatchView(store, p.batchId);
      return sendJson(res, 200, { batch: view });
    }
  }
  {
    const p = matchPath(pathname, '/api/printer/batch/:batchId/preview');
    if (p && method === 'POST') {
      requireRole(principal, 'printer');
      const body = await readJson(req);
      const preview = domain.openPreview(store, p.batchId, body.badgeNo);
      return sendJson(res, 200, { previewId: preview.id });
    }
  }
  {
    const p = matchPath(pathname, '/api/printer/preview/:previewId');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      // Browser preview: serve the credential document with the vendored font
      // embedded via @font-face, so it renders legibly on any Chrome. The
      // document references only credential fields (no phone/notes anywhere).
      const payload = domain.previewPayload(store, p.previewId, {
        includeFontFace: true,
        fontBaseUrl: '/assets/fonts',
      });
      return sendText(res, 200, payload.html);
    }
  }
  {
    const p = matchPath(pathname, '/api/printer/preview/:previewId/meta');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      const payload = domain.previewPayload(store, p.previewId, {});
      return sendJson(res, 200, payload.meta);
    }
  }
  {
    // A printer window may use the browser's own print of the preview to obtain
    // a print file. This endpoint is the same document, inline, intended for
    // "print this page".
    const p = matchPath(pathname, '/api/printer/preview/:previewId/print');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      // Print file must survive stale preview? No: a print-file download is a
      // request for a NEW reprint result, so it follows the same single-use gate.
      // The browser printing the already-loaded preview is a client-side action;
      // this endpoint instead mints the official reprint like a request.
      throw new domain.HttpError(405, 'use the reprint request endpoint');
    }
  }
  {
    const p = matchPath(pathname, '/api/printer/preview/:previewId/reprint');
    if (p && method === 'POST') {
      requireRole(principal, 'printer');
      const { record, layout } = await domain.requestReprintFromPreview(store, p.previewId);
      return sendJson(res, 200, {
        recordId: record.id,
        badgeNo: record.badgeNo,
        layoutDef: record.layoutDef,
        layoutVersion: record.layoutVersion,
        layoutLabel: record.layoutLabel,
        status: record.status,
        downloadUrl: `/api/visitor/reprint/${record.id}`,
        recordUrl: `/api/printer/reprint/${record.id}`,
      });
    }
  }
  {
    const p = matchPath(pathname, '/api/printer/reprint/:recordId');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      // Printer can view the same credential-only record the visitor would get.
      return sendJson(res, 200, printerReprintView(store, p.recordId));
    }
  }
  {
    const p = matchPath(pathname, '/api/printer/reprint/:recordId/file');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      const { record, pdf } = await domain.getReprintFile(store, p.recordId);
      return sendBytes(res, 200, pdf, {
        filename: `reprint-${record.badgeNo}.pdf`,
        disposition: url.searchParams.get('download') === '1' ? 'attachment' : 'inline',
      });
    }
  }
  {
    const p = matchPath(pathname, '/api/printer/batch/:batchId/reprints');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      // Reprint results for this batch, credential fields only.
      const batch = store.getBatch(p.batchId);
      if (!batch) throw new domain.HttpError(404, 'batch not found');
      const results = store.reprintsForBatch(p.batchId).map((r) => publicReprintSummary(r));
      return sendJson(res, 200, {
        batchId: p.batchId,
        results,
      });
    }
  }
  {
    // Full-batch print file: exact artifact generated at approval.
    const p = matchPath(pathname, '/api/printer/batch/:batchId/file');
    if (p && method === 'GET') {
      requireRole(principal, 'printer');
      const { batch, pdf } = await domain.getBatchFile(store, p.batchId);
      return sendBytes(res, 200, pdf, {
        filename: `batch-${batch.id}.pdf`,
        disposition: url.searchParams.get('download') === '1' ? 'attachment' : 'inline',
      });
    }
  }

  // ---------- admin ----------
  {
    const p = matchPath(pathname, '/api/admin/layout');
    if (p && method === 'GET') {
      requireRole(principal, 'admin');
      return sendJson(res, 200, { current: store.getCurrentLayout(), layouts: LAYOUT_IDS });
    }
    if (p && method === 'POST') {
      requireRole(principal, 'admin');
      const body = await readJson(req);
      const result = domain.changeLayout(store, body.layoutDef);
      return sendJson(res, 200, result);
    }
  }
  {
    const p = matchPath(pathname, '/api/admin/batch/:batchId/revoke');
    if (p && method === 'POST') {
      requireRole(principal, 'admin');
      const body = await readJson(req);
      const batch = domain.revokeBadge(store, p.batchId, body.badgeNo);
      return sendJson(res, 200, { batchId: batch.id, badgeNo: body.badgeNo, revoked: true });
    }
  }
  {
    const p = matchPath(pathname, '/api/admin/batches');
    if (p && method === 'GET') {
      requireRole(principal, 'admin');
      return sendJson(res, 200, { batches: store.listBatches().map((b) => domain.listBatchView(store, b.id)) });
    }
  }
  {
    // Admin needs the exhibitor list to approve batches, but must NOT see the
    // operations-only fields. This is the credential projection only.
    const p = matchPath(pathname, '/api/admin/exhibitors');
    if (p && method === 'GET') {
      requireRole(principal, 'admin');
      return sendJson(res, 200, {
        exhibitors: store.listExhibitors().map((ex) => ({ id: ex.id, ...toPublicBadge(ex) })),
      });
    }
  }
  {
    const p = matchPath(pathname, '/api/admin/approve');
    if (p && method === 'POST') {
      requireRole(principal, 'admin');
      const body = await readJson(req);
      const { batch, pdf } = await domain.approveBatch(store, {
        batchLabel: body.label,
        exhibitorIds: body.exhibitorIds,
        fontOpts: { includeFontFace: false },
      });
      return sendJson(res, 200, {
        batchId: batch.id,
        layoutDef: batch.layoutDef,
        layoutVersion: batch.layoutVersion,
        badgeCount: batch.badgeNos.length,
        fileBytes: batch.fileBytes,
      });
    }
  }

  // ---------- visitor: downloadable copy ----------
  {
    const p = matchPath(pathname, '/api/visitor/reprint/:recordId');
    if (p && method === 'GET') {
      const record = store.getReprint(p.recordId);
      if (!record) throw new domain.HttpError(404, 'reprint not found');
      // Visitor copy: credential fields only.
      return sendJson(res, 200, {
        recordId: record.id,
        badgeNo: record.badgeNo,
        name: record.snapshot.name,
        org: record.snapshot.org,
        exhibitorNo: record.snapshot.exhibitorNo,
        layoutDef: record.layoutDef,
        layoutVersion: record.layoutVersion,
      });
    }
  }
  {
    const p = matchPath(pathname, '/api/visitor/reprint/:recordId/file');
    if (p && method === 'GET') {
      const { record, pdf } = await domain.getReprintFile(store, p.recordId);
      return sendBytes(res, 200, pdf, {
        filename: `badge-${record.badgeNo}.pdf`,
        disposition: 'attachment',
      });
    }
  }

  // ---------- registration privileged file access ----------
  {
    // Registration desk may retrieve the official reprint file too (for audit).
    const p = matchPath(pathname, '/api/registration/reprint/:recordId/file');
    if (p && method === 'GET') {
      requireRole(principal, 'registration');
      const { record, pdf } = await domain.getReprintFile(store, p.recordId);
      return sendBytes(res, 200, pdf, {
        filename: `reprint-${record.badgeNo}.pdf`,
        disposition: url.searchParams.get('download') === '1' ? 'attachment' : 'inline',
      });
    }
  }

  // ---------- metrics (read-only, for acceptance instrumentation) ----------
  if (pathname === '/api/metrics' && method === 'GET') {
    requireRole(principal, 'printer', 'registration', 'admin');
    return sendJson(res, 200, {
      batch: store.data.metrics.batch,
      reprint: store.data.metrics.reprint,
      scripts: store.data.metrics.scripts,
      events: store.data.events.length,
    });
  }
  if (pathname === '/api/internal/metrics' && method === 'GET') {
    // Local-only internal metrics for the harness (no auth needed, bind local).
    return sendJson(res, 200, {
      scripts: store.data.metrics.scripts,
      batch: store.data.metrics.batch,
      reprint: store.data.metrics.reprint,
    });
  }
  if (pathname === '/api/internal/events' && method === 'GET') {
    return sendJson(res, 200, { events: store.data.events });
  }

  // ---------- static / pages ----------
  // Scripts under /js/ are tracked against the printer first-entry budget.
  if (pathname.startsWith('/js/') && method === 'GET') {
    const rel = pathname.slice(1);
    const ok = serveScript(store, res, PUBLIC_DIR, rel, { track: true });
    if (!ok) return sendError(res, 404, 'script not found');
    return;
  }

  // Fonts served from repo assets (used by browser previews only).
  if (pathname.startsWith('/assets/fonts/') && method === 'GET') {
    const rel = pathname.replace('/assets/fonts/', '');
    const asset = readAsset(path.join(repoRoot, 'assets', 'fonts'), rel);
    if (!asset) return sendError(res, 404, 'font not found');
    return sendAsset(res, asset, rel);
  }

  // Everything else under public/ (html/css).
  if (method === 'GET' && !pathname.startsWith('/api/')) {
    const rel = publicRel(pathname);
    if (rel) {
      const abs = safeResolve(PUBLIC_DIR, rel);
      if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const asset = readAsset(PUBLIC_DIR, rel);
        if (asset) return sendAsset(res, asset, rel);
      }
      // Serve a friendly index for role pages if the exact file is missing.
      if (rel.endsWith('.html')) return sendError(res, 404, 'page not found');
    }
  }

  return sendError(res, 404, 'not found');
}

// Build the credential-only view of a reprint record.
function printerReprintView(store, recordId) {
  const record = store.getReprint(recordId);
  if (!record) throw new domain.HttpError(404, 'reprint not found');
  return {
    recordId: record.id,
    badgeNo: record.badgeNo,
    batchId: record.batchId,
    name: record.snapshot.name,
    org: record.snapshot.org,
    exhibitorNo: record.snapshot.exhibitorNo,
    layoutDef: record.layoutDef,
    layoutVersion: record.layoutVersion,
    layoutLabel: record.layoutLabel,
    status: record.status,
    createdAt: record.createdAt,
    fileUrl: `/api/printer/reprint/${record.id}/file`,
  };
}

function publicReprintSummary(record) {
  return {
    recordId: record.id,
    badgeNo: record.badgeNo,
    layoutDef: record.layoutDef,
    layoutVersion: record.layoutVersion,
    layoutLabel: record.layoutLabel,
    status: record.status,
    createdAt: record.createdAt,
  };
}

// ---------------------------------------------------------------------------
// CLI entrypoint
// ---------------------------------------------------------------------------
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 4321);
  const server = createApp();
  server.listen(port, '127.0.0.1', () => {
    console.log(`badge service listening on http://127.0.0.1:${port}`);
  });
}

export { PRINTER_SCRIPT_BUDGET_BYTES, checkPrinterScriptBudget } from './lib/budget.js';
