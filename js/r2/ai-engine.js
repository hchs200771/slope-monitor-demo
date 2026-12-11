// 規則式推論引擎 (示範版)：純計算、無 DOM。正式版以 LLM + 工具呼叫取代意圖比對，分析工具函式可重用。
import { getExternalLayers, distM, distToLineM, pointInPolygon } from './geo-layers.js';

const H = 3600e3, D = 24 * H;
const DISP = new Set(['TM', 'SAA', 'IPI', 'GNSS', 'EXT', 'SP', 'RS', 'PR', 'CM']);
const LV = { ok: '正常', warn: '預警', alert: '警戒', action: '行動', offline: '離線' };
const LV_RANK = { ok: 0, warn: 1, alert: 2, action: 3, offline: 0 };
const LV_COLOR = { warn: '#f2c94c', alert: '#f2994a', action: '#eb5757' };
const DISCLAIMER = '以上為示範版規則式推論結果，僅供參考，不可取代專業工程判斷。';

const fx = (v, d = 2) => (v == null || !isFinite(v)) ? '—' : (Math.abs(v) >= 1000 ? Math.round(v).toString() : (+v.toFixed(d)).toString());
const p2 = n => String(n).padStart(2, '0');
const fmtT = t => { const d = new Date(t); return `${p2(d.getMonth() + 1)}/${p2(d.getDate())} ${p2(d.getHours())}:00`; };
const fmtD = t => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const sign = v => (v < 0 ? -1 : 1);

/* ---------- data helpers ---------- */
function valueAt(series, t) {
  if (!series.length) return null;
  if (t < series[0].t) return series[0].v;
  let lo = 0, hi = series.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (series[m].t <= t) lo = m; else hi = m - 1; }
  return series[lo].v;
}
const lastT = i => i.series[i.series.length - 1].t;
const sensors = ctx => ctx.instruments.filter(i => i.type !== 'RAIN' && i.type !== 'CCTV' && i.series.length);
const dispSensors = ctx => ctx.instruments.filter(i => DISP.has(i.type) && i.series.length);
const nowT = ctx => Math.floor(Math.max(...ctx.instruments.filter(i => i.series.length).map(lastT)) / H) * H;
const instById = (ctx, id) => ctx.instruments.find(i => i.id === id);
const pid = ctx => ctx.project.id;
const ptLink = (ctx, id) => `#/p/${pid(ctx)}/points/${id}`;
const zoneName = (ctx, id) => (ctx.project.zones.find(z => z.id === id) || { name: id }).name;
const levelOf = (v, th) => { const a = Math.abs(v); return a >= th.action ? 'action' : a >= th.alert ? 'alert' : a >= th.warn ? 'warn' : 'ok'; };
const zoneCentroid = z => [z.polygon.reduce((s, p) => s + p[0], 0) / z.polygon.length, z.polygon.reduce((s, p) => s + p[1], 0) / z.polygon.length];

