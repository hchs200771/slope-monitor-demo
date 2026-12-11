// 3D 數位孿生 (CesiumJS, no ion). Procedural, deterministic scene. 外部圖資皆為示意資料.
import { getExternalLayers, LAYER_META } from './geo-layers.js';

const VER = '1.123.0';
const BASE = `https://cdn.jsdelivr.net/npm/cesium@${VER}/Build/Cesium/`;
const SC = { ok: '#27ae60', warn: '#f2c94c', alert: '#f2994a', action: '#eb5757', offline: '#9aa5b1' };
const SL = { ok: '正常', warn: '預警', alert: '警戒', action: '行動', offline: '離線' };
const RANK = { ok: 0, offline: 0, warn: 1, alert: 2, action: 3 };
const EXT_NOTE = '示意資料，正式版介接地調中心／國土署開放資料';
const NLSC = 'https://wmts.nlsc.gov.tw/wmts/';
const LAYERS = [
  { k: 'cloud', n: '點雲', on: 1 }, { k: 'model', n: '模型（路線／車站／建物）', on: 1 }, { k: 'points', n: '監測點位', on: 1 },
  { k: 'vectors', n: '位移向量', on: 1 }, { k: 'aerial', n: '空拍正射（隨期別）', on: 1 },
  { k: 'fault', n: '活動斷層', ext: 1 }, { k: 'liq', n: '土壤液化潛勢（高/中/低）', ext: 1 },
  { k: 'slide', n: '山崩與地滑地質敏感區', ext: 1 }, { k: 'zoning', n: '都市計畫使用分區', ext: 1 }, { k: 'rain', n: '24H 雨量', ext: 1 },
];
const ALIAS = { faults: 'fault', fault: 'fault', liquefaction: 'liq', liq: 'liq', landslide: 'slide', slide: 'slide', zoning: 'zoning', rain: 'rain', rain24: 'rain' };

let cesiumP = null;
function loadCesium() {
  if (window.Cesium) return Promise.resolve(window.Cesium);
  if (cesiumP) return cesiumP;
  window.CESIUM_BASE_URL = BASE;
  cesiumP = new Promise((res, rej) => {
    if (!document.getElementById('r2-cesium-css')) {
      const l = document.createElement('link'); l.id = 'r2-cesium-css'; l.rel = 'stylesheet'; l.href = BASE + 'Widgets/widgets.css'; document.head.appendChild(l);
    }
    const s = document.createElement('script'); s.src = BASE + 'Cesium.js';
    s.onload = () => res(window.Cesium);
    s.onerror = () => { cesiumP = null; s.remove(); rej(new Error('Cesium 載入失敗')); };
    document.head.appendChild(s);
  });
  return cesiumP;
}
function injectCss() {
  if (document.getElementById('r2-twin3d-css')) return;
  const l = document.createElement('link'); l.id = 'r2-twin3d-css'; l.rel = 'stylesheet';
  l.href = new URL('../../css/r2-twin3d.css', import.meta.url).href; document.head.appendChild(l);
}

// ---- deterministic noise
const hash2 = (ix, iy) => { let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => (vnoise(x, y) * 0.55 + vnoise(x * 2.1, y * 2.1) * 0.3 + vnoise(x * 4.3, y * 4.3) * 0.15);
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmtCh = m => `${Math.floor(m / 1000)}K+${String(Math.round(m % 1000)).padStart(3, '0')}`;
const tick = () => new Promise(r => setTimeout(r, 0));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function ramp(stops, t) {
  t = clamp(t, 0, 1);
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const [t0, c0] = stops[i - 1], [t1, c1] = stops[i], f = (t - t0) / (t1 - t0 || 1);
    return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
  }
  return stops[stops.length - 1][1];
}
const h2c = h => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const ELEV = [[0, h2c('#2e7d32')], [0.3, h2c('#aed581')], [0.5, h2c('#fff176')], [0.72, h2c('#a1887f')], [1, h2c('#ffffff')]];

