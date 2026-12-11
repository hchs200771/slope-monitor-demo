import { allProjects, projects, status, statuses, isVector, pointVector, rainLevel, rainfall, latestMeasurement } from "./model.js";
import { $, card, legend, icon, href, button, empty } from "./ui.js";

export function mapCard(portal = false) {
  return card(portal ? "臺灣專案分布" : "工區監測地圖",
    `<div id="site-map" class="site-map ${portal ? "portal-map" : ""}" aria-label="${portal ? "臺灣專案位置地圖" : "工區監測點位地圖"}"></div><footer class="map-foot">${legend()}<span>${portal ? "選取標記以開啟專案" : "位移向量放大 10,000 倍 · 箭頭指向移動方向"}</span></footer>`,
    { icon: "pin", action: button(`${icon("target")} ${portal ? "定位臺灣" : "定位工區"}`, 'id="recenter"') });
}

const rainScale = [[0, "#e5f5fa"], [1, "#a8e4ef"], [10, "#5ccbe2"], [30, "#3689ce"], [50, "#30b391"], [80, "#eee04d"], [130, "#ed8a42"], [200, "#ce515f"]];
const vectorFactor = 10_000;
const rollup = (p) => {
  const levels = p.points.map((pt) => status(p, pt));
  return Math.max(0, ...levels.filter((v) => v < 4), ...p.gauges.map((g) => rainLevel(g)));
};
export { rollup };

