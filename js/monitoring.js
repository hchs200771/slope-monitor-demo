import { DAY, HOUR, allProjects, statuses, status, tally, projectCompleteness, now, rainfall,
  rainLevel, rainCriteria, alarms, active, latest, latestMeasurement, shortTime, day, completeness, management, rate,
  isInvalid, isVector, vector, epochs, compare, state, pointKey } from "./model.js";
import { $, $$, icon, card, pill, badge, metrics, linkButton, href, table, row, fmt, when, pointLink,
  esc, replace, draw, chartBox, grid, tooltip, lines, button, gated, noteForm, save, empty, alarmLink } from "./ui.js";
import { mapCard, rollup } from "./maps.js";

const reading = (p, pt) => {
  const { value } = latestMeasurement(p, pt);
  return value == null ? "—" : `${fmt(value)} ${pt.config.unit}`;
};
export function portal() {
  return `<div id="portal-metrics"></div><div class="portal-grid">${mapCard(true)}
    <div class="portfolio"><div class="section-heading"><h2>監測專案</h2><span>共 ${allProjects.length} 個工區</span></div><div id="project-cards" class="stack"></div></div></div>`;
}
export function refreshPortal() {
  const total = allProjects.reduce((n, p) => n + p.points.length, 0);
  const current = alarms().filter(active);
  const data = allProjects.reduce((n, p) => n + projectCompleteness(p) * p.points.length, 0) / total;
  const offline = allProjects.reduce((n, p) => n + tally(p)[4], 0);
  replace("#portal-metrics", metrics([
    ["監測專案", allProjects.length, "個", "道路、捷運與鐵路工區", "layers"],
    ["監測點位", total, "處", `${total - offline} 處連線 · ${offline} 處離線`, "pin", "blue"],
    ["處理中警報", current.length, "件", `${current.filter((a) => a.stage === "new").length} 件待確認`, "bell", "amber"],
    ["資料完整率", fmt(data, 1), "%", "近 7 日有效樣本占比", "chart"],
  ]));
  replace("#project-cards", allProjects.map((p, i) => {
    const counts = tally(p);
    const a = alarms(p).filter(active).length;
    return `<article class="card project-card"><div class="project-heading"><span class="project-glyph tone-${i}">${icon(["mountain", "layers", "sensor"][i])}</span><div><p>${p.number} · ${p.area}</p><h3><a href="${href(p)}">${p.name}</a></h3><span>${p.subtitle}</span></div><a class="arrow-link" href="${href(p)}" aria-label="開啟${p.name}">${icon("arrow")}</a></div>
      <div class="project-status">${counts.map((n, k) => `<span class="status-${k}"><i></i>${statuses[k][0]} <strong>${n}</strong></span>`).join("")}</div>
      <footer><span>${pill(rollup(p))} <strong>${a}</strong> 件警報</span><span>完整率 <strong>${fmt(projectCompleteness(p), 1)}%</strong></span><span>更新 ${shortTime(Math.max(...p.points.map((pt) => latest(pt).time)))}</span></footer></article>`;
  }).join(""));
}

export function dashboard(p) {
  return `<div id="dashboard-metrics"></div>${p.id !== "mrt" ? '<div id="road-rain"></div>' : ""}
    <div class="dashboard-grid">${mapCard()}<div class="stack">${card("儀器狀態", '<div id="instrument-summary"></div>', { icon: "sensor" })}
    ${card("測站狀態占比", `<div class="chart-pair"><div><h3>${p.id === "slope" ? "邊坡測站" : "工程測站"}</h3>${chartBox("slope-donut", "工程測站狀態")}</div><div><h3>物聯網測站</h3>${chartBox("iot-donut", "物聯網測站狀態")}</div></div>`)}
    ${card("系統健康", '<div id="system-health"></div>', { icon: "health" })}</div></div>
    ${card("最新警報事件", '<div id="dashboard-alerts"></div>', { icon: "bell", action: linkButton("查看警報中心", href(p, "alarms")) })}`;
}

