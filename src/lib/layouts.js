// Badge layouts.
//
// A layout owns everything visual: physical page size, CSS and the DOM shape of
// the printed badge. Layout definitions are immutable; a batch pins a layout
// id at approval time and every later preview / reprint for that batch renders
// through the pinned definition.
//
// Design rules enforced here so the acceptance checks pass:
//   - every text node sits in normal flow; nothing is absolutely stacked over
//     the badge number, so the number can never be occluded
//   - the badge number has its own labelled, high-contrast slot
//   - all type is >= 7.2pt (the legibility floor)
//   - the card is sized exactly to the page, one card per page, no overflow
//
// Fonts: layouts reference 'BadgeFont' first, then 'Noto Sans SC'. Server-side
// PDF rendering resolves 'Noto Sans SC' through fontconfig (see browserEnv.js),
// which avoids a 20 MiB font download per render. Browser previews additionally
// get an @font-face rule pointing at the vendored font so they render on a
// machine that has no CJK font installed. The PDF only ever embeds the subset
// Chromium actually used, keeping the full batch file well under 8 MiB.

function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

function fontFaceCss(fontBaseUrl) {
  return `
@font-face{font-family:'BadgeFont';src:url('${fontBaseUrl}/NotoSansSC-400.ttf') format('truetype');font-weight:400;font-display:block;}
@font-face{font-family:'BadgeFont';src:url('${fontBaseUrl}/NotoSansSC-700.ttf') format('truetype');font-weight:700;font-display:block;}
`;
}

const SHARED_CSS = `
*{margin:0;padding:0;box-sizing:border-box;}
html,body{margin:0;padding:0;background:#ffffff;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
body{font-family:'BadgeFont','Noto Sans SC',sans-serif;}
.sheet{overflow:hidden;page-break-inside:avoid;break-inside:avoid;background:#ffffff;}
.sheet:not(:first-child){page-break-before:always;break-before:page;}
.card{width:100%;height:100%;position:relative;overflow:hidden;}
@media screen{html,body{background:#e9edf2;}body{display:flex;flex-direction:column;align-items:center;gap:16px;padding:16px;}
.sheet{box-shadow:0 6px 28px rgba(15,23,42,.28);}}
`;

// Layout v1: landscape card, header banner, centred identity, framed number slot.
const V1 = {
  id: 'v1',
  version: 1,
  label: '经典版 v1',
  widthMm: 86,
  heightMm: 54,
  css: `
.sheet{width:86mm;height:54mm;}
.card.v1{display:flex;flex-direction:column;padding:3.4mm 4mm 3.4mm 4mm;gap:1.2mm;
  background:linear-gradient(135deg,#0b2740 0%,#123b5c 55%,#0a2136 100%);color:#eaf2fa;}
.card.v1 .topbar{display:flex;align-items:center;justify-content:space-between;font-size:7.6pt;letter-spacing:.4pt;color:#9fc4e2;}
.card.v1 .topbar .expo{font-weight:700;color:#dceaf6;}
.card.v1 .rule{height:.9mm;background:linear-gradient(90deg,#39d0c8,#3f8ce6);border-radius:1mm;}
.card.v1 .identity{flex:1;display:flex;flex-direction:column;justify-content:center;gap:.8mm;min-height:0;}
.card.v1 .name{font-size:16pt;font-weight:700;line-height:1.08;color:#ffffff;letter-spacing:.5pt;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.card.v1 .org{font-size:9pt;color:#bfd7ec;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.card.v1 .foot{display:flex;align-items:flex-end;justify-content:space-between;gap:2mm;}
.card.v1 .field{display:flex;flex-direction:column;gap:.4mm;}
.card.v1 .label{font-size:7.2pt;color:#8fb4d4;letter-spacing:.3pt;}
.card.v1 .exh-no{font-size:9pt;font-weight:700;color:#ffffff;letter-spacing:.4pt;white-space:nowrap;}
.card.v1 .num-slot{background:#ffffff;color:#0b2740;border-radius:1.4mm;padding:1.1mm 3mm;display:flex;flex-direction:column;align-items:flex-end;gap:.2mm;}
.card.v1 .num-slot .label{color:#54718c;}
.card.v1 .badge-no{font-size:10.5pt;font-weight:700;letter-spacing:.6pt;white-space:nowrap;font-variant-numeric:tabular-nums;}
`,
  render(badge) {
    return `<div class="card v1">
  <div class="topbar"><span class="expo">未来科技博览会 · EXPO 2026</span><span>EXHIBITOR</span></div>
  <div class="rule"></div>
  <div class="identity">
    <div class="name">${esc(badge.name)}</div>
    <div class="org">${esc(badge.org)}</div>
  </div>
  <div class="foot">
    <div class="field"><span class="label">参展编号</span><span class="exh-no">${esc(badge.exhibitorNo)}</span></div>
    <div class="num-slot"><span class="label">证件编号</span><span class="badge-no">${esc(badge.badgeNo)}</span></div>
  </div>
</div>`;
  },
};

