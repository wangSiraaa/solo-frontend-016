// Domain logic for batches, grants, previews and reprints.
//
// Invariants this module maintains:
//
//  1. LAYOUT PINNING. A batch is approved with a specific layout id. Changing
//     the current layout later does not touch existing batches; they keep the
//     layout they were approved with. New batches use the layout current at
//     their own approval time.
//
//  2. MASTER SNAPSHOT. At approval each badge's credential fields are snapshotted
//     from the master record into the batch. A reprint must reproduce the
//     approved snapshot byte-for-byte on the credential fields, so a master edit
//     after approval cannot change what a reprint prints.
//
//  3. PER-BADGE REVOCATION. When an admin revokes a badge's print permission,
//     any open preview for that badge becomes unusable for NEW reprints. Re-asking
//     from an already-open old preview must not produce a new reprint. Other
//     badges in the same batch remain printable.
//
//  4. SINGLE-USE GRANT. A granted single reprint is consumed exactly once, even
//     when two printer windows request it at the same instant. The service acts
//     atomically: the first request wins; the second is rejected. Exactly one
//     official, retrievable reprint file is generated.
//
//  5. PUBLIC/OPERATIONS SPLIT. Credential output is built only from the public
//     badge projection. Operations-only fields never enter batches, previews,
//     reprint records or public responses.
import { getLayout, renderBatchDoc, renderSingleBadgeDoc } from './layouts.js';
import { renderBatchPdf, renderSinglePdf } from './render.js';
import { newId, newToken, slug } from './ids.js';
import { toPublicBadge, nowIso } from './store.js';

// ---------------------------------------------------------------------------
// Batch approval
// ---------------------------------------------------------------------------

// Approve a batch of exhibitors under the layout current at this moment.
// The batch snapshots each exhibitor's credential fields and pins the layout.
export async function approveBatch(store, { batchLabel, exhibitorIds, fontOpts }) {
  const layoutDef = store.getCurrentLayout();
  const layout = getLayout(layoutDef);
  const exhibitors = exhibitorIds.map((id) => {
    const ex = store.getExhibitor(id);
    if (!ex) throw new HttpError(404, `exhibitor ${id} not found`);
    return ex;
  });

  const batchId = `batch_${store.nextSeq()}_${slug(batchLabel || 'batch')}`;
  // Pin the snapshot: credential fields only, copied from the master right now.
  const snapshot = {};
  for (const ex of exhibitors) {
    snapshot[ex.badgeNo] = toPublicBadge(ex);
  }
  const badgeNos = exhibitors.map((e) => e.badgeNo);
  const batch = {
    id: batchId,
    label: batchLabel || `批次 ${batchId}`,
    layoutDef,
    layoutVersion: layout.version,
    layoutLabel: layout.label,
    approvedAt: nowIso(),
    badgeNos,
    snapshot,
    grants: {}, // badgeNo -> remaining granted REPRINTS (default 1)
    revoked: {}, // badgeNo -> true when print permission withdrawn
    previews: {}, // previewId -> { badgeNo, consumed, createdAt }
  };
  for (const no of badgeNos) {
    // Each badge carries a single reprint allowance. The full batch file
    // produced at approval is the initial batch output and does NOT consume
    // this; a reprint (a lost/damaged badge) consumes it exactly once.
    batch.grants[no] = 1;
    batch.revoked[no] = false;
  }
  store.addBatch(batch);
  store.event('batch.approve', { batchId, layoutDef, count: badgeNos.length });

  // Render the full batch file once, at approval, and time it.
  const rows = badgeNos.map((no) => snapshot[no]);
  const html = renderBatchDoc(rows, layout, fontOpts);
  const { buffer, elapsedMs } = await renderBatchPdf(html, layout.widthMm, layout.heightMm);
  const artifactPath = store.saveArtifact(`batch_${batchId}`, buffer);
  batch.fileBytes = buffer.length;
  batch.artifactPath = artifactPath;
  store.setBatchMetric(batchId, {
    approvedAt: batch.approvedAt,
    badgeCount: badgeNos.length,
    renderMs: Math.round(elapsedMs * 100) / 100,
    pdfBytes: buffer.length,
  });
  store.save();
  return { batch, pdf: buffer };
}