export function mountTwin3D(container, ctx, opts = {}) {
  injectCss();
  const proj = ctx.project;
  const urban = proj.kind === 'mrt';
  const root = document.createElement('div');
  root.className = 'r2-t3';
  root.innerHTML = `
    <div class="r2-t3-view"></div>
    <div class="r2-t3-load"><div class="r2-t3-load-box"><div class="r2-t3-load-msg">載入 3D 引擎…</div><div class="r2-t3-bar"><i></i></div></div></div>
    <aside class="r2-t3-panel">
      <div class="r2-t3-tabs"><button data-tab="route" class="on">路線</button><button data-tab="layers">圖層</button><button data-tab="tools">工具</button><button data-tab="point">點位</button><button class="r2-t3-collapse" data-act="collapse" title="收合／展開">▾</button></div>
      <div class="r2-t3-body"><section data-pane="route" class="on"></section><section data-pane="layers"></section><section data-pane="tools"></section><section data-pane="point"><div class="r2-t3-note">點擊場景中的監測點位以檢視詳情。</div></section></div>
    </aside>
    <div class="r2-t3-hud"></div>
    <div class="r2-t3-fly"><b data-fly-ch>—</b> <button class="r2-btn" data-act="flystop">停止飛行</button></div>
    <div class="r2-t3-tip" hidden></div>`;
  container.appendChild(root);
  const $ = s => root.querySelector(s);
  const panes = { route: $('[data-pane=route]'), layers: $('[data-pane=layers]'), tools: $('[data-pane=tools]'), point: $('[data-pane=point]') };
  const hud = $('.r2-t3-hud'), tip = $('.r2-t3-tip'), loadEl = $('.r2-t3-load'), panel = $('.r2-t3-panel');

  let dead = false, C = null, viewer = null, handler = null, rafId = 0, unsub = null, glRef = null;
  let epoch = 0, mode = ctx.project.id === 'mrt' ? 'rgb' : 'elev', tool = null, tpts = [], tempEnts = [], flight = null, selected = null;
  const charts = new Set();
  const reg = {}; // layer key -> [fn(on, op)]
  const lstate = Object.fromEntries(LAYERS.map(l => [l.k, { on: !!l.on, op: 1 }]));
  let vscale = 1.5;
  let curRoute = 0;
  const setLoad = (msg, pct) => { loadEl.querySelector('.r2-t3-load-msg').textContent = msg; if (pct != null) loadEl.querySelector('i').style.width = pct + '%'; };
  const addReg = (k, fn) => { (reg[k] = reg[k] || []).push(fn); };
  const applyLayer = k => { const s = lstate[k]; (reg[k] || []).forEach(f => f(s.on, s.op)); };
  const disposeCharts = () => { charts.forEach(c => { try { c.dispose(); } catch (e) { /* */ } }); charts.clear(); };
  const mkChart = el => { const c = ctx.echarts.init(el); charts.add(c); return c; };
  const showErr = (t, m) => { loadEl.classList.remove('r2-hide'); loadEl.innerHTML = `<div class="r2-t3-load-box r2-t3-err"><b>${t}</b>${m}</div>`; };

  // ---------- geometry frame
  const [c0, c1] = proj.center;
  const mLat = 110540, mLng = 111320 * Math.cos(c0 * Math.PI / 180);
  const toXY = (lat, lng) => [(lng - c1) * mLng, (lat - c0) * mLat];
  const toLL = (x, y) => [c0 + y / mLat, c1 + x / mLng];
  const routes = proj.routes.map(r => {
    const pts = r.coords.map(([a, b]) => toXY(a, b));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const len = cum[cum.length - 1];
    const at = s => {
      s = clamp(s, 0, len);
      let i = 1; while (i < pts.length - 1 && cum[i] < s) i++;
      const f = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
      return { x: pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, y: pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f };
    };
    return { ...r, pts, cum, len, at };
  });
  function signedDist(x, y) {
    let best = 1e9, sg = 1;
    for (const r of routes) for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
      const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / L2, 0, 1);
      const d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
      if (d < best) { best = d; sg = (dx * (y - a[1]) - dy * (x - a[0])) >= 0 ? 1 : -1; }
    }
    return best * sg;
  }
  const hotSrc = ctx.instruments.filter(i => ['warn', 'alert', 'action'].includes(i.status) && i.type !== 'RAIN' && i.type !== 'CCTV')
    .map(i => { const [x, y] = toXY(i.lat, i.lng); return { x, y, w: { warn: 32, alert: 52, action: 78 }[i.status] }; });
  const SIG = urban ? 30 : 48, EF = [0, 0.45, 1];
  function surf0(x, y) {
    if (urban) return 10 + 0.8 * (fbm(x / 70, y / 70) - 0.5);
    const s = signedDist(x, y), base = 38 + 0.2 * s + 14 * (fbm(x / 110, y / 110) - 0.5) + 2.5 * (vnoise(x / 18, y / 18) - 0.5);
    const w = clamp(Math.abs(s) / 28, 0, 1), ww = w * w * (3 - 2 * w);
    return clamp(38 + (base - 38) * ww + 0.6 * (vnoise(x / 9, y / 9) - 0.5) * (1 - ww), 0, 120);
  }
  function dzmm(x, y, k) {
    if (!k) return 0;
    let v = 0;
    for (const s of hotSrc) { const d2 = (x - s.x) ** 2 + (y - s.y) ** 2; v -= s.w * (Math.exp(-d2 / (2 * SIG * SIG)) - 0.45 * Math.exp(-d2 / (8 * SIG * SIG)) * 1.0); }
    return v * EF[k] + (hash2(Math.round(x / 4), Math.round(y / 4)) - 0.5) * 1.4 * (k ? 1 : 0);
  }
  const surf = (x, y, k = epoch) => surf0(x, y) + dzmm(x, y, k) / 1000;

  // ---------- bbox
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  const grow = (x, y) => { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); };
  proj.zones.forEach(z => z.polygon.forEach(p => grow(...toXY(p[0], p[1]))));
  routes.forEach(r => r.pts.forEach(p => grow(p[0], p[1])));
  ctx.instruments.forEach(i => grow(...toXY(i.lat, i.lng)));
  minx -= 260; maxx += 260; miny -= 260; maxy += 260;
  const bcx = (minx + maxx) / 2, bcy = (miny + maxy) / 2;

  const instXY = new Map(ctx.instruments.map(i => [i.id, toXY(i.lat, i.lng)]));
  const worstOf = list => list.reduce((w, i) => (RANK[i.status] > RANK[w] ? i.status : w), 'ok');
  const zoneStatus = z => worstOf(ctx.instruments.filter(i => i.zone === z.id));
  const epochDates = [0, 2, 5].map((i, k) => (ctx.surveyEpochs[i] && ctx.surveyEpochs[i].date) || `期${k + 1}`);

  // ---------- UI: panes
  function renderRoutePane() {
    const rt = routes[curRoute];
    const secs = proj.zones.map(z => {
      const cx = z.polygon.reduce((a, p) => a + p[0], 0) / z.polygon.length, cy = z.polygon.reduce((a, p) => a + p[1], 0) / z.polygon.length;
      const [x, y] = toXY(cx, cy); let bs = 0, bd = 1e9;
      for (let s = 0; s <= rt.len; s += 10) { const p = rt.at(s), d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; bs = s; } }
      return { z, s: bs, st: zoneStatus(z) };
    }).sort((a, b) => a.s - b.s);
    panes.route.innerHTML = `
      <h4>路線</h4>
      <div class="r2-t3-row">${routes.map((r, i) => `<button class="r2-btn ${i === curRoute ? 'on' : ''}" data-act="route" data-i="${i}">${esc(r.kind)}｜${esc(r.name)}</button>`).join('')}</div>
      <div class="r2-t3-kv"><span>全長</span><span>${(rt.len / 1000).toFixed(2)} km（${fmtCh(0)} ～ ${fmtCh(rt.len)}）</span></div>
      <div class="r2-t3-row"><button class="r2-btn pri" data-act="fly">▶ 沿線飛行</button><button class="r2-btn" data-act="flystop">■ 停止</button></div>
      <div class="r2-t3-row"><span>里程</span><input type="range" min="0" max="${Math.round(rt.len)}" value="0" data-chs><b data-chv style="min-width:62px">${fmtCh(0)}</b></div>
      <h4>沿線監測區段（依里程）</h4>
      <ul class="r2-t3-list">${secs.map(o => `<li data-act="sec" data-s="${o.s}"><span class="r2-t3-dot" style="background:${SC[o.st]}"></span><span>${esc(o.z.name)}</span><small>${fmtCh(o.s)}｜${SL[o.st]}</small></li>`).join('')}</ul>
      <h4>設施</h4>
      <ul class="r2-t3-list">${proj.facilities.map(f => `<li data-act="fac" data-id="${f.id}"><span>${f.kind === '車站' ? '🚉' : '🌉'}</span><span>${esc(f.name)}</span><small>${esc(f.kind)}</small></li>`).join('')}
        <li class="dis"><span>✈</span><span>機場</span><small>尚未建置</small></li></ul>`;
  }
  function renderLayersPane() {
    const row = l => `<div class="r2-t3-lay"><label><input type="checkbox" data-lk="${l.k}" ${lstate[l.k].on ? 'checked' : ''}>${l.n}</label><input type="range" min="10" max="100" value="${lstate[l.k].op * 100}" data-lo="${l.k}" title="不透明度"></div>`;
    panes.layers.innerHTML = `<h4>場景圖層</h4>${LAYERS.filter(l => !l.ext).map(row).join('')}
      <div class="r2-t3-row"><span>向量放大</span><input type="range" min="0.2" max="8" step="0.1" value="${vscale}" data-vs><b data-vsv>${vscale} m/mm</b></div>
      <h4>外部圖資</h4><div class="r2-t3-note">${EXT_NOTE}</div>${LAYERS.filter(l => l.ext).map(row).join('')}
      <div class="r2-t3-note" data-extleg></div>`;
    const lg = Object.entries(LAYER_META.liquefaction.levels).map(([k, c]) => `<span style="color:${c}">■</span>液化${k}`).join(' ');
    panes.layers.querySelector('[data-extleg]').innerHTML = `<b>圖例：</b>${lg}<br><span style="color:${LAYER_META.fault.color}">━</span> 活動斷層　<span style="color:${LAYER_META.landslide.color}">■</span> 地質敏感區<br>24H 雨量：淺藍→深藍（0→80 mm）`;
  }
  function renderToolsPane() {
    const bms = ctx.store.get('twin3d:bm:' + proj.id) || [];
    panes.tools.innerHTML = `<h4>量測與剖面</h4>
      <div class="r2-t3-row">${[['dist', '量測距離'], ['dz', '量測高差'], ['profile', '剖面']].map(([k, n]) => `<button class="r2-btn ${tool === k ? 'on' : ''}" data-act="tool" data-k="${k}">${n}</button>`).join('')}</div>
      <div class="r2-t3-note" data-toolmsg>${toolHint()}</div>
      <div data-toolres></div><div class="r2-t3-chart" data-profchart hidden></div>
      <h4>視角</h4>
      <div class="r2-t3-row"><button class="r2-btn" data-act="home">重設視角</button><button class="r2-btn" data-act="shot">截圖</button></div>
      <div class="r2-t3-row"><input type="text" data-bmn placeholder="書籤名稱" style="flex:1;min-width:90px"><button class="r2-btn" data-act="bmsave">儲存視角</button></div>
      <ul class="r2-t3-list">${bms.map((b, i) => `<li data-act="bmgo" data-i="${i}"><span>📍 ${esc(b.name)}</span><small><button class="r2-btn" data-act="bmdel" data-i="${i}">刪除</button></small></li>`).join('') || '<li class="dis">尚無書籤</li>'}</ul>`;
  }
  const toolHint = () => ({ dist: '在場景中依序點選兩點，量測水平／斜距。', dz: '在場景中依序點選兩點，量測高差。', profile: '在場景中點選兩點，產生剖面（基準期 vs 目前期）。' }[tool] || '選擇工具後在 3D 場景點選。');

  function renderHud() {
    hud.innerHTML = `<div class="r2-t3-row" style="margin-top:0"><div class="r2-t3-seg">${[0, 1, 2].map(k => `<button data-act="epoch" data-k="${k}" class="${epoch === k ? 'on' : ''}" title="${epochDates[k]}">${['基準期', '第2期', '第3期'][k]}</button>`).join('')}</div>
      <select data-mode><option value="elev" ${mode === 'elev' ? 'selected' : ''}>高程</option><option value="rgb" ${mode === 'rgb' ? 'selected' : ''}>模擬 RGB</option><option value="chg" ${mode === 'chg' ? 'selected' : ''}>變化量（vs 基準期）</option></select></div>
      <div class="r2-t3-legend"><span>期別日期：${epochDates[epoch]}</span>${legendHtml()}</div>`;
  }
  const legendHtml = () => mode === 'chg'
    ? `<div class="r2-t3-grad" style="background:linear-gradient(90deg,#c62828,#fff,#1565c0)"></div><div class="r2-t3-lgl"><span>−50 mm 下陷</span><span>0</span><span>+50 mm 隆起</span></div>`
    : mode === 'rgb' ? '<div>模擬真彩（示意著色）</div>'
      : `<div class="r2-t3-grad" style="background:linear-gradient(90deg,#2e7d32,#aed581,#fff176,#a1887f,#fff)"></div><div class="r2-t3-lgl"><span>${hmin.toFixed(1)} m</span><span>高程</span><span>${hmax.toFixed(1)} m</span></div>`;

  // ---------- root event wiring
  const onClick = e => {
    const t = e.target.closest('[data-tab]');
    if (t) { selectTab(t.dataset.tab); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act; e.stopPropagation && 0;
    if (a === 'collapse') { panel.classList.toggle('is-collapsed'); return; }
    if (!viewer) return;
    if (a === 'route') { curRoute = +b.dataset.i; stopFlight(); renderRoutePane(); }
    else if (a === 'fly') startFlight();
    else if (a === 'flystop') stopFlight();
    else if (a === 'sec') goChainage(+b.dataset.s, true);
    else if (a === 'fac') flyFacility(b.dataset.id);
    else if (a === 'epoch') setEpoch(+b.dataset.k);
    else if (a === 'tool') setTool(tool === b.dataset.k ? null : b.dataset.k);
    else if (a === 'home') home(true);
    else if (a === 'shot') shot();
    else if (a === 'bmsave') bmSave();
    else if (a === 'bmgo') { if (!e.target.closest('[data-act=bmdel]')) bmGo(+b.dataset.i); }
    else if (a === 'bmdel') { e.stopPropagation(); bmDel(+b.dataset.i); }
    else if (a === 'open') ctx.navigate(`#/p/${proj.id}/points/${b.dataset.id}`);
    else if (a === 'flyto') flyInst(b.dataset.id);
  };
  const onInput = e => {
    const t = e.target;
    if (t.dataset.lk) { lstate[t.dataset.lk].on = t.checked; applyLayer(t.dataset.lk); }
    else if (t.dataset.lo) { lstate[t.dataset.lo].op = t.value / 100; applyLayer(t.dataset.lo); }
    else if (t.dataset.vs !== undefined) { vscale = +t.value; panes.layers.querySelector('[data-vsv]').textContent = vscale + ' m/mm'; updateVectors(); }
    else if (t.dataset.chs !== undefined) { stopFlight(); const v = +t.value; panes.route.querySelector('[data-chv]').textContent = fmtCh(v); goChainage(v, false); }
    else if (t.dataset.mode !== undefined) { mode = t.value; renderHud(); recolor(); }
  };
  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onInput);
  function selectTab(k) {
    root.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === k));
    Object.entries(panes).forEach(([n, el]) => el.classList.toggle('on', n === k));
    panel.classList.remove('is-collapsed');
    if (k === 'point' && selected) renderPoint(selected);
  }

  // ---------- init
  let hmin = 0, hmax = 100;
  renderRoutePane(); renderLayersPane(); renderToolsPane(); renderHud();
  init().catch(err => { if (!dead) { console.error(err); showErr('無法載入 3D 場景', esc(err.message || err) + '<br>請確認網路可連線至 CDN（jsdelivr）並使用支援 WebGL 的瀏覽器。'); } });

  async function init() {
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) { showErr('此瀏覽器無法使用 WebGL', '3D 數位孿生需要 WebGL 支援。請改用新版 Chrome / Edge / Safari，或啟用硬體加速。'); return; }
    C = await loadCesium(); if (dead) return;
    setLoad('建立 3D 場景…', 8);
    C.Ion.defaultAccessToken = '';
    try {
      viewer = new C.Viewer($('.r2-t3-view'), {
        baseLayer: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
        animation: false, timeline: false, fullscreenButton: false, infoBox: false, selectionIndicator: false, scene3DOnly: true,
        terrainProvider: new C.EllipsoidTerrainProvider(), contextOptions: { webgl: { preserveDrawingBuffer: true } },
      });
    } catch (e) { showErr('3D 場景初始化失敗', '您的裝置可能不支援 WebGL（' + esc(e.message || e) + '）。'); return; }
    const scene = viewer.scene;
    glRef = scene.context._gl;
    scene.globe.depthTestAgainstTerrain = false; scene.globe.baseColor = C.Color.fromCssColorString('#cfd8dc');
    scene.globe.showGroundAtmosphere = false; scene.fog.enabled = false; scene.highDynamicRange = false;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = false;
    if (scene.skyBox) scene.skyBox.show = false; if (scene.sun) scene.sun.show = false; if (scene.moon) scene.moon.show = false;
    scene.backgroundColor = C.Color.fromCssColorString('#dfe6ee');
    const credit = new C.Credit('國土測繪中心');
    const mk = u => new C.UrlTemplateImageryProvider({ url: u, maximumLevel: 19, credit });
    viewer.imageryLayers.addImageryProvider(mk(NLSC + 'EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}'));
    const photo = viewer.imageryLayers.addImageryProvider(mk(NLSC + 'PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}'));
    addReg('aerial', (on, op) => { photo.show = on; photo.alpha = op; });
    const tint = () => { photo.brightness = [1, 0.92, 1.08][epoch]; photo.saturation = [1, 0.8, 1.25][epoch]; photo.hue = [0, 0.03, -0.03][epoch]; };
    tint();

    buildModels(); if (dead) return;
    buildInstruments();
    buildExternal();
    Object.keys(lstate).forEach(applyLayer);
    setLoad('建立 3D 場景…', 20);

    // events
    handler = new C.ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction(m => { if (tool) toolClick(m.position); else pickInst(m.position); }, C.ScreenSpaceEventType.LEFT_CLICK);
    handler.setInputAction(m => hover(m.endPosition), C.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction(() => { if (flight) stopFlight(); }, C.ScreenSpaceEventType.LEFT_DOWN);
    handler.setInputAction(() => { if (flight) stopFlight(); }, C.ScreenSpaceEventType.WHEEL);
    unsub = ctx.onUpdate(() => { if (selected && panes.point.classList.contains('on')) updatePointValue(); });
    viewer._r2tint = tint;
    home(false);

    await buildCloud(); if (dead) return;
    renderHud();
    loadEl.classList.add('r2-hide');
    if (opts.layer) {
      const k = ALIAS[opts.layer] || (LAYERS.find(l => l.k === opts.layer || l.n.startsWith(opts.layer)) || {}).k;
      if (k) { lstate[k].on = true; applyLayer(k); renderLayersPane(); selectTab('layers'); }
    }
    if (opts.focusId) { const inst = ctx.instruments.find(i => i.id === opts.focusId); if (inst) { showPoint(inst); flyInst(inst.id); } }
  }

  // ---------- point cloud
  let cloud = null, P = [], BX, BY, BZ, H0, DZ1, DZ2, RGB, upN, N = 0;
  async function buildCloud() {
    const W = maxx - minx, Hh = maxy - miny, target = 70000, step = Math.sqrt(W * Hh / target);
    const nx = Math.floor(W / step), ny = Math.floor(Hh / step); N = nx * ny;
    BX = new Float64Array(N); BY = new Float64Array(N); BZ = new Float64Array(N);
    H0 = new Float32Array(N); DZ1 = new Float32Array(N); DZ2 = new Float32Array(N); RGB = new Float32Array(N * 3);
    upN = C.Ellipsoid.WGS84.geodeticSurfaceNormalCartographic(C.Cartographic.fromDegrees(c1, c0));
    cloud = new C.PointPrimitiveCollection(); viewer.scene.primitives.add(cloud);
    const col = new C.Color(), pos = new C.Cartesian3(), CH = 8000;
    let hlo = 1e9, hhi = -1e9;
    for (let s = 0; s < N; s += CH) {
      for (let i = s; i < Math.min(N, s + CH); i++) {
        const ix = i % nx, iy = (i / nx) | 0;
        const x = minx + (ix + 0.5 + (hash2(ix, iy) - 0.5) * 0.8) * step, y = miny + (iy + 0.5 + (hash2(iy + 7, ix + 3) - 0.5) * 0.8) * step;
        const h = surf0(x, y); H0[i] = h; DZ1[i] = dzmm(x, y, 1); DZ2[i] = dzmm(x, y, 2);
        hlo = Math.min(hlo, h); hhi = Math.max(hhi, h);
        const [la, lo] = toLL(x, y); C.Cartesian3.fromDegrees(lo, la, h, undefined, pos);
        BX[i] = pos.x; BY[i] = pos.y; BZ[i] = pos.z;
        // simulated RGB
        const sd = urban ? signedDist(x, y) : signedDist(x, y), gx = surf0(x + 3, y) - h, gy = surf0(x, y + 3) - h;
        const shade = clamp(0.85 + (-(gx * 0.7) + gy * 0.7) * 0.35, 0.45, 1.25), n = fbm(x / 14, y / 14);
        let rgb;
        if (Math.abs(sd) < (urban ? 9 : 7)) rgb = [0.26, 0.26, 0.28];
        else if (urban) rgb = n > 0.55 ? [0.42, 0.55, 0.32] : [0.66 + 0.1 * n, 0.65 + 0.1 * n, 0.62];
        else { const rock = clamp((Math.hypot(gx, gy) / 3 - 0.18) * 4 + (h - 85) / 40, 0, 1); const g = [0.25 + 0.15 * n, 0.42 + 0.2 * n, 0.2]; rgb = [g[0] + (0.6 - g[0]) * rock, g[1] + (0.57 - g[1]) * rock, g[2] + (0.52 - g[2]) * rock]; }
        RGB[i * 3] = clamp(rgb[0] * shade, 0, 1); RGB[i * 3 + 1] = clamp(rgb[1] * shade, 0, 1); RGB[i * 3 + 2] = clamp(rgb[2] * shade, 0, 1);
        P.push(cloud.add({ position: pos, color: col, pixelSize: 2, scaleByDistance: new C.NearFarScalar(200, 1.5, 3500, 0.8) }));
      }
      setLoad(`建立點雲 ${Math.min(N, s + CH).toLocaleString()} / ${N.toLocaleString()}`, 20 + 78 * (s + CH) / N);
      await tick(); if (dead) return;
    }
    hmin = hlo; hmax = hhi + 0.001;
    addReg('cloud', (on, op) => { const changed = cloud._op !== op; cloud.show = on; cloud._op = op; if (changed && P.length === N) clearTimeout(cloud._t), cloud._t = setTimeout(recolor, 60); });
    applyLayer('cloud');
    applyEpochPositions(); recolor();
  }
  function applyEpochPositions() {
    if (!cloud || P.length !== N) return;
    const pos = new C.Cartesian3(), D = epoch === 0 ? null : epoch === 1 ? DZ1 : DZ2;
    for (let i = 0; i < N; i++) {
      const d = D ? D[i] / 1000 : 0;
      pos.x = BX[i] + upN.x * d; pos.y = BY[i] + upN.y * d; pos.z = BZ[i] + upN.z * d; P[i].position = pos;
    }
  }
  function recolor() {
    if (!cloud || P.length !== N) return;
    const col = new C.Color(), D = epoch === 0 ? null : epoch === 1 ? DZ1 : DZ2, a = lstate.cloud.op, span = hmax - hmin || 1;
    for (let i = 0; i < N; i++) {
      let r, g, b;
      if (mode === 'rgb') { r = RGB[i * 3]; g = RGB[i * 3 + 1]; b = RGB[i * 3 + 2]; }
      else if (mode === 'chg') {
        const v = clamp((D ? D[i] : 0) / 50, -1, 1);
        if (v < 0) { const t = -v; r = 1 - 0.22 * t; g = 1 - 0.84 * t; b = 1 - 0.84 * t; } else { r = 1 - 0.92 * v; g = 1 - 0.6 * v; b = 1 - 0.25 * v; }
      } else { const c = ramp(ELEV, (H0[i] + (D ? D[i] / 1000 : 0) - hmin) / span); r = c[0]; g = c[1]; b = c[2]; }
      col.red = r; col.green = g; col.blue = b; col.alpha = a; P[i].color = col;
    }
  }
  function setEpoch(k) {
    epoch = k; stopFlight(); applyEpochPositions(); recolor(); viewer._r2tint && viewer._r2tint(); updateVectors(); renderHud();
  }

  // ---------- models: route, stations, bridge, buildings
  const ent = (o) => viewer.entities.add(o);
  const hgt = (x, y) => surf0(x, y);
  const ll3 = (x, y, h) => { const [la, lo] = toLL(x, y); return C.Cartesian3.fromDegrees(lo, la, h); };
  function colorEnt(item, op) {
    const col = item.c.withAlpha(item.a * op), m = new C.ColorMaterialProperty(col);
    if (item.g === 'polyline' && item.arrow) item.e.polyline.material = new C.PolylineArrowMaterialProperty(col);
    else item.e[item.g].material = m;
  }
  function regEnts(k, items) {
    addReg(k, (on, op) => items.forEach(it => { it.e.show = on && (it.cond ? it.cond() : true); if (it.g) colorEnt(it, op); }));
  }
  function buildModels() {
    const items = [];
    const rcol = { 公路: '#37474f', 鐵路: '#455a64', 捷運: '#1565c0' };
    routes.forEach(r => {
      const pos = []; for (let s = 0; s <= r.len; s += 15) { const p = r.at(s); pos.push(ll3(p.x, p.y, hgt(p.x, p.y) + 1.5)); }
      const base = C.Color.fromCssColorString(rcol[r.kind] || '#37474f');
      items.push({ e: ent({ polyline: { positions: pos, width: 9, material: base.withAlpha(.9) } }), g: 'polyline', c: base, a: .9 });
      const top = C.Color.fromCssColorString(r.kind === '公路' ? '#ffd54f' : '#e0e0e0');
      items.push({ e: ent({ polyline: { positions: pos.map((p, i) => ll3(r.at(i * 15).x, r.at(i * 15).y, hgt(r.at(i * 15).x, r.at(i * 15).y) + 1.9)), width: 2.5, material: top } }), g: 'polyline', c: top, a: 1 });
      for (let s = 0; s <= r.len + 1; s += 200) {
        const p = r.at(s), h = hgt(p.x, p.y);
        items.push({ e: ent({ position: ll3(p.x, p.y, h + 2), point: { pixelSize: 6, color: C.Color.WHITE, outlineColor: C.Color.fromCssColorString('#1f2d3d'), outlineWidth: 2, disableDepthTestDistance: Infinity },
          label: { text: fmtCh(s), font: '600 12px sans-serif', fillColor: C.Color.WHITE, outlineColor: C.Color.fromCssColorString('#1f2d3d'), outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(0, -16), disableDepthTestDistance: Infinity, distanceDisplayCondition: new C.DistanceDisplayCondition(0, 3500) } }) });
      }
    });
    const rt0 = routes[0];
    const nearRoute = (x, y) => { let bs = 0, bd = 1e9; for (let s = 0; s <= rt0.len; s += 8) { const p = rt0.at(s); const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; bs = s; } } const a = rt0.at(bs - 20), b = rt0.at(bs + 20); return { s: bs, hd: Math.atan2(b.x - a.x, b.y - a.y) }; };
    proj.facilities.forEach(f => {
      const [x, y] = toXY(f.lat, f.lng), g = hgt(x, y), { hd } = nearRoute(x, y), position = ll3(x, y, g);
      if (f.kind === '車站') {
        const col = C.Color.fromCssColorString('#4a90e2');
        const q = C.Transforms.headingPitchRollQuaternion(ll3(x, y, g - 4), new C.HeadingPitchRoll(hd, 0, 0));
        items.push({ e: ent({ position: ll3(x, y, g - 4), orientation: q, box: { dimensions: new C.Cartesian3(urban ? 90 : 50, 28, 20), material: col.withAlpha(.45), outline: true, outlineColor: col } }), g: 'box', c: col, a: .45 });
        items.push({ e: ent({ position: ll3(x, y, g + 16), label: { text: f.name, font: '700 14px sans-serif', fillColor: C.Color.WHITE, outlineColor: C.Color.fromCssColorString('#1565c0'), outlineWidth: 4, style: C.LabelStyle.FILL_AND_OUTLINE, disableDepthTestDistance: Infinity, distanceDisplayCondition: new C.DistanceDisplayCondition(0, 4000) } }) });
      } else {
        const col = C.Color.fromCssColorString('#90a4ae'), top = g + 9;
        const q = C.Transforms.headingPitchRollQuaternion(ll3(x, y, top), new C.HeadingPitchRoll(hd, 0, 0));
        items.push({ e: ent({ position: ll3(x, y, top), orientation: q, box: { dimensions: new C.Cartesian3(12, 80, 2.6), material: col, outline: true, outlineColor: C.Color.fromCssColorString('#546e7a') } }), g: 'box', c: col, a: 1 });
        [-28, 28].forEach(o => { const px = x + Math.sin(hd) * o, py = y + Math.cos(hd) * o; items.push({ e: ent({ position: ll3(px, py, hgt(px, py) + 4.5), cylinder: { length: 9.5, topRadius: 1.6, bottomRadius: 1.8, material: col } }), g: 'cylinder', c: col, a: 1 }); });
      }
    });
    // buildings (tilt highlight if nearest TM in alert/action)
    const rnd = mulberry(proj.id.length * 977 + 11), tms = ctx.instruments.filter(i => i.type === 'TM');
    const spots = [];
    tms.forEach(t => { const [tx, ty] = instXY.get(t.id); for (let k = 0; k < (urban ? 3 : 1); k++) { const a = rnd() * 6.28, d = 30 + rnd() * 55; spots.push([tx + Math.cos(a) * d, ty + Math.sin(a) * d]); } });
    for (let n = 0, tries = 0; n < (urban ? 22 : 6) && tries < 400; tries++) {
      const x = minx + 200 + rnd() * (maxx - minx - 400), y = miny + 200 + rnd() * (maxy - miny - 400), s = signedDist(x, y);
      if (urban ? Math.abs(s) > 38 : (s < -30 && s > -140)) { spots.push([x, y]); n++; }
    }
    spots.forEach(([x, y]) => {
      const s = signedDist(x, y); if (Math.abs(s) < 22) return;
      let nt = null, nd = 1e9; tms.forEach(t => { const [tx, ty] = instXY.get(t.id), d = Math.hypot(tx - x, ty - y); if (d < nd) { nd = d; nt = t; } });
      const st = nt && nd < 130 ? nt.status : 'ok', rk = RANK[st], bad = rk >= 2;
      const w = urban ? 14 + rnd() * 16 : 9, d = urban ? 14 + rnd() * 12 : 7, h = urban ? 12 + rnd() * 36 : 5, g = hgt(x, y);
      const col = C.Color.fromCssColorString(rk >= 1 ? SC[st] : '#b0bec5'), p = ll3(x, y, g + h / 2);
      items.push({ e: ent({ position: p, orientation: C.Transforms.headingPitchRollQuaternion(p, new C.HeadingPitchRoll(rnd() * 3, 0, bad ? 0.06 : 0)), box: { dimensions: new C.Cartesian3(w, d, h), material: col.withAlpha(.9), outline: true, outlineColor: C.Color.fromCssColorString('#546e7a') } }), g: 'box', c: col, a: .9 });
    });
    regEnts('model', items);
  }

  // ---------- instruments
  const pinCache = {};
  function pin(color) {
    if (pinCache[color]) return pinCache[color];
    const c = document.createElement('canvas'); c.width = 36; c.height = 50; const g = c.getContext('2d');
    g.beginPath(); g.moveTo(18, 48); g.bezierCurveTo(2, 28, 4, 4, 18, 4); g.bezierCurveTo(32, 4, 34, 28, 18, 48); g.closePath();
    g.fillStyle = color; g.fill(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
    g.beginPath(); g.arc(18, 19, 6, 0, 6.3); g.fillStyle = '#fff'; g.fill();
    return (pinCache[color] = c.toDataURL());
  }
  let bbs = null, polys = null, vecItems = [];
  const instW = [];
  function buildInstruments() {
    bbs = new C.BillboardCollection({ scene: viewer.scene }); viewer.scene.primitives.add(bbs);
    polys = new C.PolylineCollection(); viewer.scene.primitives.add(polys);
    const segs = [];
    ctx.instruments.forEach(i => {
      const [x, y] = instXY.get(i.id), h = hgt(x, y);
      const wp = ll3(x, y, h + 4); instW.push([i, wp]);
      bbs.add({ position: wp, image: pin(SC[i.status]), scale: 0.8, verticalOrigin: C.VerticalOrigin.BOTTOM, disableDepthTestDistance: Infinity, scaleByDistance: new C.NearFarScalar(150, 1.2, 6000, 0.45), id: i });
      if ((i.type === 'IPI' || i.type === 'SAA') && i.profile) {
        const last = i.profile[i.profile.length - 1].points, step = 3, th = i.thresholds.action || 1;
        const ptAt = d => { const v = (last[Math.min(last.length - 1, Math.round(d / 0.5))] || { value: 0 }).value; return { v, p: ll3(x + v * 0.12, y, h - d) }; };
        for (let d = 0; d < i.depth; d += step) {
          const a = ptAt(d), b = ptAt(Math.min(i.depth, d + step)), rr = clamp(Math.abs((a.v + b.v) / 2) / th, 0, 1);
          const c = ramp([[0, h2c('#27ae60')], [0.5, h2c('#f2c94c')], [0.8, h2c('#f2994a')], [1, h2c('#eb5757')]], rr), color = new C.Color(c[0], c[1], c[2], 1);
          segs.push({ pl: polys.add({ positions: [a.p, b.p], width: 6, material: C.Material.fromType('Color', { color }) }), color });
        }
        segs.push({ pl: polys.add({ positions: [ll3(x, y, h), ll3(x, y, h - i.depth)], width: 1.5, material: C.Material.fromType('Color', { color: C.Color.WHITE.withAlpha(.5) }) }), color: C.Color.WHITE.withAlpha(.5) });
      }
    });
    addReg('points', (on, op) => { bbs.show = on; polys.show = on; for (let k = 0; k < bbs.length; k++) bbs.get(k).color = C.Color.WHITE.withAlpha(op); segs.forEach(s => { s.pl.material.uniforms.color = s.color.withAlpha(s.color.alpha * op); }); });
    // displacement vectors
    ctx.instruments.filter(i => i.xyz).forEach(i => {
      const [x, y] = instXY.get(i.id), c = C.Color.fromCssColorString(SC[i.status === 'ok' || i.status === 'offline' ? 'warn' : i.status]);
      const e = ent({ polyline: { positions: [ll3(x, y, 0), ll3(x, y, 1)], width: 10, material: new C.PolylineArrowMaterialProperty(c) } });
      vecItems.push({ e, i, x, y, c, g: 'polyline', arrow: true, a: 1 });
    });
    addReg('vectors', () => updateVectors());
  }
  function updateVectors() {
    const on = lstate.vectors.on, op = lstate.vectors.op;
    vecItems.forEach(v => {
      const d = v.i.xyz[Math.min(v.i.xyz.length - 1, [0, 2, 5][epoch])], mag = Math.hypot(d.dE, d.dN, d.dH);
      const s0 = ll3(v.x, v.y, hgt(v.x, v.y) + 3), m = C.Transforms.eastNorthUpToFixedFrame(s0);
      const s1 = C.Matrix4.multiplyByPoint(m, new C.Cartesian3(d.dE * vscale, d.dN * vscale, d.dH * vscale), new C.Cartesian3());
      v.e.polyline.positions = [s0, s1]; v.e.show = on && mag > 0.5; colorEnt(v, op);
    });
  }

  // ---------- external layers (示意)
  function buildExternal() {
    const ex = getExternalLayers(proj.id, proj.center), poly = ll => ll.map(([la, lo]) => { const [x, y] = toXY(la, lo); return [x, y]; });
    const hp = pts => pts.flatMap(([x, y]) => { const [la, lo] = toLL(x, y); return [lo, la, hgt(x, y) + 2]; });
    const mkPoly = (ll, col, a) => { const e = ent({ polygon: { hierarchy: C.Cartesian3.fromDegreesArrayHeights(hp(poly(ll))), perPositionHeight: true, material: col.withAlpha(a), outline: true, outlineColor: col } }); return { e, g: 'polygon', c: col, a }; };
    const F = [], Lq = [], S = [], Z = [], R = [];
    ex.faults.forEach(f => { const c = C.Color.fromCssColorString(LAYER_META.fault.color); const pts = []; const xy = poly(f.line); for (let i = 0; i < xy.length - 1; i++) for (let t = 0; t < 1; t += 0.1) pts.push([xy[i][0] + (xy[i + 1][0] - xy[i][0]) * t, xy[i][1] + (xy[i + 1][1] - xy[i][1]) * t]); pts.push(xy[xy.length - 1]);
      F.push({ e: ent({ polyline: { positions: C.Cartesian3.fromDegreesArrayHeights(hp(pts)), width: 5, material: new C.PolylineDashMaterialProperty({ color: c, dashLength: 18 }) } }), g: 'polyline', c, a: 1, dash: 1 }); });
    ex.liquefaction.forEach(p => Lq.push(mkPoly(p.polygon, C.Color.fromCssColorString(LAYER_META.liquefaction.levels[p.level]), .4)));
    ex.landslide.forEach(p => S.push(mkPoly(p.polygon, C.Color.fromCssColorString(LAYER_META.landslide.color), .4)));
    ex.zoning.forEach(p => Z.push(mkPoly(p.polygon, C.Color.fromCssColorString(LAYER_META.zoning.classes[p.cls]), .4)));
    // rain grid
    const hs = 6, gx = (maxx - minx) / hs, gy = (maxy - miny) / hs, top = 130;
    const sums = ctx.rain.map(r => ({ ll: toXY(r.lat, r.lng), v: r.series.slice(-24).reduce((a, p) => a + p.v, 0) }));
    for (let i = 0; i < hs; i++) for (let j = 0; j < hs; j++) {
      const x = minx + (i + .5) * gx, y = miny + (j + .5) * gy; let wv = 0, ws = 0;
      sums.forEach(s => { const w = 1 / (50 + Math.hypot(s.ll[0] - x, s.ll[1] - y)) ** 2; wv += w * s.v; ws += w; });
      const mm = ws ? wv / ws * (0.85 + 0.3 * hash2(i, j)) : 0, c = ramp([[0, h2c('#e3f2fd')], [1, h2c('#0d47a1')]], mm / 80), col = new C.Color(c[0], c[1], c[2], 1);
      const [la0, lo0] = toLL(minx + i * gx, miny + j * gy), [la1, lo1] = toLL(minx + (i + 1) * gx, miny + (j + 1) * gy);
      R.push({ e: ent({ rectangle: { coordinates: C.Rectangle.fromDegrees(lo0, la0, lo1, la1), height: top, material: col.withAlpha(.35), outline: true, outlineColor: col.withAlpha(.6) } }), g: 'rectangle', c: col, a: .35 });
      R.push({ e: ent({ position: ll3(x, y, top), label: { text: mm.toFixed(0) + ' mm', font: '12px sans-serif', fillColor: C.Color.fromCssColorString('#0d2f66'), outlineColor: C.Color.WHITE, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE, distanceDisplayCondition: new C.DistanceDisplayCondition(0, 3000) } }) });
    }
    regEnts('fault', F); regEnts('liq', Lq); regEnts('slide', S); regEnts('zoning', Z); regEnts('rain', R);
    F.forEach(f => { f.cond = null; });
    addReg('fault', (on, op) => F.forEach(f => { f.e.show = on; f.e.polyline.material = new C.PolylineDashMaterialProperty({ color: f.c.withAlpha(op), dashLength: 18 }); }));
  }

  // ---------- camera
  function homeDest() {
    const W = maxx - minx, back = Math.max(W, maxy - miny) * 0.5, hh = Math.max(W, maxy - miny) * 0.55 + (urban ? 20 : 90);
    return { destination: ll3(bcx, bcy - back, hh), orientation: { heading: 0, pitch: C.Math.toRadians(-45), roll: 0 } };
  }
  function home(fly) { stopFlight(); const d = homeDest(); if (fly) viewer.camera.flyTo({ ...d, duration: 1.4 }); else viewer.camera.setView(d); }
  function viewAt(rt, s, o = {}) {
    const back = o.back ?? 150, up = o.up ?? 75;
    const p = rt.at(s), q = rt.at(s + 90), q0 = rt.at(s - 90);
    let dx = q.x - q0.x, dy = q.y - q0.y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const cx = p.x - dx * back, cy = p.y - dy * back;
    return { destination: ll3(cx, cy, Math.max(hgt(cx, cy), hgt(p.x, p.y)) + up), orientation: { heading: Math.atan2(dx, dy), pitch: -0.36, roll: 0 } };
  }
  function goChainage(s, animate) {
    const v = viewAt(routes[curRoute], s); const sl = panes.route.querySelector('[data-chs]');
    if (sl) { sl.value = s; panes.route.querySelector('[data-chv]').textContent = fmtCh(s); }
    if (animate) { stopFlight(); viewer.camera.flyTo({ ...v, duration: 1.3 }); } else viewer.camera.setView(v);
  }
  function flyFacility(id) {
    const f = proj.facilities.find(o => o.id === id); if (!f) return; stopFlight();
    const [x, y] = toXY(f.lat, f.lng);
    viewer.camera.flyTo({ destination: ll3(x, y - 160, hgt(x, y) + 110), orientation: { heading: 0, pitch: -0.55, roll: 0 }, duration: 1.4 });
  }
  function flyInst(id) {
    const i = ctx.instruments.find(o => o.id === id); if (!i) return; stopFlight();
    const [x, y] = instXY.get(i.id);
    viewer.camera.flyTo({ destination: ll3(x, y - 110, hgt(x, y) + 80), orientation: { heading: 0, pitch: -0.55, roll: 0 }, duration: 1.3 });
  }
  function startFlight() {
    stopFlight(); const rt = routes[curRoute];
    flight = { s: 0, t: performance.now(), hd: null, rt }; root.querySelector('.r2-t3-fly').classList.add('on');
    const step = now => {
      if (!flight || dead) return;
      const dt = clamp((now - flight.t) / 1000, 0, 0.1); flight.t = now; flight.s += 70 * dt;
      if (flight.s >= flight.rt.len) { stopFlight(); return; }
      const v = viewAt(flight.rt, flight.s, { back: 130, up: 55 }), target = v.orientation.heading;
      if (flight.hd == null) flight.hd = target;
      let d = target - flight.hd; d = Math.atan2(Math.sin(d), Math.cos(d)); flight.hd += d * Math.min(1, dt * 2.5);
      viewer.camera.setView({ destination: v.destination, orientation: { heading: flight.hd, pitch: v.orientation.pitch, roll: 0 } });
      root.querySelector('[data-fly-ch]').textContent = '里程 ' + fmtCh(flight.s);
      const sl = panes.route.querySelector('[data-chs]'); if (sl) { sl.value = flight.s; panes.route.querySelector('[data-chv]').textContent = fmtCh(flight.s); }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }
  function stopFlight() { flight = null; cancelAnimationFrame(rafId); const f = root.querySelector('.r2-t3-fly'); if (f) f.classList.remove('on'); }

  // ---------- picking
  function pickSurface(pos) {
    const ray = viewer.camera.getPickRay(pos); if (!ray) return null;
    const cg = new C.Cartographic(), p = new C.Cartesian3();
    const f = t => { C.Cartesian3.multiplyByScalar(ray.direction, t, p); C.Cartesian3.add(ray.origin, p, p); C.Cartographic.fromCartesian(p, C.Ellipsoid.WGS84, cg); const la = C.Math.toDegrees(cg.latitude), lo = C.Math.toDegrees(cg.longitude), [x, y] = toXY(la, lo); return { d: cg.height - surf(x, y), x, y, la, lo }; };
    let t = 1, prev = 0, r = f(t);
    while (r.d > 0 && t < 40000) { prev = t; t += Math.max(1, t * 0.012); r = f(t); }
    if (r.d > 0) return null;
    let a = prev, b = t; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (f(m).d > 0) a = m; else b = m; }
    const q = f(b), h = surf(q.x, q.y); return { x: q.x, y: q.y, h, la: q.la, lo: q.lo };
  }
  function nearestInst(pos) {
    if (!lstate.points.on) return null;
    let best = null, bd = 26;
    for (const [i, wp] of instW) {
      const w = C.SceneTransforms.worldToWindowCoordinates(viewer.scene, wp); if (!w) continue;
      const d = Math.hypot(w.x - pos.x, w.y - 18 - pos.y); if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function pickInst(pos) { const i = nearestInst(pos); if (i) showPoint(i); }
  let hoverT = 0;
  function hover(pos) {
    const now = performance.now(); if (now - hoverT < 50) return; hoverT = now;
    const i = nearestInst(pos), cv = viewer.scene.canvas;
    if (i) {
      cv.style.cursor = 'pointer';
      tip.hidden = false; tip.textContent = `${i.id} ${i.typeName}｜${i.latest ?? '—'} ${i.unit}｜${SL[i.status]}`;
      const r = root.getBoundingClientRect(); tip.style.left = Math.min(pos.x + 14, r.width - 230) + 'px'; tip.style.top = (pos.y + 14) + 'px';
    } else { tip.hidden = true; cv.style.cursor = tool ? 'crosshair' : ''; }
  }
  function showPoint(inst) { selected = inst; selectTab('point'); renderPoint(inst); }
  function renderPoint(i) {
    disposeCharts(); profChart = null;
    panes.point.innerHTML = `<h4>${esc(i.typeName)}</h4><div style="font-size:16px;font-weight:700">${esc(i.id)} <span class="r2-t3-badge" data-st style="background:${SC[i.status]}">${SL[i.status]}</span></div>
      <div class="r2-t3-kv"><span>最新讀值</span><b data-val></b><span>分區</span><span>${esc(i.zone)}</span><span>門檻</span><span>${i.thresholds ? `預警 ${+i.thresholds.warn.toFixed(1)}／警戒 ${+i.thresholds.alert.toFixed(1)}／行動 ${+i.thresholds.action.toFixed(1)}` : '—'}</span></div>
      <div class="r2-t3-row"><button class="r2-btn pri" data-act="open" data-id="${esc(i.id)}">開啟點位頁</button><button class="r2-btn" data-act="flyto" data-id="${esc(i.id)}">飛到此點</button></div>
      <div class="r2-t3-chart" data-trend></div>`;
    updatePointValue(); drawTrend(i);
  }
  function updatePointValue() { const v = panes.point.querySelector('[data-val]'); if (v && selected) v.textContent = `${selected.latest ?? '—'} ${selected.unit}`; }
  function drawTrend(i) {
    const el = panes.point.querySelector('[data-trend]'); if (!el || !i.series.length) { if (el) el.outerHTML = '<div class="r2-t3-note">此點位無時序資料。</div>'; return; }
    const last = i.series[i.series.length - 1].t, data = i.series.filter(p => p.t >= last - 7 * 864e5).map(p => [p.t, p.v]);
    const th = i.thresholds && i.type !== 'RAIN' ? [['預警', i.thresholds.warn, SC.warn], ['警戒', i.thresholds.alert, SC.alert], ['行動', i.thresholds.action, SC.action]] : [];
    mkChart(el).setOption({ grid: { left: 44, right: 14, top: 22, bottom: 24 }, tooltip: { trigger: 'axis' }, title: { text: `近 7 天（${i.unit}）`, textStyle: { fontSize: 12, fontWeight: 500 }, left: 0, top: 0 },
      xAxis: { type: 'time' }, yAxis: { type: 'value', scale: true },
      series: [{ type: i.type === 'RAIN' ? 'bar' : 'line', showSymbol: false, data, itemStyle: { color: '#2f80ed' }, lineStyle: { width: 1.6 },
        markLine: th.length ? { silent: true, symbol: 'none', label: { formatter: '{b}', fontSize: 10 }, data: th.map(([n, v, c]) => ({ name: n, yAxis: v, lineStyle: { color: c } })) } : undefined }] });
  }

  // ---------- tools
  let profChart = null;
  function clearTemp() { tempEnts.forEach(e => viewer.entities.remove(e)); tempEnts = []; tpts = []; }
  function setTool(k) {
    tool = k; clearTemp(); stopFlight(); if (!k) viewer.scene.canvas.style.cursor = '';
    renderToolsPane();
  }
  function toolClick(pos) {
    const s = pickSurface(pos); if (!s) { setMsg('未點到地表，請點選點雲範圍內。'); return; }
    if (tpts.length >= 2) clearTemp();
    tpts.push(s);
    tempEnts.push(ent({ position: ll3(s.x, s.y, s.h + 1), point: { pixelSize: 10, color: C.Color.fromCssColorString('#ffeb3b'), outlineColor: C.Color.BLACK, outlineWidth: 2, disableDepthTestDistance: Infinity } }));
    if (tpts.length < 2) { setMsg('已選第 1 點，請點選第 2 點。'); return; }
    const [a, b] = tpts;
    tempEnts.push(ent({ polyline: { positions: [ll3(a.x, a.y, a.h + 1), ll3(b.x, b.y, b.h + 1)], width: 3, material: C.Color.fromCssColorString('#ffeb3b'), depthFailMaterial: C.Color.fromCssColorString('#ffeb3b') } }));
    const hd = Math.hypot(b.x - a.x, b.y - a.y), dh = b.h - a.h, res = panes.tools.querySelector('[data-toolres]');
    if (tool === 'dist') res.innerHTML = `<div class="r2-t3-kv"><span>水平距離</span><b>${hd.toFixed(1)} m</b><span>斜距</span><b>${Math.hypot(hd, dh).toFixed(1)} m</b></div>`;
    else if (tool === 'dz') res.innerHTML = `<div class="r2-t3-kv"><span>高差</span><b>${dh >= 0 ? '+' : ''}${dh.toFixed(2)} m</b><span>水平距離</span><b>${hd.toFixed(1)} m</b><span>坡度</span><b>${(Math.atan2(Math.abs(dh), hd) * 57.2958).toFixed(1)}°</b></div>`;
    else drawProfile(a, b);
    setMsg('完成。再點選可重新量測。');
  }
  const setMsg = m => { const n = panes.tools.querySelector('[data-toolmsg]'); if (n) n.textContent = m; };
  function drawProfile(a, b) {
    const el = panes.tools.querySelector('[data-profchart]'); el.hidden = false;
    const e2 = epoch === 0 ? 2 : epoch, n = 100, dist = Math.hypot(b.x - a.x, b.y - a.y), X = [], h0 = [], h1 = [], dc = [];
    for (let i = 0; i <= n; i++) { const t = i / n, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t; X.push((dist * t).toFixed(0)); h0.push(+surf(x, y, 0).toFixed(3)); h1.push(+surf(x, y, e2).toFixed(3)); dc.push(+dzmm(x, y, e2).toFixed(1)); }
    if (profChart) { charts.delete(profChart); profChart.dispose(); }
    profChart = mkChart(el);
    profChart.setOption({ legend: { top: 0, textStyle: { fontSize: 11 } }, tooltip: { trigger: 'axis' }, grid: { left: 46, right: 44, top: 48, bottom: 24 }, xAxis: { type: 'category', data: X, name: 'm', nameGap: 4 },
      yAxis: [{ type: 'value', scale: true, name: '高程 m' }, { type: 'value', name: 'mm', splitLine: { show: false } }],
      series: [{ name: '基準期', type: 'line', showSymbol: false, data: h0, lineStyle: { width: 1.5 } }, { name: ['', '第2期', '第3期'][e2], type: 'line', showSymbol: false, data: h1, lineStyle: { width: 1.5 } },
        { name: '變化量 mm', type: 'bar', yAxisIndex: 1, data: dc, itemStyle: { color: '#eb575788' } }] });
  }
  function shot() {
    viewer.render(); const a = document.createElement('a'); a.href = viewer.scene.canvas.toDataURL('image/png'); a.download = `twin3d-${proj.id}-${Date.now()}.png`; document.body.appendChild(a); a.click(); a.remove(); ctx.toast('已下載截圖');
  }
  function bmSave() {
    const inp = panes.tools.querySelector('[data-bmn]'), cam = viewer.camera, cg = cam.positionCartographic, list = ctx.store.get('twin3d:bm:' + proj.id) || [];
    list.push({ name: inp.value.trim() || `視角 ${list.length + 1}`, lon: C.Math.toDegrees(cg.longitude), lat: C.Math.toDegrees(cg.latitude), h: cg.height, hd: cam.heading, pt: cam.pitch, rl: cam.roll });
    ctx.store.set('twin3d:bm:' + proj.id, list); renderToolsPane();
  }
  function bmGo(i) { const b = (ctx.store.get('twin3d:bm:' + proj.id) || [])[i]; if (b) { stopFlight(); viewer.camera.flyTo({ destination: C.Cartesian3.fromDegrees(b.lon, b.lat, b.h), orientation: { heading: b.hd, pitch: b.pt, roll: b.rl }, duration: 1.2 }); } }
  function bmDel(i) { const l = ctx.store.get('twin3d:bm:' + proj.id) || []; l.splice(i, 1); ctx.store.set('twin3d:bm:' + proj.id, l); renderToolsPane(); }

  return {
    destroy() {
      if (dead) return; dead = true; stopFlight();
      try { unsub && unsub(); } catch (e) { /* */ }
      disposeCharts();
      try { handler && handler.destroy(); } catch (e) { /* */ }
      root.removeEventListener('click', onClick); root.removeEventListener('input', onInput); root.removeEventListener('change', onInput);
      const gl = glRef;
      try { viewer && !viewer.isDestroyed() && viewer.destroy(); } catch (e) { /* */ }
      try { const x = gl && gl.getExtension('WEBGL_lose_context'); x && x.loseContext(); } catch (e) { /* */ }
      viewer = null; P = []; root.remove();
    },
  };
}
