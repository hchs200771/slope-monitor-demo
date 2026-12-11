const { initialise, ROAD, ZONES } = window.SlopeData;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const START = Date.parse("2026-12-11T09:00:00+08:00");
export const STEP = HOUR / 4;
export const statuses = [
  ["正常", "#159375"], ["預警", "#c58816"], ["警戒", "#d76427"], ["行動", "#cf4354"], ["離線", "#738395"],
];
export const roles = { admin: "系統管理者", engineer: "監測工程師", viewer: "業主檢視" };
export const channels = ["LINE", "Email", "簡訊"];
export const recipients = ["監測工程師", "業主", "主管機關"];
export const lifecycle = { new: "新觸發", ack: "已確認", closed: "已結案", false: "誤報" };
export const rainCriteria = { 1: [40, 50, 60], 24: [200, 250, 350] };

const definitions = {
  SP: ["地表沉陷點", "mm", [8, 12, 18]], TM: ["建物傾斜計", "角秒", [35, 55, 75]],
  WL: ["水位觀測井", "m", [3.2, 4.2, 5]], RS: ["鋼軌沉陷", "mm", [4, 7, 10]],
  IPI: ["連續壁傾度管", "mm", [10, 16, 22]], LC: ["支撐軸力計", "kN", [450, 600, 750]],
  CM: ["裂縫計", "mm", [0.6, 1, 1.5]], PR: ["人工測量 XYZ 稜鏡點", "mm", [8, 12, 18]],
  LT: ["無線傾斜計", "角秒", [35, 55, 75]], SM: ["土壤含水率計", "%", [34, 42, 50]],
  RAIN: ["雨量計", "mm/h", [40, 50, 60]], GNSS: ["衛星定位位移", "mm", [15, 24, 32]],
};

export const projects = {
  slope: { id: "slope", number: "GT-001", name: "山區公路邊坡", subtitle: "台X線 示範段", area: "中部山區", kind: "道路邊坡", location: [24.466, 120.86], route: ROAD, zones: ZONES },
  mrt: { id: "mrt", number: "GT-002", name: "捷運沿線與車站", subtitle: "示範線 G 站～H 站", area: "臺中市區", kind: "軌道與深開挖", location: [24.16, 120.65],
    route: [[24.156, 120.639], [24.158, 120.645], [24.1595, 120.649], [24.161, 120.654], [24.162, 120.659]],
    stations: [["G 站", 24.158, 120.645], ["H 站", 24.161, 120.654]] },
  rail: { id: "rail", number: "GT-003", name: "鐵路邊坡 LoRaWAN 監測", subtitle: "示範線 K 段", area: "東部鐵路沿線", kind: "鐵路邊坡", location: [23.85, 121.52],
    route: [[23.845, 121.514], [23.847, 121.516], [23.85, 121.518], [23.852, 121.521], [23.855, 121.525]] },
};
export const allProjects = Object.values(projects);
export const pointKey = (p, point) => `${p.id}/${point.id}`;
export const isVector = (point) => ["PR", "GNSS"].includes(point.type);
const round = (value, decimals = 3) => Number(value.toFixed(decimals));
const random = (seed) => {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
};
const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const day = (time) => dateFormat.format(time);
export const datetime = (time) => `${day(time)} ${timeFormat.format(time)}`;
export const shortTime = (time) => datetime(time).slice(5, 16);

const legacy = initialise(START);
export const legacyEvents = legacy.events;
const sites = {
  mrt: { SP: 8, TM: 5, WL: 4, RS: 6, IPI: 5, LC: 4, CM: 4, PR: 8, RAIN: 1 },
  rail: { LT: 30, SM: 12, RAIN: 2, GNSS: 2 },
};
const targetFactors = {
  mrt: { "SP-03": 1.22, "IPI-03": 1.88, "RS-02": 2.63, "CM-04": 1.2 },
  rail: { "LT-09": 1.7, "LT-16": 1.3, "SM-07": 1.3, "LT-27": 2.45 },
};
export const stormDay = day(START - 3 * DAY);
export const recoveryDay = day(START - 2 * DAY);