// Return the exact batch file that was generated at approval. We do not re-render
// on retrieval: the "全批文件" the acceptance desk inspects is the artifact that
// was actually produced and committed, so its bytes and timing are stable.
export async function getBatchFile(store, batchId) {
  const batch = store.getBatch(batchId);
  if (!batch) throw new HttpError(404, 'batch not found');
  const layout = getLayout(batch.layoutDef);
  let pdf = store.readArtifact(batch.artifactPath);
  if (!pdf) {
    // Fallback only if the artifact was lost; regenerate deterministically.
    const rows = batch.badgeNos.map((no) => batch.snapshot[no]);
    pdf = (await renderBatchPdf(renderBatchDoc(rows, layout, {}), layout.widthMm, layout.heightMm)).buffer;
  }
  return { batch, layout, pdf };
}

// ---------------------------------------------------------------------------
// Previews
// ---------------------------------------------------------------------------

// Create (or return) an open preview for a badge in a batch. A preview is a
// handle the printer window holds; it is the thing that goes stale when the
// admin revokes the badge.
export function openPreview(store, batchId, badgeNo) {
  const batch = store.getBatch(batchId);
  if (!batch) throw new HttpError(404, 'batch not found');
  if (!batch.badgeNos.includes(badgeNo)) throw new HttpError(404, 'badge not in batch');
  const ex = store.findExhibitorByBadgeNo(badgeNo);
  if (!ex) throw new HttpError(404, 'badge not found');

  const previewId = newId('preview');
  const preview = {
    id: previewId,
    batchId,
    badgeNo,
    createdAt: nowIso(),
    consumed: false,
    revokedAt: batch.revoked[badgeNo] ? nowIso() : null,
  };
  batch.previews[previewId] = preview;
  store.event('preview.open', { previewId, batchId, badgeNo });
  store.save();
  return preview;
}

// HTML/meta for a preview. Public fields only.
export function previewPayload(store, previewId, opts = {}) {
  const { fontBaseUrl, includeFontFace } = opts;
  const preview = findPreview(store, previewId);
  const batch = store.getBatch(preview.batchId);
  const layout = getLayout(batch.layoutDef);
  const badge = batch.snapshot[preview.badgeNo]; // pinned snapshot, public fields
  const revoked = Boolean(batch.revoked[preview.badgeNo]);
  return {
    preview,
    meta: {
      previewId,
      batchId: preview.batchId,
      badgeNo: preview.badgeNo,
      // Credential fields only (the preview is a public surface).
      name: badge.name,
      org: badge.org,
      exhibitorNo: badge.exhibitorNo,
      layoutDef: batch.layoutDef,
      layoutVersion: batch.layoutVersion,
      layoutLabel: batch.layoutLabel,
      revoked,
      canReprint: !revoked && (batch.grants[preview.badgeNo] || 0) > 0,
      remaining: batch.grants[preview.badgeNo] || 0,
    },
    html: renderSingleBadgeDoc(badge, layout, { fontBaseUrl, includeFontFace }),
    layout,
  };
}

function findPreview(store, previewId) {
  for (const b of store.listBatches()) {
    const p = b.previews?.[previewId];
    if (p) return p;
  }
  throw new HttpError(404, 'preview not found');
}

export function findPreviewPublic(store, previewId) {
  return findPreview(store, previewId);
}

// ---------------------------------------------------------------------------
// Reprints
// ---------------------------------------------------------------------------

// Request a reprint from a preview. This is the atomic, single-use path.
//
// The two-window race is handled synchronously: consumption of the grant and
// the creation of the reprint record happen in one uninterrupted block, so the
// event loop cannot interleave another request. The first caller consumes the
// grant; the second sees zero remaining and is rejected. No file is generated
// for the loser (generation happens only inside the winning branch).
export async function requestReprintFromPreview(store, previewId, opts = {}) {
  const { fontOpts = {} } = opts;
  const preview = findPreview(store, previewId);
  const batch = store.getBatch(preview.batchId);
  const badgeNo = preview.badgeNo;

  // 1) Revocation gate: the badge must still be printable.
  if (batch.revoked[badgeNo]) {
    store.event('reprint.rejected', { previewId, badgeNo, reason: 'revoked' });
    store.save();
    throw new HttpError(409, 'badge print permission has been revoked');
  }

  // 2) Single-use grant gate, consumed atomically.
  const remaining = batch.grants[badgeNo] || 0;
  if (remaining <= 0) {
    store.event('reprint.rejected', { previewId, badgeNo, reason: 'grant_consumed' });
    store.save();
    throw new HttpError(409, 'reprint grant already consumed');
  }
  // Consume BEFORE any await so no other request can observe the old value.
  batch.grants[badgeNo] = remaining - 1;
  preview.consumed = true;
  preview.consumedAt = nowIso();

  // 3) Build the official reprint record and render its file.
  const recordId = newId('reprint');
  const layout = getLayout(batch.layoutDef); // pinned layout, even across a change
  const badge = batch.snapshot[badgeNo]; // pinned credential snapshot
  const html = renderSingleBadgeDoc(badge, layout, fontOpts);

  // Measure the bytes actually (re)processed for this single badge, as opposed
  // to the whole batch at approval time.
  const bgStart = performance.now();
  const pdf = await renderSinglePdf(html, layout.widthMm, layout.heightMm);
  const renderMs = performance.now() - bgStart;

  const record = {
    id: recordId,
    batchId: preview.batchId,
    badgeNo,
    previewId,
    layoutDef: batch.layoutDef,
    layoutVersion: batch.layoutVersion,
    layoutLabel: batch.layoutLabel,
    snapshot: badge, // public fields only
    status: 'completed',
    createdAt: nowIso(),
    bytes: pdf.length,
    htmlBytes: html.length,
  };
  record.artifactPath = store.saveArtifact(`reprint_${recordId}`, pdf);
  store.addReprint(record);
  store.setReprintMetric(recordId, {
    reprocessedBytes: html.length,
    pdfBytes: pdf.length,
    renderMs: Math.round(renderMs * 100) / 100,
    badgeCount: 1,
  });
  store.event('reprint.completed', { recordId, previewId, badgeNo, layoutDef: batch.layoutDef });
  store.save();
  return { record, pdf, layout };
}