// Layout v2: landscape card, colour rail on the left, number plate top-right.
const V2 = {
  id: 'v2',
  version: 2,
  label: '现代版 v2',
  widthMm: 100,
  heightMm: 66,
  css: `
.sheet{width:100mm;height:66mm;}
.card.v2{display:flex;flex-direction:row;background:#fbfdff;color:#10202e;}
.card.v2 .rail{width:12mm;flex:none;background:linear-gradient(180deg,#4338ca 0%,#6d28d9 55%,#0ea5e9 100%);
  display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2mm;color:#ffffff;}
.card.v2 .rail .glyph{width:6mm;height:6mm;border:.7mm solid rgba(255,255,255,.85);border-radius:1.4mm;}
.card.v2 .rail .tag{font-size:7.2pt;letter-spacing:1pt;text-transform:uppercase;}
.card.v2 .body{flex:1;min-width:0;display:flex;flex-direction:column;padding:4mm 4.5mm;gap:1.3mm;}
.card.v2 .toprow{display:flex;align-items:flex-start;justify-content:space-between;gap:3mm;}
.card.v2 .expo{font-size:7.6pt;font-weight:700;color:#3730a3;letter-spacing:.5pt;line-height:1.25;max-width:52mm;}
.card.v2 .num-plate{background:#0f172a;color:#ffffff;border-radius:1.6mm;padding:1.2mm 3mm;display:flex;flex-direction:column;align-items:flex-end;gap:.3mm;flex:none;}
.card.v2 .num-plate .label{font-size:7.2pt;color:#9fb3c8;letter-spacing:.3pt;}
.card.v2 .badge-no{font-size:11pt;font-weight:700;letter-spacing:.7pt;white-space:nowrap;font-variant-numeric:tabular-nums;}
.card.v2 .identity{flex:1;display:flex;flex-direction:column;justify-content:center;gap:1mm;min-height:0;}
.card.v2 .name{font-size:20pt;font-weight:700;line-height:1.05;color:#0f172a;letter-spacing:.5pt;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.card.v2 .org{font-size:10pt;color:#475569;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.card.v2 .baseline{display:flex;align-items:center;justify-content:space-between;gap:2mm;}
.card.v2 .exh{font-size:8.4pt;color:#334155;letter-spacing:.3pt;white-space:nowrap;}
.card.v2 .exh .lbl{color:#7c8aa0;font-size:7.2pt;letter-spacing:.3pt;margin-right:1.2mm;}
.card.v2 .accentline{height:.8mm;background:linear-gradient(90deg,#6d28d9,#0ea5e9);border-radius:1mm;}
`,
  render(badge) {
    return `<div class="card v2">
  <div class="rail"><span class="glyph"></span><span class="tag">EXPO</span></div>
  <div class="body">
    <div class="toprow">
      <div class="expo">未来科技博览会<br/>EXPO 2026</div>
      <div class="num-plate"><span class="label">证件编号</span><span class="badge-no">${esc(badge.badgeNo)}</span></div>
    </div>
    <div class="identity">
      <div class="name">${esc(badge.name)}</div>
      <div class="org">${esc(badge.org)}</div>
    </div>
    <div class="accentline"></div>
    <div class="baseline"><span class="exh"><span class="lbl">参展编号</span>${esc(badge.exhibitorNo)}</span></div>
  </div>
</div>`;
  },
};

export const LAYOUTS = { v1: V1, v2: V2 };
export const LAYOUT_IDS = Object.keys(LAYOUTS);

export function getLayout(def) {
  const l = LAYOUTS[def];
  if (!l) throw new Error(`unknown layout ${def}`);
  return l;
}

function pageCss(layout) {
  return `@page{size:${layout.widthMm}mm ${layout.heightMm}mm;margin:0;}`;
}

function head(title, opts) {
  const base = opts.baseHref ? `<base href="${esc(opts.baseHref)}"/>` : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>${base}<title>${esc(title)}</title>`;
}

function sheet(badge, layout) {
  // Only the credential projection is ever put on the credential.
  return `<div class="sheet" data-badge-no="${esc(badge.badgeNo)}" data-layout="${esc(layout.id)}">${layout.render(badge)}</div>`;
}

function buildCss(layout, opts) {
  const face = opts.includeFontFace ? fontFaceCss(opts.fontBaseUrl || '/assets/fonts') : '';
  return `${pageCss(layout)}${face}${SHARED_CSS}${layout.css}`;
}

// One badge, one page.
export function renderSingleBadgeDoc(badge, layout, opts = {}) {
  return `${head('电子证件', opts)}
<style>
${buildCss(layout, opts)}
</style></head><body>
${sheet(badge, layout)}
</body></html>`;
}

// N badges, one per page, in a single document.
export function renderBatchDoc(badges, layout, opts = {}) {
  return `${head('电子证件批次', opts)}
<style>
${buildCss(layout, opts)}
</style></head><body>
${badges.map((b) => sheet(b, layout)).join('\n')}
</body></html>`;
}

export function layoutMeta(layout) {
  return {
    def: layout.id,
    version: layout.version,
    label: layout.label,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
  };
}