export function refreshDashboard(p) {
  const counts = tally(p);
  const live = alarms(p).filter(active);
  replace("#dashboard-metrics", metrics([
    ["監測點位", p.points.length, "處", `${counts[4]} 處離線`, "pin", "blue"],
    ["正常運作", counts[0], "處", `${counts[1]} 處預警`, "sensor"],
    ["警戒或行動", counts[2] + counts[3], "處", `${live.length} 件警報處理中`, "bell", "amber"],
    ["24 小時最高雨量", fmt(Math.max(...p.gauges.map((g) => rainfall(g, 24))), 1), "mm", "工區雨量計累積", "rain", "blue"],
  ]));
  replace("#road-rain", `<section class="rain-strip">${icon("rain")}<div><strong>道路降雨預警</strong> ${badge("示範值")}<div class="rain-readouts">${p.gauges.map((g) => `<span>${pointLink(p, g.id)} ${fmt(rainfall(g, 1), 1)} / ${fmt(rainfall(g, 24), 1)} mm ${pill(rainLevel(g))}${rainLevel(g) === 3 ? " 建議封路" : ""}</span>`).join("")}</div></div>${linkButton("1H／24H 門檻", href(p, "rain"))}</section>`);
  const types = [...new Set(p.points.map((pt) => pt.type))];
  const typesRows = types.map((type) => {
    const pts = p.points.filter((pt) => pt.type === type);
    return row([pts[0].config.name, pts.length, ...tally(p, pts)]);
  }).join("");
  replace("#instrument-summary", table(["儀器類型", "總數", ...statuses.map(([label]) => label)], typesRows + row(["合計", p.points.length, ...counts])));
  replace("#system-health", table(["監測項目", "目前狀態"], [
    ["閘道器資料更新", shortTime(now)], ["近 7 日資料完整率", `${fmt(projectCompleteness(p), 1)}%`],
    ["電池電壓低於 3 V", `${p.points.filter((pt) => pt.battery < 3).length} 台`], ["通訊離線", `${counts[4]} 台`],
  ].map(row).join("")));
  replace("#dashboard-alerts", table(["時間（臺灣）", "點位", "等級", "事件", "處理"], alarms(p).slice(0, 5).map((a) =>
    row([when(a.time), pointLink(p, a.point), pill(a.level), a.message, `<a class="text-link" href="${alarmLink(p, a.id)}">查看</a>`])).join("")));
  for (const [group, id] of [["slope", "slope-donut"], ["iot", "iot-donut"]]) {
    const inGroup = p.points.filter((pt) => pt.group === group);
    draw(id, { title: { text: String(inGroup.length), left: "center", top: "center", textStyle: { fontSize: 19, color: "#183247" } },
      tooltip: { trigger: "item" }, series: [{ type: "pie", radius: ["49%", "77%"], label: { show: false },
        data: tally(p, inGroup).map((value, i) => ({ name: statuses[i][0], value, itemStyle: { color: statuses[i][1], borderColor: "#fff", borderWidth: 2 } })) }] });
  }
}

