// Synthetic (示意) external layers per project. Production: 地調中心 / 國土署 開放資料.
// Coordinates are [lat, lng]. Deterministic, positioned relative to project center.

const off = (c, dLat, dLng) => [+(c[0] + dLat).toFixed(6), +(c[1] + dLng).toFixed(6)];
const box = (c, lat0, lng0, lat1, lng1) => [off(c, lat0, lng0), off(c, lat0, lng1), off(c, lat1, lng1), off(c, lat1, lng0)];

export const LAYER_META = {
  fault: { name: '活動斷層', source: '經濟部地質調查及礦業管理中心（示意）', color: '#d32f2f' },
  liquefaction: { name: '土壤液化潛勢', source: '經濟部地質調查及礦業管理中心（示意）', levels: { 高: '#e53935', 中: '#fb8c00', 低: '#fdd835' } },
  landslide: { name: '山崩與地滑地質敏感區', source: '經濟部地質調查及礦業管理中心（示意）', color: '#8e24aa' },
  zoning: { name: '都市計畫使用分區', source: '內政部國土管理署（示意）', classes: { 住宅區: '#ffd54f', 商業區: '#ef5350', 工業區: '#8d6e63', 公共設施: '#42a5f5', 農業區: '#9ccc65', 保護區: '#2e7d32' } },
};

export function getExternalLayers(projectId, center) {
  const c = center;
  const isUrban = projectId === 'mrt';
  return {
    note: '示意資料，正式版介接地調中心／國土署開放資料',
    faults: [
      { id: 'F1', name: isUrban ? '示範斷層（第二類活動斷層）' : '示範山腳斷層（第一類活動斷層）', category: isUrban ? '第二類' : '第一類',
        line: [off(c, -0.03, -0.012), off(c, -0.01, -0.006), off(c, 0.008, -0.004), off(c, 0.03, 0.002)] },
    ],
    liquefaction: isUrban
      ? [
        { id: 'LQ1', level: '高', polygon: box(c, -0.006, -0.02, 0.0, -0.008) },
        { id: 'LQ2', level: '中', polygon: box(c, -0.004, -0.008, 0.004, 0.004) },
        { id: 'LQ3', level: '低', polygon: box(c, 0.002, 0.004, 0.009, 0.016) },
      ]
      : [{ id: 'LQ1', level: '低', polygon: box(c, -0.012, -0.03, -0.006, -0.01) }],
    landslide: isUrban
      ? []
      : [
        { id: 'LS1', name: '山崩與地滑地質敏感區 L0001（示意）', polygon: [off(c, -0.0045, -0.018), off(c, 0.0005, -0.016), off(c, 0.004, -0.004), off(c, 0.0035, 0.003), off(c, -0.001, 0.0), off(c, -0.004, -0.01)] },
        { id: 'LS2', name: '順向坡（示意）', polygon: [off(c, 0.001, 0.002), off(c, 0.0055, 0.003), off(c, 0.006, 0.012), off(c, 0.002, 0.011)] },
      ],
    zoning: isUrban
      ? [
        { id: 'Z1', cls: '商業區', polygon: box(c, -0.0045, -0.016, -0.0015, -0.011) },
        { id: 'Z2', cls: '住宅區', polygon: box(c, -0.0015, -0.011, 0.0025, -0.003) },
        { id: 'Z3', cls: '公共設施', polygon: box(c, 0.0, -0.003, 0.003, 0.001) },
        { id: 'Z4', cls: '住宅區', polygon: box(c, 0.0015, 0.001, 0.006, 0.008) },
        { id: 'Z5', cls: '商業區', polygon: box(c, 0.0025, -0.0035, 0.0055, 0.001) },
      ]
      : [
        { id: 'Z1', cls: '保護區', polygon: box(c, -0.008, -0.03, 0.008, -0.002) },
        { id: 'Z2', cls: '農業區', polygon: box(c, -0.012, -0.002, -0.004, 0.015) },
      ],
  };
}

// Distance in meters (haversine) and helpers for spatial queries.
export function distM(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toR, dLng = (b[1] - a[1]) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function distToLineM(p, line) {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const ax = a[1], ay = a[0], bx = b[1], by = b[0], px = p[1], py = p[0];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, distM(p, [ay + t * dy, ax + t * dx]));
  }
  return best;
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > p[0]) !== (yj > p[0]) && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
