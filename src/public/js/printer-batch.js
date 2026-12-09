// Printer batch work module. Loaded only after a batch is chosen, so it is not
// part of the first-entry script budget.
//
// Responsibilities:
//   - show the batch's badges (credential fields only) with revoked state
//   - open a live browser preview per badge (an iframe of the server-rendered
//     badge document, ONE page, credential fields only)
//   - request a reprint from an open preview (the single-use, atomic gate)
//   - show the official reprint result file
//   - poll the batch's reprint results (credential-only)
import { api, el, clear } from './shared/ui.js';

let pollTimer = null;

export async function mountBatch(host, batchMeta, ctx) {
  if (pollTimer) clearInterval(pollTimer);
  clear(host);

  const meta = await api(`/api/printer/batch/${batchMeta.id}`);
  const batch = meta.batch;

  const layoutBar = el('div', { class: 'row bar' }, [
    el('span', { class: 'pill', text: `版式：${batch.layoutLabel}` }),
    el('span', { class: 'pill pill-muted', text: `${batch.badgeNos.length} 张证件` }),
  ]);

  const grid = el('div', { class: 'badge-grid' });
  const resultPanel = el('section', { class: 'panel' }, [
    el('h2', { text: '本批次补打结果' }),
    el('div', { class: 'results', id: 'results' }),
  ]);

  const previewPanel = el('section', { class: 'panel preview-panel', hidden: '' }, [
    el('div', { class: 'preview-head' }, [
      el('h2', { text: '预览' }),
      el('button', { class: 'btn btn-ghost', type: 'button', id: 'close-preview', text: '关闭' }),
    ]),
    el('div', { class: 'preview-stage', id: 'preview-stage' }),
    el('div', { class: 'preview-actions', id: 'preview-actions' }),
  ]);

  host.appendChild(layoutBar);
  host.appendChild(grid);
  host.appendChild(previewPanel);
  host.appendChild(resultPanel);

  const resultsEl = resultPanel.querySelector('#results');

  // Render badges. Each shows only credential fields.
  for (const bd of batch.badges) {
    const no = bd.badgeNo;
    const revoked = batch.revoked[no];
    const remaining = batch.grants[no] || 0;
    const card = el('div', { class: `badge-item${revoked ? ' revoked' : ''}` }, [
      el('div', { class: 'badge-item-main' }, [
        el('span', { class: 'badge-no', text: no }),
        el('span', { class: 'badge-sub', text: `${bd.name} · ${bd.org}` }),
      ]),
      el('div', { class: 'badge-item-side' }, [
        revoked
          ? el('span', { class: 'tag tag-revoked', text: '已撤下' })
          : el('span', { class: 'tag', text: remaining > 0 ? '可补打' : '已出件' }),
        el('button', {
          class: 'btn btn-small',
          type: 'button',
          text: '预览',
          onclick: () => openPreview(batch, no, previewPanel, ctx),
        }),
      ]),
    ]);
    grid.appendChild(card);
  }

  previewPanel.querySelector('#close-preview').addEventListener('click', () => {
    previewPanel.hidden = true;
    clear(previewPanel.querySelector('#preview-stage'));
    clear(previewPanel.querySelector('#preview-actions'));
  });

  const refreshResults = async () => {
    const { results } = await api(`/api/printer/batch/${batch.id}/reprints`);
    renderResults(resultsEl, results);
  };
  await refreshResults();
  // Poll so a second window's successful reprint shows up here too.
  pollTimer = setInterval(() => {
    refreshResults().catch(() => {});
    refreshBatchState(batch.id).catch(() => {});
  }, 1500);

  async function refreshBatchState(batchId) {
    const { batch: fresh } = await api(`/api/printer/batch/${batchId}`);
    // Update tags in place without rebuilding the whole grid.
    for (const item of grid.querySelectorAll('.badge-item')) {
      const no = item.querySelector('.badge-no').textContent;
      const revoked = fresh.revoked[no];
      const remaining = fresh.grants[no] || 0;
      item.classList.toggle('revoked', Boolean(revoked));
      const tag = item.querySelector('.tag');
      if (revoked) {
        tag.textContent = '已撤下';
        tag.className = 'tag tag-revoked';
      } else {
        tag.textContent = remaining > 0 ? '可补打' : '已出件';
        tag.className = 'tag';
      }
    }
  }
}

async function openPreview(batch, badgeNo, panel, ctx) {
  panel.hidden = false;
  const stage = panel.querySelector('#preview-stage');
  const actions = panel.querySelector('#preview-actions');
  clear(stage);
  clear(actions);

  const { previewId } = await api(`/api/printer/batch/${batch.id}/preview`, {
    method: 'POST',
    body: JSON.stringify({ badgeNo }),
  });
  const meta = await api(`/api/printer/preview/${previewId}/meta`);

  // Live preview: a real browser iframe of the credential document (one page).
  const frame = el('iframe', {
    class: 'preview-frame',
    src: `/api/printer/preview/${previewId}`,
    title: `证件预览 ${badgeNo}`,
  });
  stage.appendChild(frame);

  const info = el('div', { class: 'preview-info' }, [
    el('span', { class: 'pill', text: `证件编号 ${badgeNo}` }),
    el('span', { class: 'pill', text: `版式 ${meta.layoutLabel}` }),
  ]);
  actions.appendChild(info);

  if (meta.revoked) {
    actions.appendChild(el('span', { class: 'note note-danger', text: '该证件打印许可已撤下，无法生成补打。' }));
    return;
  }

  const btn = el('button', { class: 'btn btn-primary', type: 'button', text: '申请补打' });
  const resultBox = el('div', { class: 'preview-result' });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const r = await api(`/api/printer/preview/${previewId}/reprint`, { method: 'POST' });
      clear(resultBox);
      resultBox.appendChild(
        el('div', { class: 'ok-box' }, [
          el('div', { class: 'ok-title', text: '补打已完成' }),
          el('div', { class: 'ok-line', text: `版式 ${r.layoutLabel} · 证件编号 ${r.badgeNo}` }),
          el('a', { class: 'btn btn-small', href: `${r.downloadUrl}/file`, target: '_blank', text: '查看正式补打文件' }),
        ]),
      );
      ctx.toast('补打成功', 'success');
      // Reflect the consumed grant locally.
      meta.remaining = 0;
      btn.textContent = '已出件';
    } catch (e) {
      clear(resultBox);
      resultBox.appendChild(el('span', { class: 'note note-danger', text: e.message }));
      ctx.toast(e.message, 'error');
      btn.disabled = false;
    }
  });
  actions.appendChild(btn);
  actions.appendChild(resultBox);
}

function renderResults(host, results) {
  clear(host);
  if (results.length === 0) {
    host.appendChild(el('span', { class: 'muted', text: '暂无补打记录。' }));
    return;
  }
  for (const r of results) {
    host.appendChild(
      el('div', { class: 'result-row' }, [
        el('span', { class: 'badge-no', text: r.badgeNo }),
        el('span', { class: 'muted', text: r.layoutLabel }),
        el('span', { class: 'tag tag-ok', text: '已完成' }),
        el('a', { class: 'link', href: `/api/printer/reprint/${r.recordId}/file`, target: '_blank', text: '文件' }),
      ]),
    );
  }
}
