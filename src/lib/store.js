// Core data model and persistence.
//
// Two data classes with a hard wall between them:
//
//   CREDENTIAL FIELDS - name, org, exhibitorNo, badgeNo. The only fields that
//                       may ever appear on a badge, in a preview, in a print
//                       file, in a visitor copy or in any public/printer
//                       response.
//   OPERATIONS-ONLY   - phone, notes. Readable only by the registration desk.
//
// The wall is enforced structurally: credential rendering always receives a
// "public badge" projection built from the batch's pinned master snapshot, and
// public HTTP responses are assembled from the same projection. Operations
// fields never enter the print path or any public serializer.
import fs from 'node:fs';
import path from 'node:path';

export const CREDENTIAL_FIELDS = ['name', 'org', 'exhibitorNo', 'badgeNo'];
export const OPERATIONS_ONLY_FIELDS = ['phone', 'notes'];

// Only fields approved for the credential.
export function toPublicBadge(src) {
  return {
    name: src.name,
    org: src.org,
    exhibitorNo: src.exhibitorNo,
    badgeNo: src.badgeNo,
  };
}

// Whitelist projection for the registration workbench, the only place the
// operations-only fields are allowed to surface.
export function toRegistryRecord(ex) {
  return {
    id: ex.id,
    name: ex.name,
    org: ex.org,
    exhibitorNo: ex.exhibitorNo,
    badgeNo: ex.badgeNo,
    phone: ex.phone,
    notes: ex.notes,
    batchId: ex.batchId,
  };
}

const nowIso = () => new Date().toISOString();

export class Store {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = {
      exhibitors: {},
      layouts: {},
      currentLayoutDef: 'v1',
      batches: {},
      reprints: {},
      previews: {},
      grants: {},
      tokens: {},
      events: [],
      metrics: { batch: {}, reprint: {}, scripts: {} },
      seq: 0,
      secret: null,
    };
    if (filePath && fs.existsSync(filePath)) {
      this.data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  }

  save() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.filePath);
  }

  nextSeq() {
    this.data.seq += 1;
    return this.data.seq;
  }

  event(type, detail = {}) {
    const ev = { seq: this.nextSeq(), ts: nowIso(), type, ...detail };
    this.data.events.push(ev);
    return ev;
  }

  // --- exhibitors ---
  addExhibitor(e) {
    this.data.exhibitors[e.id] = e;
    return e;
  }
  getExhibitor(id) {
    return this.data.exhibitors[id];
  }
  findExhibitorByBadgeNo(badgeNo) {
    if (!badgeNo) return undefined;
    return Object.values(this.data.exhibitors).find((e) => e.badgeNo === badgeNo);
  }
  listExhibitors() {
    return Object.values(this.data.exhibitors);
  }

  // --- layouts ---
  addLayout(def, meta) {
    this.data.layouts[def] = meta;
    return meta;
  }
  setCurrentLayout(def) {
    this.data.currentLayoutDef = def;
    this.event('layout.change', { def });
  }
  getCurrentLayout() {
    return this.data.currentLayoutDef;
  }

  // --- batches ---
  addBatch(b) {
    this.data.batches[b.id] = b;
    return b;
  }
  getBatch(id) {
    return this.data.batches[id];
  }
  listBatches() {
    return Object.values(this.data.batches);
  }
  batchesForBadge(badgeNo) {
    return this.listBatches().filter((b) => b.badgeNos.includes(badgeNo));
  }

  // --- reprint records ---
  addReprint(r) {
    this.data.reprints[r.id] = r;
    return r;
  }
  getReprint(id) {
    return this.data.reprints[id];
  }
  listReprints() {
    return Object.values(this.data.reprints);
  }
  reprintsForBadge(badgeNo) {
    return this.listReprints().filter((r) => r.badgeNo === badgeNo);
  }
  reprintsForBatch(batchId) {
    return this.listReprints().filter((r) => r.batchId === batchId);
  }

  // --- auth ---
  addToken(token, principal) {
    this.data.tokens[token] = principal;
    return principal;
  }
  principalForToken(token) {
    return this.data.tokens[token];
  }

  // --- metrics ---
  setBatchMetric(batchId, m) {
    this.data.metrics.batch[batchId] = m;
  }
  getBatchMetric(batchId) {
    return this.data.metrics.batch[batchId];
  }
  setReprintMetric(recordId, m) {
    this.data.metrics.reprint[recordId] = m;
  }
  recordScript(name, bytes) {
    const prev = this.data.metrics.scripts[name] || 0;
    this.data.metrics.scripts[name] = Math.max(prev, bytes);
  }

  // --- artifacts ---
  // Official generated files are persisted so a retrieval returns the exact
  // approved / completed file, never a re-derivation that could drift.
  artifactDir() {
    const base = this.filePath
      ? path.dirname(this.filePath)
      : path.join(process.cwd(), 'data');
    return path.join(base, 'artifacts');
  }
  saveArtifact(id, buffer) {
    const dir = this.artifactDir();
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${id}.pdf`);
    fs.writeFileSync(filePath, buffer);
    return filePath;
  }
  readArtifact(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath);
  }
}

export { nowIso };
