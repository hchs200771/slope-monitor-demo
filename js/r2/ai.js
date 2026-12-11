// AI 助理 UI：整頁助理、浮動聊天按鈕、儀表板風險卡。
import { answer, riskSummary, suggestedPrompts } from './ai-engine.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
const LV = { ok: 'ok', warn: 'warn', alert: 'alert', action: 'action', offline: 'offline', low: 'ok', mid: 'warn', high: 'alert', critical: 'action' };
const DISCLAIMER = '以上為示範版規則式推論結果，僅供參考，不可取代專業工程判斷。';
const MAX_HIST = 14;

const ARCH_SVG = `<svg class="r2-ai-arch" viewBox="0 0 520 70" role="img" aria-label="架構示意：資料庫 → 分析工具 → LLM → 回答">
<defs><marker id="r2aiArr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="currentColor"/></marker></defs>
<g class="r2-ai-arch-box"><rect x="4" y="12" width="102" height="46" rx="8"/><text x="55" y="32">監測資料庫</text><text x="55" y="48" class="r2-ai-arch-sub">時序 / 告警 / 圖層</text></g>
<g class="r2-ai-arch-box"><rect x="144" y="12" width="102" height="46" rx="8"/><text x="195" y="32">分析工具</text><text x="195" y="48" class="r2-ai-arch-sub">預測 / 相關 / 風險</text></g>
<g class="r2-ai-arch-box r2-ai-arch-llm"><rect x="284" y="12" width="102" height="46" rx="8"/><text x="335" y="32">大型語言模型</text><text x="335" y="48" class="r2-ai-arch-sub">工具呼叫 (正式版)</text></g>
<g class="r2-ai-arch-box"><rect x="424" y="12" width="92" height="46" rx="8"/><text x="470" y="32">回答</text><text x="470" y="48" class="r2-ai-arch-sub">文字 / 圖表 / 連結</text></g>
<g class="r2-ai-arch-arrow"><line x1="108" y1="35" x2="140" y2="35"/><line x1="248" y1="35" x2="280" y2="35"/><line x1="388" y1="35" x2="420" y2="35"/></g></svg>`;

function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((res, rej) => {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy') ? res() : rej(); } catch (e) { rej(e); } ta.remove();
  });
}
function plainOf(m) {
  let t = m.text.replace(/\*\*/g, '');
  (m.blocks || []).forEach(b => { if (b.type === 'table') t += '\n\n' + [b.columns.join('\t'), ...b.rows.map(r => r.map(c => c.text ?? c).join('\t'))].join('\n'); });
  return t + '\n\n' + DISCLAIMER;
}