export function pointList(p) {
  return card("", `<div class="filter-bar"><label>搜尋點位<input id="point-search" type="search" placeholder="點位編號或區域"></label><label>儀器類型<select id="point-type"><option value="">全部類型</option>${[...new Set(p.points.map((pt) => pt.type))].map((type) => `<option value="${type}">${p.points.find((pt) => pt.type === type).config.name}</option>`).join("")}</select></label>
    <label>狀態<select id="point-status"><option value="">全部狀態</option>${statuses.map(([label], i) => `<option value="${i}">${label}</option>`).join("")}</select></label><span class="muted" id="point-count"></span></div><div id="point-table"></div>`);
}
export function mountPointList(p) {
  let sort = "id";
  let ascending = true;
  const headers = [["id", "點位編號"], ["type", "儀器類型"], ["zone", "區域"], ["value", "最新讀值"], ["status", "狀態"], ["time", "最近量測"]];
  function refresh() {
    const q = $("#point-search").value.trim().toUpperCase();
    const type = $("#point-type").value;
    const level = $("#point-status").value;
    const key = (pt) => {
      const sample = latestMeasurement(p, pt);
      return { id: pt.id, type: pt.config.name, zone: pt.zone, value: sample.value ?? -Infinity,
        status: status(p, pt), time: sample.time ?? -Infinity }[sort];
    };
    const points = p.points.filter((pt) => `${pt.id} ${pt.zone} ${pt.config.name}`.toUpperCase().includes(q) && (!type || pt.type === type)
      && (!level || status(p, pt) === Number(level))).sort((a, b) => {
        const first = key(a);
        const second = key(b);
        return (first < second ? -1 : first > second ? 1 : 0) * (ascending ? 1 : -1) || a.id.localeCompare(b.id);
      });
    $("#point-count").textContent = `共 ${points.length} 處`;
    replace("#point-table", table(headers.map(([id, label]) => button(`${label}${id === sort ? (ascending ? " ↑" : " ↓") : ""}`, `data-sort="${id}" data-focus="${id}"`, "table-sort")),
      points.map((pt) => row([pointLink(p, pt.id), pt.config.name, pt.zone, reading(p, pt), pill(status(p, pt)), (latestMeasurement(p, pt).time ? when(latestMeasurement(p, pt).time) : "—")])).join("")));
    $("[data-sort='" + sort + "']").closest("th").setAttribute("aria-sort", ascending ? "ascending" : "descending");
  }
  $(".filter-bar").oninput = refresh;
  $("#point-table").onclick = (event) => {
    const trigger = event.target.closest("[data-sort]");
    if (!trigger) return;
    const next = trigger.dataset.sort;
    ascending = next === sort ? !ascending : true;
    sort = next;
    refresh();
  };
  refresh();
  return refresh;
}

export function rainPage() {
  return `<div id="rain-detail"></div>${card("各雨量計累積雨量比較", chartBox("rain-chart", "近 1、3、24 小時雨量比較"), { icon: "rain" })}
    ${card("道路預警雨量基準", table(["累計時段", "預警值", "警戒值", "行動值（封路建議）"], [1, 24].map((h) => row([`${h} 小時`, ...rainCriteria[h].map((v) => `${v} mm`)])).join("")), { action: badge("示範值", "amber") })}`;
}
export function refreshRain(p) {
  const periods = [1, 3, 24];
  const data = p.gauges.map((g) => periods.map((h) => Number(fmt(rainfall(g, h), 2))));
  replace("#rain-detail", card("雨量計觀測", table(["雨量計", "區域", "近 1 小時（mm）", "近 3 小時（mm）", "近 24 小時（mm）", "道路預警"], p.gauges.map((g, i) =>
    row([pointLink(p, g.id), g.zone, ...data[i].map((v) => fmt(v, 1)), pill(rainLevel(g))])).join(""))));
  draw("rain-chart", { grid, tooltip, legend: { top: 8 }, xAxis: { type: "category", data: p.gauges.map((g) => g.id) },
    yAxis: { type: "value", name: "mm", splitLine: lines }, series: periods.map((h, i) =>
      ({ name: `${h} 小時`, type: "bar", barMaxWidth: 42, data: data.map((row) => row[i]) })) });
}

const tabs = [["trend", "監測趨勢"], ["readings", "讀值資料"], ["photos", "照片／CCTV"], ["notes", "維護紀錄"]];
export function pointPage(p, pt) {
  return `<section class="card point-meta"><div class="point-meta-top"><div>${icon("target")} <strong>${pt.config.name}</strong><span class="muted">${pt.zone}</span></div><div id="point-live"></div></div>
    <dl class="fields">${[
      ["座標（緯度、經度）", pt.location.map((v) => fmt(v, 5)).join("、")], ["安裝日期", pt.installed],
      ["最近校正", pt.type === "PR" ? "—" : pt.calibrated], ["裝置／閘道器", pt.type === "PR" ? "光學稜鏡／人工測量" : `${pt.device}／${pt.gateway}`],
      ["電池", pt.type === "PR" ? "—" : `${fmt(pt.battery)} V`], ["訊號", pt.type === "PR" ? "—" : `${pt.rssi} dBm／${fmt(pt.snr, 1)} dB`],
      ["取樣間隔", pt.type === "PR" ? "測量期別" : `${pt.interval / 60_000} 分鐘`], ["近 7 日完整率", '<span id="point-completeness"></span>'],
    ].map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl></section>
    <nav class="tabs" aria-label="點位資訊">${tabs.map(([key, label]) => button(label, `data-tab="${key}" aria-pressed="${key === "trend"}"`)).join("")}</nav><div id="point-panel"></div>`;
}