function linreg(xs, ys) {
  const n = xs.length; let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); syy += (ys[i] - my) ** 2; }
  const b = sxx ? sxy / sxx : 0, a = my - b * mx;
  let sse = 0; for (let i = 0; i < n; i++) sse += (ys[i] - a - b * xs[i]) ** 2;
  return { n, a, b, mx, my, sxx, sigma: Math.sqrt(sse / Math.max(1, n - 2)), r2: syy ? 1 - sse / syy : 0 };
}
function pearson(xs, ys) {
  const n = xs.length; if (n < 5) return 0;
  let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/* ---------- per-instrument kinematics ---------- */
const _memo = new WeakMap();
function kin(inst) {
  const len = inst.series.length, c = _memo.get(inst);
  if (c && c.len === len) return c.v;
  const tEnd = lastT(inst), yNow = inst.series[len - 1].v;
  const y = x => valueAt(inst.series, tEnd + x * D);
  const xs = [], ys = [];
  for (let k = 168; k >= 0; k--) { xs.push(-k / 24); ys.push(y(-k / 24)); }
  const lin = linreg(xs, ys);
  const l48 = linreg(xs.slice(-49), ys.slice(-49)), lPrev = linreg(xs.slice(0, 121), ys.slice(0, 121));
  const s = sign(lin.b || l48.b);
  const vx = [], vv = [];
  for (let tc = -6.5; tc <= -0.5 + 1e-9; tc += 0.25) { vx.push(tc); vv.push(s * (y(tc + 0.5) - y(tc - 0.5))); }
  const l3 = [], l3x = [];
  vx.forEach((x, i) => { if (x >= -3.5) { l3x.push(x); l3.push(vv[i]); } });
  const accSlope = l3.length > 3 ? linreg(l3x, l3).b : 0;
  const v48 = s * l48.b, vPrev = s * lPrev.b;
  const v = { tEnd, yNow, s, lin, b7: lin.b, v48, vPrev, accel: vPrev > 1e-9 ? v48 / vPrev : (v48 > 0 ? 2 : 1), accSlope, vx, vv };
  _memo.set(inst, { len, v });
  return v;
}

function fukuzono(inst) {
  const k = kin(inst);
  if (k.accel <= 1.15) return { valid: false, reason: `近 48 h 速率為前 5 日的 ${fx(k.accel)} 倍，未呈加速趨勢，不適用倒數速率法` };
  const fits = [];
  for (const start of [-6.5, -4.5, -3]) {
    const xs = [], ys = [];
    k.vx.forEach((x, i) => { if (x >= start && k.vv[i] > 0) { xs.push(x); ys.push(1 / k.vv[i]); } });
    if (xs.length < 5) continue;
    const f = linreg(xs, ys);
    if (f.b < 0) { const tf = -f.a / f.b; if (tf > 0 && tf < 365 && f.r2 >= 0.3) fits.push({ tf, r2: f.r2 }); }
  }
  if (!fits.length) return { valid: false, reason: '倒數速率 (1/v) 與時間未呈顯著遞減線性關係 (R²<0.3)，無法外推失效時間，加速可能來自降雨的短期擾動' };
  const tfs = fits.map(f => f.tf), tf = fits[0].tf;
  let lo = Math.min(...tfs), hi = Math.max(...tfs);
  if (hi - lo < 0.2 * tf) { lo = tf * 0.8; hi = tf * 1.25; }
  return { valid: true, tf, lo, hi, r2: fits[0].r2, n: fits.length };
}

function makeForecast(inst, rainRecent) {
  const k = kin(inst), s = k.s;
  const useVel = ((k.accel > 1.15 && fukuzono(inst).valid && !rainRecent) || k.accel < 0.85) && k.vPrev > 1e-9;
  const v0 = Math.max(k.v48, 0), acc = Math.max(-v0 / 7, Math.min(v0 / 7, k.accSlope));
  const linF = h => k.yNow + k.b7 * h;
  const velF = h => {
    let hh = h; if (acc < 0) hh = Math.min(h, -v0 / acc);
    return k.yNow + s * (v0 * hh + 0.5 * acc * hh * hh);
  };
  const mid = useVel ? velF : linF;
  const nEff = Math.max(8, k.lin.n / 12), sxxEff = k.lin.sxx / 12;
  const w = h => 1.96 * k.lin.sigma * Math.sqrt(1 + 1 / nEff + (h - k.lin.mx) ** 2 / sxxEff) + 0.5 * Math.abs(velF(h) - linF(h));
  // 位移為單向累積現象：區間下緣（朝零方向）不低於目前值
  const bounds = h => { const m = mid(h), ww = w(h); let a = m - ww, b = m + ww; if (s > 0) a = Math.max(a, Math.min(k.yNow, m)); else b = Math.min(b, Math.max(k.yNow, m)); return [a, b]; };
  return { model: useVel ? 'velocity' : 'linear', mid, w, bounds, linF, velF, k, acc, v0 };
}

function crossings(inst, fc) {
  const k = fc.k, s = k.s, th = inst.thresholds, out = [];
  for (const lv of ['warn', 'alert', 'action']) {
    const thr = th[lv];
    if (s * k.yNow >= thr) { out.push({ lv, thr, already: true }); continue; }
    let h1 = null, h0 = null, h2 = null;
    for (let h = 0; h <= 120; h += 0.25) {
      const m = s * fc.mid(h), [a, b] = fc.bounds(h), far = s * (s > 0 ? b : a), near = s * (s > 0 ? a : b);
      if (h1 == null && m >= thr) h1 = h;
      if (h0 == null && far >= thr) h0 = h;
      if (h2 == null && near >= thr) h2 = h;
    }
    out.push({ lv, thr, mid: h1, early: h0, late: h2 });
  }
  return out;
}

/* ---------- time / entity extraction ---------- */
function parse(q, ctx) {
  const qn = q.replace(/\s+/g, '');
  const ents = { qn, q };
  const types = [...new Set(ctx.instruments.map(i => i.type))];
  const idRe = new RegExp(`(${types.join('|')})[-_]?0*(\\d{1,2})(?![\\d])`, 'ig');
  const ids = []; let m;
  while ((m = idRe.exec(qn))) { const id = `${m[1].toUpperCase()}-${p2(+m[2])}`; if (instById(ctx, id) && !ids.includes(id)) ids.push(id); }
  ents.ids = ids;
  ents.zones = ctx.project.zones.filter(z => qn.toLowerCase().includes(z.name.replace(/\s+/g, '').toLowerCase())).map(z => z.id);
  ents.facilities = ctx.project.facilities.filter(f => qn.includes(f.name.replace(/\s+/g, ''))).map(f => f.id);
  const tn = [];
  const typeNames = {}; ctx.instruments.forEach(i => { typeNames[i.type] = i.typeName; });
  Object.entries(typeNames).forEach(([t, n]) => { if (qn.includes(n.replace(/\s+/g, '')) || (new RegExp(`(^|[^A-Za-z])${t}(?![A-Za-z0-9-])`, 'i').test(qn) && !ids.some(i => i.startsWith(t)))) tn.push(t); });
  ents.types = tn;
  const d = new Date(nowT(ctx));
  let days = null, label = null;
  if ((m = qn.match(/(?:過去|近|最近|前)(\d+)(?:天|日)/))) { days = +m[1]; label = `過去 ${days} 天`; }
  else if (/本週|這週|這一週|本周|這周/.test(qn)) { days = (d.getDay() + 6) % 7 + 1; label = '本週'; }
  else if (/本月|這個月/.test(qn)) { days = d.getDate(); label = '本月'; }
  else if (/(一|1)(週|周)/.test(qn)) { days = 7; label = '過去 7 天'; }
  else if (/昨天|今天/.test(qn)) { days = 1; label = '過去 1 天'; }
  ents.days = days; ents.daysLabel = label;
  ents.future = null;
  if ((m = qn.match(/未來(\d+)(?:天|日)/)) || (m = qn.match(/(\d+)(?:天|日)後/))) ents.future = +m[1];
  else if (/未來(一|1)(週|周)/.test(qn)) ents.future = 7;
  if ((m = qn.match(/(\d+(?:\.\d+)?)(?:mm|毫米|公釐)/i))) ents.mm = +m[1];
  if ((m = qn.match(/前(\d+)(?:名|大|個)/))) ents.topN = +m[1];
  return ents;
}

function detect(e) {
  const q = e.qn;
  if (/週報|周報|報告摘要|報告|摘要/.test(q)) return 'report';
  if (/(如果|假如|若|萬一|假設).*(雨|mm|毫米)|(雨|mm|毫米).*(如果|假如|若|萬一|假設)|豪雨會|下\d+(mm|毫米)/i.test(q) || (e.mm && /會怎樣|會如何|影響|超過|超標/.test(q))) return 'scenario';
  if (/附近|斷層|液化|敏感區|地質|圖層|周邊|周圍|距離|鄰近|使用分區|分區/.test(q)) return 'spatial';
  if (/(雨量|降雨|下雨|雨).*(位移|關|相關|影響|延遲)|相關|關聯|延遲/.test(q)) return 'rain';
  if (/未來|預測|預估|預報|趨勢|會怎樣|會如何|多久|何時|什麼時候|幾天後|天後|會不會|崩|失效/.test(q) && (e.ids.length || !/風險|最大|排名/.test(q))) return 'forecast';
  if (/風險|危險|安全|狀況|評估|評分|整體|目前如何|哪個區|哪一區/.test(q)) return 'risk';
  if (/最大|排名|最多|最快|最嚴重|前\d+|位移|變形|沉陷|排行/.test(q)) return 'ranking';
  return 'fallback';
}

/* ---------- helpers for blocks ---------- */
const th = (ctx, id, text) => ({ text: text || id, href: ptLink(ctx, id) });
const lvCell = lv => ({ text: LV[lv] || lv, level: lv });
function link(ctx, id) { return { label: id, href: ptLink(ctx, id) }; }

/* ---------- 1. ranking ---------- */
function ansRanking(ctx, e) {
  const days = Math.max(1, Math.min(29, e.days || 7)), label = e.daysLabel || `過去 ${days} 天`;
  const tN = nowT(ctx), t0 = tN - days * D;
  let list = dispSensors(ctx);
  const filt = [];
  if (e.zones.length) { list = list.filter(i => e.zones.includes(i.zone)); filt.push(e.zones.map(z => zoneName(ctx, z)).join('、')); }
  if (e.types.length) { list = list.filter(i => e.types.includes(i.type)); filt.push(e.types.map(t => ctx.instruments.find(i => i.type === t).typeName).join('、')); }
  const rows = list.map(i => {
    const vEnd = i.series[i.series.length - 1].v, vStart = valueAt(i.series, t0);
    const d = vEnd - vStart, ratio = Math.abs(d) / i.thresholds.action;
    return { i, vEnd, vStart, d, vel: d / days, ratio, ratioNow: Math.abs(vEnd) / i.thresholds.action };
  }).sort((a, b) => b.ratio - a.ratio);
  const n = Math.min(e.topN || 8, rows.length);
  const top = rows.slice(0, n);
  const blocks = [];
  if (!rows.length) return { text: '找不到符合條件的位移類點位。', blocks, basis: { window: label, method: '位移排名', params: { 篩選: filt.join('、') } }, followUps: [] };
  blocks.push({
    type: 'table', columns: ['#', '點位', '類型', '區域', `Δ (${days} 天)`, '速率/日', '現值', '佔行動值', '狀態'],
    rows: top.map((r, k) => [String(k + 1), th(ctx, r.i.id), r.i.typeName, zoneName(ctx, r.i.zone), `${r.d >= 0 ? '+' : ''}${fx(r.d)} ${r.i.unit}`, `${fx(r.vel)} ${r.i.unit}/日`, `${fx(r.vEnd)} ${r.i.unit}`, `${fx(r.ratioNow * 100, 0)}%`, lvCell(r.i.status)]),
  });
  blocks.push({
    type: 'chart', height: 260,
    option: {
      grid: { left: 70, right: 30, top: 28, bottom: 28 }, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      title: { text: `${label}位移量 佔行動值比例 (%)`, textStyle: { fontSize: 12, fontWeight: 500 }, left: 0 },
      xAxis: { type: 'value', axisLabel: { formatter: '{value}%' } },
      yAxis: { type: 'category', inverse: true, data: top.map(r => r.i.id) },
      series: [{ type: 'bar', name: '佔行動值', data: top.map(r => ({ value: +(r.ratio * 100).toFixed(1), itemStyle: { color: LV_COLOR[r.i.status] || '#2f80ed' } })), label: { show: true, position: 'right', formatter: '{c}%' } }],
    },
  });
  const t1 = top[0];
  const text = `${label}${filt.length ? `（${filt.join('、')}）` : ''}位移最大的是 **${t1.i.id}**（${zoneName(ctx, t1.i.zone)}，${t1.i.typeName}），累積變化 ${t1.d >= 0 ? '+' : ''}${fx(t1.d)} ${t1.i.unit}，平均速率 ${fx(t1.vel)} ${t1.i.unit}/日，目前為${LV[t1.i.status]}。` +
    (top[1] ? `其次為 ${top[1].i.id}（${fx(top[1].d)} ${top[1].i.unit}）與 ${top[2] ? top[2].i.id + '（' + fx(top[2].d) + ' ' + top[2].i.unit + '）' : ''}。` : '') +
    '\n各點位單位不同，排名以「Δ 佔該點位行動值比例」換算後比較。';
  return {
    text, blocks,
    basis: { window: `${fmtT(t0)} ~ ${fmtT(tN)}（${label}）`, method: 'Δ = 窗口末值 − 窗口起始值；速率 = Δ / 天數；排名依 |Δ| / 行動值', params: { 納入點位數: rows.length, 篩選: filt.join('、') || '無', 顯示筆數: n } },
    followUps: [`${t1.i.id} 未來 14 天會怎樣？`, '這個專案目前風險如何？', '雨量跟位移有關嗎？'],
  };
}

/* ---------- 2. forecast ---------- */
function ansForecast(ctx, e) {
  const H_DAYS = Math.max(1, Math.min(60, e.future || 14));
  let inst = e.ids.map(i => instById(ctx, i)).find(Boolean), note = '';
  if (inst && (inst.type === 'RAIN' || inst.type === 'CCTV')) {
    return { text: `${inst.id} 為${inst.typeName}，不適用位移預測。請改問位移類或水位類點位，例如 ${suggestedId(ctx)}。`, blocks: [], basis: { window: '—', method: '—', params: {} }, followUps: [`${suggestedId(ctx)} 未來 14 天會怎樣？`] };
  }
  if (!inst) {
    inst = sensors(ctx).filter(i => i.status !== 'offline' && i.thresholds).sort((a, b) => Math.abs(b.latest) / b.thresholds.action - Math.abs(a.latest) / a.thresholds.action)[0];
    note = `（未指定點位，以目前佔行動值比例最高的 ${inst.id} 示範）\n`;
  }
  const rr = recentRain(ctx, 48), fc = makeForecast(inst, rr >= 15), k = fc.k, fk = fukuzono(inst), cr = crossings(inst, fc);
  const tEnd = k.tEnd, s = k.s, u = inst.unit;
  const hEnd = fc.mid(H_DAYS), [bLo, bHi] = fc.bounds(H_DAYS), w = fc.w(H_DAYS);
  const offline = inst.status === 'offline';
  // chart
  const hist = [], mid = [], lo = [], up = [], histDays = 14;
  for (let h = -histDays * 4; h <= 0; h++) hist.push([tEnd + h * 6 * H, valueAt(inst.series, tEnd + h * 6 * H)]);
  for (let h = 0; h <= H_DAYS * 4; h++) { const d = h / 4, m = fc.mid(d), [bl, bu] = fc.bounds(d); mid.push([tEnd + d * D, +m.toFixed(3)]); lo.push([tEnd + d * D, +bl.toFixed(3)]); up.push([tEnd + d * D, +(bu - bl).toFixed(3)]); }
  const maxAbs = Math.max(...hist.map(p => Math.abs(p[1])), ...mid.map(p => Math.abs(p[1])));
  const mark = [];
  for (const lv of ['warn', 'alert', 'action']) if (inst.thresholds[lv] <= maxAbs * 4) mark.push({ yAxis: s * inst.thresholds[lv], name: LV[lv], lineStyle: { color: LV_COLOR[lv], type: 'dashed' }, label: { formatter: `${LV[lv]} {c}`, position: 'insideStartTop', color: LV_COLOR[lv] } });
  const topThr = Math.max(0, ...['warn', 'alert', 'action'].filter(lv => inst.thresholds[lv] <= maxAbs * 4).map(lv => inst.thresholds[lv]));
  const yRange = topThr > maxAbs ? (s > 0 ? { max: +(topThr * 1.1).toPrecision(3) } : { min: -+(topThr * 1.1).toPrecision(3) }) : {};
  const chart = {
    type: 'chart', height: 300,
    option: {
      title: { text: `${inst.id} 歷史與預測 (${u})`, textStyle: { fontSize: 12, fontWeight: 500 }, left: 0 },
      legend: { data: ['歷史', '預測', '線性預測', '95% 區間'], top: 0, right: 0, textStyle: { fontSize: 11 } },
      grid: { left: 52, right: 20, top: 40, bottom: 28 }, tooltip: { trigger: 'axis' },
      xAxis: { type: 'time' }, yAxis: { type: 'value', scale: true, ...yRange },
      series: [
        { name: '歷史', type: 'line', showSymbol: false, data: hist, lineStyle: { color: '#2f80ed', width: 2 }, itemStyle: { color: '#2f80ed' }, markLine: { symbol: 'none', data: [...mark, { xAxis: tEnd, name: '現在', lineStyle: { color: '#9aa5b1', type: 'dotted' }, label: { formatter: '現在' } }] } },
        { name: '預測', type: 'line', showSymbol: false, data: mid, lineStyle: { color: '#eb5757', width: 2, type: 'dashed' }, itemStyle: { color: '#eb5757' } },
        { name: '線性預測', type: 'line', showSymbol: false, data: [[tEnd, k.yNow], [tEnd + H_DAYS * D, +fc.linF(H_DAYS).toFixed(3)]], lineStyle: { color: '#9aa5b1', width: 1, type: 'dotted' }, itemStyle: { color: '#9aa5b1' } },
        { name: '95% 區間', type: 'line', data: lo, stack: 'band', symbol: 'none', lineStyle: { opacity: 0 }, itemStyle: { color: 'rgba(235,87,87,.25)' }, tooltip: { show: false } },
        { name: '95% 區間 ', type: 'line', data: up, stack: 'band', symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color: 'rgba(235,87,87,.15)' }, tooltip: { show: false } },
      ],
    },
  };
  const crRows = cr.map(c => {
    if (c.already) return [LV[c.lv], `${fx(s * c.thr)} ${u}`, '已超過', '—'];
    const f = h => h == null ? '120 天內未達' : fmtT(tEnd + h * D);
    return [LV[c.lv], `${fx(s * c.thr)} ${u}`, f(c.mid), `${c.early == null ? '—' : fmtT(tEnd + c.early * D)} ~ ${c.late == null ? '120 天內未達' : fmtT(tEnd + c.late * D)}`];
  });
  const kpis = { type: 'kpis', items: [
    { label: '現值', value: `${fx(k.yNow)} ${u}`, sub: LV[inst.status], level: inst.status },
    { label: '近 48 h 速率', value: `${fx(k.v48)} ${u}/日`, sub: `7 日回歸 ${fx(s * k.b7)} /日` },
    { label: `${H_DAYS} 天後預測`, value: `${fx(hEnd)} ${u}`, sub: `${fx(bLo)} ~ ${fx(bHi)}（95%）` },
    { label: '加速比', value: `×${fx(k.accel)}`, sub: k.accel > 1.15 ? '加速中' : k.accel < 0.85 ? '減速中' : '近似等速' },
  ] };
  const next = cr.find(c => !c.already);
  let text = `${note}**${inst.id}**（${zoneName(ctx, inst.zone)}，${inst.typeName}）目前 ${fx(k.yNow)} ${u}（${LV[inst.status]}）。近 48 h 速率 ${fx(k.v48)} ${u}/日，為前 5 日的 ×${fx(k.accel)}（${k.accel > 1.15 ? '加速' : k.accel < 0.85 ? '減速' : '近似等速'}）。` +
    `\n以「${fc.model === 'velocity' ? '速率趨勢外推' : '7 日線性回歸'}」預測，${H_DAYS} 天後約 ${fx(hEnd)} ${u}（95% 區間 ${fx(bLo)} ~ ${fx(bHi)}）。`;
  if (next) text += next.mid != null ? `\n預估約 ${fmtT(tEnd + next.mid * D)} 達${LV[next.lv]}值 ${fx(s * next.thr)} ${u}（最早 ${next.early == null ? '—' : fmtT(tEnd + next.early * D)}）。` : `\n120 天內預期不會達到${LV[next.lv]}值 ${fx(s * next.thr)} ${u}。`;
  else text += '\n目前已超過行動值，請依行動標準處置。';
  if (fk.valid) text += `\n倒數速率法（Fukuzono）顯示 1/v 呈線性遞減，外推失效時間約 ${fx(fk.tf, 1)} 天後（${fmtT(tEnd + fk.tf * D)}），估計時間窗 ${fmtT(tEnd + fk.lo * D)} ~ ${fmtT(tEnd + fk.hi * D)}（擬合 R²=${fx(fk.r2)}）。此為經驗方法，請與現場巡查交叉確認。` + (rr >= 15 ? `\n提醒：近 48 h 已降雨約 ${fx(rr, 0)} mm，速率加速可能是降雨的短期響應，預測改採 7 日線性回歸（較保守），失效時間僅供參考。` : '');
  else text += `\n倒數速率法：${fk.reason}。`;
  if (offline) text += '\n注意：此點位目前離線，預測以最後一筆資料為起點。';
  return {
    text, blocks: [kpis, chart, { type: 'table', columns: ['等級', '閾值', '預估到達（中位）', '95% 區間（最早~最晚）'], rows: crRows }, { type: 'links', items: [link(ctx, inst.id)] }],
    basis: {
      window: `${fmtT(tEnd - 7 * D)} ~ ${fmtT(tEnd)}（最近 7 天逐時資料）`,
      method: '7 日最小平方線性回歸 + 速率趨勢外推；加速時採倒數速率法 (Fukuzono 1989)；殘差 σ 推算 95% 預測區間（有效樣本 = n/12 校正自相關）',
      params: { 預測天數: H_DAYS, 採用模型: fc.model === 'velocity' ? '速率趨勢' : '線性', 近48h雨量: `${fx(rr, 0)} mm`, '殘差 σ': `${fx(k.lin.sigma, 3)} ${u}`, 'R² (7日)': fx(k.lin.r2), 加速度: `${fx(fc.acc, 4)} ${u}/日²`, 倒數速率法: fk.valid ? `有效 (R²=${fx(fk.r2)})` : '不適用' },
    },
    followUps: ['這個專案目前風險如何？', '如果明天下 300 mm 會怎樣？', '雨量跟位移有關嗎？'],
  };
}