function createChat(root, ctx, opts = {}) {
  const key = `ai-history:${ctx.project.id}`;
  const charts = new Set(), timers = new Set(), listeners = [];
  let busy = false, destroyed = false;
  let hist = [];
  try { hist = ctx.store.get(key) || []; if (!Array.isArray(hist)) hist = []; } catch { hist = []; }
  const on = (el, ev, fn) => { el.addEventListener(ev, fn); listeners.push([el, ev, fn]); };
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };

  root.classList.add('r2-ai', opts.compact ? 'r2-ai-compact' : 'r2-ai-page');
  root.innerHTML = `
    ${opts.compact ? '' : `<header class="r2-ai-head">
      <div class="r2-ai-head-main"><div class="r2-ai-title"><span class="r2-ai-logo">AI</span>AI 助理 <span class="r2-ai-badge">示範版</span></div>
        <p class="r2-ai-intro">示範版為<strong>規則式推論</strong>：以關鍵字辨識意圖並直接對本專案監測資料做統計與預測運算。正式版將以<strong>大型語言模型 + 工具呼叫</strong>查詢監測資料庫，可回答更自由的問題。</p></div>
      <div class="r2-ai-head-arch">${ARCH_SVG}</div></header>`}
    <div class="r2-ai-chips" role="list"></div>
    <div class="r2-ai-msgs" aria-live="polite"></div>
    <form class="r2-ai-form"><input class="r2-ai-input" type="text" placeholder="輸入問題，例如：過去 7 天位移最大的點位？" aria-label="向 AI 助理提問" autocomplete="off">
      <button type="submit" class="r2-ai-send">送出</button>
      <button type="button" class="r2-ai-clear" title="清除此專案的對話紀錄">清除</button></form>
    <div class="r2-ai-foot">${DISCLAIMER}</div>`;
  const $ = s => root.querySelector(s);
  const msgsEl = $('.r2-ai-msgs'), chipsEl = $('.r2-ai-chips'), input = $('.r2-ai-input'), form = $('.r2-ai-form');
  if (opts.compact) { const a = document.createElement('details'); a.className = 'r2-ai-mini-note'; a.innerHTML = `<summary>示範版為規則式推論；正式版將以大型語言模型 + 工具呼叫</summary>${ARCH_SVG}`; root.insertBefore(a, chipsEl); }

  const prompts = suggestedPrompts(ctx);
  prompts.forEach(p => { const b = document.createElement('button'); b.type = 'button'; b.className = 'r2-ai-chip'; b.textContent = p; b.setAttribute('role', 'listitem'); on(b, 'click', () => ask(p)); chipsEl.appendChild(b); });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => charts.forEach(c => { try { c.resize(); } catch {} })) : null;
  ro && ro.observe(root);

  function save() {
    try { ctx.store.set(key, hist.slice(-MAX_HIST)); } catch { try { ctx.store.set(key, hist.slice(-MAX_HIST).map(m => ({ ...m, blocks: (m.blocks || []).filter(b => b.type !== 'chart') }))); } catch {} }
  }
  const scroll = () => { const sc = opts.scrollEl || msgsEl; sc.scrollTop = sc.scrollHeight; };

  function renderCell(c) {
    if (c && typeof c === 'object') {
      if (c.href) return `<a href="${esc(c.href)}" data-nav="${esc(c.href)}">${esc(c.text)}</a>`;
      if (c.level) return `<span class="r2-ai-pill r2-ai-pill-${LV[c.level] || 'ok'}">${esc(c.text)}</span>`;
      return esc(c.text);
    }
    return esc(c);
  }
  function renderBlocks(m, host) {
    (m.blocks || []).forEach(b => {
      if (b.type === 'table') {
        const w = document.createElement('div'); w.className = 'r2-ai-tablewrap';
        w.innerHTML = `${b.caption ? `<div class="r2-ai-cap">${esc(b.caption)}</div>` : ''}<table class="r2-ai-table"><thead><tr>${b.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.map(r => `<tr>${r.map(c => `<td>${renderCell(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
        host.appendChild(w);
      } else if (b.type === 'kpis') {
        const w = document.createElement('div'); w.className = 'r2-ai-kpis';
        w.innerHTML = b.items.map(k => `<div class="r2-ai-kpi ${k.level ? 'r2-ai-kpi-' + (LV[k.level] || 'ok') : ''}"><div class="r2-ai-kpi-l">${esc(k.label)}</div><div class="r2-ai-kpi-v">${esc(k.value)}</div><div class="r2-ai-kpi-s">${esc(k.sub || '')}</div></div>`).join('');
        host.appendChild(w);
      } else if (b.type === 'links') {
        const w = document.createElement('div'); w.className = 'r2-ai-links';
        w.innerHTML = b.items.map(l => `<a class="r2-ai-link" href="${esc(l.href)}" data-nav="${esc(l.href)}">${esc(l.label)} ›</a>`).join('');
        host.appendChild(w);
      } else if (b.type === 'chart' && ctx.echarts) {
        const d = document.createElement('div'); d.className = 'r2-ai-chart'; d.style.height = (b.height || 260) + 'px';
        host.appendChild(d);
        later(() => {
          if (destroyed || !d.isConnected) return;
          const c = ctx.echarts.init(d); charts.add(c);
          try { c.setOption(b.option); } catch (e) { console.warn('[r2-ai] chart', e); }
        }, 0);
      }
    });
  }
  function renderMsg(m) {
    const el = document.createElement('div'); el.className = `r2-ai-msg r2-ai-${m.role}`; el.dataset.i = hist.indexOf(m);
    if (m.role === 'user') { el.innerHTML = `<div class="r2-ai-bubble">${esc(m.text)}</div>`; msgsEl.appendChild(el); return; }
    el.innerHTML = `<div class="r2-ai-avatar">AI</div><div class="r2-ai-bubble"><div class="r2-ai-text">${md(m.text)}</div><div class="r2-ai-blocks"></div>
      ${m.basis ? `<details class="r2-ai-basis"><summary>推論依據</summary><dl><dt>資料窗口</dt><dd>${esc(m.basis.window)}</dd><dt>方法</dt><dd>${esc(m.basis.method)}</dd>${Object.entries(m.basis.params || {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>` : ''}
      ${m.followUps && m.followUps.length ? `<div class="r2-ai-follow">${m.followUps.map(f => `<button type="button" class="r2-ai-chip r2-ai-chip-sm" data-q="${esc(f)}">${esc(f)}</button>`).join('')}</div>` : ''}
      ${m.welcome ? '' : `<div class="r2-ai-actions"><button type="button" class="r2-ai-copy" title="複製回答">複製</button><span class="r2-ai-disc">${DISCLAIMER}</span></div>`}</div>`;
    msgsEl.appendChild(el);
    renderBlocks(m, el.querySelector('.r2-ai-blocks'));
  }
  function renderAll() {
    charts.forEach(c => { try { c.dispose(); } catch {} }); charts.clear(); msgsEl.innerHTML = '';
    if (!hist.length) renderMsg({ role: 'assistant', welcome: true, text: `您好，我是本專案（${ctx.project.name}）的 AI 助理。點選上方範例，或直接輸入問題。示範版目前支援位移排名、單點預測、雨量關聯、風險評估、降雨情境、空間查詢與週報摘要。` });
    else hist.forEach(renderMsg);
    scroll();
  }
  on(msgsEl, 'click', ev => {
    const a = ev.target.closest('[data-nav]');
    if (a) { ev.preventDefault(); opts.onNavigate && opts.onNavigate(); ctx.navigate(a.dataset.nav); return; }
    const q = ev.target.closest('[data-q]'); if (q) { ask(q.dataset.q); return; }
    const cp = ev.target.closest('.r2-ai-copy');
    if (cp) {
      const m = hist[+cp.closest('.r2-ai-msg').dataset.i];
      copyText(m ? plainOf(m) : cp.closest('.r2-ai-bubble').innerText).then(() => ctx.toast('已複製回答'), () => ctx.toast('複製失敗，請手動選取', 'error'));
    }
  });

  function ask(q) {
    q = String(q || '').trim();
    if (!q || busy || destroyed) return;
    busy = true; input.value = '';
    if (!hist.length) msgsEl.innerHTML = '';
    const um = { role: 'user', text: q }; hist.push(um); renderMsg(um);
    const typing = document.createElement('div'); typing.className = 'r2-ai-msg r2-ai-assistant r2-ai-typing';
    typing.innerHTML = '<div class="r2-ai-avatar">AI</div><div class="r2-ai-bubble"><span class="r2-ai-dot"></span><span class="r2-ai-dot"></span><span class="r2-ai-dot"></span></div>';
    msgsEl.appendChild(typing); scroll();
    later(() => {
      typing.remove();
      let a;
      try { a = answer(q, ctx); } catch (e) { console.error('[r2-ai]', e); a = { text: '分析時發生錯誤，請換個說法再試一次。', blocks: [], basis: { window: '—', method: '—', params: {} }, followUps: [] }; }
      const am = { role: 'assistant', text: a.text, blocks: a.blocks, basis: a.basis, followUps: a.followUps };
      hist.push(am); save(); renderMsg(am); busy = false; scroll(); later(scroll, 120);
    }, 300 + Math.round(Math.random() * 400));
  }
  on(form, 'submit', e => { e.preventDefault(); ask(input.value); });
  on($('.r2-ai-clear'), 'click', () => { if (busy) return; hist = []; save(); renderAll(); ctx.toast('已清除對話紀錄'); });
  renderAll();

  return {
    ask, focus: () => input.focus(), resize: () => charts.forEach(c => { try { c.resize(); } catch {} }),
    destroy() {
      destroyed = true; timers.forEach(clearTimeout); timers.clear();
      listeners.forEach(([el, ev, fn]) => el.removeEventListener(ev, fn));
      ro && ro.disconnect(); charts.forEach(c => { try { c.dispose(); } catch {} }); charts.clear();
      root.innerHTML = ''; root.classList.remove('r2-ai', 'r2-ai-compact', 'r2-ai-page');
    },
  };
}

export function mountAssistant(container, ctx) {
  const root = document.createElement('div'); container.appendChild(root);
  const chat = createChat(root, ctx, {});
  return { destroy() { chat.destroy(); root.remove(); }, ask: chat.ask };
}

export function mountChatFab(ctx) {
  const fab = document.createElement('button'); fab.type = 'button'; fab.className = 'r2-ai-fab'; fab.setAttribute('aria-label', '開啟 AI 助理');
  fab.innerHTML = '<span class="r2-ai-fab-ic">AI</span><span class="r2-ai-fab-t">AI 助理</span>';
  const panel = document.createElement('aside'); panel.className = 'r2-ai-panel'; panel.setAttribute('aria-hidden', 'true'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'AI 助理');
  panel.innerHTML = '<div class="r2-ai-panel-head"><div class="r2-ai-title"><span class="r2-ai-logo">AI</span>AI 助理 <span class="r2-ai-badge">示範版</span></div><button type="button" class="r2-ai-panel-x" aria-label="關閉">×</button></div><div class="r2-ai-panel-body"></div>';
  document.body.append(fab, panel);
  const body = panel.querySelector('.r2-ai-panel-body');
  let chat = null, open = false;
  const setOpen = v => {
    open = v; panel.classList.toggle('r2-ai-open', v); panel.setAttribute('aria-hidden', String(!v)); fab.classList.toggle('r2-ai-fab-hide', v);
    if (v) { if (!chat) chat = createChat(body, ctx, { compact: true, scrollEl: body.querySelector('.r2-ai-msgs'), onNavigate: () => setOpen(false) }); setTimeout(() => { chat && (chat.resize(), chat.focus()); }, 280); }
  };
  const onFab = () => setOpen(true), onX = () => setOpen(false), onKey = e => { if (e.key === 'Escape' && open) setOpen(false); };
  fab.addEventListener('click', onFab); panel.querySelector('.r2-ai-panel-x').addEventListener('click', onX); document.addEventListener('keydown', onKey);
  return {
    open: () => setOpen(true), close: () => setOpen(false),
    destroy() { document.removeEventListener('keydown', onKey); fab.removeEventListener('click', onFab); chat && chat.destroy(); fab.remove(); panel.remove(); },
  };
}

export function mountRiskCard(container, ctx) {
  const root = document.createElement('section'); root.className = 'r2-ai r2-ai-riskcard'; container.appendChild(root);
  const render = () => {
    let rs = []; try { rs = riskSummary(ctx, { n: 3 }); } catch (e) { console.error('[r2-ai] risk', e); }
    root.innerHTML = `<div class="r2-ai-rc-head"><div class="r2-ai-title"><span class="r2-ai-logo">AI</span>AI 風險摘要</div><span class="r2-ai-badge">示範版</span></div>
      <ol class="r2-ai-rc-list">${rs.map((r, i) => `<li class="r2-ai-rc-item"><div class="r2-ai-rc-top"><span class="r2-ai-rc-rank">${i + 1}</span><span class="r2-ai-rc-name">${esc(r.name)}</span><span class="r2-ai-pill r2-ai-pill-${LV[r.level]}">${esc(r.levelLabel)}</span><span class="r2-ai-rc-score">${r.score}</span></div>
        <div class="r2-ai-rc-bar"><i class="r2-ai-bar-${LV[r.level]}" style="width:${r.score}%"></i></div>
        <ul class="r2-ai-rc-reasons">${r.reasons.slice(0, 2).map(x => `<li>${esc(x)}</li>`).join('')}</ul></li>`).join('')}</ol>
      <div class="r2-ai-rc-foot"><button type="button" class="r2-ai-rc-btn">詢問 AI 助理 ›</button><span class="r2-ai-rc-note">規則式推論，僅供參考</span></div>`;
  };
  const onClick = e => { if (e.target.closest('.r2-ai-rc-btn')) ctx.navigate(`#/p/${ctx.project.id}/assistant`); };
  root.addEventListener('click', onClick);
  render();
  let last = 0;
  const unsub = ctx.onUpdate ? ctx.onUpdate(() => { const n = Date.now(); if (n - last > 20000) { last = n; render(); } }) : null;
  return { destroy() { unsub && unsub(); root.removeEventListener('click', onClick); root.remove(); } };
}
