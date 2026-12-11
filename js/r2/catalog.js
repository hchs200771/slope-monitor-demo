// 資料資產庫 (Data asset catalog) — Round 2. All data deterministic & fake (示範資料).
import { getExternalLayers, LAYER_META } from './geo-layers.js';

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtSize = mb => mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB' : mb >= 1 ? mb.toFixed(1) + ' MB' : (mb * 1024).toFixed(0) + ' KB';
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const CRS = 'TWD97/TM2 + TWVD2001 正高';

export const TYPES = {
  xyz: { name: 'XYZ 變化量', color: '#2f80ed' },
  model: { name: '3D 模型', color: '#9b51e0' },
  pointcloud: { name: '3D 點雲', color: '#12a594' },
  ortho: { name: 'UAV 正射影像', color: '#e08a1e' },
  layer: { name: '外部介接圖資', color: '#6b7785' },
};
const TYPE_KEYS = Object.keys(TYPES);
const STEPS = ['上傳', '格式檢查', '座標轉換', '3D Tiles 切片', '完成'];
const UP_KEY = pid => 'catalog-uploads:' + pid;

function bboxOf(polys) {
  const pts = polys.flat();
  const lats = pts.map(p => p[0]), lngs = pts.map(p => p[1]);
  const n = Math.max(...lats), s = Math.min(...lats), e = Math.max(...lngs), w = Math.min(...lngs);
  return [[s, w], [s, e], [n, e], [n, w]];
}