function trendMarkup(pt) {
  return `${card("監測時序與對照雨量", `<p class="chart-caption">雨量來源 ${pt.gauge.id} · ${pt.gauge.zone}　｜　虛線為管理值</p>${chartBox("trend", "監測讀值與雨量時序", "large-chart")}`, {
    icon: "chart", action: `<div class="segmented" aria-label="圖表時間範圍">${[[24, "24 小時"], [168, "7 天"], [720, "30 天"]].map(([n, label]) =>
      button(label, `data-hours="${n}" aria-pressed="${n === 168}"`)).join("")}</div>`,
  })}
  <div class="two-col">${card("變化速率", chartBox("rate", "日變化速率"))}
  ${["IPI", "SAA"].includes(pt.type) ? card("累積位移深度剖面", chartBox("profile", "多期位移與深度剖面")) : ""}</div>
  ${isVector(pt) ? `<div class="two-col">${card("ΔE／ΔN／ΔH 位移", chartBox("components", "東、北、高程位移"))}${card("平面位移向量", chartBox("vectors", "東北平面位移方向"))}</div>` : ""}`;
}

const timeAxis = { type: "time", axisLabel: { formatter: shortTime, hideOverlap: true }, splitNumber: 5 };
const axis = (name) => ({ type: "value", name, splitLine: lines });
const line = (name, data, extra = {}) => ({ name, data, type: "line", showSymbol: false, connectNulls: false, ...extra });
function thresholds(values, labels) {
  return { silent: true, symbol: "none", label: { formatter: "{b}", position: "insideEndTop", fontSize: 10 },
    data: values.map((value, i) => ({ name: labels[i], yAxis: value, lineStyle: { color: statuses[i + 1][1], type: "dashed" } })) };
}