function recentRain(ctx, hours) {
  const g = ctx.instruments.filter(i => i.type === 'RAIN' && i.series.length); if (!g.length) return 0;
  const tN = nowT(ctx);
  return g.reduce((s, i) => s + i.series.filter(p => p.t > tN - hours * H && p.t <= tN).reduce((a, p) => a + p.v, 0), 0) / g.length;
}
function suggestedId(ctx) {
  const l = sensors(ctx).filter(i => i.status !== 'offline' && DISP.has(i.type));
  const pref = l.filter(i => i.type === 'IPI' || i.type === 'SAA' || i.type === 'GNSS');
  return (pref.length ? pref : l).sort((a, b) => Math.abs(b.latest) / b.thresholds.action - Math.abs(a.latest) / a.thresholds.action)[0].id;
}

/* ---------- 3. rain-displacement ---------- */
function hourlyGrid(ctx) {
  const tN = nowT(ctx);
  const first = Math.min(...ctx.instruments.filter(i => i.series.length).map(i => i.series[0].t));
  const N = Math.min(720, Math.floor((tN - first) / H) + 1);
  return Array.from({ length: N }, (_, i) => tN - (N - 1 - i) * H);
}
function rainHourly(ctx, grid) {
  const g = ctx.instruments.filter(i => i.type === 'RAIN' && i.series.length);
  return grid.map(t => g.length ? g.reduce((s, i) => s + (valueAt(i.series, t) || 0), 0) / g.length : 0);
}
function incSeries(inst, grid, scale) {
  const tl = lastT(inst);
  return grid.map((t, i) => (i === 0 || t > tl) ? null : (valueAt(inst.series, t) - valueAt(inst.series, grid[i - 1])) * scale);
}
function lagCorr(rain, inc, L) {
  const xs = [], ys = [];
  for (let i = L; i < inc.length; i++) if (inc[i] != null) { xs.push(rain[i - L]); ys.push(inc[i]); }
  return { r: pearson(xs, ys), xs, ys };
}
function bestLag(rain, inc, maxLag = 48) {
  const rs = []; let best = 0, br = 0;
  for (let L = 0; L <= maxLag; L++) { const { r } = lagCorr(rain, inc, L); rs.push(+r.toFixed(3)); if (Math.abs(r) > Math.abs(br)) { br = r; best = L; } }
  return { rs, lag: best, r: br };
}
const rLabel = r => { const a = Math.abs(r); return a >= 0.6 ? '強相關' : a >= 0.3 ? '中度相關' : a >= 0.15 ? '弱相關' : '無明顯相關'; };