// ---------- asset generation ----------
export function buildAssets(ctx) {
  const p = ctx.project, rand = mulberry32(hash('catalog-' + p.id));
  const zones = p.zones, zoneById = Object.fromEntries(zones.map(z => [z.id, z]));
  const allBox = bboxOf(zones.map(z => z.polygon));
  const out = [];
  const today = iso(Date.now());
  const epochs = ctx.surveyEpochs || [];
  const polyGeom = (zid) => ({ kind: 'poly', rings: [zid === 'all' ? allBox : (zoneById[zid]?.polygon ?? allBox)] });
  const zoneGeom = zid => zid === 'all' ? { kind: 'poly', rings: zones.map(z => z.polygon) } : polyGeom(zid);
  const pickZone = i => zones[i % zones.length].id;

  // XYZ — survey epochs
  epochs.forEach((e, i) => out.push({
    id: `xyz-${e.id}`, type: 'xyz', name: `${e.id} 期 XYZ 變化量（${e.method}）`, date: e.date, zone: 'all', format: 'DB / CSV',
    sizeMB: 0.02 + e.points.length * 0.004, crs: CRS, source: `${e.method} 人工測量`, uploader: '測量組',
    epoch: e.id, geom: zoneGeom('all'), link: `#/p/${p.id}/survey`, linkLabel: '前往測量資料庫',
    meta: [['量測點數', e.points.length + ' 點'], ['量測方式', e.method], ['精度', e.method === 'GNSS' ? '±3 mm（靜態）' : '±1 mm（全測站）']],
  }));
  // XYZ — automatic sensors
  ctx.instruments.filter(x => ['GNSS', 'SAA', 'IPI'].includes(x.type)).forEach(x => out.push({
    id: `xyz-${x.id}`, type: 'xyz', name: `${x.id} 自動化 XYZ 變化量（${x.typeName}）`, date: today, zone: x.zone, format: '時序資料（TimescaleDB）',
    sizeMB: 0.5 + (x.series.length || 1) * 0.0004, crs: CRS, source: '自動化感測器', uploader: '系統自動',
    geom: { kind: 'point', pt: [x.lat, x.lng] }, link: `#/p/${p.id}/points/${x.id}`, linkLabel: '前往測點頁',
    meta: [['儀器', `${x.id}（${x.typeName}）`], ['最新讀值', x.latest == null ? '—' : `${x.latest} ${x.unit}`], ['取樣', '每小時（示範）']],
  }));

  // models
  const base = hash(p.id);
  const day0 = Date.parse(epochs[0]?.date || today);
  const MODELS = {
    slope: [['邊坡實景三維模型', 'glTF / 3D Tiles', 'A'], ['無人機傾斜攝影模型', 'OBJ', 'B']],
    mrt: [['G 站 BIM 簡化模型', 'glTF', 'G'], ['H 站 BIM 簡化模型', 'glTF', 'H'], ['G-H 區間隧道簡化模型', 'OBJ', 'GH']],
    rail: [['K 站簡化模型', 'glTF', 'K2'], ['鐵路邊坡實景模型', 'OBJ', 'K1']],
  }[p.id] || [['場區簡化模型', 'glTF', zones[0].id]];
  MODELS.forEach(([name, fmt, zid], i) => out.push({
    id: `model-${i + 1}`, type: 'model', name, date: iso(day0 - (20 + i * 9) * 864e5), zone: zoneById[zid] ? zid : zones[i % zones.length].id, format: fmt,
    sizeMB: 60 + Math.round(rand() * 240), crs: CRS, source: fmt === 'OBJ' ? 'UAV 傾斜攝影重建' : 'BIM 簡化輸出（示意）', uploader: '3D 建模組',
    geom: polyGeom(zid), meta: [['面數', (Math.round((0.4 + rand() * 2.2) * 100) / 100) + ' M'], ['LOD', 'LOD' + (2 + (i % 2))], ['貼圖', '2048 × 2048 × ' + (4 + i)]],
  }));

  // point clouds + orthos per epoch
  epochs.forEach((e, i) => {
    const pts = Math.round((12 + rand() * 36) * 1e6), dens = Math.round(160 + rand() * 260);
    const las = i % 2 === 0, zid = pickZone(i);
    out.push({
      id: `pc-${e.id}`, type: 'pointcloud', name: `${e.id} 期 空載光達點雲`, date: e.date, zone: 'all', format: las ? 'LAS 1.4' : 'LAZ',
      sizeMB: Math.round(pts * (las ? 28 : 4.4) / 1048576), crs: CRS, source: 'UAV 光達（示意）', uploader: '空間資訊組', epoch: e.id,
      geom: zoneGeom('all'), meta: [['點數', pts.toLocaleString() + ' 點'], ['點密度', dens + ' pts/m²'], ['精度', '水平 ±' + (1.5 + rand() * 1.5).toFixed(1) + ' cm／高程 ±' + (2 + rand() * 2).toFixed(1) + ' cm'], ['分類', '地面／植被／結構物']],
    });
    if (i % 2 === 0 || i === epochs.length - 1) {
      const gsd = +(1.2 + rand() * 1.8).toFixed(1), area = Math.round(18 + rand() * 40);
      out.push({
        id: `ortho-${e.id}`, type: 'ortho', name: `${e.id} 期 UAV 正射影像`, date: e.date, zone: zoneById[zid] ? zid : zones[i % zones.length].id, format: 'GeoTIFF（COG）',
        sizeMB: Math.round(300 + rand() * 650), crs: CRS, source: 'UAV 空拍（示意）', uploader: '空間資訊組', epoch: e.id,
        geom: polyGeom(zid), meta: [['GSD', gsd + ' cm/px'], ['涵蓋面積', area + ' 公頃'], ['重疊率', '80% / 70%'], ['影像數', Math.round(220 + rand() * 480) + ' 張']],
      });
    }
  });

  // external layers
  const L = getExternalLayers(p.id, p.center);
  const ext = (id, name, src, geom, color, meta, kind) => out.push({
    id, type: 'layer', name, date: today, zone: 'all', format: 'GeoJSON / WMS（示意）', sizeMB: 0.3 + rand() * 4, crs: 'TWD97 / WGS84', source: src,
    uploader: '外部介接', geom, color, kind, meta,
  });
  if (L.faults.length) ext('layer-fault', LAYER_META.fault.name, LAYER_META.fault.source, { kind: 'line', lines: L.faults.map(f => f.line) }, LAYER_META.fault.color, [['圖徵數', L.faults.length], ['分類', L.faults.map(f => f.category).join('、')], ['更新週期', '每年（示意）']], 'fault');
  if (L.liquefaction.length) ext('layer-liq', LAYER_META.liquefaction.name, LAYER_META.liquefaction.source, { kind: 'poly', rings: L.liquefaction.map(z => z.polygon) }, '#fb8c00', [['圖徵數', L.liquefaction.length], ['潛勢等級', [...new Set(L.liquefaction.map(z => z.level))].join('、')]], 'liq');
  if (L.landslide.length) ext('layer-ls', LAYER_META.landslide.name, LAYER_META.landslide.source, { kind: 'poly', rings: L.landslide.map(z => z.polygon) }, LAYER_META.landslide.color, [['圖徵數', L.landslide.length], ['項目', L.landslide.map(z => z.name).join('、')]], 'ls');
  if (L.zoning.length) ext('layer-zone', LAYER_META.zoning.name, LAYER_META.zoning.source, { kind: 'poly', rings: L.zoning.map(z => z.polygon) }, '#ffd54f', [['圖徵數', L.zoning.length], ['分區', [...new Set(L.zoning.map(z => z.cls))].join('、')]], 'zone');
  const cwa = '中央氣象署（示意）', box = { kind: 'poly', rings: [allBox] };
  ext('layer-cwa-rain', '中央氣象署 雨量', cwa, box, '#2f80ed', [['更新頻率', '10 分鐘'], ['站數（示意）', 3 + (hash(p.id) % 4)]], 'rain');
  ext('layer-cwa-radar', '中央氣象署 雷達回波', cwa, box, '#12a594', [['更新頻率', '10 分鐘'], ['解析度', '1 km（示意）']], 'radar');
  ext('layer-cwa-typhoon', '中央氣象署 颱風路徑', cwa, box, '#eb5757', [['更新頻率', '3 小時'], ['狀態', '無警報（示意）']], 'typhoon');
  void base;
  return out;
}