function trend(p, pt, hours) {
  const limits = management(p, pt);
  const manual = pt.type === "PR";
  const points = pt.history.filter((s) => s.time > now - hours * HOUR);
  const valid = (s) => s.value != null && !isInvalid(p, pt, s.time);
  const periods = manual ? epochs(p).flatMap((epoch) => {
    const r = epoch.points.find((item) => item.id === pt.id);
    return r ? [{ time: Date.parse(`${epoch.date}T09:00:00+08:00`), ...compare(p, epoch, r) }] : [];
  }) : [];
  const visiblePeriods = periods.filter((r) => r.time > now - hours * HOUR && r.time <= now);
  const values = manual ? visiblePeriods.map((r) => [r.time, r.magnitude]) : points.map((s) => [s.time, valid(s) ? s.value : null]);
  const rain = pt.gauge.history.filter((s) => s.time > now - hours * HOUR).map((s) => [s.time, isInvalid(p, pt.gauge, s.time) ? null : s.amount]);
  const maximum = ({ max }) => Math.max(limits[2] * 1.18, max * 1.12);
  draw("trend", { grid: { left: 54, right: 54, top: 59, bottom: 63 }, tooltip, legend: { top: 6 }, xAxis: timeAxis,
    yAxis: [{ ...axis(`讀值（${pt.config.unit}）`), max: maximum }, { ...axis("雨量（mm）"), splitLine: { show: false } }],
    dataZoom: [{ type: "inside", filterMode: "none" }, { type: "slider", bottom: 9, height: 17, showDetail: false, filterMode: "none" }],
    series: [line(manual ? "測量 3D 位移" : "監測讀值", values, { showSymbol: manual, markLine: thresholds(limits.slice(0, 3), ["預警值", "警戒值", "行動值"]) }),
      { name: "區間雨量", type: "bar", data: rain, yAxisIndex: 1, barMaxWidth: 14, itemStyle: { color: "#7abde5", opacity: 0.6 } }] });
  const rates = manual ? visiblePeriods.map((r) => {
    return [r.time, r.previous && r.elapsedDays > 0 ? Math.hypot(...r.previous) / r.elapsedDays : null];
  }) : points.map((s) => [s.time, rate(p, pt, s)]);
  draw("rate", { grid, tooltip, xAxis: timeAxis, yAxis: axis(`${pt.config.unit}／日`),
    series: [line("變化速率", rates, { showSymbol: manual, markLine: thresholds([limits[3], -limits[3]], ["正向管理值", "負向管理值"]) })] });
  if (["IPI", "SAA"].includes(pt.type)) {
    const length = pt.type === "IPI" ? 24 : 18;
    const series = [21, 14, 7, 0].map((age) => {
      const sample = pt.history.findLast((s) => s.time <= now - age * DAY && valid(s));
      return line(sample ? day(sample.time) : "缺測", sample ? Array.from({ length: length + 1 }, (_, depth) =>
        [Number(fmt(sample.value * (1 - depth / length) ** 1.6 * (1 + 0.18 * Math.sin(depth / 3)))), depth]) : [], { showSymbol: true, symbolSize: 3 });
    });
    draw("profile", { grid: { ...grid, top: 65 }, tooltip: { trigger: "item", confine: true }, legend: { top: 4, type: "scroll" },
      xAxis: { ...axis("累積位移（mm）"), nameLocation: "middle", nameGap: 26, position: "top" },
      yAxis: { ...axis("深度（m）"), nameLocation: "middle", nameGap: 30, inverse: true, min: 0, max: length }, series });
  }
  if (isVector(pt)) {
    const coords = manual ? visiblePeriods.map((r) => [r.time, r.baseline]) : points.map((s) => [s.time, valid(s) ? vector(pt, s.value) : [null, null, null]]);
    const names = ["ΔE", "ΔN", "ΔH"];
    draw("components", { grid: { ...grid, top: 60 }, tooltip, legend: { top: 6 }, xAxis: timeAxis, yAxis: axis("mm"),
      series: names.map((name, i) => line(name, coords.map(([time, values]) => [time, values[i]]), { showSymbol: manual })) });
    const xy = coords.map(([time, vals]) => [vals[0], vals[1], time]).filter(([e]) => e != null);
    const target = xy.at(-1);
    const limit = Math.max(1, ...xy.flatMap(([e, n]) => [Math.abs(e), Math.abs(n)])) * 1.18;
    draw("vectors", { grid, tooltip: { trigger: "item", confine: true, formatter: ({ value }) => `東 ${fmt(value[0])} mm<br>北 ${fmt(value[1])} mm` },
      xAxis: { ...axis("東（mm）"), min: -limit, max: limit, nameLocation: "middle", nameGap: 26 },
      yAxis: { ...axis("北（mm）"), min: -limit, max: limit },
      series: [line("平面軌跡", xy, { showSymbol: manual, symbolSize: 5 }),
        line("最近位移向量", target ? [[0, 0], target.slice(0, 2)] : [], { itemStyle: { color: "#8a5abe" },
          markLine: { silent: true, symbol: ["none", "arrow"], label: { show: false },
            data: target ? [[{ coord: [0, 0] }, { coord: target.slice(0, 2) }]] : [] } })] });
  }
}

