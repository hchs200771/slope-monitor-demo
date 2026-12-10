(() => {
  "use strict";

  const { initialise, STATUSES, TYPES, ROAD, ZONES } = window.SlopeData;
  const model = initialise();
  const byId = (id) => document.getElementById(id);
  const shell = document.querySelector(".shell");
  const navigation = [...document.querySelectorAll("[data-view]")];
  const views = [...document.querySelectorAll(".view")];
  const detail = byId("detail");
  const markers = new Map();
  const pointsById = new Map(model.points.map((point) => [point.id, point]));
  const charts = {};
  const font = getComputedStyle(document.documentElement).fontFamily;
  const colors = ["#127353", "#815700", "#a54c19", "#a82740", "#52627a"];
  const backgrounds = ["#e5f6ee", "#fff4d4", "#ffecdf", "#fce7eb", "#edf1f6"];
  const compactDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
  const compactTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const dateTime = (time) => `${compactDay.format(time)} ${compactTime.format(time)}`;
  const chartTime = (time) => `${compactDay.format(time).slice(5)} ${compactTime.format(time).slice(0, 5)}`;
  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  let activeView = "";
  let map;
  let rainGrid;
  let selectedPoint;
  let hours = 720;
  let sortKey = "id";
  let sortAscending = true;
  let eventsRendered = -1;

  function statusPill(level) {
    const item = STATUSES[level];
    return `<span class="status-pill" style="--dot:${item.color};--pill-text:${colors[level]};--pill-bg:${backgrounds[level]}"><i></i>${item.label}</span>`;
  }

  function readingText(point) {
    if (point.latest.value === null) return "—";
    return `${point.latest.value.toFixed(2)} ${point.config.unit}`;
  }

  function pointButton(point) {
    return `<button type="button" class="point-link" data-open-point="${point.id}">${point.id}</button>`;
  }

  function tally(points) {
    const counts = STATUSES.map(() => 0);
    for (const point of points) counts[model.status(point)]++;
    return counts;
  }

  function clock() {
    const now = Date.now();
    byId("clock").dateTime = new Date(now).toISOString();
    byId("clock").textContent = dateTime(now);
    byId("updated").dateTime = new Date(model.updatedAt).toISOString();
    byId("updated").textContent = dateTime(model.updatedAt);
  }

  function setRows(id, html) {
    const container = byId(id);
    const focusedPoint = container.contains(document.activeElement) ? document.activeElement.dataset.openPoint : null;
    container.innerHTML = html;
    if (focusedPoint) container.querySelector(`[data-open-point="${focusedPoint}"]`)?.focus({ preventScroll: true });
  }

  function renderSummary() {
    const counts = tally(model.points);
    const maxRain = Math.max(...model.gauges.map((point) => model.rainfall(point, 24)));
    const metrics = [
      ["pin", "監測點位", model.points.length, "處", "#216cce", "#eaf3ff"],
      ["sensor", "正常運作", counts[0], "處", "#16855f", "#e6f6ef"],
      ["bell", "達警戒或行動", counts[2] + counts[3], "處", "#b85426", "#fff0e6"],
      ["rain", "24 小時最高雨量", maxRain.toFixed(1), "mm", "#3676bb", "#e9f3fd"],
    ];
    byId("metrics").innerHTML = metrics.map(([name, label, value, unit, color, background]) =>
      `<div class="metric" style="--metric-color:${color};--metric-bg:${background}">
        <span class="metric-icon">${icon(name)}</span>
        <div><span class="metric-label">${label}</span><strong class="metric-value">${value}</strong><span class="metric-unit">${unit}</span></div>
      </div>`).join("");

    function instrumentRow(name, total, levels) {
      return `<tr><td>${name}</td><td>${total}</td>${levels.map((count, index) =>
        `<td class="${count ? "" : "zero"}"${count ? ` style="color:${colors[index]}"` : ""}>${count}</td>`).join("")}</tr>`;
    }
    byId("instrument-body").innerHTML = Object.entries(TYPES).map(([id, type]) =>
      instrumentRow(type.name, type.count, tally(model.points.filter((point) => point.type === id))))
      .join("") + instrumentRow("合計", model.points.length, counts);
    const availability = (model.points.length - counts[4]) / model.points.length * 100;
    const batteryAnomalies = model.points.filter((point) => point.group === "iot" && model.status(point) === 4).length;
    const rows = [
      ["IoT Gateway 資料更新", `<span class="ok">已更新</span> · ${compactTime.format(model.updatedAt)}`],
      ["資料傳輸率", `${availability.toFixed(1)}%`],
      ["電池電壓異常", `<span class="watch-text">${batteryAnomalies} 台</span>`],
      ["通訊離線", `${counts[4]} 台`],
    ];
    byId("health-body").innerHTML = rows.map(([label, value]) =>
      `<tr><td>${label}</td><td class="health-value">${value}</td></tr>`).join("");
  }

  function chart(id, label) {
    if (!window.echarts) {
      byId(id).textContent = `${label}暫時無法載入。`;
      return null;
    }
    if (!charts[id]) {
      charts[id] = window.echarts.init(byId(id), null, { renderer: "canvas", locale: "ZH" });
    }
    return charts[id];
  }

  function renderDonuts() {
    for (const [id, group, label] of [["slope-chart", "slope", "邊坡測站"], ["iot-chart", "iot", "IoT 測站"]]) {
      const points = model.points.filter((point) => point.group === group);
      const counts = tally(points);
      byId(id).setAttribute("aria-label", `${label}，${counts.map((count, index) => `${STATUSES[index].label} ${count} 處`).join("，")}`);
      chart(id, label)?.setOption({
        animationDurationUpdate: 250,
        textStyle: { fontFamily: font },
        title: {
          text: String(points.length), subtext: "總點位", left: "center", top: "29%",
          padding: 0, itemGap: 2,
          textStyle: { color: "#1b3150", fontSize: 21, fontWeight: 800 },
          subtextStyle: { color: "#586b84", fontSize: 10 },
        },
        tooltip: { trigger: "item", formatter: "{b}：{c} 處（{d}%）" },
        series: [{
          type: "pie", radius: ["57%", "81%"], center: ["50%", "49%"], minShowLabelAngle: 360,
          label: { show: false }, labelLine: { show: false },
          itemStyle: { borderColor: "#fff", borderWidth: 2 },
          data: STATUSES.map((item, index) => ({ name: item.label, value: counts[index], itemStyle: { color: item.color } })),
        }],
      });
    }
  }

  const rainScale = [
    [0, "#e5f5fa"], [1, "#a8e4ef"], [10, "#5ccbe2"], [30, "#3689ce"],
    [50, "#30b391"], [80, "#eee04d"], [130, "#ed8a42"], [200, "#ce515f"],
  ];

  function updateRainGrid() {
    if (!rainGrid || !map.hasLayer(rainGrid)) return;
    const gaugeAmounts = model.gauges.map((gauge) => [gauge.location, model.rainfall(gauge, 24)]);
    rainGrid.eachLayer((cell) => {
      const center = cell.getBounds().getCenter();
      let weightedRain = 0;
      let weights = 0;
      for (const [[lat, lng], rain] of gaugeAmounts) {
        const weight = 1 / Math.max(0.00000012, (lat - center.lat) ** 2 + (0.91 * (lng - center.lng)) ** 2);
        weightedRain += weight * rain;
        weights += weight;
      }
      const attenuation = Math.max(0.35, 1 - Math.hypot((center.lat - 24.467) * 83, (center.lng - 120.862) * 61));
      const value = weightedRain / weights * attenuation;
      const [, color] = rainScale.findLast(([minimum]) => value >= minimum);
      cell.setStyle({ fillColor: color });
    });
  }

  function markerStyle(point) {
    const level = model.status(point);
    return {
      radius: level === 3 ? 8 : 6.5,
      color: "#fff", weight: 1.7,
      fillColor: STATUSES[level].color, fillOpacity: 1,
    };
  }

  function markerText(point) {
    return `${point.id} · ${point.config.name} · ${STATUSES[model.status(point)].label}`;
  }

  function updateMarkers() {
    for (const [point, marker] of markers) {
      const style = markerStyle(point);
      marker.setStyle(style);
      marker.setRadius(style.radius);
      marker.setTooltipContent(markerText(point));
      marker.getElement()?.setAttribute("aria-label", markerText(point));
    }
    updateRainGrid();
  }

  function focusMap() {
    map?.fitBounds(ZONES.flatMap((zone) => zone.polygon), { padding: [25, 25], maxZoom: 16 });
  }

  function initialiseMap() {
    const leaflet = window.L;
    if (!leaflet) {
      byId("map").innerHTML = '<p class="fallback-message">地圖暫時無法載入。</p>';
      byId("recenter").disabled = true;
      return;
    }
    map = leaflet.map("map", { zoomControl: false, scrollWheelZoom: false });
    map.attributionControl.setPrefix(false);
    const nlsc = '<a href="https://maps.nlsc.gov.tw/">國土測繪中心</a>';
    const wmts = (name) => leaflet.tileLayer(`https://wmts.nlsc.gov.tw/wmts/${name}/default/GoogleMapsCompatible/{z}/{y}/{x}`, {
      maxNativeZoom: 19, maxZoom: 20, attribution: nlsc,
    });
    const electronic = wmts("EMAP");
    const aerial = wmts("PHOTO2");
    const osm = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxNativeZoom: 19, maxZoom: 20,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap 貢獻者</a>',
    });

    leaflet.control.zoom({ zoomInTitle: "放大地圖", zoomOutTitle: "縮小地圖" }).addTo(map);
    leaflet.control.scale({ imperial: false }).addTo(map);
    focusMap();
    for (const layer of [electronic, aerial]) {
      let loaded = 0;
      layer.on("loading", () => { loaded = 0; });
      layer.on("tileload", () => { loaded++; });
      layer.on("load", () => {
        if (loaded === 0 && map.hasLayer(layer)) {
          map.removeLayer(layer);
          osm.addTo(map);
        }
      });
    }
    electronic.addTo(map);

    const rainPane = map.createPane("rain-grid");
    rainPane.style.zIndex = "375";
    rainPane.style.pointerEvents = "none";
    rainGrid = leaflet.layerGroup();
    for (let row = 0; row < 14; row++) {
      for (let column = 0; column < 19; column++) {
        const lat = 24.458 + row * 0.0017;
        const lng = 120.844 + column * 0.0019;
        leaflet.rectangle([[lat, lng], [lat + 0.0017, lng + 0.0019]], {
          pane: "rain-grid", stroke: false, fillOpacity: 0.39, interactive: false,
        }).addTo(rainGrid);
      }
    }
    const rainLegend = leaflet.control({ position: "bottomright" });
    rainLegend.onAdd = () => {
      const legend = leaflet.DomUtil.create("div", "rain-legend");
      legend.innerHTML = `<strong>24 小時累積雨量（mm）</strong>
        <div class="rain-steps">${rainScale.map(([, color]) => `<i style="background:${color}"></i>`).join("")}</div>
        <div class="rain-labels">${rainScale.map(([minimum]) => `<span>${minimum}</span>`).join("")}</div>`;
      return legend;
    };
    rainGrid.on("add", () => { updateRainGrid(); rainLegend.addTo(map); });
    rainGrid.on("remove", () => rainLegend.remove());

    const control = leaflet.control.layers({
      "國土測繪中心空照圖": aerial, "通用電子地圖": electronic, "OpenStreetMap": osm,
    }, { "24 小時累積雨量": rainGrid }).addTo(map);
    const layersButton = control.getContainer().querySelector(".leaflet-control-layers-toggle");
    layersButton.innerHTML = icon("layers");
    layersButton.title = "地圖圖層";
    layersButton.setAttribute("aria-label", "地圖圖層");

    leaflet.polyline(ROAD, { color: "#fff", weight: 7, opacity: 0.9, interactive: false }).addTo(map);
    leaflet.polyline(ROAD, { color: "#3a4f65", weight: 4, opacity: 0.87, interactive: false }).addTo(map);
    for (const zone of ZONES) {
      leaflet.polygon(zone.polygon, {
        color: zone.color, weight: 2, dashArray: "5 4", fillOpacity: 0.16, interactive: false,
      }).addTo(map);
      leaflet.tooltip({ permanent: true, direction: "center", className: "zone-label", opacity: 1 })
        .setLatLng(zone.center).setContent(zone.name).addTo(map);
    }
    for (const point of model.points) {
      const marker = leaflet.circleMarker(point.location, markerStyle(point)).addTo(map)
        .bindTooltip(markerText(point), { direction: "top", offset: [0, -5] })
        .on("click", () => openDetail(point));
      const element = marker.getElement();
      element.setAttribute("tabindex", "0");
      element.setAttribute("role", "button");
      element.setAttribute("aria-label", markerText(point));
      element.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openDetail(point);
        }
      });
      markers.set(point, marker);
    }
    byId("recenter").addEventListener("click", focusMap);
    let compactMap = byId("map").clientWidth < 500;
    new ResizeObserver(([{ contentRect }]) => {
      if (!contentRect.width) return;
      map.invalidateSize({ pan: false });
      const compact = contentRect.width < 500;
      if (compact !== compactMap) focusMap();
      compactMap = compact;
    }).observe(byId("map"));
  }

  function renderEvents() {
    if (eventsRendered === model.events.length) return;
    eventsRendered = model.events.length;
    const rows = [...model.events].reverse().map(({ time, point, level, message }) =>
      `<tr><td><time datetime="${new Date(time).toISOString()}">${dateTime(time)}</time></td>
        <td>${pointButton(point)}</td><td>${point.config.name}</td><td>${statusPill(level)}</td><td>${message}</td></tr>`);
    setRows("latest-events", rows.slice(0, 5).join(""));
    setRows("all-events", rows.join(""));
  }

  function renderPoints() {
    const search = byId("point-search").value.trim().toUpperCase();
    const type = byId("type-filter").value;
    const level = byId("status-filter").value;
    const filtered = model.points.filter((point) => point.id.includes(search)
      && (!type || point.type === type) && (!level || model.status(point) === Number(level)));
    function sortValue(point) {
      if (sortKey === "status") return model.status(point);
      if (sortKey === "value") return point.latest.value ?? -Infinity;
      if (sortKey === "type") return point.config.name;
      return point[sortKey];
    }
    filtered.sort((a, b) => {
      const left = sortValue(a);
      const right = sortValue(b);
      const comparison = typeof left === "string" ? left.localeCompare(right, "zh-Hant")
        : Number(left > right) - Number(left < right);
      return (sortAscending ? comparison : -comparison) || a.id.localeCompare(b.id);
    });
    byId("point-count").textContent = `共 ${filtered.length} 處`;
    setRows("points-body", filtered.map((point) =>
      `<tr data-point="${point.id}"><td>${pointButton(point)}</td><td>${point.config.name}</td><td>${point.zone}</td><td>${readingText(point)}</td><td>${statusPill(model.status(point))}</td></tr>`)
      .join("") || '<tr><td colspan="5" class="empty-row">找不到符合條件的點位</td></tr>');
    document.querySelectorAll("[data-sort]").forEach((button) => {
      const header = button.closest("th");
      if (button.dataset.sort === sortKey) header.setAttribute("aria-sort", sortAscending ? "ascending" : "descending");
      else header.removeAttribute("aria-sort");
    });
  }

  function renderRain() {
    const durations = [1, 3, 24];
    const amounts = model.gauges.map((point) => durations.map((duration) => Number(model.rainfall(point, duration).toFixed(2))));
    setRows("rain-body", model.gauges.map((point, index) =>
      `<tr><td>${pointButton(point)}</td><td>${point.zone}</td>${amounts[index].map((amount) => `<td>${amount.toFixed(2)}</td>`).join("")}</tr>`).join(""));
    chart("rain-chart", "累積雨量圖表")?.setOption({
      textStyle: { fontFamily: font, color: "#344b68" },
      color: ["#8ac9f3", "#4799ea", "#2365c2"],
      legend: { bottom: 0 },
      grid: { left: 12, right: 15, top: 30, bottom: 42, containLabel: true },
      tooltip: { trigger: "axis", valueFormatter: (value) => `${value} mm` },
      xAxis: { type: "category", data: model.gauges.map((point) => point.id) },
      yAxis: { type: "value", name: "mm", minInterval: 1, splitLine: { lineStyle: { color: "#e5edf5" } } },
      series: durations.map((duration, index) => ({
        name: `${duration} 小時`, type: "bar", barMaxWidth: 38, data: amounts.map((values) => values[index]),
      })),
    });
  }

  function renderDetail(reset = false) {
    const point = selectedPoint;
    if (!point || !detail.open) return;
    const unit = point.type === "TM" ? "秒（角秒）" : point.config.unit;
    const valueLabel = point.type === "CCTV" ? "影像封包遺失率" : "監測讀值";
    const fields = [
      ["區域", point.zone], ["座標（緯度，經度）", point.location.map((value) => value.toFixed(5)).join("，")],
      ["安裝日期", point.installed], ["狀態", statusPill(model.status(point))],
      [`目前${valueLabel}`, readingText(point)], ["量測單位", unit],
    ];
    byId("detail-meta").innerHTML = fields.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("");
    byId("detail-rain").textContent = `雨量來源：${point.gauge.id}（${point.gauge.zone}）`;
    const instance = chart("detail-chart", "監測趨勢圖");
    if (!instance) return;
    const data = model.chartData(point, hours);
    const series = [
      {
        name: valueLabel, type: "line", showSymbol: false, connectNulls: false, data: data.values,
        itemStyle: { color: "#246ad0" }, lineStyle: { width: 2 },
        markLine: {
          silent: true, symbol: "none",
          label: { formatter: "{b}", position: "insideEndTop", fontSize: 10 },
          data: point.config.thresholds.map((threshold, index) => ({
            name: STATUSES[index + 1].label, yAxis: threshold,
            lineStyle: { color: STATUSES[index + 1].color, type: "dashed" },
          })),
        },
      },
      {
        name: "小時雨量", type: "bar", yAxisIndex: 1, data: data.rain,
        itemStyle: { color: "#81c4eb", opacity: 0.65 }, barMaxWidth: 13,
      },
    ];
    if (!reset) {
      instance.setOption({ series });
      return;
    }
    instance.setOption({
      animation: false,
      textStyle: { fontFamily: font, color: "#344b68" },
      grid: { top: 48, left: 14, right: 17, bottom: 59, containLabel: true },
      legend: { top: 1, data: [valueLabel, "小時雨量"] },
      tooltip: { trigger: "axis", confine: true, valueFormatter: (value) => value == null ? "—" : Number(value).toFixed(2),
        axisPointer: { label: { formatter: ({ value }) => chartTime(value) } },
      },
      xAxis: { type: "time", axisLabel: { formatter: chartTime, hideOverlap: true }, splitNumber: 4 },
      yAxis: [
        {
          type: "value", name: `讀值（${point.config.unit}）`, min: 0,
          max: ({ max }) => Math.ceil(Math.max(max * 1.1, point.config.thresholds[2] * 1.17)),
          splitLine: { lineStyle: { color: "#e7edf4" } },
        },
        { type: "value", name: "雨量（mm）", min: 0, minInterval: 1, splitLine: { show: false } },
      ],
      dataZoom: [{ type: "inside", filterMode: "none" }, { type: "slider", bottom: 13, height: 20, showDetail: false, filterMode: "none" }],
      series,
    }, { notMerge: true });
  }

  function changeRange(range) {
    hours = range;
    document.querySelectorAll("[data-range]").forEach((button) =>
      button.setAttribute("aria-pressed", String(Number(button.dataset.range) === hours)));
    renderDetail(true);
  }

  function openDetail(point) {
    selectedPoint = point;
    byId("detail-type").textContent = point.config.name;
    byId("detail-title").textContent = point.id;
    if (!detail.open) detail.showModal();
    changeRange(720);
    charts["detail-chart"]?.resize();
  }

  function changeView(scrollToTop = false) {
    const requested = location.hash.slice(1);
    const next = views.some((view) => view.id === requested) ? requested : "dashboard";
    const changed = next !== activeView;
    activeView = next;
    views.forEach((view) => { view.hidden = view.id !== next; });
    navigation.forEach((link) => {
      if (link.dataset.view === next) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (changed || scrollToTop === true) window.scrollTo(0, 0);
    if (next === "dashboard") {
      map?.invalidateSize({ pan: false });
      renderSummary();
      renderDonuts();
      Object.values(charts).forEach((instance) => instance.resize());
    }
    if (next === "points") renderPoints();
    if (next === "rain") {
      renderRain();
      charts["rain-chart"]?.resize();
    }
  }

  byId("nav-toggle").addEventListener("click", (event) => {
    const collapsed = shell.classList.toggle("nav-collapsed");
    event.currentTarget.setAttribute("aria-expanded", String(!collapsed));
    event.currentTarget.setAttribute("aria-label", collapsed ? "展開導覽" : "收合導覽");
  });
  navigation.forEach((link) => link.setAttribute("aria-label", link.textContent.trim()));
  byId("map-legend").innerHTML = STATUSES.map((item) =>
    `<span><i style="--dot:${item.color}"></i>${item.label}</span>`).join("");
  byId("type-filter").insertAdjacentHTML("beforeend", Object.entries(TYPES).map(([id, type]) =>
    `<option value="${id}">${type.name}</option>`).join(""));
  byId("status-filter").insertAdjacentHTML("beforeend", STATUSES.map((item, index) =>
    `<option value="${index}">${item.label}</option>`).join(""));
  byId("point-search").addEventListener("input", renderPoints);
  byId("type-filter").addEventListener("change", renderPoints);
  byId("status-filter").addEventListener("change", renderPoints);
  document.querySelectorAll("[data-sort]").forEach((button) => button.addEventListener("click", () => {
    const next = button.dataset.sort;
    sortAscending = sortKey === next ? !sortAscending : true;
    sortKey = next;
    renderPoints();
  }));
  document.querySelectorAll("[data-range]").forEach((button) =>
    button.addEventListener("click", () => changeRange(Number(button.dataset.range))));
  byId("close-detail").addEventListener("click", () => detail.close());
  detail.addEventListener("click", (event) => {
    if (event.target !== detail) return;
    const bounds = detail.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX >= bounds.right) detail.close();
  });
  detail.addEventListener("close", () => { selectedPoint = undefined; });
  document.addEventListener("click", (event) => {
    const link = event.target.closest(".brand, [data-view], .text-link");
    if (link && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (link.hash !== location.hash) history.pushState(null, "", link.hash);
      changeView(true);
      return;
    }
    const trigger = event.target.closest("[data-open-point], tr[data-point]");
    if (trigger) openDetail(pointsById.get(trigger.dataset.openPoint || trigger.dataset.point));
  });
  window.addEventListener("hashchange", changeView);
  window.addEventListener("popstate", changeView);
  const chartObserver = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      if (contentRect.width && contentRect.height) charts[target.id]?.resize();
    }
  });
  for (const id of ["slope-chart", "iot-chart", "rain-chart", "detail-chart"]) chartObserver.observe(byId(id));

  initialiseMap();
  renderEvents();
  changeView();
  clock();
  window.setInterval(clock, 1000);
  window.setInterval(() => {
    model.advance();
    clock();
    updateMarkers();
    renderEvents();
    if (activeView === "dashboard") {
      renderSummary();
      renderDonuts();
    }
    if (activeView === "points") renderPoints();
    if (activeView === "rain") renderRain();
    renderDetail();
  }, 5000);
})();