// ---------- thumbnails ----------
export function drawThumb(cv, a) {
  const c = cv.getContext('2d'), W = cv.width, H = cv.height, r = mulberry32(hash(a.id));
  c.clearRect(0, 0, W, H);
  if (a.type === 'pointcloud') {
    c.fillStyle = '#0e1a2b'; c.fillRect(0, 0, W, H);
    const ph = r() * 6;
    for (let i = 0; i < 1400; i++) {
      const x = r() * W, u = x / W;
      const h = 0.45 + 0.25 * Math.sin(u * 5 + ph) + 0.12 * Math.sin(u * 13 + ph * 2);
      const yy = H * (1 - h) + r() * (H * h);
      const z = 1 - (yy / H);
      c.fillStyle = `hsl(${230 - z * 200},80%,${45 + z * 25}%)`;
      c.fillRect(x, yy, 1.8, 1.8);
    }
  } else if (a.type === 'ortho') {
    const cols = 14, rows = 9, tw = W / cols, th = H / rows;
    const pal = ['#6b8e4e', '#7da35d', '#8a7a55', '#a39673', '#587a46', '#9a9a8e', '#b5a98a'];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      c.fillStyle = pal[Math.floor(r() * pal.length)]; c.fillRect(x * tw, y * th, tw + 1, th + 1);
      for (let k = 0; k < 6; k++) { c.fillStyle = `rgba(0,0,0,${r() * 0.12})`; c.fillRect(x * tw + r() * tw, y * th + r() * th, 3, 3); }
    }
    c.strokeStyle = '#d8d4c8'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, H * (0.3 + r() * 0.4)); c.bezierCurveTo(W * 0.3, H * r(), W * 0.6, H * r(), W, H * (0.3 + r() * 0.4)); c.stroke();
  } else if (a.type === 'model') {
    c.fillStyle = '#eef1f7'; c.fillRect(0, 0, W, H);
    const boxes = [];
    for (let i = 0; i < 9; i++) boxes.push({ gx: i % 3, gy: Math.floor(i / 3), h: 14 + r() * 46 });
    boxes.sort((p, q) => (p.gx + p.gy) - (q.gx + q.gy));
    const s = 24, ox = W / 2, oy = H * 0.3;
    for (const b of boxes) {
      const x = ox + (b.gx - b.gy) * s * 1.1, y = oy + (b.gx + b.gy) * s * 0.6 + 20, w = s * 0.9, d = s * 0.5, h = b.h;
      c.fillStyle = '#b79cf0'; c.beginPath(); c.moveTo(x, y - h); c.lineTo(x + w, y - h + d); c.lineTo(x, y - h + 2 * d); c.lineTo(x - w, y - h + d); c.fill();
      c.fillStyle = '#8b63d6'; c.beginPath(); c.moveTo(x - w, y - h + d); c.lineTo(x, y - h + 2 * d); c.lineTo(x, y + 2 * d); c.lineTo(x - w, y + d); c.fill();
      c.fillStyle = '#6a41b4'; c.beginPath(); c.moveTo(x + w, y - h + d); c.lineTo(x, y - h + 2 * d); c.lineTo(x, y + 2 * d); c.lineTo(x + w, y + d); c.fill();
    }
  } else if (a.type === 'layer') {
    c.fillStyle = '#e8eef4'; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(0,0,0,.06)'; for (let x = 0; x < W; x += 24) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    for (let y = 0; y < H; y += 24) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    const col = a.color || '#6b7785';
    if (a.kind === 'fault') {
      c.strokeStyle = col; c.lineWidth = 4; c.setLineDash([10, 5]); c.beginPath(); c.moveTo(W * 0.1, H * 0.9); c.bezierCurveTo(W * 0.3, H * 0.5, W * 0.6, H * 0.6, W * 0.9, H * 0.1); c.stroke(); c.setLineDash([]);
    } else if (a.kind === 'rain' || a.kind === 'radar' || a.kind === 'typhoon') {
      const cx = W * (0.35 + r() * 0.3), cy = H * (0.4 + r() * 0.2);
      if (a.kind === 'typhoon') {
        c.strokeStyle = col; c.lineWidth = 3; c.beginPath(); c.moveTo(W * 0.9, H * 0.15); c.quadraticCurveTo(W * 0.55, H * 0.3, cx, cy); c.stroke();
        for (let k = 3; k > 0; k--) { c.fillStyle = `rgba(235,87,87,${0.18 * (4 - k)})`; c.beginPath(); c.arc(cx, cy, k * 14, 0, 7); c.fill(); }
      } else {
        for (let k = 0; k < 14; k++) {
          const px = cx + (r() - 0.5) * W * 0.7, py = cy + (r() - 0.5) * H * 0.7, rr = 8 + r() * 22;
          const lv = r();
          c.fillStyle = a.kind === 'radar' ? (lv > 0.7 ? 'rgba(235,87,87,.55)' : lv > 0.4 ? 'rgba(242,201,76,.55)' : 'rgba(39,174,96,.5)') : `rgba(47,128,237,${0.2 + lv * 0.4})`;
          c.beginPath(); c.arc(px, py, rr, 0, 7); c.fill();
        }
      }
    } else {
      for (let k = 0; k < 4; k++) {
        const cx = W * (0.15 + r() * 0.7), cy = H * (0.2 + r() * 0.6), n = 7, rad = 20 + r() * 26;
        c.beginPath();
        for (let i = 0; i < n; i++) { const an = i / n * 6.283, rr = rad * (0.6 + r() * 0.6); c.lineTo(cx + Math.cos(an) * rr * 1.3, cy + Math.sin(an) * rr); }
        c.closePath(); c.fillStyle = col + '99'; c.fill(); c.strokeStyle = col; c.lineWidth = 2; c.stroke();
      }
    }
  } else { // xyz
    c.fillStyle = '#f3f7fd'; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(47,128,237,.12)'; for (let x = 20; x < W; x += 28) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    const dir = r() * 6.28;
    for (let i = 0; i < 28; i++) {
      const x = 14 + (i % 7) * 33 + r() * 6, y = 18 + Math.floor(i / 7) * 34 + r() * 6, m = 5 + r() * 16;
      const ex = x + Math.cos(dir + r() * 0.5) * m, ey = y + Math.sin(dir + r() * 0.5) * m;
      c.fillStyle = '#2f80ed'; c.beginPath(); c.arc(x, y, 2.5, 0, 7); c.fill();
      c.strokeStyle = m > 15 ? '#eb5757' : '#2f80ed'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.stroke();
    }
  }
}