export function mountPoint(p, pt, user, disposeCharts) {
  let current = "trend";
  let hours = pt.type === "PR" ? 720 : 168;
  let readingsPage = 0;
  const pageSize = 48;
  const flag = (sample) => isInvalid(p, pt, sample.time) ? "無效" : sample.flag ?? (sample.value === null ? "缺測" : "正常");
  function refresh() {
    replace("#point-live", `<strong>${reading(p, pt)}</strong> ${pill(status(p, pt))}`);
    $("#point-completeness").textContent = `${fmt(completeness(p, pt).percent, 1)}%`;
    if (current === "trend") trend(p, pt, hours);
    if (current === "readings") renderReadings();
    if (current === "notes") renderNotes();
  }
  function renderReadings() {
    const quality = $("#readings-filter")?.value;
    const samples = pt.type === "PR" ? [] : pt.history.filter((sample) => !quality || flag(sample) === quality).reverse();
    if (pt.type !== "PR") {
      const lastPage = Math.max(0, Math.ceil(samples.length / pageSize) - 1);
      readingsPage = Math.min(readingsPage, lastPage);
      $("#reading-prev").disabled = readingsPage === 0;
      $("#reading-next").disabled = readingsPage === lastPage;
      const label = `${readingsPage + 1}／${lastPage + 1} 頁 · ${samples.length} 筆`;
      if ($("#reading-count").textContent !== label) $("#reading-count").textContent = label;
    }
    const content = pt.type === "PR" ? epochs(p).slice().reverse().flatMap((epoch) => {
      const item = epoch.points.find((r) => r.id === pt.id);
      if (!item) return [];
      const data = compare(p, epoch, item);
      return [row([epoch.date, linkButton(epoch.id, href(p, "survey", epoch.id)), `${fmt(data.magnitude)} mm`, pill(data.level)])];
    }).join("") : samples.slice(readingsPage * pageSize, (readingsPage + 1) * pageSize).map((s) => {
      const why = isInvalid(p, pt, s.time);
      const received = s.flag === "補傳" && s.receivedAt ? `<small class="cell-note">收到 ${when(s.receivedAt)}</small>` : "";
      return row([when(s.time), s.value == null ? "—" : `${fmt(s.value)} ${pt.config.unit}`, badge(flag(s), why ? "rose" : s.flag === "補傳" ? "blue" : "") + received,
        why ? esc(why) : s.value == null ? "—" : gated(user, "write", "標記無效", `data-invalid="${s.time}" data-focus="${s.time}"`)]);
    }).join("");
    replace("#readings-table", pt.type === "PR" ? table(["測量日期", "期別", "3D 位移", "狀態"], content)
      : table(["量測時間（臺灣）", "讀值", "品質旗標", "原因／處理"], content));
  }
  function renderNotes() {
    const notes = state.notes[pointKey(p, pt)] ?? [];
    replace("#maintenance-list", notes.length ? `<ol class="timeline">${notes.map((n) =>
      `<li><div><strong>${esc(n.user)}</strong><span>${when(n.time)}</span></div><p>${esc(n.note)}</p></li>`).join("")}</ol>` : empty("尚無維護紀錄"));
  }
  function show(key) {
    disposeCharts();
    current = key;
    $$("[data-tab]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === key)));
    $("#point-panel").innerHTML = {
      trend: () => trendMarkup(pt),
      readings: () => card(pt.type === "PR" ? "測量讀值" : "歷史量測", (pt.type === "PR" ? "" :
        `<div class="filter-bar"><label>品質旗標<select id="readings-filter"><option value="">全部</option>${["正常", "缺測", "補傳", "無效"].map((label) => `<option>${label}</option>`).join("")}</select></label>
        <div class="actions reading-pager"><span id="reading-count" class="muted"></span>${button("上一頁", 'id="reading-prev"')}${button("下一頁", 'id="reading-next"')}</div></div>`) + '<div id="readings-table"></div>'),
      photos: () => card("現場影像紀錄", snapshotGallery(p, pt), { icon: "layers", action: badge("模擬影像", "blue") }),
      notes: () => card("維護與現場備註", '<div id="maintenance-list"></div>', { action: gated(user, "write", "新增備註", 'data-maintenance', "primary") }),
    }[key]();
    $$("[data-hours]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.hours) === hours)));
    if (key === "photos") drawSnapshots(p);
    if ($("#readings-filter")) {
      readingsPage = 0;
      $("#readings-filter").onchange = () => { readingsPage = 0; renderReadings(); };
      $("#reading-prev").onclick = () => { readingsPage--; renderReadings(); };
      $("#reading-next").onclick = () => { readingsPage++; renderReadings(); };
    }
    refresh();
  }
  $(".tabs").onclick = (event) => {
    const b = event.target.closest("[data-tab]");
    if (b && b.dataset.tab !== current) show(b.dataset.tab);
  };
  $("#point-panel").onclick = (event) => {
    const range = event.target.closest("[data-hours]");
    const invalid = event.target.closest("[data-invalid]");
    if (range) {
      hours = Number(range.dataset.hours);
      $$("[data-hours]").forEach((b) => b.setAttribute("aria-pressed", String(b === range)));
      refresh();
    }
    if (invalid) noteForm("標記讀值無效", "無效原因", "儲存標記", (note) => {
      if (!save(p, user, "write", "標記無效讀值", `${pt.id} · ${shortTime(Number(invalid.dataset.invalid))}`, (next) => {
        const flags = next.invalid[pointKey(p, pt)] ??= {};
        flags[invalid.dataset.invalid] = note;
      })) return false;
      refresh();
      return true;
    });
    if (event.target.closest("[data-maintenance]")) noteForm("新增維護備註", "維護內容", "儲存備註", (note) => {
      if (!save(p, user, "write", "新增維護備註", pt.id, (next) => {
        const notes = next.notes[pointKey(p, pt)] ??= [];
        notes.unshift({ user: { admin: "系統管理者", engineer: "監測工程師" }[user], time: now, note });
      })) return false;
      refresh();
      return true;
    });
  };
  show("trend");
  return refresh;
}

function snapshotGallery(p, pt) {
  return `<div class="gallery">${[0, 1, 3, 7, 14, 21].map((age, i) => `<figure><canvas width="480" height="270" data-image="${i}" data-time="${now - age * DAY}" aria-label="${pt.id} 模擬現場影像"></canvas><figcaption><strong>${pt.id} · ${p.id === "mrt" ? "工區攝影機" : "邊坡攝影機"}</strong><span>${when(now - age * DAY)}</span></figcaption></figure>`).join("")}</div>`;
}
function drawSnapshots(p) {
  $$("[data-image]").forEach((canvas) => {
    const ctx = canvas.getContext("2d");
    const i = Number(canvas.dataset.image);
    const sky = ctx.createLinearGradient(0, 0, 0, 270);
    sky.addColorStop(0, ["#809ca5", "#7c919b", "#a4b2ad"][i % 3]);
    sky.addColorStop(1, "#d4d6bb");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 480, 270);
    if (p.id === "mrt") {
      for (let b = 0; b < 9; b++) {
        const h = 48 + (b * 17 + i * 11) % 65;
        ctx.fillStyle = ["#65747a", "#b5b7a1", "#889292"][b % 3];
        ctx.fillRect(b * 56, 175 - h, 44, h);
        ctx.fillStyle = "#48575b";
        for (let k = 3; k < h - 10; k += 13) ctx.fillRect(b * 56 + 7, 175 - h + k, 30, 4);
      }
    } else {
      for (let layer = 0; layer < 4; layer++) {
        ctx.fillStyle = ["#9ba79b", "#768b79", "#587668", "#425e55"][layer];
        ctx.beginPath();
        ctx.moveTo(0, 270);
        for (let x = 0; x <= 480; x += 10) ctx.lineTo(x, 80 + layer * 29 + 30 * Math.sin(x / (58 + layer * 7) + layer + i / 6));
        ctx.lineTo(480, 270);
        ctx.fill();
      }
    }
    ctx.fillStyle = "#646a62";
    ctx.beginPath();
    ctx.moveTo(48, 270);
    ctx.lineTo(265, 150);
    ctx.lineTo(290, 150);
    ctx.lineTo(219, 270);
    ctx.fill();
    ctx.strokeStyle = "#d9cf8b";
    ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.moveTo(135, 267); ctx.lineTo(277, 151); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#152b32d9"; ctx.fillRect(0, 235, 480, 35);
    ctx.fillStyle = "#eef5ea"; ctx.font = "14px system-ui";
    ctx.fillText(`${shortTime(Number(canvas.dataset.time))}　臺灣時間　｜　示範影像`, 12, 257);
  });
}
