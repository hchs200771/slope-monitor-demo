// Adapts the Round 1 data model (js/model.js) to the Round 2 module ctx contract.
import { HOUR, latest, management, status, epochs, compare, pointVector, alarms as alarmList, isVector } from "../model.js";

const STATUS = ["ok", "warn", "alert", "action", "offline"];
const LEVEL = ["ok", "warn", "alert", "action", "offline"];
const STAGE = { new: "new", ack: "acked", closed: "closed", false: "false" };
const ROUTE_KIND = { slope: "公路", mrt: "捷運", rail: "鐵路" };
const ROUTE_NAME = { slope: "台X線", mrt: "示範線", rail: "示範鐵路 K 段" };

const subscribers = new Set();
export function notifyR2() { for (const cb of subscribers) { try { cb(); } catch (e) { console.error(e); } } }

function hullBox(points, pad = 0.0004) {
  const lats = points.map((p) => p[0]), lngs = points.map((p) => p[1]);
  const a = Math.min(...lats) - pad, b = Math.max(...lats) + pad, c = Math.min(...lngs) - pad, d = Math.max(...lngs) + pad;
  return [[a, c], [b, c], [b, d], [a, d]];
}

function zonesOf(p) {
  if (p.zones?.length) return p.zones.map((z) => ({ id: z.name.replace(/\s/g, ""), name: z.name, polygon: z.polygon }));
  const groups = {};
  for (const pt of p.points) (groups[pt.zone] ??= []).push(pt.location);
  return Object.entries(groups).map(([name, locs]) => ({ id: name.replace(/\s/g, ""), name, polygon: hullBox(locs) }));
}

function instrument(p, pt, zoneIdByName) {
  const [warn, alert, action, rate] = management(p, pt);
  const s = latest(pt);
  const inst = {
    id: pt.id, type: pt.type, typeName: pt.config.name, zone: zoneIdByName[pt.zone] ?? pt.zone,
    lat: pt.location[0], lng: pt.location[1], unit: pt.config.unit,
    status: STATUS[status(p, pt)], latest: s?.value ?? null,
    thresholds: { warn, alert, action, rate },
    series: pt.history.filter((h) => h.value != null).map((h) => ({ t: h.time, v: pt.type === "RAIN" ? h.amount * HOUR / pt.interval : h.value })),
  };
  if (pt.type === "IPI" || pt.type === "SAA") {
    inst.depth = 24;
    const days = [21, 14, 7, 0];
    inst.profile = days.map((d) => {
      const sample = pt.history.findLast((h) => h.value != null && h.time <= s.time - d * 24 * HOUR) ?? s;
      return { epoch: new Date(sample.time).toISOString().slice(0, 10),
        points: Array.from({ length: 25 }, (_, k) => ({ depth: k, value: +((sample.value ?? 0) * (1 - k / 24) ** 1.6).toFixed(2) })) };
    });
  }
  if (isVector(pt)) {
    const v = pointVector(p, pt) ?? [0, 0, 0];
    inst.xyz = [0, 0.25, 0.5, 0.75, 1].map((f, i) => ({ epoch: `第${i + 1}期`, t: s.time - (4 - i) * 7 * 24 * HOUR,
      dE: +(v[0] * f).toFixed(2), dN: +(v[1] * f).toFixed(2), dH: +(v[2] * f).toFixed(2) }));
  }
  return inst;
}

export function buildCtx(p, { role, toast, store }) {
  const zones = zonesOf(p);
  const zoneIdByName = Object.fromEntries(zones.map((z) => [z.name, z.id]));
  const ctx = {
    project: {
      id: p.id, name: `${p.name}（${p.subtitle}）`, kind: p.id, center: p.location,
      routes: [{ id: `${p.id}-route`, name: ROUTE_NAME[p.id] ?? p.name, kind: ROUTE_KIND[p.id] ?? "公路", coords: p.route }],
      facilities: (p.stations ?? []).map(([name, lat, lng], i) => ({ id: `st${i}`, name: name.replace(/\s/g, ""), kind: "車站", lat, lng })),
      zones,
    },
    role, toast, store,
    echarts: window.echarts, L: window.L,
    navigate: (hash) => { location.hash = hash; },
    onUpdate: (cb) => { const fn = () => { refresh(); cb(ctx); }; subscribers.add(fn); return () => subscribers.delete(fn); },
  };
  function refresh() {
    ctx.instruments = p.points.map((pt) => instrument(p, pt, zoneIdByName));
    ctx.rain = ctx.instruments.filter((i) => i.type === "RAIN").map(({ id, lat, lng, series }) => ({ id, lat, lng, series }));
    ctx.surveyEpochs = epochs(p).map((e) => ({ id: e.id, date: e.date, method: e.instrument,
      points: e.points.map((row) => { const c = compare(p, e, row); const [dX, dY, dZ] = c.baseline ?? [0, 0, 0]; return { ...row, dX, dY, dZ }; }) }));
    ctx.alarms = alarmList(p).map((a) => ({ id: a.id, instrumentId: a.point, level: LEVEL[a.level], state: STAGE[a.stage] ?? a.stage, t: a.time, message: a.message }));
  }
  refresh();
  return ctx;
}