// ---------- mount ----------
export function mountCatalog(container, ctx) {
  const pid = ctx.project.id;
  const canUpload = ctx.role === 'admin' || ctx.role === 'engineer';
  const timers = new Set();
  let destroyed = false, chart = null, map = null;
  const st = { view: 'grid', types: new Set(TYPE_KEYS), from: '', to: '', zone: '', q: '', sel: null };
  const base = buildAssets(ctx);
  let uploads = [];
  try { uploads = (ctx.store.get(UP_KEY(pid)) || []).map(u => ({ ...u, status: 'done' })); } catch { uploads = []; }
  const jobs = new Map(); // assetId -> {step,pct}
  const all = () => [...uploads, ...base];
  const saveUploads = () => { try { ctx.store.set(UP_KEY(pid), uploads.filter(u => u.status === 'done')); } catch { /* ignore */ } };
  const zoneName = id => id === 'all' ? '全區' : (ctx.project.zones.find(z => z.id === id)?.name || id);
  const byId = id => all().find(a => a.id === id);

  container.innerHTML = `
  <div class="r2-cat">
    <div class="r2-cat-head">
      <div><h2 class="r2-h">資料資產庫 <span class="r2-badge-demo">示範資料</span></h2>
        <div class="r2-muted">${esc(ctx.project.name)}　集中管理 XYZ、模型、點雲、影像與外部圖資</div></div>
      <button class="r2-btn r2-btn-primary" data-act="upload" ${canUpload ? '' : 'disabled title="僅管理員／工程師可上傳"'}>＋ 上傳資料</button>
    </div>
    <div class="r2-card r2-cat-storage"></div>
    <div class="r2-card r2-cat-filters">
      <div class="r2-cat-chips"></div>
      <div class="r2-cat-fields">
        <label>日期起<input type="date" data-f="from"></label>
        <label>日期迄<input type="date" data-f="to"></label>
        <label>區域<select data-f="zone"><option value="">全部區域</option>${ctx.project.zones.map(z => `<option value="${esc(z.id)}">${esc(z.name)}</option>`).join('')}</select></label>
        <label class="r2-grow">搜尋<input type="search" data-f="q" placeholder="名稱、格式、來源…"></label>
        <div class="r2-seg" role="group" aria-label="檢視">
          <button data-view="grid" class="on">卡片</button><button data-view="list">列表</button>
        </div>
      </div>
    </div>
    <div class="r2-card r2-cat-tl"><div class="r2-card-t">拍攝時間軸 <span class="r2-muted r2-cat-count"></span></div><div class="r2-cat-chart"></div></div>
    <div class="r2-cat-main">
      <div class="r2-cat-content"></div>
      <aside class="r2-cat-detail" hidden></aside>
    </div>
  </div>`;
  const $ = s => container.querySelector(s);
  const root = $('.r2-cat');

  const filtered = () => {
    const q = st.q.trim().toLowerCase();
    return all().filter(a => st.types.has(a.type)
      && (!st.from || a.date >= st.from) && (!st.to || a.date <= st.to)
      && (!st.zone || a.zone === st.zone || a.zone === 'all')
      && (!q || (a.name + a.format + a.source + a.id).toLowerCase().includes(q)))
      .sort((x, y) => y.date.localeCompare(x.date) || x.id.localeCompare(y.id));
  };

  function renderChips() {
    const counts = {}; all().forEach(a => { counts[a.type] = (counts[a.type] || 0) + 1; });
    $('.r2-cat-chips').innerHTML = TYPE_KEYS.map(k => `<button class="r2-chip ${st.types.has(k) ? 'on' : ''}" data-type="${k}" style="--c:${TYPES[k].color}"><i></i>${TYPES[k].name} <b>${counts[k] || 0}</b></button>`).join('');
  }
  function renderStorage() {
    const sum = {}; let tot = 0;
    all().forEach(a => { sum[a.type] = (sum[a.type] || 0) + a.sizeMB; tot += a.sizeMB; });
    const quota = 50 * 1024;
    $('.r2-cat-storage').innerHTML = `
      <div class="r2-st-top"><div><b>儲存空間用量</b> <span class="r2-muted">總計 ${(tot / 1024).toFixed(2)} GB ／ 配額 50 GB（示範）</span></div><div class="r2-muted">${(tot / quota * 100).toFixed(1)}%</div></div>
      <div class="r2-st-bar">${TYPE_KEYS.filter(k => sum[k]).map(k => `<span style="width:${Math.max(sum[k] / quota * 100, 0.4)}%;background:${TYPES[k].color}" title="${TYPES[k].name} ${fmtSize(sum[k])}"></span>`).join('')}</div>
      <div class="r2-st-leg">${TYPE_KEYS.filter(k => sum[k]).map(k => `<span><i style="background:${TYPES[k].color}"></i>${TYPES[k].name} ${fmtSize(sum[k])}</span>`).join('')}</div>`;
  }
  const statusBadge = a => a.status === 'processing' ? `<span class="r2-tag r2-tag-proc" data-prog="${esc(a.id)}">處理中</span>` : '';
  function renderContent() {
    const list = filtered();
    $('.r2-cat-count').textContent = `（${list.length} / ${all().length} 筆）`;
    const el = $('.r2-cat-content');
    if (!list.length) { el.innerHTML = '<div class="r2-empty">沒有符合條件的資料</div>'; return; }
    if (st.view === 'grid') {
      el.innerHTML = `<div class="r2-cat-grid">${list.map(a => `
        <div class="r2-cat-item ${a.id === st.sel ? 'sel' : ''}" data-id="${esc(a.id)}" tabindex="0">
          <div class="r2-thumb-wrap"><canvas width="240" height="150" data-thumb="${esc(a.id)}"></canvas><span class="r2-tag" style="background:${TYPES[a.type].color}">${TYPES[a.type].name}</span>${statusBadge(a)}</div>
          <div class="r2-cat-body"><div class="r2-cat-name" title="${esc(a.name)}">${esc(a.name)}</div>
          <div class="r2-muted r2-cat-sub">${esc(a.date)} · ${fmtSize(a.sizeMB)} · ${esc(a.format)}</div></div>
        </div>`).join('')}</div>`;
    } else {
      el.innerHTML = `<div class="r2-tablewrap"><table class="r2-table"><thead><tr><th></th><th>名稱</th><th>類型</th><th>拍攝日期</th><th>區域</th><th>格式</th><th>大小</th><th>來源</th></tr></thead><tbody>${list.map(a => `
        <tr data-id="${esc(a.id)}" class="${a.id === st.sel ? 'sel' : ''}"><td><canvas width="96" height="60" data-thumb="${esc(a.id)}"></canvas></td>
        <td>${esc(a.name)} ${statusBadge(a)}</td><td><span class="r2-dot" style="background:${TYPES[a.type].color}"></span>${TYPES[a.type].name}</td><td>${esc(a.date)}</td><td>${esc(zoneName(a.zone))}</td><td>${esc(a.format)}</td><td>${fmtSize(a.sizeMB)}</td><td>${esc(a.source)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    el.querySelectorAll('canvas[data-thumb]').forEach(cv => { const a = byId(cv.dataset.thumb); if (a) drawThumb(cv, a); });
    updateAllProgress();
  }
  function cssVar(n, fb) { return getComputedStyle(root).getPropertyValue(n).trim() || fb; }
  function renderChart() {
    if (!ctx.echarts) return;
    const el = $('.r2-cat-chart');
    if (!chart) chart = ctx.echarts.init(el);
    const list = filtered(), muted = cssVar('--muted', '#6b7785'), border = cssVar('--border', '#e3e8ef');
    const types = TYPE_KEYS;
    chart.setOption({
      animation: false, grid: { left: 92, right: 24, top: 12, bottom: 52 },
      tooltip: { formatter: p => `${esc(p.data.name)}<br>${TYPES[p.data.type].name} · ${p.data.date}` },
      xAxis: { type: 'time', axisLabel: { color: muted }, splitLine: { show: true, lineStyle: { color: border } }, axisLine: { lineStyle: { color: border } } },
      yAxis: { type: 'category', data: types.map(k => TYPES[k].name), inverse: true, axisLabel: { color: muted }, axisLine: { lineStyle: { color: border } }, splitLine: { show: true, lineStyle: { color: border } } },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16, bottom: 6, textStyle: { color: muted } }],
      series: [{
        type: 'scatter', symbolSize: d => 10 + Math.min(14, Math.log10(1 + d[2]) * 4),
        data: list.map(a => ({ value: [Date.parse(a.date), types.indexOf(a.type), a.sizeMB], id: a.id, name: a.name, type: a.type, date: a.date, itemStyle: { color: TYPES[a.type].color, opacity: a.id === st.sel ? 1 : 0.75, borderColor: a.id === st.sel ? cssVar('--text', '#1f2d3d') : 'transparent', borderWidth: 2 } })),
      }],
    }, true);
  }
  function refresh() { renderChips(); renderStorage(); renderContent(); renderChart(); }

  // ----- detail -----
  function closeDetail() {
    st.sel = null; if (map) { map.remove(); map = null; }
    const d = $('.r2-cat-detail'); d.hidden = true; d.innerHTML = ''; root.classList.remove('has-detail');
    renderContent(); renderChart();
  }
  function openDetail(id) {
    const a = byId(id); if (!a) return;
    st.sel = id;
    const own = a.uploaded && canUpload;
    const d = $('.r2-cat-detail'); d.hidden = false; root.classList.add('has-detail');
    const rows = [['類型', TYPES[a.type].name], ['拍攝日期', a.date], ['區域', zoneName(a.zone)], ['格式', a.format], ['大小', fmtSize(a.sizeMB)], ['座標系統', a.crs], ['資料來源', a.source], ['上傳者', a.uploader], ...(a.epoch ? [['測量期別', a.epoch]] : []), ...(a.meta || [])];
    const is3d = a.type !== 'xyz';
    d.innerHTML = `
      <div class="r2-dt-head"><b title="${esc(a.name)}">${esc(a.name)}</b><button class="r2-x" data-act="close" aria-label="關閉">✕</button></div>
      <canvas width="240" height="150" class="r2-dt-thumb"></canvas>
      ${a.status === 'processing' ? `<div class="r2-tag r2-tag-proc" data-prog="${esc(a.id)}">處理中</div>` : ''}
      <dl class="r2-dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      <div class="r2-dt-map"></div>
      <div class="r2-dt-act">
        ${is3d ? `<button class="r2-btn r2-btn-primary" data-act="view3d" ${a.status === 'processing' ? 'disabled title="處理完成後可檢視"' : ''}>在 3D 中檢視</button>` : `<button class="r2-btn r2-btn-primary" data-act="link">${esc(a.linkLabel || '前往測量資料庫')}</button>`}
        <button class="r2-btn" disabled title="示範版不提供下載">下載</button>
        ${a.uploaded ? `<button class="r2-btn r2-btn-danger" data-act="del" ${own ? '' : 'disabled title="僅管理員／工程師可刪除"'}>刪除</button>` : ''}
      </div>`;
    drawThumb(d.querySelector('.r2-dt-thumb'), a);
    renderContent(); renderChart();
    if (map) { map.remove(); map = null; }
    if (ctx.L) {
      const L = ctx.L, col = a.color || TYPES[a.type].color;
      map = L.map(d.querySelector('.r2-dt-map'), { zoomControl: false, attributionControl: false, dragging: true, scrollWheelZoom: false });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, opacity: 0.8 }).addTo(map);
      const g = a.geom; let layer;
      if (g.kind === 'point') layer = L.circleMarker(g.pt, { radius: 8, color: col, fillOpacity: 0.7 });
      else if (g.kind === 'line') layer = L.featureGroup(g.lines.map(l => L.polyline(l, { color: col, weight: 4, dashArray: '8 5' })));
      else layer = L.featureGroup(g.rings.map(rg => L.polygon(rg, { color: col, weight: 2, fillOpacity: 0.25 })));
      layer.addTo(map);
      const b = layer.getBounds ? layer.getBounds() : L.latLngBounds([g.pt, g.pt]);
      if (g.kind === 'point') map.setView(g.pt, 16); else map.fitBounds(b.pad(0.3));
      setTimeout(() => { if (map) map.invalidateSize(); }, 80);
    }
    if (window.innerWidth < 900) d.scrollIntoView({ block: 'nearest' });
  }

  // ----- upload -----
  function guessType(ext) {
    ext = ext.toLowerCase();
    if (['las', 'laz', 'e57', 'ply'].includes(ext)) return 'pointcloud';
    if (['obj', 'gltf', 'glb', 'ifc', 'fbx'].includes(ext)) return 'model';
    if (['tif', 'tiff', 'jpg', 'jpeg', 'png'].includes(ext)) return 'ortho';
    if (['csv', 'xlsx', 'xls'].includes(ext)) return 'xyz';
    return 'layer';
  }
  function openUpload() {
    if (!canUpload || $('.r2-modal')) return;
    let file = null;
    const m = document.createElement('div'); m.className = 'r2-modal';
    m.innerHTML = `<div class="r2-dialog" role="dialog" aria-label="上傳資料">
      <div class="r2-dt-head"><b>上傳資料（模擬）</b><button class="r2-x" data-up="close" aria-label="關閉">✕</button></div>
      <div class="r2-up-form">
        <div class="r2-drop" tabindex="0"><div>將檔案拖曳到此處，或 <u>點擊選擇檔案</u></div><div class="r2-muted r2-drop-info">支援 LAS/LAZ、OBJ/glTF、GeoTIFF、CSV、GeoJSON…（示範版不會真的上傳）</div><input type="file" hidden></div>
        <div class="r2-up-grid">
          <label>資料類型<select data-u="type">${TYPE_KEYS.map(k => `<option value="${k}">${TYPES[k].name}</option>`).join('')}</select></label>
          <label>測量期別<select data-u="epoch"><option value="">不指定</option>${(ctx.surveyEpochs || []).map(e => `<option value="${esc(e.id)}">${esc(e.id)}（${esc(e.date)}）</option>`).join('')}</select></label>
          <label>拍攝日期<input type="date" data-u="date" value="${iso(Date.now())}"></label>
          <label>區域<select data-u="zone"><option value="all">全區</option>${ctx.project.zones.map(z => `<option value="${esc(z.id)}">${esc(z.name)}</option>`).join('')}</select></label>
        </div>
        <div class="r2-up-act"><button class="r2-btn" data-up="close">取消</button><button class="r2-btn r2-btn-primary" data-up="go" disabled>開始上傳</button></div>
      </div>
      <div class="r2-up-pipe" hidden></div></div>`;
    root.appendChild(m);
    const drop = m.querySelector('.r2-drop'), inp = m.querySelector('input[type=file]'), go = m.querySelector('[data-up=go]');
    const setFile = f => {
      if (!f) return; file = f;
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      m.querySelector('.r2-drop-info').innerHTML = `<b>${esc(f.name)}</b>　${fmtSize(f.size / 1048576)}　副檔名 .${esc(ext)}`;
      m.querySelector('[data-u=type]').value = guessType(ext); go.disabled = false;
    };
    drop.addEventListener('click', () => inp.click());
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
    inp.addEventListener('change', () => setFile(inp.files[0]));
    ['dragover', 'dragenter'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => setFile(e.dataTransfer.files[0]));
    m.addEventListener('click', e => {
      const t = e.target.closest('[data-up]'); if (e.target === m || (t && t.dataset.up === 'close')) { m.remove(); return; }
      if (t && t.dataset.up === 'go' && file) startUpload(m, file);
    });
  }
  function startUpload(m, f) {
    const g = n => m.querySelector(`[data-u=${n}]`).value;
    const type = g('type'), ext = (f.name.split('.').pop() || '').toLowerCase(), mb = Math.max(f.size / 1048576, 0.01);
    const zoneId = g('zone'), zones = ctx.project.zones;
    const geom = zoneId === 'all' ? { kind: 'poly', rings: zones.map(z => z.polygon) } : { kind: 'poly', rings: [zones.find(z => z.id === zoneId).polygon] };
    const a = {
      id: `up-${Date.now().toString(36)}-${uploads.length}`, type, name: f.name, date: g('date') || iso(Date.now()), zone: zoneId, format: ext.toUpperCase() || '未知',
      sizeMB: mb, crs: CRS, source: '使用者上傳', uploader: ctx.role === 'admin' ? '管理員' : '工程師', epoch: g('epoch') || undefined, geom, uploaded: true, status: 'processing',
      meta: type === 'pointcloud' ? [['點數（估計）', Math.round(mb * 1048576 / (ext === 'las' ? 28 : 4.4)).toLocaleString() + ' 點']] : [['處理流程', '3D Tiles 切片（模擬）']],
    };
    uploads.unshift(a);
    jobs.set(a.id, { step: 0, pct: 0 });
    const pipe = m.querySelector('.r2-up-pipe'); m.querySelector('.r2-up-form').hidden = true; pipe.hidden = false;
    pipe.innerHTML = `<div class="r2-muted" style="margin-bottom:8px">${esc(f.name)}</div>${STEPS.map((s, i) => `<div class="r2-step" data-s="${i}"><span class="r2-step-n">${i + 1}</span><span class="r2-step-t">${s}</span><div class="r2-pbar"><i></i></div><span class="r2-step-p"></span></div>`).join('')}<div class="r2-up-act"><button class="r2-btn r2-btn-primary" data-up="close">關閉</button></div>`;
    refresh();
    const r = mulberry32(hash(a.id)), iv = setInterval(() => {
      const j = jobs.get(a.id); if (!j) return;
      j.pct += 6 + r() * 10;
      if (j.pct >= 100) { j.pct = 0; j.step++; }
      if (j.step >= 4) {
        clearInterval(iv); timers.delete(iv); jobs.delete(a.id); a.status = 'done'; saveUploads();
        ctx.toast(`「${a.name}」處理完成`); refresh(); paintPipe(m, a.id, { step: 4, pct: 0 }); if (st.sel === a.id) openDetail(a.id); return;
      }
      paintPipe(m, a.id, j); updateAllProgress();
    }, 120);
    timers.add(iv);
    paintPipe(m, a.id, jobs.get(a.id));
  }
  function paintPipe(m, id, j) {
    if (!m.isConnected) return;
    m.querySelectorAll('.r2-step').forEach(el => {
      const i = +el.dataset.s, done = i < j.step || j.step === 4, cur = i === j.step && j.step < 4;
      el.className = 'r2-step' + (done ? ' done' : cur ? ' cur' : '');
      el.querySelector('.r2-pbar i').style.width = (done ? 100 : cur ? j.pct : 0) + '%';
      el.querySelector('.r2-step-p').textContent = done ? '✓' : cur ? Math.round(j.pct) + '%' : '';
    });
    if (j.step === 4) m.querySelector('.r2-step[data-s="4"]').className = 'r2-step done';
  }
  function updateAllProgress() {
    jobs.forEach((j, id) => root.querySelectorAll(`[data-prog="${id}"]`).forEach(el => { el.textContent = `處理中 · ${STEPS[Math.min(j.step, 3)]} ${Math.round(j.pct)}%`; }));
  }

  // ----- events -----
  const onClick = e => {
    const t = e.target;
    const chip = t.closest('[data-type]');
    if (chip && root.contains(chip)) {
      const k = chip.dataset.type;
      if (st.types.size === TYPE_KEYS.length) { st.types = new Set([k]); } else if (st.types.has(k)) { st.types.delete(k); if (!st.types.size) st.types = new Set(TYPE_KEYS); } else st.types.add(k);
      refresh(); return;
    }
    const v = t.closest('[data-view]'); if (v) { st.view = v.dataset.view; root.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b === v)); renderContent(); return; }
    const act = t.closest('[data-act]');
    if (act) {
      const a = st.sel && byId(st.sel);
      if (act.dataset.act === 'upload') openUpload();
      else if (act.dataset.act === 'close') closeDetail();
      else if (act.dataset.act === 'view3d' && a) ctx.navigate(`#/p/${pid}/twin?layer=${encodeURIComponent(a.id)}`);
      else if (act.dataset.act === 'link' && a) ctx.navigate(a.link || `#/p/${pid}/survey`);
      else if (act.dataset.act === 'del' && a && a.uploaded && canUpload) {
        if (!window.confirm(`確定刪除「${a.name}」？`)) return;
        uploads = uploads.filter(u => u.id !== a.id); jobs.delete(a.id); saveUploads(); closeDetail(); refresh(); ctx.toast('已刪除');
      }
      return;
    }
    const item = t.closest('[data-id]'); if (item && root.contains(item) && !t.closest('.r2-modal')) openDetail(item.dataset.id);
  };
  const onKey = e => { if (e.key === 'Enter') { const it = e.target.closest?.('.r2-cat-item'); if (it) openDetail(it.dataset.id); } };
  const onInput = e => {
    const f = e.target.dataset?.f; if (!f) return;
    st[f] = e.target.value; renderContent(); renderChart();
  };
  root.addEventListener('click', onClick); root.addEventListener('keydown', onKey);
  root.addEventListener('input', onInput); root.addEventListener('change', onInput);
  const onResize = () => { chart && chart.resize(); map && map.invalidateSize(); };
  window.addEventListener('resize', onResize);
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  ro && ro.observe($('.r2-cat-chart'));
  if (chart === null && ctx.echarts) chart = null;
  refresh();
  // chart.on click (after init in refresh)
  if (chart) chart.on('click', p => { if (p.data && p.data.id) openDetail(p.data.id); });

  return {
    destroy() {
      if (destroyed) return; destroyed = true;
      timers.forEach(clearInterval); timers.clear(); jobs.clear();
      window.removeEventListener('resize', onResize); ro && ro.disconnect();
      if (chart) { chart.dispose(); chart = null; }
      if (map) { map.remove(); map = null; }
      container.innerHTML = '';
    },
  };
}