function makePoint(p, type, index, rng) {
  const [name, unit, thresholds] = definitions[type];
  const id = `${type}-${String(index + 1).padStart(2, "0")}`;
  const location = p.route[index % p.route.length].map((v) => v + (rng() - 0.5) * 0.0032);
  const target = thresholds[0] * (targetFactors[p.id][id] ?? (0.28 + rng() * 0.51));
  const interval = p.id === "rail" ? STEP : HOUR;
  const point = { id, type, config: { name, unit, thresholds }, location, target, interval,
    zone: p.id === "mrt" ? ["G 站周邊", "區間軌道", "H 站開挖區"][index % 3] : `K 段 ${"ABC"[index % 3]} 區`,
    installed: `2025-05-${String(3 + index % 24).padStart(2, "0")}`,
    group: p.id === "rail" || ["RAIN", "WL", "TM"].includes(type) ? "iot" : "slope",
    offline: p.id === "mrt" ? id === "WL-04" : ["LT-30", "SM-12"].includes(id),
    scale: 0.83 + rng() * 0.35, history: [],
  };
  for (let time = START - 30 * DAY + interval; time <= START; time += interval) {
    point.history.push(sample(p, point, time, rng));
  }
  return point;
}

function sample(p, point, time, rng) {
  const age = (START - time) / HOUR;
  const interval = point.interval;
  let value;
  if (point.type === "RAIN") {
    value = (Math.max(0, 1 - Math.abs(age - 72) / 13) * 47
      + Math.max(0, 1 - Math.abs(age - 2) / 8) * 48) * point.scale * (0.94 + rng() * 0.12);
  } else {
    const progression = Math.min(1, Math.max(0, 1 - age / 680));
    value = point.target * (0.46 + 0.54 * progression) + (rng() - 0.5) * point.config.thresholds[0] * 0.013;
  }
  const stormLoss = p.id === "rail" && age >= 58 && age < 84 && rng() < 0.29;
  const backfill = stormLoss && rng() < 0.73;
  const flag = stormLoss ? (backfill ? "補傳" : "缺測") : "正常";
  if ((stormLoss && !backfill) || (point.offline && age < 5)) value = null;
  return { time, value: value == null ? null : round(value), amount: point.type === "RAIN" && value !== null ? value * interval / HOUR : 0,
    duration: interval, flag: value === null ? "缺測" : flag, receivedAt: backfill ? Math.max(time, START - 2 * DAY) : time };
}

for (const [index, p] of allProjects.entries()) {
  const rng = random(73108 + index * 179);
  p.points = p.id === "slope" ? legacy.points.map((point) => ({
    ...point, interval: HOUR, offline: point.latest.value === null,
  })) : Object.entries(sites[p.id]).flatMap(([type, count]) =>
    Array.from({ length: count }, (_, n) => makePoint(p, type, n, rng)));
  p.gauges = p.points.filter((point) => point.type === "RAIN");
  p.gateways = Array.from({ length: p.id === "rail" ? 3 : 2 }, (_, i) => ({
    id: `${p.number}-GW-${i + 1}`, zone: p.id === "mrt" ? ["G 站", "H 站"][i] : `${"ABC"[i]} 區`,
    model: p.id === "rail" ? "室外 LoRaWAN 閘道器" : "多通道資料閘道器",
    firmware: `2.4.${i + 1}`, battery: 12.6 - i * 0.4, rssi: -58 - i * 8, snr: 12 - i * 3,
  }));
  for (const [i, point] of p.points.entries()) {
    point.project = p.id;
    point.calibrated = `2026-${String(6 + i % 5).padStart(2, "0")}-${String(3 + i % 23).padStart(2, "0")}`;
    point.due = day(Date.parse(`${point.calibrated}T00:00:00+08:00`) + 180 * DAY);
    point.device = `ND-${String(i + 1).padStart(3, "0")}`;
    point.gateway = p.gateways[i % p.gateways.length].id;
    point.battery = point.offline ? 2.48 : round(3.34 + rng() * 0.47, 2);
    point.rssi = -65 - Math.floor(rng() * 44);
    point.snr = round(3 + rng() * 9, 1);
    point.gauge = p.gauges.reduce((best, item) => distance(point, best) < distance(point, item) ? best : item);
  }
}

