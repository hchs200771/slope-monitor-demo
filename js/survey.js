import { epochs, compare, now, day, reconcile, roles } from "./model.js";
import { $, $$, card, row, table, pointLink, pill, badge, esc, fmt, href, gated, permitted, icon, empty,
  draw, chartBox, grid, tooltip, lines, downloadCSV, modal, toast, save } from "./ui.js";

const headers = ["點位編號", "X", "Y", "Z"];
const axes = ["id", "x", "y", "z"];
const csvRows = (points) => points.map((point) => axes.map((axis) => point[axis]));
function exportRows(p, epoch) {
  return epoch.points.map((point) => {
    const { baseline, previous, magnitude, level } = compare(p, epoch, point);
    return [...axes.map((axis) => point[axis]), ...baseline, ...(previous ?? ["", "", ""]), magnitude, ["正常", "預警", "警戒", "行動"][level] ?? "未設定"];
  });
}
export function surveyActions(user, epoch) {
  return epoch ? '<button type="button" class="button" id="export-epoch">匯出 CSV</button>'
    : '<button type="button" class="button" id="download-template">下載 CSV 範本</button>'
      + gated(user, "write", `${icon("upload")} 匯入 CSV`, 'id="import-epoch"', "primary");
}

export function surveyPage(p, epoch) {
  if (epoch) {
    const deltaCells = (difference) => (difference ?? [null, null, null]).map((value) => fmt(value));
    return card("點位與位移成果", `<div class="subhead">TWD97 TM2 座標（m） · 位移（mm） · 基準為該點首次測量，前期為該點上一次測量</div>` +
      table(["點位", "X（m）", "Y（m）", "Z（m）", "基準 ΔX", "基準 ΔY", "基準 ΔZ", "前期 ΔX", "前期 ΔY", "前期 ΔZ", "3D 位移", "狀態"],
        epoch.points.map((point) => {
          const data = compare(p, epoch, point);
          return row([p.points.some((pt) => pt.id === point.id) ? pointLink(p, point.id) : esc(point.id), fmt(point.x, 3), fmt(point.y, 3), fmt(point.z, 3),
            ...deltaCells(data.baseline), ...deltaCells(data.previous), fmt(data.magnitude), pill(data.level)]);
        }).join("")));
  }
  const list = epochs(p);
  const ids = [...new Set(list.flatMap((e) => e.points.map((point) => point.id)))].sort();
  return `${card("測量期別", table(["期別", "測量日期", "儀器", "測量人員", "點數", "狀態"], list.slice().reverse().map((e) =>
    row([`<a class="text-link" href="${href(p, "survey", e.id)}">${e.id}</a>`, e.date, e.instrument, esc(e.surveyor), e.points.length, badge(e.status, e.status === "已核定" ? "teal" : "amber")])).join("")),
  { icon: "db", action: badge(`共 ${list.length} 期`) })}
  ${card("跨期位移比較", `<div class="survey-select"><span>比較點位</span><div>${ids.map((id, i) => `<label class="check"><input type="checkbox" name="compare-point" value="${esc(id)}" ${i < 3 ? "checked" : ""}>${esc(id)}</label>`).join("")}</div></div>
    ${chartBox("survey-chart", "各點位相對基準的 3D 位移")}`, { icon: "chart" })}`;
}
export function mountSurvey(p, epoch, user) {
  if (epoch) {
    $("#export-epoch").onclick = () => downloadCSV(`${p.number}-${epoch.id}.csv`, [[...headers, "基準ΔX(mm)", "基準ΔY(mm)", "基準ΔZ(mm)", "前期ΔX(mm)", "前期ΔY(mm)", "前期ΔZ(mm)", "3D位移(mm)", "狀態"], ...exportRows(p, epoch)]);
    return;
  }
  $("#download-template").onclick = () => downloadCSV(`${p.number}-測量匯入範本.csv`, [headers, ...csvRows(epochs(p).at(-1).points)]);
  $("#import-epoch").onclick = () => {
    if (permitted(user)) importDialog(p, user);
  };
  function refresh() {
    const list = epochs(p);
    const selected = $$('[name="compare-point"]:checked').map((input) => input.value);
    draw("survey-chart", { grid: { ...grid, top: 53 }, tooltip, legend: { type: "scroll", top: 9 },
      xAxis: { type: "category", data: list.map((e) => `${e.id}\n${e.date}`), axisLabel: { hideOverlap: true } },
      yAxis: { type: "value", name: "3D 位移（mm）", splitLine: lines },
      series: selected.map((id) => ({ type: "line", name: id, symbolSize: 6, data: list.map((e) => {
        const point = e.points.find((item) => item.id === id);
        return point ? Number(fmt(compare(p, e, point).magnitude)) : null;
      }) })) }, { replaceMerge: ["series"] });
    const plot = $("#survey-chart");
    plot.classList.toggle("comparison-empty", !selected.length);
    plot.dataset.message = "請選取要比較的點位";
  }
  $(".survey-select").onchange = refresh;
  refresh();
}