function ansRain(ctx, e) {
  const grid = hourlyGrid(ctx), rain = rainHourly(ctx, grid);
  const rainSum = rain.reduce((a, b) => a + b, 0);
  if (!ctx.instruments.some(i => i.type === 'RAIN')) return { text: '此專案沒有雨量計資料，無法分析雨量與位移關係。', blocks: [], basis: { window: '—', method: '—', params: {} }, followUps: [] };
  const zones = (e.zones.length ? ctx.project.zones.filter(z => e.zones.includes(z.id)) : ctx.project.zones);
  const res = zones.map(z => {
    const ins = dispSensors(ctx).filter(i => i.zone === z.id);
    if (!ins.length) return null;
    const incs = ins.map(i => incSeries(i, grid, 100 / i.thresholds.action));
    const agg = grid.map((_, k) => { const v = incs.map(a => a[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; });
    const b = bestLag(rain, agg);
    const { xs, ys } = lagCorr(rain, agg, b.lag);
    const f = linreg(xs, ys);
    return { z, ins, b, xs, ys, f, n: xs.length };
  }).filter(Boolean);
  if (!res.length) return { text: '沒有可分析的位移類點位。', blocks: [], basis: { window: '—', method: '—', params: {} }, followUps: [] };
  const sig = n => 2 / Math.sqrt(n);
  const best = [...res].sort((a, c) => Math.abs(c.b.r) - Math.abs(a.b.r))[0];
  const colors = ['#2f80ed', '#27ae60', '#eb5757', '#f2994a', '#8e24aa'];
  const lagChart = {
    type: 'chart', height: 250,
    option: {
      title: { text: '雨量→位移速率 落後相關係數 r（0–48 h）', textStyle: { fontSize: 12, fontWeight: 500 }, left: 0 },
      legend: { top: 0, right: 0, textStyle: { fontSize: 11 } }, tooltip: { trigger: 'axis' }, grid: { left: 44, right: 16, top: 40, bottom: 36 },
      xAxis: { type: 'category', name: '落後 (h)', nameLocation: 'middle', nameGap: 22, data: Array.from({ length: 49 }, (_, i) => i) },
      yAxis: { type: 'value', min: -0.2, max: 1 },
      series: res.map((r, i) => ({ name: r.z.name, type: 'line', showSymbol: false, data: r.b.rs, lineStyle: { color: colors[i % 5] }, itemStyle: { color: colors[i % 5] }, markPoint: { symbolSize: 36, data: [{ coord: [r.b.lag, r.b.rs[r.b.lag]], value: `${r.b.lag}h` }], label: { fontSize: 10 } } })),
    },
  };
  const step = Math.max(1, Math.floor(best.xs.length / 400));
  const sp = best.xs.map((x, i) => [+x.toFixed(2), +best.ys[i].toFixed(3)]).filter((_, i) => i % step === 0);
  const xmax = Math.max(...best.xs, 1);
  const scatter = {
    type: 'chart', height: 260,
    option: {
      title: { text: `${best.z.name}：落後 ${best.b.lag} h 雨量 vs 位移速率（r=${fx(best.b.r)}）`, textStyle: { fontSize: 12, fontWeight: 500 }, left: 0 },
      grid: { left: 52, right: 16, top: 36, bottom: 38 }, tooltip: { trigger: 'item' },
      xAxis: { type: 'value', name: '時雨量 (mm)', nameLocation: 'middle', nameGap: 24 }, yAxis: { type: 'value', name: '佔行動值 %/h', nameTextStyle: { fontSize: 10 } },
      series: [{ type: 'scatter', symbolSize: 5, data: sp, itemStyle: { color: 'rgba(47,128,237,.55)' } },
        { type: 'line', showSymbol: false, data: [[0, +best.f.a.toFixed(4)], [xmax, +(best.f.a + best.f.b * xmax).toFixed(4)]], lineStyle: { color: '#eb5757', width: 2 }, itemStyle: { color: '#eb5757' } }],
    },
  };
  const table = {
    type: 'table', columns: ['區域', '點位數', '最佳落後', '相關係數 r', '強度', '顯著性'],
    rows: res.map(r => [r.z.name, String(r.ins.length), `${r.b.lag} h`, fx(r.b.r), rLabel(r.b.r), Math.abs(r.b.r) > sig(r.n) ? `顯著 (n=${r.n})` : `不顯著 (n=${r.n})`]),
  };
  const strong = res.filter(r => Math.abs(r.b.r) >= 0.3).map(r => `${r.z.name}（落後 ${r.b.lag} h，r=${fx(r.b.r)}）`);
  const text = strong.length
    ? `有關。${strong.join('、')}的位移速率與雨量呈${rLabel(best.b.r)}，位移通常在降雨後約 ${best.b.lag} 小時出現反應；以 ${best.z.name} 回歸，每小時 1 mm 雨量約對應增加 ${fx(best.f.b, 3)} %/h 的行動值比例。`
    : `未發現明顯關聯。各區最佳相關係數均低於 0.3（最高為 ${best.z.name} 的 r=${fx(best.b.r)}，落後 ${best.b.lag} h），位移較可能由蠕變或其他因素主導。`;
  return {
    text: text + `\n分析期間累積雨量（雨量計平均）約 ${fx(rainSum, 0)} mm。相關不代表因果，請搭配現地降雨—地下水位資料判讀。`, blocks: [table, lagChart, scatter],
    basis: { window: `${fmtT(grid[0])} ~ ${fmtT(grid[grid.length - 1])}（${grid.length} 筆逐時資料）`, method: '逐時位移增量（以各點行動值正規化後取區平均）與雨量計平均時雨量做 0–48 h 落後 Pearson 交叉相關；取 |r| 最大之落後', params: { 最大落後: '48 h', 顯著性門檻: `|r| > 2/√n ≈ ${fx(sig(best.n), 3)}`, 雨量計數: ctx.instruments.filter(i => i.type === 'RAIN').length } },
    followUps: ['如果明天下 300 mm 會怎樣？', '這個專案目前風險如何？'],
  };
}

/* ---------- 4. risk ---------- */
const RISK_LV = s => s >= 75 ? { key: 'critical', label: '極高' } : s >= 55 ? { key: 'high', label: '高' } : s >= 30 ? { key: 'mid', label: '中' } : { key: 'low', label: '低' };
function rain24(ctx) {
  const g = ctx.instruments.filter(i => i.type === 'RAIN' && i.series.length); if (!g.length) return 0;
  const tN = nowT(ctx);
  return g.reduce((s, i) => s + i.series.filter(p => p.t > tN - 24 * H && p.t <= tN).reduce((a, p) => a + p.v, 0), 0) / g.length;
}
function ptLayers(ctx, p, L) {
  const faults = L.faults.map(f => ({ f, d: distToLineM(p, f.line) })).sort((a, b) => a.d - b.d);
  const liq = L.liquefaction.filter(q => pointInPolygon(p, q.polygon));
  const ls = L.landslide.filter(q => pointInPolygon(p, q.polygon));
  return { fault: faults[0], liq, ls };
}
export function riskSummary(ctx, opts = {}) {
  const L = getExternalLayers(pid(ctx), ctx.project.center), r24 = rain24(ctx), out = [];
  for (const z of ctx.project.zones) {
    const ins = ctx.instruments.filter(i => i.zone === z.id && i.type !== 'CCTV');
    const act = ins.filter(i => i.type !== 'RAIN');
    const reasons = [], parts = {};
    // alarm
    const maxLv = act.reduce((m, i) => LV_RANK[i.status] > LV_RANK[m.status] ? i : m, { status: 'ok' });
    parts.alarm = 30 * LV_RANK[maxLv.status] / 3;
    const nAl = act.filter(i => LV_RANK[i.status] > 0).length;
    if (LV_RANK[maxLv.status] > 0) reasons.push(`最高警戒等級：${LV[maxLv.status]}（${maxLv.id}），共 ${nAl} 處超過預警值`);
    // velocity
    let vr = 0, vi = null, ac = 1;
    for (const i of act) { if (i.status === 'offline' || !i.thresholds.rate) continue; const k = kin(i), r = Math.max(0, k.v48) / i.thresholds.rate; if (r > vr) { vr = r; vi = i; ac = k.accel; } }
    parts.velocity = 14 * Math.min(1, vr / 5) + 6 * Math.min(1, Math.max(0, ac - 1) / 8);
    if (vi && vr > 0.15) reasons.push(`${vi.id} 近 48 h 速率 ${fx(kin(vi).v48)} ${vi.unit}/日（速率閾值的 ${fx(vr)} 倍），加速比 ×${fx(ac)}`);
    // rain
    parts.rain = 15 * Math.min(1, r24 / 200);
    if (r24 >= 10) reasons.push(`近 24 h 雨量約 ${fx(r24, 0)} mm（豪雨標準 200 mm 的 ${fx(r24 / 2, 0)}%）`);
    // external
    let ext = 0;
    const pts = [zoneCentroid(z), ...ins.map(i => [i.lat, i.lng])];
    let dF = Infinity, fName = '', inLiq = null, inLs = null;
    for (const p of pts) {
      const a = ptLayers(ctx, p, L);
      if (a.fault && a.fault.d < dF) { dF = a.fault.d; fName = a.fault.f; }
      a.liq.forEach(q => { if (!inLiq || ['低', '中', '高'].indexOf(q.level) > ['低', '中', '高'].indexOf(inLiq.level)) inLiq = q; });
      if (a.ls.length) inLs = a.ls[0];
    }
    if (dF < Infinity) { const fp = dF < 500 ? 8 : dF < 1500 ? 5 : dF < 3000 ? 2 : 0; ext += fp; if (fp) reasons.push(`距 ${fName.name} 約 ${fx(dF, 0)} m`); }
    if (inLiq) { ext += { 低: 2, 中: 4, 高: 6 }[inLiq.level]; reasons.push(`位於土壤液化潛勢「${inLiq.level}」區（示意）`); }
    if (inLs) { ext += 6; reasons.push(`位於${inLs.name}範圍內`); }
    parts.external = Math.min(20, ext);
    // offline
    const off = act.filter(i => i.status === 'offline');
    parts.offline = 15 * Math.min(1, (off.length / Math.max(1, act.length)) * 3);
    if (off.length) reasons.push(`${off.length} 支感測器離線（${off.map(i => i.id).join('、')}），監測盲區增加不確定性`);
    const score = Math.round(Object.values(parts).reduce((a, b) => a + b, 0));
    Object.keys(parts).forEach(k => { parts[k] = +parts[k].toFixed(1); });
    out.push({ zone: z.id, name: z.name, score, level: RISK_LV(score).key, levelLabel: RISK_LV(score).label, reasons: reasons.length ? reasons : ['各項指標正常'], parts, topInstrument: maxLv.id || null });
  }
  out.sort((a, b) => b.score - a.score);
  return opts.n ? out.slice(0, opts.n) : out;
}
const PART_NAME = { alarm: '警戒等級 (30)', velocity: '速率與加速 (20)', rain: '近期雨量 (15)', external: '外部圖層 (20)', offline: '離線感測器 (15)' };

function ansRisk(ctx, e) {
  let rs = riskSummary(ctx);
  const zsel = e.zones.length ? rs.filter(r => e.zones.includes(r.zone)) : rs;
  if (zsel.length) rs = zsel;
  const top = rs[0];
  const table = { type: 'table', columns: ['區域', '風險分數', '等級', '警戒', '速率', '雨量', '外部圖層', '離線'], rows: rs.map(r => [r.name, String(r.score), { text: r.levelLabel, level: r.level }, ...Object.keys(PART_NAME).map(k => fx(r.parts[k], 1))]) };
  const chart = {
    type: 'chart', height: 250,
    option: {
      title: { text: '各區風險分數構成', textStyle: { fontSize: 12, fontWeight: 500 }, left: 0 }, legend: { top: 0, right: 0, textStyle: { fontSize: 11 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } }, grid: { left: 70, right: 20, top: 40, bottom: 24 },
      xAxis: { type: 'value', max: 100 }, yAxis: { type: 'category', inverse: true, data: rs.map(r => r.name) },
      series: Object.keys(PART_NAME).map((k, i) => ({ name: PART_NAME[k].replace(/ \(\d+\)/, ''), type: 'bar', stack: 'r', data: rs.map(r => r.parts[k]), itemStyle: { color: ['#eb5757', '#f2994a', '#2f80ed', '#8e24aa', '#9aa5b1'][i] } })),
    },
  };
  const lines = rs.slice(0, 3).map(r => `**${r.name}**（${r.score} 分，${r.levelLabel}）：${r.reasons.join('；')}`);
  const avg = Math.round(rs.reduce((a, r) => a + r.score, 0) / rs.length);
  const links = rs.filter(r => r.topInstrument).slice(0, 3).map(r => link(ctx, r.topInstrument));
  return {
    text: `目前整體風險${RISK_LV(top.score).label}，風險最高為 **${top.name}**（${top.score}/100），各區平均 ${avg} 分。\n${lines.join('\n')}`,
    blocks: [table, chart, ...(links.length ? [{ type: 'links', items: links }] : [])],
    basis: { window: '最近 24 h 雨量 + 最近 7 天速率 + 目前警戒狀態 + 外部圖層（示意）', method: '加權計分 0–100：警戒等級 30 + 速率/加速 20 + 近 24 h 雨量 15 + 外部圖層（斷層距離、液化、山崩敏感區）20 + 離線感測器 15', params: { 斷層距離: '<500m +8, <1.5km +5, <3km +2', 雨量基準: '24 h 200 mm（豪雨）', 分級: '<30 低 / <55 中 / <75 高 / ≥75 極高' } },
    followUps: [`${suggestedId(ctx)} 未來 14 天會怎樣？`, '如果明天下 300 mm 會怎樣？'],
  };
}

/* ---------- 5. scenario ---------- */
function ansScenario(ctx, e) {
  const X = e.mm || 200, note = e.mm ? '' : '（未指定雨量，以 200 mm 為例）';
  const grid = hourlyGrid(ctx), rain = rainHourly(ctx, grid);
  const cls = X >= 500 ? '超大豪雨' : X >= 350 ? '大豪雨' : X >= 200 ? '豪雨' : X >= 80 ? '大雨' : '一般降雨';
  const maxHist = (() => { let m = 0; for (let i = 24; i < rain.length; i++) { let s = 0; for (let j = i - 23; j <= i; j++) s += rain[j]; m = Math.max(m, s); } return m; })();
  const rows = [];
  for (const i of sensors(ctx)) {
    if (i.status === 'offline' || !DISP.has(i.type) && !['WL', 'SM', 'LC'].includes(i.type)) continue;
    const inc = incSeries(i, grid, 1), b = bestLag(rain, inc, 48);
    const { xs, ys } = lagCorr(rain, inc, b.lag), f = linreg(xs, ys);
    const beta = Math.max(0, f.b), base = Math.max(0, f.a) * 48 * sign(i.latest || 1) * 0 + f.a * 48;
    const d = beta * X + base, d2 = 2 * beta * X + base;
    const cur = i.latest, s = sign(cur), pv = cur + s * d, pv2 = cur + s * d2;
    rows.push({ i, beta, lag: b.lag, r: b.r, cur, d, pv, lv: levelOf(pv, i.thresholds), lv2: levelOf(pv2, i.thresholds), cur_lv: i.status, ratio: d / i.thresholds.action });
  }
  const worse = rows.filter(r => LV_RANK[r.lv] > LV_RANK[r.cur_lv] || LV_RANK[r.lv2] > LV_RANK[r.cur_lv]).sort((a, b) => LV_RANK[b.lv] - LV_RANK[a.lv] || b.ratio - a.ratio);
  const show = (worse.length ? worse : [...rows].sort((a, b) => b.ratio - a.ratio)).slice(0, 10);
  const crossNow = rows.filter(r => LV_RANK[r.lv] > LV_RANK[r.cur_lv]);
  const crossCons = rows.filter(r => LV_RANK[r.lv2] > LV_RANK[r.cur_lv]);
  const table = {
    type: 'table', columns: ['點位', '區域', '現值', '雨量響應 (每100mm)', '落後', '預估增量', '預估值/等級', '保守情境 (×2)'],
    rows: show.map(r => [th(ctx, r.i.id), zoneName(ctx, r.i.zone), `${fx(r.cur)} ${r.i.unit}（${LV[r.cur_lv]}）`, `${fx(r.beta * 100, 3)} ${r.i.unit}`, `${r.lag} h`, `${r.d >= 0 ? '+' : ''}${fx(r.d)} ${r.i.unit}`, { text: `${fx(r.pv)} ${r.i.unit} ${LV[r.lv]}`, level: r.lv }, { text: LV[r.lv2], level: r.lv2 }]),
  };
  const chart = {
    type: 'chart', height: 260,
    option: {
      title: { text: `${X} mm 情境：預估增量佔行動值比例 (%)`, textStyle: { fontSize: 12, fontWeight: 500 }, left: 0 }, tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 70, right: 24, top: 32, bottom: 24 }, xAxis: { type: 'value' }, yAxis: { type: 'category', inverse: true, data: show.map(r => r.i.id) },
      series: [{ type: 'bar', data: show.map(r => ({ value: +(r.ratio * 100).toFixed(1), itemStyle: { color: LV_COLOR[r.lv] || '#2f80ed' } })), label: { show: true, position: 'right', formatter: '{c}%' } }],
    },
  };
  let text = `若 24 小時內降下 ${X} mm${note}（氣象分級約「${cls}」），依各點位歷史「雨量→位移」響應係數推估：` +
    (crossNow.length ? `**${crossNow.length} 個點位**將升級至更高警戒等級（${crossNow.slice(0, 4).map(r => `${r.i.id}→${LV[r.lv]}`).join('、')}）。` : '多數點位預期不會跨越新的警戒門檻。') +
    `\n若響應被低估一倍（保守情境，考量土體飽和後非線性放大），共 ${crossCons.length} 個點位會升級。`;
  if (X > maxHist * 1.5) text += `\n注意：${X} mm 遠超過歷史觀測最大 24 h 雨量（約 ${fx(maxHist, 0)} mm），本結果為線性外推，不確定性高。`;
  return {
    text, blocks: [table, chart, ...(show.length ? [{ type: 'links', items: show.slice(0, 4).map(r => link(ctx, r.i.id)) }] : [])],
    basis: { window: `${fmtT(grid[0])} ~ ${fmtT(grid[grid.length - 1])}（逐時資料）`, method: '各點位逐時增量對落後雨量做線性回歸（落後取 0–48 h 內相關最大者），β = 每 mm 雨量響應；預估增量 = β × 降雨量 + 48 h 背景蠕變', params: { 降雨量: `${X} mm / 24 h`, 保守情境: 'β × 2', 歷史最大24h雨量: `${fx(maxHist, 0)} mm`, 納入點位: rows.length } },
    followUps: ['雨量跟位移有關嗎？', '這個專案目前風險如何？'],
  };
}

/* ---------- 6. spatial ---------- */
const ringDist = (p, poly) => distToLineM(p, [...poly, poly[0]]);
function ansSpatial(ctx, e) {
  const L = getExternalLayers(pid(ctx), ctx.project.center);
  let ref = ctx.project.center, refName = '專案中心', targeted = false;
  const f = e.facilities.length && ctx.project.facilities.find(x => x.id === e.facilities[0]);
  const z = e.zones.length && ctx.project.zones.find(x => x.id === e.zones[0]);
  const inst = e.ids.length && instById(ctx, e.ids[0]);
  if (f) { ref = [f.lat, f.lng]; refName = f.name; targeted = true; }
  else if (inst) { ref = [inst.lat, inst.lng]; refName = inst.id; targeted = true; }
  else if (z) { ref = zoneCentroid(z); refName = z.name; targeted = true; }
  const rows = [];
  for (const fl of L.faults) { const d = distToLineM(ref, fl.line); rows.push(['活動斷層', fl.name, `${fx(d, 0)} m`, d < 500 ? '極近，需特別注意' : d < 2000 ? '鄰近' : '尚遠']); }
  for (const q of L.liquefaction) { const inn = pointInPolygon(ref, q.polygon); rows.push(['土壤液化潛勢', `${q.id}（${q.level}潛勢）`, inn ? '位於範圍內' : `${fx(ringDist(ref, q.polygon), 0)} m`, inn ? (q.level === '高' ? '需評估液化' : '留意') : '範圍外']); }
  for (const q of L.landslide) { const inn = pointInPolygon(ref, q.polygon); rows.push(['山崩與地滑敏感區', q.name, inn ? '位於範圍內' : `${fx(ringDist(ref, q.polygon), 0)} m`, inn ? '範圍內' : '範圍外']); }
  const zn = L.zoning.find(q => pointInPolygon(ref, q.polygon));
  rows.push(['都市計畫分區', zn ? `${zn.cls}（${zn.id}）` : '無資料', zn ? '位於範圍內' : '—', '']);
  const blocks = [{ type: 'table', columns: ['圖層', '項目', '距離/關係', '評語'], rows }];
  // instruments
  const info = ctx.instruments.filter(i => i.type !== 'CCTV').map(i => {
    const p = [i.lat, i.lng], a = ptLayers(ctx, p, L);
    return { i, d: distM(ref, p), fd: a.fault ? a.fault.d : null, liq: a.liq[0], ls: a.ls[0] };
  });
  let near, cap;
  if (targeted) { near = info.filter(x => x.d <= 1000).sort((a, b) => a.d - b.d); cap = `${refName} 1 km 內點位`; }
  else { near = info.filter(x => x.liq || x.ls || (x.fd != null && x.fd < 500)).sort((a, b) => a.fd - b.fd); cap = '位於敏感區或距斷層 500 m 內的點位'; }
  const nearShow = near.slice(0, 10);
  if (nearShow.length) blocks.push({ type: 'table', caption: cap, columns: ['點位', '類型', targeted ? '距離' : '距斷層', '液化', '山崩敏感區'], rows: nearShow.map(x => [th(ctx, x.i.id), x.i.typeName, targeted ? `${fx(x.d, 0)} m` : `${fx(x.fd, 0)} m`, x.liq ? `${x.liq.level}潛勢` : '—', x.ls ? x.ls.id : '—']) });
  const nf = L.faults.map(fl => ({ fl, d: distToLineM(ref, fl.line) })).sort((a, b) => a.d - b.d)[0];
  const inLiq = L.liquefaction.filter(q => pointInPolygon(ref, q.polygon)), inLs = L.landslide.filter(q => pointInPolygon(ref, q.polygon));
  let text = `以 **${refName}** 為中心查詢外部圖層（示意資料）：` + (nf ? `最近的活動斷層為「${nf.fl.name}」，距離約 ${fx(nf.d, 0)} m；` : '範圍內無斷層資料；') +
    (inLiq.length ? `位於土壤液化潛勢「${inLiq.map(q => q.level).join('、')}」區；` : '不在液化潛勢區內；') +
    (inLs.length ? `位於${inLs.map(q => q.name).join('、')}範圍內。` : '不在山崩與地滑敏感區內。') +
    (targeted ? '' : `\n（未指定地點，以專案中心為參考；共 ${near.length} 個點位位於敏感區或近斷層。）`);
  const links = nearShow.slice(0, 4).map(x => link(ctx, x.i.id));
  if (links.length) blocks.push({ type: 'links', items: links });
  return {
    text, blocks,
    basis: { window: '靜態圖層（示意資料，非即時）', method: '大圓距離 (haversine) 至斷層折線最短距離；點在多邊形內判定 (ray casting)；邊界距離取至多邊形各邊最短距離', params: { 參考點: `${refName} (${fx(ref[0], 5)}, ${fx(ref[1], 5)})`, 圖層來源: '地調中心 / 國土署 開放資料（示意）', 附近點位範圍: targeted ? '1 km' : '敏感區內 / 斷層 500 m 內' } },
    followUps: ['這個專案目前風險如何？', '過去 7 天位移最大的點位？'],
  };
}

/* ---------- 7. report ---------- */
function ansReport(ctx, e) {
  const days = Math.min(29, e.days || 7), tN = nowT(ctx), t0 = tN - days * D;
  const ins = ctx.instruments.filter(i => i.type !== 'CCTV'), act = ins.filter(i => i.status !== 'offline');
  const cnt = k => ins.filter(i => i.status === k).length;
  const al = ctx.alarms.filter(a => a.t >= t0), alBy = k => al.filter(a => a.level === k).length;
  const unacked = al.filter(a => a.state === 'new').length;
  const rn = ctx.instruments.filter(i => i.type === 'RAIN');
  const rainSum = rn.length ? rn.reduce((s, i) => s + i.series.filter(p => p.t > t0).reduce((a, p) => a + p.v, 0), 0) / rn.length : 0;
  const rainPeak = rn.length ? Math.max(...rn.flatMap(i => i.series.filter(p => p.t > t0).map(p => p.v))) : 0;
  const rk = dispSensors(ctx).map(i => { const d = i.latest - valueAt(i.series, t0); return { i, d, ratio: Math.abs(d) / i.thresholds.action }; }).sort((a, b) => b.ratio - a.ratio).slice(0, 3);
  const risk = riskSummary(ctx), off = ins.filter(i => i.status === 'offline');
  const text = `**${ctx.project.name} 週報摘要（${fmtD(t0)} ~ ${fmtD(tN)}）**\n` +
    `本週共監測 ${ins.length} 個點位，其中 ${act.length} 個正常通訊、${off.length} 個離線${off.length ? `（${off.map(i => i.id).join('、')}）` : ''}；目前狀態為預警 ${cnt('warn')}、警戒 ${cnt('alert')}、行動 ${cnt('action')} 個點位。` +
    `本週共發出 ${al.length} 筆告警（預警 ${alBy('warn')}、警戒 ${alBy('alert')}、行動 ${alBy('action')}），其中 ${unacked} 筆尚未確認。` +
    (rn.length ? `雨量方面，雨量計平均累積 ${fx(rainSum, 0)} mm，最大時雨量 ${fx(rainPeak, 1)} mm。` : '') +
    (rk.length ? `位移以 ${rk.map(r => `${r.i.id}（${r.d >= 0 ? '+' : ''}${fx(r.d)} ${r.i.unit}）`).join('、')} 變化最顯著。` : '') +
    `綜合評估以「${risk[0].name}」風險最高（${risk[0].score} 分，${risk[0].levelLabel}），主因：${risk[0].reasons.slice(0, 2).join('；')}。` +
    `\n建議：1) 持續追蹤${rk[0] ? ' ' + rk[0].i.id + ' ' : '位移最大點位'}速率變化；2) ${off.length ? '儘速檢修離線感測器並' : ''}確認未處理告警；3) 豪雨預報時提高巡查頻率。`;
  return {
    text,
    blocks: [
      { type: 'kpis', items: [{ label: '點位總數', value: String(ins.length), sub: `${off.length} 離線` }, { label: '本週告警', value: String(al.length), sub: `${unacked} 未確認`, level: alBy('action') ? 'action' : alBy('alert') ? 'alert' : al.length ? 'warn' : 'ok' }, { label: '累積雨量', value: `${fx(rainSum, 0)} mm`, sub: `峰值 ${fx(rainPeak, 1)} mm/h` }, { label: '最高風險區', value: risk[0].name, sub: `${risk[0].score} 分`, level: risk[0].level === 'critical' ? 'action' : risk[0].level === 'high' ? 'alert' : risk[0].level === 'mid' ? 'warn' : 'ok' }] },
      { type: 'links', items: [{ label: '開啟週報頁面', href: `#/p/${pid(ctx)}/reports` }, ...rk.slice(0, 2).map(r => link(ctx, r.i.id))] },
    ],
    basis: { window: `${fmtT(t0)} ~ ${fmtT(tN)}（${days} 天）`, method: '統計點位狀態、告警紀錄、累積雨量、位移 Δ 與風險分數後，套用範本生成敘述（正式版由 LLM 改寫語氣與重點）', params: { 告警筆數: al.length, 風險最高區: risk[0].name } },
    followUps: ['這個專案目前風險如何？', '過去 7 天位移最大的點位？'],
  };
}

/* ---------- prompts / fallback / entry ---------- */
export function suggestedPrompts(ctx) {
  const f = ctx.project.facilities.find(x => x.kind === '車站') || ctx.project.facilities[0];
  return ['過去 7 天位移最大的點位？', `${suggestedId(ctx)} 未來 14 天會怎樣？`, '雨量跟位移有關嗎？', '這個專案目前風險如何？', '如果明天下 300 mm 會怎樣？', `${f ? f.name : ctx.project.zones[0].name}附近有哪些地質敏感區或斷層？`, '幫我寫這週的週報摘要'];
}
function ansFallback(ctx) {
  const ps = suggestedPrompts(ctx);
  return {
    text: '抱歉，我還不確定如何回答這個問題。示範版助理目前可以處理下列類型，請試試看：\n1. 位移排名（例如：過去 7 天位移最大的點位）\n2. 單點預測與失效時間估計（例如：' + ps[1] + '）\n3. 雨量與位移的關聯分析\n4. 專案／分區風險評分與原因\n5. 降雨情境推演（例如：如果明天下 300 mm）\n6. 空間查詢：斷層、液化、山崩敏感區距離\n7. 週報摘要產生\n可在問題中加入點位編號（如 ' + suggestedId(ctx) + '）、區域名稱、「過去 N 天」、「N 天後」或雨量（mm）。',
    blocks: [], basis: { window: '—', method: '關鍵字意圖比對未命中', params: {} }, followUps: ps.slice(0, 4),
  };
}

export function answer(question, ctx) {
  const q = String(question || '').trim();
  const e = parse(q, ctx), intent = detect(e);
  const fn = { ranking: ansRanking, forecast: ansForecast, rain: ansRain, risk: ansRisk, scenario: ansScenario, spatial: ansSpatial, report: ansReport, fallback: ansFallback }[intent];
  const r = fn(ctx, e);
  r.intent = intent; r.disclaimer = DISCLAIMER;
  r.basis.entities = { 點位: e.ids.join(',') || '—', 區域: e.zones.join(',') || '—', 設施: e.facilities.join(',') || '—', 意圖: intent };
  return r;
}