function distance(a, b) {
  return Math.hypot(a.location[0] - b.location[0], (a.location[1] - b.location[1]) * 0.91);
}

const storageKey = "geotwin-round1-v1";
const clockKey = `${storageKey}-time`;
// Taiwan TM2 uses a 121° central meridian, a 0.9999 scale and 250 km false easting.
function tm2([lat, lng]) {
  const radians = Math.PI / 180;
  const phi = lat * radians;
  const a = 6378137;
  const f = 1 / 298.257222101;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const e4 = e2 ** 2;
  const e6 = e2 ** 3;
  const sin = Math.sin(phi);
  const cos = Math.cos(phi);
  const t = Math.tan(phi) ** 2;
  const c = ep2 * cos ** 2;
  const angle = (lng - 121) * radians * cos;
  const n = a / Math.sqrt(1 - e2 * sin ** 2);
  const meridian = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
    - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi)
    - 35 * e6 / 3072 * Math.sin(6 * phi));
  const x = 250000 + 0.9999 * n * (angle + (1 - t + c) * angle ** 3 / 6
    + (5 - 18 * t + t ** 2 + 72 * c - 58 * ep2) * angle ** 5 / 120);
  const y = 0.9999 * (meridian + n * Math.tan(phi) * (angle ** 2 / 2
    + (5 - t + 9 * c + 4 * c ** 2) * angle ** 4 / 24
    + (61 - 58 * t + t ** 2 + 600 * c - 330 * ep2) * angle ** 6 / 720));
  return [round(x), round(y)];
}
const seededEpochs = Object.fromEntries(allProjects.map((p, i) => {
  const rng = random(62372 + i);
  const points = p.points.filter(isVector);
  const base = points.map((point) => {
    const [x, y] = tm2(point.location);
    return { id: point.id, x, y, z: round(57 + i * 18 + rng() * 22) };
  });
  return [p.id, Array.from({ length: 5 }, (_, n) => ({
    id: `E-${String(n + 1).padStart(3, "0")}`, date: day(START - (4 - n) * 7 * DAY),
    instrument: p.id === "mrt" && n % 2 === 0 ? "全測站" : "GNSS",
    surveyor: ["林測量員", "陳測量員"][n % 2], status: n === 4 ? "審核中" : "已核定",
    points: base.map((point, k) => ({ id: point.id, x: round(point.x + n * (k % 2 ? -0.0006 : 0.0012)),
      y: round(point.y + n * 0.0008), z: round(point.z - n * (0.0009 + k * 0.00027)) })),
  }))];
}));

function defaultState() {
  const state = { thresholds: {}, alarms: {}, imports: {}, invalid: {}, notes: {}, matrix: {},
    schedules: {}, notificationLog: [], audit: [] };
  for (const p of allProjects) {
    state.matrix[p.id] = [1, 2, 3].map((level) => Object.fromEntries(recipients.map((role, i) =>
      [role, i < level ? channels.slice(0, level) : []])));
  }
  return state;
}
function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
export let state = read(storageKey, defaultState());
export let now = Math.max(START, Number(read(clockKey, START)) || START);
export function transact(change) {
  const next = structuredClone(read(storageKey, state));
  change(next);
  localStorage.setItem(storageKey, JSON.stringify(next));
  state = next;
}
export function reset() {
  localStorage.removeItem(storageKey);
  localStorage.removeItem(clockKey);
}
export function audit(next, p, user, action, subject) {
  next.audit.unshift({ project: p.id, user, action, subject, time: now });
}
export const management = (p, point) => state.thresholds[pointKey(p, point)] ?? [...point.config.thresholds, round(point.config.thresholds[0] / 2, 2)];
export const isInvalid = (p, point, time) => state.invalid[pointKey(p, point)]?.[time];
export const levelFor = (value, thresholds) => thresholds.filter((v) => Math.abs(value) >= v).length;
export const latest = (point) => point.history.at(-1);
export function latestMeasurement(p, point) {
  if (point.type !== "PR") return latest(point);
  const e = epochs(p).findLast((epoch) => epoch.points.some((row) => row.id === point.id));
  if (!e) return { value: null, time: null };
  const result = compare(p, e, e.points.find((row) => row.id === point.id));
  return { value: result.magnitude, time: Date.parse(`${e.date}T09:00:00+08:00`), result };
}