export function mountMap(p) {
  const element = $("#site-map");
  if (!element) return {};
  if (!window.L) {
    element.innerHTML = empty("地圖元件暫時無法載入。");
    $("#recenter").disabled = true;
    return {};
  }
  const map = L.map(element, { zoomControl: false, scrollWheelZoom: false, zoomSnap: 0.25 });
  map.attributionControl.setPrefix(false);
  const nlsc = '<a href="https://maps.nlsc.gov.tw/">國土測繪中心</a>';
  const tile = (layer) => L.tileLayer(`https://wmts.nlsc.gov.tw/wmts/${layer}/default/GoogleMapsCompatible/{z}/{y}/{x}`, { maxNativeZoom: 19, maxZoom: 20, attribution: nlsc });
  const emap = tile("EMAP");
  const photo = tile("PHOTO2");
  const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxNativeZoom: 19, maxZoom: 20, attribution: '© <a href="https://www.openstreetmap.org/copyright">開放街圖貢獻者</a>' });
  const overlays = {};
  const vectors = L.layerGroup();
  const rainGrid = L.layerGroup();
  const markers = [];
  const vectorLayers = [];
  recenter();
  if (!p) {
    for (const project of allProjects) {
      const marker = L.marker(project.location, { icon: projectIcon(project), title: project.name, alt: project.name }).addTo(map);
      marker.bindTooltip(project.name, { direction: "top", offset: [0, -17] });
      marker.getElement().setAttribute("aria-label", project.name);
      marker.on("click", () => { location.hash = href(project); });
      markers.push([project, marker]);
    }
  } else {
    L.polyline(p.route, { color: "#fff", weight: 9, opacity: 0.9, interactive: false }).addTo(map);
    L.polyline(p.route, { color: p.id === "mrt" ? "#6750aa" : "#385673", weight: 5, opacity: 0.92, interactive: false }).addTo(map);
    for (const zone of p.zones ?? []) {
      L.polygon(zone.polygon, { color: zone.color, weight: 2, dashArray: "5 4", fillOpacity: 0.15, interactive: false }).addTo(map);
      const label = L.tooltip({ permanent: true, direction: "center", className: "zone-label" }).setLatLng(zone.center).setContent(zone.name);
      label.addTo(map);
    }
    for (const [name, lat, lng] of p.stations ?? []) {
      L.marker([lat, lng], { icon: L.divIcon({ className: "station-marker", html: name, iconSize: [34, 24], iconAnchor: [17, 12] }), keyboard: false }).addTo(map);
      for (let n = 0; n < 3; n++) {
        const y = lat + (n % 2 ? -0.00085 : 0.00053);
        const x = lng + (n - 1) * 0.00072;
        L.rectangle([[y, x], [y + 0.00034, x + 0.00043]], { color: "#786b96", weight: 1, fillOpacity: 0.35 }).bindTooltip(`鄰近建物 ${name[0]}-${n + 1}`).addTo(map);
      }
    }
    for (const point of p.points) {
      const marker = L.circleMarker(point.location, markerStyle(p, point)).addTo(map)
        .bindTooltip(markerText(p, point), { direction: "top", offset: [0, -5] });
      const open = () => { location.hash = href(p, "points", point.id); };
      marker.on("click", open);
      const markerElement = marker.getElement();
      markerElement.setAttribute("tabindex", "0");
      markerElement.setAttribute("role", "link");
      markerElement.setAttribute("aria-label", markerText(p, point));
      markerElement.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
      markers.push([point, marker]);
      if (isVector(point)) {
        vectorLayers.push([point, L.polyline([], { color: "#5d38a3", weight: 2, interactive: false }).addTo(vectors),
          L.marker(point.location, { interactive: false, keyboard: false, icon: L.divIcon({ className: "vector-tip" }) }).addTo(vectors)]);
      }
    }
    overlays["水平位移向量"] = vectors.addTo(map);
    overlays["24 小時累積雨量"] = rainGrid;
    const points = p.route;
    const lat = Math.min(...points.map((site) => site[0])) - 0.004;
    const lng = Math.min(...points.map((site) => site[1])) - 0.005;
    const spanLat = Math.max(...points.map((site) => site[0])) - lat + 0.005;
    const spanLng = Math.max(...points.map((site) => site[1])) - lng + 0.005;
    for (let y = 0; y < 12; y++) for (let x = 0; x < 16; x++) {
      const corner = (dy, dx) => [lat + (y + dy) * spanLat / 12, lng + (x + dx) * spanLng / 16];
      L.rectangle([corner(0, 0), corner(1, 1)], { stroke: false, fillOpacity: 0.31, interactive: false }).addTo(rainGrid);
    }
    const rainLegend = L.control({ position: "bottomright" });
    rainLegend.onAdd = () => {
      const element = L.DomUtil.create("div", "rain-legend");
      element.innerHTML = `<strong>24 小時累積雨量（mm）</strong><div class="rain-steps">${rainScale.map(([n, color]) => `<span style="border-color:${color}">${n}</span>`).join("")}</div>`;
      return element;
    };
    rainGrid.on("add", () => { refresh(); rainLegend.addTo(map); });
    rainGrid.on("remove", () => rainLegend.remove());
  }
  function refresh() {
    for (const [item, marker] of markers) {
      if (!p) {
        const color = statuses[rollup(item)][1];
        marker.getElement()?.style.setProperty("--site-color", color);
        continue;
      }
      marker.setStyle(markerStyle(p, item));
      marker.setTooltipContent(markerText(p, item));
      marker.getElement()?.setAttribute("aria-label", markerText(p, item));
    }
    for (const [point, line, arrow] of vectorLayers) {
      const [east, north] = pointVector(p, point);
      const [lat, lng] = point.location;
      const end = [lat + north * vectorFactor / 111_320_000, lng + east * vectorFactor / (111_320_000 * Math.cos(lat * Math.PI / 180))];
      line.setLatLngs(east || north ? [point.location, end] : []);
      arrow.setLatLng(end);
      const rotation = Math.atan2(east, north) * 180 / Math.PI;
      const arrowIcon = L.divIcon({ className: "vector-tip", iconSize: [12, 12], iconAnchor: [6, 6],
        html: east || north ? `<span style="transform:rotate(${rotation}deg)">▲</span>` : "" });
      arrow.setIcon(arrowIcon);
    }
    if (p && map.hasLayer(rainGrid)) {
      const gauges = p.gauges.map((g) => [g.location, rainfall(g, 24)]);
      rainGrid.eachLayer((cell) => {
        const { lat, lng } = cell.getBounds().getCenter();
        const weighted = gauges.map(([[y, x], val]) => [val, 1 / Math.max(0.00000012, (lat - y) ** 2 + ((lng - x) * 0.91) ** 2)]);
        const average = weighted.reduce((sum, [val, weight]) => sum + val * weight, 0) / weighted.reduce((sum, [, weight]) => sum + weight, 0);
        cell.setStyle({ fillColor: rainScale.findLast(([level]) => average >= level)?.[1] ?? rainScale[0][1] });
      });
    }
  }
  function recenter() {
    if (p) map.fitBounds([...p.route, ...p.points.map((point) => point.location)], { padding: [23, 24], maxZoom: 16 });
    else map.fitBounds([[21.94, 120.04], [25.36, 122.17]], { padding: [12, 12] });
  }
  L.control.zoom({ zoomInTitle: "放大地圖", zoomOutTitle: "縮小地圖" }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);
  const layers = L.control.layers({ "通用電子地圖": emap, "國土測繪中心空照圖": photo, "開放街圖": osm }, overlays).addTo(map);
  const toggle = $(".leaflet-control-layers-toggle", layers.getContainer());
  toggle.title = "地圖圖層";
  toggle.setAttribute("aria-label", "地圖圖層");
  toggle.innerHTML = icon("layers");
  for (const layer of [emap, photo]) {
    let loaded = 0;
    layer.on("loading", () => { loaded = 0; });
    layer.on("tileload", () => { loaded++; });
    layer.on("load", () => {
      if (!loaded && map.hasLayer(layer)) {
        map.removeLayer(layer);
        osm.addTo(map);
      }
    });
  }
  emap.addTo(map);
  refresh();
  $("#recenter").onclick = recenter;
  const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
  observer.observe(element);
  return { refresh, dispose() { observer.disconnect(); map.remove(); } };
}

function markerStyle(p, pt) {
  const level = status(p, pt);
  return { radius: level === 3 ? 8 : 5.5, color: "#fff", weight: 1.7, fillColor: statuses[level][1], fillOpacity: 1 };
}
function markerText(p, pt) {
  const value = latestMeasurement(p, pt).value;
  return `${pt.id} · ${pt.config.name} · ${statuses[status(p, pt)][0]}${value == null ? "" : ` · ${value.toFixed(2)} ${pt.config.unit}`}`;
}
function projectIcon(project) {
  return L.divIcon({ className: "project-pin", iconSize: [35, 35], iconAnchor: [17, 17],
    html: `<span>${icon(project.id === projects.mrt.id ? "layers" : "mountain")}</span>` });
}
