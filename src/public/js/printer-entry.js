// Printer entry page controller.
//
// First-entry state: no batch selected yet. This page's job is only to list the
// batches and let the operator choose one. It loads a deliberately small script
// set to stay within the 180 KiB first-entry budget; everything heavier (the
// preview frame, per-badge reprint flow) lives in scripts loaded later, after a
// batch is chosen.
import { api, el, clear, toast } from './shared/ui.js';

const state = { selected: null, batches: [] };

const $list = document.getElementById('batch-list');
const $empty = document.getElementById('empty');
const $toasts = document.getElementById('toasts');
const $work = document.getElementById('work');
const $title = document.getElementById('work-title');

async function loadBatches() {
  clear($list);
  const { batches } = await api('/api/printer/batches');
  state.batches = batches;
  if (batches.length === 0) {
    $empty.hidden = false;
    return;
  }
  for (const b of batches) {
    const card = el('button', { class: 'batch-card', type: 'button' }, [
      el('span', { class: 'batch-card-label', text: b.label }),
      el('span', { class: 'batch-card-meta', text: `${b.layoutLabel} · ${b.badgeCount} 张 · 批准于 ${fmt(b.approvedAt)}` }),
    ]);
    card.addEventListener('click', () => selectBatch(b));
    $list.appendChild(card);
  }
}

function fmt(iso) {
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
}

async function selectBatch(b) {
  state.selected = b;
  $work.hidden = false;
  $title.textContent = b.label;
  // Defer loading the heavier preview module until a batch is actually chosen,
  // so it is not counted against the first-entry script budget.
  const mod = await import('./printer-batch.js');
  await mod.mountBatch($work, b, { toast: (m, k) => toast($toasts, m, k) });
}

document.getElementById('btn-logout').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' });
  location.reload();
});

loadBatches().catch((e) => toast($toasts, e.message, 'error'));