export function rainfall(gauge, hours, end = now) {
  let total = 0;
  const cutoff = end - hours * HOUR;
  for (let i = gauge.history.length - 1; i >= 0; i--) {
    const sample = gauge.history[i];
    if (sample.time <= cutoff) break;
    const overlap = Math.min(end, sample.time) - Math.max(cutoff, sample.time - sample.duration);
    if (overlap > 0 && !isInvalid(projects[gauge.project], gauge, sample.time)) total += (sample.amount ?? 0) * overlap / sample.duration;
  }
  return total;
}
export const rainLevel = (gauge, time = now) => Math.max(...[1, 24].map((h) => levelFor(rainfall(gauge, h, time), rainCriteria[h])));
export function rate(p, point, sample = latest(point)) {
  if (sample.value === null || isInvalid(p, point, sample.time)) return null;
  const target = sample.time - DAY;
  const index = Math.floor((target - point.history[0].time) / point.interval);
  for (let i = Math.min(index, point.history.length - 1); i >= Math.max(0, index - 4); i--) {
    const prior = point.history[i];
    if (prior.value !== null && !isInvalid(p, point, prior.time) && prior.time < sample.time) {
      return round((sample.value - prior.value) * DAY / (sample.time - prior.time));
    }
  }
  return null;
}
export function status(p, point) {
  if (point.type === "PR") {
    const { result } = latestMeasurement(p, point);
    if (!result) return 4;
    const rapid = result.elapsedDays > 0 && result.previous
      && Math.hypot(...result.previous) / result.elapsedDays >= management(p, point)[3];
    return Math.max(result.level, rapid ? 1 : 0);
  }
  const sample = latest(point);
  if (sample.value === null) return 4;
  const valid = isInvalid(p, point, sample.time) ? point.history.findLast((s) => s.value !== null && !isInvalid(p, point, s.time)) : sample;
  if (!valid) return 4;
  const limits = management(p, point);
  return Math.max(levelFor(valid.value, limits.slice(0, 3)), Math.abs(rate(p, point, valid) ?? 0) >= limits[3] ? 1 : 0);
}
export function tally(p, points = p.points) {
  const counts = [0, 0, 0, 0, 0];
  for (const point of points) counts[status(p, point)]++;
  return counts;
}
export function completeness(p, point, date) {
  if (point.type === "PR") {
    const list = epochs(p).filter((e) => date ? e.date === date : e.date >= day(now - 7 * DAY) && e.date <= day(now));
    const valid = list.filter((e) => e.points.some((row) => row.id === point.id)).length;
    return { percent: list.length ? valid / list.length * 100 : 100, total: list.length, valid, recovered: 0 };
  }
  const cutoff = date ? Date.parse(`${date}T00:00:00+08:00`) : now - 7 * DAY;
  const end = date ? cutoff + DAY : now + 1;
  let total = 0;
  let valid = 0;
  let recovered = 0;
  for (let i = point.history.length - 1; i >= 0; i--) {
    const sample = point.history[i];
    if (sample.time < cutoff) break;
    if (sample.time >= end) continue;
    total++;
    if (sample.value !== null && !isInvalid(p, point, sample.time)) {
      valid++;
      if (sample.flag === "補傳") recovered++;
    }
  }
  return { percent: total ? (valid * 100 / total) : 0, total, valid, recovered };
}
export const projectCompleteness = (p) => p.points.reduce((sum, point) => sum + completeness(p, point).percent, 0) / p.points.length;
export const epochs = (p) => [...seededEpochs[p.id], ...(state.imports[p.id] ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
export function compare(p, epoch, point) {
  const list = epochs(p);
  const index = list.findIndex((item) => item.id === epoch.id);
  const earlier = list.slice(0, index).flatMap((item) => {
    const reading = item.points.find((row) => row.id === point.id);
    return reading ? [{ reading, date: item.date }] : [];
  });
  const delta = (base) => base ? ["x", "y", "z"].map((axis) => round((point[axis] - base[axis]) * 1000, 2)) : null;
  const baseline = delta(earlier[0]?.reading ?? point);
  const priorEpoch = earlier.at(-1);
  const previous = delta(priorEpoch?.reading);
  const elapsedDays = priorEpoch ? (Date.parse(epoch.date) - Date.parse(priorEpoch.date)) / DAY : 0;
  const magnitude = Math.hypot(...baseline);
  const instrument = p.points.find((item) => item.id === point.id);
  return { baseline, previous, magnitude, elapsedDays, level: instrument ? levelFor(magnitude, management(p, instrument).slice(0, 3)) : null };
}
export function vector(point, value) {
  return [value * 0.69, value * (Number(point.id.split("-").at(-1)) % 2 ? 0.48 : -0.48), value * -0.54].map((n) => round(n, 2));
}
export function pointVector(p, point) {
  if (point.type === "PR") {
    const epoch = epochs(p).filter((e) => e.points.some((row) => row.id === point.id)).at(-1);
    if (epoch) return compare(p, epoch, epoch.points.find((row) => row.id === point.id)).baseline;
  }
  const valid = point.history.findLast((s) => s.value !== null && !isInvalid(p, point, s.time));
  return vector(point, valid?.value ?? 0);
}

function appendSamples() {
  for (const [i, p] of allProjects.entries()) {
    for (const [n, point] of p.points.entries()) {
      const first = point.history[0].time;
      const cutoff = now - 30 * DAY;
      let start = Math.max(latest(point).time + point.interval, START + Math.ceil((cutoff - START) / point.interval) * point.interval);
      if (start > now) continue;
      for (; start <= now; start += point.interval) {
        const rng = random(49271 + 719 * n + 1779 * i + Math.floor((start - START) / STEP) * 997);
        point.history.push(sample(p, point, start, rng));
      }
      if (first < cutoff) {
        const keep = point.history.findIndex((s) => s.time > cutoff);
        if (keep > 0) point.history.splice(0, keep);
      }
    }
  }
}
const alertsFor = (p, point) => {
  const level = status(p, point);
  const rain = point.type === "RAIN" ? rainLevel(point) : 0;
  return [["instrument", point.type === "RAIN" && level !== 4 ? 0 : level, latestMeasurement(p, point).value], ["rain", rain, point.type === "RAIN" ? rainfall(point, 24) : 0]];
};
export const active = (alarm) => alarm.stage === "new" || alarm.stage === "ack";
export const alarms = (p) => Object.values(state.alarms).filter((a) => !p || a.project === p.id).sort((a, b) => b.time - a.time || b.level - a.level);
function addNotifications(next, alarm) {
  const group = next.matrix[alarm.project][Math.min(alarm.level, 3) - 1];
  for (const [role, selected] of Object.entries(group)) {
    for (const channel of selected) next.notificationLog.unshift({ project: alarm.project, alarm: alarm.id,
      point: alarm.point, level: alarm.level, role, channel, time: alarm.time,
      delivery: (alarm.point.charCodeAt(0) + channel.length + role.length) % 7 === 0 ? "傳送失敗" : "已送達" });
  }
}
export function reconcile() {
  state = read(storageKey, state);
  const additions = [];
  const lastByType = new Map();
  for (const alarm of Object.values(state.alarms)) {
    const key = `${alarm.project}/${alarm.point}/${alarm.kind}/`;
    if ((lastByType.get(key)?.sequence ?? 0) < alarm.sequence) lastByType.set(key, alarm);
  }
  for (const p of allProjects) for (const point of p.points) {
    for (const [kind, level, value] of alertsFor(p, point)) {
      const prefix = `${p.id}/${point.id}/${kind}/`;
      const previous = lastByType.get(prefix);
      if (!level && !previous) continue;
      if (previous?.condition === level) continue;
      if (previous && active(previous) && level) {
        // 同一支儀器已有處置中的警報：在原警報單上更新，不重複開單；等級升高才需重新確認。
        additions.push({ p, point, previous, update: true, kind, level, value });
        continue;
      }
      const id = prefix + ((previous?.sequence ?? 0) + 1);
      additions.push({ p, point, previous, id, kind, level, value });
    }
  }
  if (!additions.length) return;
  transact((next) => {
    for (const { p, point, previous, id, kind, level, value, update } of additions) {
      if (update) {
        const old = next.alarms[previous.id];
        const up = level > old.level && level !== 4;
        old.condition = level;
        old.value = value;
        if (up) { old.level = level; old.stage = "new"; old.time = now; }
        old.timeline.push({ user: "監測系統", time: now, action: up ? "等級升高" : "條件更新",
          note: up ? `升級為${statuses[level][0]}，請重新確認處置。` : `目前為${statuses[level][0]}。` });
        if (up) addNotifications(next, old);
        continue;
      }
      const message = kind === "rain" ? `道路累積雨量達${statuses[level][0]}值${level === 3 ? "，建議封路" : ""}（示範值）。`
        : level === 4 ? "通訊中斷，暫無最新讀值。" : `${point.config.name}達${statuses[level][0]}條件。`;
      if (previous) {
        const old = next.alarms[previous.id];
        const before = old.condition;
        old.condition = level;
        if (before && active(old)) {
          const escalated = level > old.level;
          if (escalated) {
            old.level = level;
            old.value = value;
            old.message = message;
            old.stage = "new";
            addNotifications(next, { ...old, time: now });
          }
          old.timeline.push({ user: "監測系統", time: now, action: escalated ? "警報升級" : "條件更新",
            note: escalated ? message : level ? `目前為${statuses[level][0]}，請覆核處置。` : "讀值已恢復正常，請覆核後結案。" });
          continue;
        }
        if (before && level <= before) continue;
      }
      if (!level) continue;
      const alarm = { id, sequence: (previous?.sequence ?? 0) + 1, project: p.id, point: point.id,
        type: point.config.name, time: now, level, value, kind, message, stage: "new", condition: level,
        timeline: [{ user: "監測系統", time: now, action: "新觸發", note: message }] };
      next.alarms[id] = alarm;
      addNotifications(next, alarm);
    }
  });
}
export function advance() {
  const storedTime = Number(read(clockKey, START));
  now = storedTime > now ? storedTime : now + STEP;
  appendSamples();
  try { localStorage.setItem(clockKey, String(now)); reconcile(); }
  catch { /* Live readings remain available if browser storage is full. */ }
}
appendSamples();
try { reconcile(); triageSeed(); } catch { /* The application can still render in read-only storage conditions. */ }

// 首次載入時模擬「值班工程師已處理過的歷史警報」，只留下需要立即處置的警報為待確認。
function triageSeed() {
  if (state.seeded) return;
  transact((next) => {
    next.seeded = true;
    const keepFirstAlert = new Set();
    for (const alarm of Object.values(next.alarms).sort((a, b) => b.level - a.level)) {
      if (alarm.stage !== "new") continue;
      const keep = alarm.kind === "instrument" && (alarm.level === 3 || (alarm.level === 2 && !keepFirstAlert.has(alarm.project)));
      if (alarm.level === 2 && keep) keepFirstAlert.add(alarm.project);
      if (keep) continue;
      alarm.stage = "ack";
      alarm.timeline.push({ user: "值班工程師（示範）", time: alarm.time + 40 * 60 * 1000, action: "已確認",
        note: alarm.level === 4 ? "已派員檢查通訊模組與電池，待現場回報。" : alarm.kind === "rain" ? "已通知養護單位加強巡查，持續觀察雨勢。" : "已現場巡查，變位趨勢持續觀察中。" });
    }
  });
}