function importDialog(p, user) {
  const dialog = modal("匯入測量期別", `<form id="import-form" class="form-stack">
    <div class="form-grid"><label>測量日期<input name="date" type="date" value="${day(now)}" min="${epochs(p)[0].date}" max="${day(now)}" required></label>
    <label>儀器<select name="instrument"><option>全測站</option><option>GNSS</option></select></label>
    <label>測量人員<input name="surveyor" value="${roles[user]}" maxlength="60" required></label>
    <label>離群判定（σ）<input name="sigma" type="number" min="1" max="10" step="0.1" value="3" required></label></div>
    <label class="drop-zone" id="drop-zone">${icon("upload")}<strong>將 CSV 拖曳至此，或選擇檔案</strong><span>UTF-8 · 首列欄名 · 座標單位為公尺</span><input type="file" id="csv-file" accept=".csv,text/csv" aria-label="選擇測量 CSV"></label>
    <div id="csv-mapping"></div><div id="csv-preview" aria-live="polite">${empty("選擇檔案後可對應欄位並預覽")}</div>
    <footer class="actions"><button type="submit" class="button primary" id="commit-epoch" disabled>提交新期別</button></footer></form>`, "wide");
  const form = $("#import-form", dialog);
  let parsed = null;
  let currentRows = null;
  let fileVersion = 0;
  let hasOutliers = false;

  const handle = (file) => {
    if (!file) return;
    const version = ++fileVersion;
    parsed = null;
    currentRows = null;
    $("#commit-epoch").disabled = true;
    $("#csv-mapping").innerHTML = "";
    $("#csv-preview").innerHTML = empty("正在讀取檔案…");
    if (!window.Papa) return problem("CSV 解析元件暫時無法載入。");
    if (file.size > 2_000_000) return problem("請選擇 2 MB 以下的 CSV 檔案。");
    file.text().then((text) => {
      if (version !== fileVersion || !dialog.open || !form.isConnected) return;
      const result = Papa.parse(text.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy", delimiter: "," });
      if (result.errors.length || result.data.length < 2 || result.data[0].length < 4) return problem("CSV 格式有誤，需包含標題列、至少四個欄位及一筆資料。");
      parsed = result.data;
      const aliases = [["點位編號", "點位", "id", "point", "pointid"], ["x", "e", "easting", "東向"], ["y", "n", "northing", "北向"], ["z", "h", "height", "高程"]];
      $("#csv-mapping").innerHTML = `<div class="form-grid mapping">${headers.map((title, i) => {
        const preferred = parsed[0].findIndex((value) => aliases[i].includes(value.toLowerCase().trim().replace(/\s*[（(].*$/, "")));
        return `<label>${title}<select name="column-${i}" required><option value="">選擇欄位</option>${parsed[0].map((value, j) =>
          `<option value="${j}" ${j === preferred ? "selected" : ""}>${j + 1} · ${esc(value || "未命名")}</option>`).join("")}</select></label>`;
      }).join("")}</div><p class="subhead">${esc(file.name)} · ${parsed.length - 1} 筆資料</p>`;
      preview();
    }).catch(() => { if (version === fileVersion && form.isConnected) problem("無法讀取 CSV 檔案。"); });
  };
  function problem(message) {
    $("#csv-preview").innerHTML = `<p class="validation" role="alert">${esc(message)}</p>`;
  }
  function preview() {
    currentRows = null;
    hasOutliers = false;
    $("#commit-epoch").disabled = true;
    if (!parsed) return;
    const mapping = headers.map((_, i) => form.elements[`column-${i}`].value);
    if (mapping.includes("") || new Set(mapping).size !== 4) return problem("請為四個欄位指定各自不同的來源欄位。");
    const sigma = Number(form.elements.sigma.value);
    if (!form.elements.sigma.validity.valid) return problem("離群判定請輸入 1 至 10 σ。");
    const errors = [];
    const used = new Set();
    const reference = new Map();
    for (const item of epochs(p)) {
      if (item.date > form.elements.date.value) break;
      for (const r of item.points) reference.set(r.id, r);
    }
    const validation = parsed.slice(1).map((fields, index) => {
      const [rawId, ...coords] = mapping.map((m) => (fields[m] ?? "").trim());
      const id = rawId.toUpperCase();
      const [x, y, z] = coords.map(Number);
      let issue = "";
      if (!id || coords.some((v) => !v)) issue = "缺少必填值";
      else if (coords.some((v) => !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v)) || ![x, y, z].every(Number.isFinite)) issue = "座標須為有限數值";
      else if (used.has(id)) issue = "點位編號重複";
      else if (rawId.length > 60) issue = "點位編號超過 60 字元";
      if (issue) errors.push(`第 ${index + 2} 列 ${issue}`);
      used.add(id);
      return { point: { id, x, y, z }, issue };
    });
    const rows = validation.filter((v) => !v.issue).map((v) => v.point);
    const pool = rows.filter((r) => reference.has(r.id));
    const residuals = new Map(pool.map((r) => [r.id, [r.x - reference.get(r.id).x, r.y - reference.get(r.id).y, r.z - reference.get(r.id).z]]));
    const relative = pool.length >= 4;
    const tested = relative ? pool : rows;
    const coords = relative ? (r) => residuals.get(r.id) : (r) => [r.x, r.y, r.z];
    const outliers = new Set();
    if (tested.length >= 4) {
      const center = coords(tested[0]);
      const summary = center.map((origin, i) => tested.reduce(([sum, squares], r) => {
        const difference = coords(r)[i] - origin;
        return [sum + difference, squares + difference ** 2];
      }, [0, 0]));
      const peers = tested.length - 1;
      for (const r of tested) {
        const exceptional = coords(r).some((v, i) => {
          const difference = v - center[i];
          const [sum, squares] = summary[i];
          const mean = (sum - difference) / peers;
          const variance = (squares - difference ** 2 - peers * mean ** 2) / (peers - 1);
          return Math.abs(difference - mean) / Math.max(Math.sqrt(Math.max(0, variance)), 0.001) > sigma;
        });
        if (exceptional) outliers.add(r.id);
      }
    }
    hasOutliers = outliers.size > 0;
    $("#csv-preview").innerHTML = `<p class="${errors.length ? "validation" : "subhead"}">${errors.length ? `發現 ${errors.length} 筆錯誤。` : `通過格式檢核 ${rows.length} 筆。`} ${hasOutliers ? `超過 ${sigma}σ 有 ${outliers.size} 筆。` : "未發現超出指定 σ 的讀值。"}</p>
      ${errors.length ? `<ul class="validation">${errors.slice(0, 12).map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}
      ${table([...headers, "檢核"], validation.slice(0, 20).map(({ point, issue }) => row([esc(point.id), fmt(point.x, 3), fmt(point.y, 3), fmt(point.z, 3),
        issue ? badge(issue, "rose") : outliers.has(point.id) ? badge("離群", "amber") : badge("通過", "teal")])).join(""))}
      ${validation.length > 20 ? '<p class="subhead">顯示前 20 筆，全部資料均已檢核。</p>' : ""}
      ${hasOutliers ? '<label class="check"><input type="checkbox" name="reviewed" required>已覆核離群資料並確認匯入</label>' : ""}`;
    if (!errors.length && rows.length) {
      currentRows = rows;
      $("#commit-epoch").disabled = false;
    }
  }
  const drop = $("#drop-zone");
  drop.ondragover = (event) => { event.preventDefault(); drop.classList.add("dragging"); };
  drop.ondragleave = () => drop.classList.remove("dragging");
  drop.ondrop = (event) => { event.preventDefault(); drop.classList.remove("dragging"); handle(event.dataTransfer.files[0]); };
  $("#csv-file").onchange = (event) => handle(event.target.files[0]);
  form.oninput = (event) => {
    if (event.target.name.startsWith("column-") || ["date", "sigma"].includes(event.target.name)) preview();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!currentRows || !permitted(user) || (hasOutliers && !form.elements.reviewed?.checked)) return;
    const surveyor = form.elements.surveyor.value.trim();
    if (!surveyor) return toast("請填寫測量人員。", true);
    const last = Math.max(...epochs(p).map((e) => Number(e.id.slice(2))));
    const id = `E-${String(last + 1).padStart(3, "0")}`;
    const value = { id, date: form.elements.date.value, instrument: form.elements.instrument.value, surveyor,
      status: "審核中", points: currentRows };
    if (save(p, user, "write", "匯入測量期別", `${id} · ${currentRows.length} 點`, (next) => {
      (next.imports[p.id] ??= []).push(value);
    })) {
      try { reconcile(); } catch { toast("期別已儲存，警報暫無法更新。", true); }
      dialog.close();
      location.hash = href(p, "survey", id);
    }
  };
}