// Retrieve the exact official reprint file generated when the grant was consumed.
// The registration desk and the "download a copy" link both read this same
// persisted artifact, so what they see is what was actually issued.
export async function getReprintFile(store, recordId, fontOpts) {
  const record = store.getReprint(recordId);
  if (!record) throw new HttpError(404, 'reprint record not found');
  const layout = getLayout(record.layoutDef);
  let pdf = store.readArtifact(record.artifactPath);
  if (!pdf) {
    const html = renderSingleBadgeDoc(record.snapshot, layout, fontOpts);
    pdf = await renderSinglePdf(html, layout.widthMm, layout.heightMm);
  }
  return { record, pdf, layout };
}

// Registration-desk lookup: what layout, badge number and outcome were actually
// used for a badge's reprint(s). Public credential fields + process metadata.
export function lookupReprints(store, badgeNo) {
  const records = store.reprintsForBadge(badgeNo).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return records.map((r) => ({
    recordId: r.id,
    badgeNo: r.badgeNo,
    batchId: r.batchId,
    layoutDef: r.layoutDef,
    layoutVersion: r.layoutVersion,
    layoutLabel: r.layoutLabel,
    status: r.status,
    createdAt: r.createdAt,
  }));
}

// ---------------------------------------------------------------------------
// Admin actions
// ---------------------------------------------------------------------------

export function changeLayout(store, newDef) {
  if (!getLayout(newDef)) throw new HttpError(400, `unknown layout ${newDef}`);
  const prev = store.getCurrentLayout();
  store.setCurrentLayout(newDef);
  store.save();
  return { previous: prev, current: newDef };
}

// Withdraw print permission for one badge within a batch.
export function revokeBadge(store, batchId, badgeNo) {
  const batch = store.getBatch(batchId);
  if (!batch) throw new HttpError(404, 'batch not found');
  if (!batch.badgeNos.includes(badgeNo)) throw new HttpError(404, 'badge not in batch');
  batch.revoked[badgeNo] = true;
  batch.grants[badgeNo] = 0;
  // Mark already-open previews as revoked so re-asking from them yields nothing.
  for (const p of Object.values(batch.previews || {})) {
    if (p.badgeNo === badgeNo) p.revokedAt = nowIso();
  }
  store.event('badge.revoke', { batchId, badgeNo });
  store.save();
  return batch;
}

export function listBatchView(store, batchId) {
  const batch = store.getBatch(batchId);
  if (!batch) throw new HttpError(404, 'batch not found');
  // Per-badge credential summaries (name/org are credential fields, safe to show).
  const badges = batch.badgeNos.map((no) => ({
    badgeNo: no,
    name: batch.snapshot[no].name,
    org: batch.snapshot[no].org,
    exhibitorNo: batch.snapshot[no].exhibitorNo,
  }));
  return {
    id: batch.id,
    label: batch.label,
    layoutDef: batch.layoutDef,
    layoutVersion: batch.layoutVersion,
    layoutLabel: batch.layoutLabel,
    approvedAt: batch.approvedAt,
    badgeNos: batch.badgeNos.slice(),
    badges,
    revoked: { ...batch.revoked },
    grants: { ...batch.grants },
  };
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
