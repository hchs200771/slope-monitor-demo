(() => {
  "use strict";

  const HOUR = 3_600_000;
  const STATUSES = [
    { id: "normal", label: "正常", color: "#1aa574" },
    { id: "watch", label: "注意", color: "#e5ab24" },
    { id: "warning", label: "警戒", color: "#ed813d" },
    { id: "action", label: "行動", color: "#dc4b58" },
    { id: "offline", label: "離線", color: "#8c99ab" },
  ];
  const TYPES = {
    RAIN: { name: "雨量計", unit: "mm", count: 3, thresholds: [18, 30, 45] },
    TM: { name: "地表傾斜計", unit: "秒", count: 7, thresholds: [35, 55, 75] },
    SAA: { name: "陣列式位移計", unit: "mm", count: 6, thresholds: [12, 18, 25] },
    IPI: { name: "孔內傾斜管", unit: "mm", count: 6, thresholds: [10, 16, 22] },
    WL: { name: "水位計", unit: "m", count: 5, thresholds: [3.2, 4.2, 5] },
    GNSS: { name: "衛星定位位移", unit: "mm", count: 6, thresholds: [15, 24, 32] },
    EXT: { name: "伸縮計", unit: "mm", count: 5, thresholds: [8, 13, 19] },
    CCTV: { name: "CCTV 影像點", unit: "%", count: 2, thresholds: [5, 12, 25] },
  };
  const ROAD = [
    [24.4650, 120.8555], [24.4657, 120.8569], [24.4660, 120.8584],
    [24.4659, 120.8594], [24.4657, 120.8602], [24.4656, 120.8617],
    [24.4653, 120.8631], [24.4654, 120.8640], [24.4660, 120.8647],
    [24.4666, 120.8657], [24.4669, 120.8663], [24.4668, 120.8675],
  ];
  const ZONES = [
    { name: "A 區", start: 1, end: 4, color: "#3383d2" },
    { name: "B 區", start: 4, end: 7, color: "#168980" },
    { name: "C 區", start: 7, end: 10, color: "#7b65c4" },
  ].map((zone) => {
    const edge = ROAD.slice(zone.start, zone.end + 1);
    return {
      ...zone,
      polygon: [...edge, ...edge.map(([lat, lng]) => [lat + 0.00145, lng - 0.0003]).reverse()],
      center: [edge[2][0] + 0.0012, edge[2][1] - 0.00022],
    };
  });
  const STORMS = [
    { age: 563, width: 10, intensity: 13 },
    { age: 288, width: 13, intensity: 17 },
    { age: 11, width: 8.4, intensity: 22 },
  ];
  const LATEST_TARGETS = {
    "TM-02": 44, "WL-03": 3.65, "GNSS-05": 19,
    "SAA-02": 21, "EXT-04": 15, "IPI-03": 25,
  };
  const DISCONNECTED = new Set(["TM-07", "CCTV-02"]);

  function seededRandom(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function initialise(startedAt = Date.now()) {
    const random = seededRandom(629418);
    const points = [];
    const events = [];
    let updatedAt = startedAt;
    let tick = 0;
    let eventId = 0;

    function rainIntensity(age, scale) {
      const rainfall = STORMS.reduce((sum, storm) => {
        const phase = Math.max(0, 1 - Math.abs(age - storm.age) / storm.width);
        return sum + storm.intensity * phase ** 1.25;
      }, 0);
      return rainfall ? rainfall * scale * (0.82 + random() * 0.36) : 0;
    }

    function response(age, type) {
      return STORMS.reduce((sum, storm, index) => {
        const lag = type === "WL" ? 2 : 4;
        const elapsed = storm.age - lag - age;
        if (type === "WL") {
          return sum + (elapsed > -4 ? Math.exp(-Math.abs(elapsed) / (elapsed < 0 ? 4 : 25)) : 0);
        }
        return sum + (index + 1) * Math.max(0, Math.min(1, (elapsed + 3) / 15)) / 6;
      }, 0);
    }

    function status(point, sample = point.latest) {
      if (sample.value === null) return 4;
      return point.config.thresholds.filter((threshold) => sample.value >= threshold).length;
    }

    function record(point, reading, previous, reminder = false) {
      const level = status(point, reading);
      const label = STATUSES[level].label;
      const message = level === 4 ? "通訊中斷，暫無最新讀值。"
        : level === 0 ? "讀值已恢復至正常範圍。"
          : reminder ? `讀值持續高於${label}門檻，目前為 ${reading.value.toFixed(2)} ${point.config.unit}。`
            : `讀值${level > previous ? "達到" : "回落至"}${label}門檻，目前為 ${reading.value.toFixed(2)} ${point.config.unit}。`;
      events.push({ key: ++eventId, time: reading.time, point, level, message });
    }

    for (const [type, config] of Object.entries(TYPES)) {
      for (let index = 0; index < config.count; index++) {
        const id = `${type}-${String(index + 1).padStart(2, "0")}`;
        const zone = ZONES[(index + (type === "RAIN" ? 0 : points.length - index)) % ZONES.length];
        const position = zone.start + 0.22 + random() * (zone.end - zone.start - 0.44);
        const segment = Math.floor(position);
        const weight = position - segment;
        const setback = (0.10 + random() * 0.80);
        const location = ROAD[segment].map((value, axis) => value + weight * (ROAD[segment + 1][axis] - value)
          + setback * (axis ? -0.0003 : 0.00145));
        const target = LATEST_TARGETS[id] ?? config.thresholds[0] * (0.32 + random() * 0.34);
        const scale = 0.66 + random() * 0.47;
        const baseline = target * (type === "WL" ? 0.57 : 0.22);
        const point = {
          id, type, config, zone: zone.name, location, target, scale,
          installed: `2025-${String(4 + Math.floor(random() * 3)).padStart(2, "0")}-${String(3 + Math.floor(random() * 24)).padStart(2, "0")}`,
          group: ["RAIN", "WL", "GNSS", "CCTV"].includes(type) ? "iot" : "slope",
          history: [],
        };
        let previous = 0;
        for (let age = 719; age >= 0; age--) {
          const time = startedAt - age * HOUR;
          const progress = 1 - age / 719;
          const stormResponse = response(age, type) / response(0, type);
          const trend = type === "WL" ? stormResponse : 0.38 * progress + 0.62 * stormResponse;
          const noise = age ? (random() - 0.5) * config.thresholds[0] * 0.027 : 0;
          let value = Math.max(0, baseline + (target - baseline) * trend + noise);
          if (type === "CCTV") value = target + noise;
          if (type === "RAIN") value = rainIntensity(age, scale);
          if (DISCONNECTED.has(id) && age < (type === "CCTV" ? 2 : 4)) value = null;
          const sample = { time, value, duration: HOUR, amount: type === "RAIN" ? value : 0 };
          point.history.push(sample);
          const level = status(point, sample);
          if (level !== previous) record(point, sample, previous);
          previous = level;
        }
        point.latest = point.history.at(-1);
        points.push(point);
      }
    }

    const gauges = points.filter((point) => point.type === "RAIN");
    const distance = (first, second) => (first[0] - second[0]) ** 2 + (0.91 * (first[1] - second[1])) ** 2;
    for (const point of points) {
      point.gauge = gauges.reduce((nearest, gauge) =>
        distance(point.location, gauge.location) < distance(point.location, nearest.location) ? gauge : nearest);
    }
    events.sort((first, second) => first.time - second.time || first.key - second.key);

    function advance(time = Date.now()) {
      const duration = time - updatedAt;
      if (duration <= 0) return;
      updatedAt = time;
      tick++;
      const previousEventCount = events.length;
      for (const point of points) {
        const previous = status(point);
        let value = point.latest.value;
        if (point.type === "RAIN") {
          value = Math.max(0, (point.latest.value * 0.8 + random() * 0.18) * (point.scale + 0.15));
        } else if (value !== null) {
          value = Math.max(0, value + (point.target - value) * 0.12
            + (random() - 0.48) * point.config.thresholds[0] * 0.014);
        }
        const reading = { time, value, duration, amount: point.type === "RAIN" ? value * duration / HOUR : 0 };
        point.latest = reading;
        point.history.push(reading);
        const cutoff = time - 720 * HOUR;
        while (point.history[0].time <= cutoff) point.history.shift();
        if (status(point) !== previous) record(point, reading, previous);
      }
      if (tick % 12 === 0 && events.length === previousEventCount) {
        const active = points.filter((point) => status(point) > 0 && status(point) < 4);
        if (active.length) {
          const point = active[Math.floor(random() * active.length)];
          record(point, point.latest, status(point), true);
        }
      }
    }

    function rainfall(gauge, hours) {
      const cutoff = updatedAt - hours * HOUR;
      let total = 0;
      for (let index = gauge.history.length - 1; index >= 0; index--) {
        const reading = gauge.history[index];
        if (reading.time <= cutoff) break;
        total += reading.amount * Math.min(1, (reading.time - cutoff) / reading.duration);
      }
      return total;
    }

    function chartData(point, hours) {
      const cutoff = updatedAt - hours * HOUR;
      const bucket = (time) => Math.ceil((time - startedAt) / HOUR);
      const values = new Map();
      const rain = new Map();
      for (let index = point.history.length - 1; index >= 0; index--) {
        const reading = point.history[index];
        if (reading.time <= cutoff) break;
        const key = bucket(reading.time);
        if (!values.has(key)) values.set(key, [reading.time, reading.value]);
      }
      for (let index = point.gauge.history.length - 1; index >= 0; index--) {
        const reading = point.gauge.history[index];
        if (reading.time <= cutoff) break;
        const key = bucket(reading.time);
        rain.set(key, (rain.get(key) || 0) + reading.amount * Math.min(1, (reading.time - cutoff) / reading.duration));
      }
      return {
        values: [...values.values()].reverse(),
        rain: [...values].reverse().map(([key, [time]]) => [time, Number((rain.get(key) || 0).toFixed(2))]),
      };
    }

    return { points, gauges, events, status, advance, rainfall, chartData, get updatedAt() { return updatedAt; } };
  }

  window.SlopeData = { initialise, STATUSES, TYPES, ROAD, ZONES };
})();
