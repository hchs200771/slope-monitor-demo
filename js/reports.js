import { DAY, allProjects, projects, now, day, state, status, alarms,
  management, isInvalid, levelFor, rainfall, legacyEvents, epochs, compare } from "./model.js";
import { $, badge, card, chartBox, demo, draw, empty, esc, fmt, gated, grid, href, icon,
  lines, linkButton, metrics, permitted, pill, row, save, table, toast, tooltip, when } from "./ui.js";
import { alarmStage } from "./operations.js";

const reportTypes = ["日報", "週報", "月報", "事件報告"];
const sections = [["summary", "監測摘要"], ["alarms", "警報列表"], ["trend", "重點點位趨勢"], ["rain", "累積降雨"], ["points", "儀器讀值表"]];
const ranges = { 日報: 1, 週報: 7, 月報: 30, 事件報告: 1 };
const selectTypes = (defaultType) => reportTypes.map((type) => `<option ${type === defaultType ? "selected" : ""}>${type}</option>`).join("");
const projectOptions = (p) => allProjects.map((project) => `<option value="${project.id}" ${project === p ? "selected" : ""}>${project.name}</option>`).join("");

export function reportsPage(p, user, schedule) {
  const links = `<div class="tabs" aria-label="報表功能">${linkButton("產出報表", href(p, "reports"), schedule ? "" : "selected")}${linkButton("排程報表", href(p, "reports", "schedule"), schedule ? "selected" : "")}</div>`;
  if (schedule) {
    const s = state.schedules[p.id] ?? { frequency: "每週", recipients: "engineer@example.invalid", last: now - 7 * DAY };
    const disabled = permitted(user, "admin") ? "" : 'disabled title="僅系統管理者可編輯"';
    return links + card("排程報表設定", `<form id="schedule-form" class="form-stack padded">
      <div class="form-grid"><label>頻率<select name="frequency" ${disabled}>${["停用", "每日", "每週", "每月"].map((v) => `<option ${v === s.frequency ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label>收件人（電子郵件，以逗號分隔）<input type="email" name="recipients" multiple required maxlength="300" value="${esc(s.recipients)}" ${disabled}></label></div>
      <p class="muted">最後模擬寄送 ${s.last ? when(s.last) : "尚無紀錄"}</p><div class="actions">${gated(user, "admin", "儲存排程", 'id="save-schedule"', "primary")}
      ${gated(user, "admin", "模擬寄送", 'id="simulate-send"')}</div></form>`, { action: badge("模擬排程", "blue") });
  }
  const end = day(now);
  return links + card("報表條件", `<form id="report-form" class="form-stack padded">
    <div class="form-grid"><label>專案<select name="project">${projectOptions(p)}</select></label><label>報表類型<select name="type">${selectTypes("週報")}</select></label>
    <label>起始日<input type="date" name="from" value="${day(now - 6 * DAY)}" required></label><label>結束日<input type="date" name="to" value="${end}" required></label></div>
    <fieldset><legend>報表章節</legend><div class="checks">${sections.map(([id, name]) => `<label class="check"><input type="checkbox" name="sections" value="${id}" checked>${name}</label>`).join("")}</div></fieldset>
    <div class="actions"><button class="button primary" type="submit">${icon("health")} 產生報表</button></div></form>`);
}

export function mountReports(p, user, schedule, update) {
  if (schedule) {
    const form = $("#schedule-form");
    function commit(send) {
      if (!permitted(user, "admin") || !form.reportValidity()) return;
      const frequency = form.elements.frequency.value;
      if (send && frequency === "停用") return toast("請先設定排程頻率。", true);
      const config = { frequency, recipients: form.elements.recipients.value.trim(),
        last: send ? now : state.schedules[p.id]?.last ?? now - 7 * DAY };
      if (save(p, user, "admin", send ? "模擬寄送報表" : "更新報表排程", p.number, (next) => { next.schedules[p.id] = config; })) update(false);
    }
    $("#save-schedule").onclick = () => commit(false);
    $("#simulate-send").onclick = () => commit(true);
    return;
  }
  const form = $("#report-form");
  form.elements.type.onchange = () => {
    const end = parseDate(form.elements.to.value);
    if (Number.isFinite(end)) form.elements.from.value = day(end - (ranges[form.elements.type.value] - 1) * DAY);
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const from = data.get("from");
    const to = data.get("to");
    const selected = data.getAll("sections");
    if (from > to) return toast("起始日需早於或等於結束日。", true);
    if (!selected.length) return toast("請至少選擇一個報表章節。", true);
    const params = new URLSearchParams({ type: data.get("type"), from, to, sections: selected.join(",") });
    location.hash = `${href(projects[data.get("project")], "reports", "print")}?${params}`;
  };
}

const parseDate = (date) => Date.parse(`${date}T00:00:00+08:00`);
function reportData(p, params) {
  const type = reportTypes.includes(params.get("type")) ? params.get("type") : "週報";
  const validDate = (key, fallback) => {
    const raw = params.get(key) ?? "";
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) && Number.isFinite(parseDate(raw)) ? raw : fallback;
  };
  const from = validDate("from", day(now - (ranges[type] - 1) * DAY));
  const to = validDate("to", day(now));
  const start = parseDate(from);
  const end = parseDate(to) + DAY - 1;
  const selected = new Set(params.has("sections") ? params.get("sections").split(",") : sections.map(([id]) => id));
  const current = alarms(p).filter((a) => a.time >= start && a.time <= end);
  const history = p.id === "slope" ? legacyEvents.filter((a) => a.time >= start && a.time <= end && a.level > 0) : [];
  const readings = p.points.map((pt) => {
    if (pt.type === "PR") {
      const readings = epochs(p).flatMap((e) => {
        const time = parseDate(e.date);
        const point = e.points.find((r) => r.id === pt.id);
        if (!point || time < start || time > end) return [];
        const data = compare(p, e, point);
        return [{ time, value: data.magnitude, level: data.level }];
      });
      return { pt, samples: readings, sample: readings.at(-1), validity: readings.length ? 100 : null };
    }
    const data = pt.history.filter((s) => s.time >= start && s.time <= end);
    const samples = data.filter((s) => s.value != null && !isInvalid(p, pt, s.time));
    const last = data.at(-1);
    const sample = last?.value === null ? { ...last, level: 4 } : samples.at(-1);
    return { pt, samples, sample, validity: data.length ? samples.length / data.length * 100 : null };
  });
  return { type, from, to, start, end, selected, current, history, readings };
}

export function printPage(p, params) {
  const data = reportData(p, params);
  const valid = data.readings.filter((r) => r.validity != null);
  const pass = valid.length ? valid.reduce((sum, r) => sum + r.validity, 0) / valid.length : null;
  const total = data.current.length + data.history.length;
  const level = (r) => r.sample ? r.sample.level ?? levelFor(r.sample.value, management(p, r.pt).slice(0, 3)) : null;
  const get = (id, body) => data.selected.has(id) ? body() : "";
  return `<article id="print-report" class="print-report"><header class="report-cover"><div>${icon("mountain")} <strong>GeoTwin 監測雲</strong> ${demo}</div><div><p>${p.number} · ${p.kind}</p><h1>監測${data.type}</h1><h2>${p.name}</h2><p>${p.subtitle}</p></div><dl><div><dt>報表期間</dt><dd>${data.from} ～ ${data.to}</dd></div><div><dt>時間基準</dt><dd>臺灣時間</dd></div></dl></header>
    ${get("summary", () => card("監測摘要", metrics([
      ["期間有資料點位", valid.length, "處", `配置 ${p.points.length} 處`, "pin"],
      ["期間警報", total, "件", "含歷史觸發", "bell", "amber"],
      ["點位平均完整率", fmt(pass, 1), "%", "期間有效樣本占比", "chart"],
      ["記錄離線", data.readings.filter((r) => level(r) === 4).length, "處", "期間末筆觀測", "sensor"],
    ])))}
    ${get("alarms", () => card("警報列表", table(["時間（臺灣）", "點位", "等級", "事件", "狀態"], [
      ...data.current.map((a) => ({ ...a, point: a.point, stageLabel: alarmStage(a) })),
      ...data.history.map((a) => ({ ...a, point: a.point.id, stageLabel: badge("歷史紀錄") })),
    ].sort((a, b) => b.time - a.time).map((a) => row([when(a.time), a.point, pill(a.level), esc(a.message), a.stageLabel])).join(""))))}
    ${get("trend", () => card("重點點位趨勢", chartBox("report-trend", "所選期間重點點位趨勢")))}
    ${get("rain", () => card("累積降雨", table(["雨量計", "區域", "期間累積（mm）", "期間最大 1H（mm）", "期間最大 24H（mm）"], p.gauges.map((g) => {
      const samples = g.history.filter((s) => s.time >= data.start && s.time <= data.end && s.value != null && !isInvalid(p, g, s.time));
      return row([g.id, g.zone, fmt(samples.reduce((sum, s) => sum + s.amount, 0), 1),
        ...[1, 24].map((h) => samples.length ? fmt(Math.max(...samples.map((s) => rainfall(g, h, s.time))), 1) : "—")]);
    }).join("")) + chartBox("report-rain", "各雨量計每日雨量")))}
    ${get("points", () => card("儀器讀值表", table(["點位", "儀器類型", "區域", "期間末筆讀值", "狀態", "完整率"], data.readings.map((r) =>
      row([r.pt.id, r.pt.config.name, r.pt.zone, r.sample?.value != null ? `${fmt(r.sample.value)} ${r.pt.config.unit}` : "—",
        pill(level(r)), r.validity == null ? "—" : `${fmt(r.validity, 1)}%`])).join(""))))}
  </article>`;
}
export function mountPrint(p, params) {
  const data = reportData(p, params);
  $("#print-button").onclick = () => window.print();
  const short = new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", timeZone: "Asia/Taipei" });
  const available = data.readings.filter(({ pt, samples }) => pt.type !== "RAIN" && samples.length);
  available.sort((a, b) => status(p, b.pt) - status(p, a.pt));
  const key = available[0];
  const trendOptions = key ? {
    grid, tooltip, xAxis: { type: "time", axisLabel: { formatter: (v) => short.format(v), hideOverlap: true } },
    yAxis: { type: "value", name: `${key.pt.id}（${key.pt.config.unit}）`, splitLine: lines },
    series: [{ type: "line", name: key.pt.id, showSymbol: false, data: key.samples.map((s) => [s.time, s.value]) }],
  } : null;
  if ($("#report-trend")) {
    if (trendOptions) draw("report-trend", trendOptions);
    else $("#report-trend").innerHTML = empty("此期間沒有有效的趨勢資料");
  }
  if ($("#report-rain")) {
    const byGauge = p.gauges.map((g) => {
      const totals = new Map();
      for (const s of g.history) {
        if (s.time < data.start || s.time > data.end || s.value == null || isInvalid(p, g, s.time)) continue;
        const key = day(s.time);
        totals.set(key, (totals.get(key) ?? 0) + s.amount);
      }
      return [g.id, totals];
    });
    const dates = [...new Set(byGauge.flatMap(([, totals]) => [...totals.keys()]))].sort();
    if (dates.length) draw("report-rain", { grid, tooltip, legend: { top: 4 }, xAxis: { type: "category", data: dates.map((x) => x.slice(5)) },
      yAxis: { type: "value", name: "mm", splitLine: lines }, series: byGauge.map(([name, totals]) => ({
        name, type: "bar", barMaxWidth: 26, data: dates.map((date) => totals.has(date) ? Number(fmt(totals.get(date), 2)) : null),
      })) });
    else $("#report-rain").innerHTML = empty("此期間沒有降雨觀測");
  }
}
