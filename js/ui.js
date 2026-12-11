import { statuses, roles, datetime, transact, audit } from "./model.js";

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
export const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
export const demo = '<span class="demo-badge"><i></i>示範資料</span>';
export const fmt = (value, digits = 2) => value == null ? "—" : Number(value).toFixed(digits);
export const href = (p, route = "dashboard", id) => `#/p/${p.id}/${route}${id ? "/" + encodeURIComponent(id) : ""}`;
export const pointLink = (p, id) => `<a class="text-link" href="${href(p, "points", id)}">${esc(id)}</a>`;
export const alarmLink = (p, id) => href(p, "alarms", id);
export const pill = (level) => level == null ? '<span class="muted">未設定</span>' :
  `<span class="status-pill status-${level}"><i></i>${statuses[level][0]}</span>`;
export const badge = (label, style = "") => `<span class="badge ${style}">${esc(label)}</span>`;
export const empty = (label) => `<div class="empty">${icon("info")}<p>${esc(label)}</p></div>`;
export const when = (time) => `<time datetime="${new Date(time).toISOString()}">${datetime(time)}</time>`;
export const card = (title, body, options = {}) => `<section class="card ${options.className ?? ""}">${title ? `<header class="card-head"><h2>${options.icon ? icon(options.icon) : ""}${title}</h2>${options.action ?? ""}</header>` : ""}${body}</section>`;
export const table = (headers, rows, message = "目前沒有符合條件的資料") => `<div class="table-wrap" tabindex="0" role="region" aria-label="資料表"><table><thead><tr>${headers.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}">${empty(message)}</td></tr>`}</tbody></table></div>`;
export const row = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
export const metrics = (items) => `<div class="metrics">${items.map(([label, val, unit, description, glyph, tone = "teal"]) => `<section class="metric"><div class="metric-top"><span>${label}</span><span class="metric-icon ${tone}">${icon(glyph)}</span></div><strong>${val}<small>${unit || ""}</small></strong><p>${description || ""}</p></section>`).join("")}</div>`;
export const legend = () => `<div class="status-legend">${statuses.map(([label, color]) => `<span><i style="--dot:${color}"></i>${label}</span>`).join("")}</div>`;
export const chartBox = (id, label, className = "") => `<div class="chart ${className}" id="${id}" role="img" aria-label="${label}"></div>`;
export const button = (label, attrs = "", kind = "") => `<button type="button" class="button ${kind}" ${attrs}>${label}</button>`;
export const linkButton = (label, url, kind = "") => `<a class="button ${kind}" href="${url}">${label}</a>`;
export const permitted = (user, action = "write") => action === "admin" ? user === "admin" : user === "admin" || user === "engineer";
export function gated(user, permission, label, attrs = "", style = "") {
  const reason = permission === "admin" ? "僅系統管理者可執行此操作" : "業主檢視帳號僅可閱讀";
  return permitted(user, permission) ? button(label, attrs, style)
    : `<span class="gated" tabindex="0" title="${reason}" aria-label="${reason}">${button(label, `${attrs} disabled title="${reason}"`, style)}</span>`;
}
export const heading = (title, description = "", actions = "", crumb = "") => `<div class="page-heading">${crumb ? `<nav class="breadcrumbs" aria-label="所在位置">${crumb}</nav>` : ""}<div class="page-heading-row"><div><h1>${title}</h1>${description ? `<p>${description}</p>` : ""}</div>${actions ? `<div class="actions">${actions}</div>` : ""}</div></div>`;
export function replace(selector, html) {
  const element = $(selector);
  if (!element || element.innerHTML === html) return;
  const focus = document.activeElement;
  const key = element.contains(focus) && (focus.getAttribute("href") || focus.dataset.focus);
  element.innerHTML = html;
  if (key) $$("a,button", element).find((item) => (item.getAttribute("href") || item.dataset.focus) === key)?.focus({ preventScroll: true });
}

let toastTimer;
export function toast(message, error = false) {
  const element = $("#toast");
  element.textContent = message;
  element.className = error ? "toast-error" : "";
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 3600);
}

export function save(p, user, permission, action, subject, change) {
  if (!permitted(user, permission)) return false;
  try {
    transact((next) => {
      change(next);
      audit(next, p, roles[user], action, subject);
    });
    toast(`${action}成功`);
    return true;
  } catch {
    toast("無法儲存，請檢查瀏覽器儲存空間。", true);
    return false;
  }
}

export function modal(title, body, className = "") {
  const dialog = $("#modal");
  dialog.className = className;
  dialog.innerHTML = `<header class="modal-head"><h2 id="modal-title">${title}</h2><button type="button" class="icon-button" aria-label="關閉視窗" data-close>${icon("close")}</button></header><div class="modal-body">${body}</div>`;
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
  return dialog;
}
export function noteForm(title, label, submit, callback) {
  const dialog = modal(title, `<form class="form-stack"><label>${label}<textarea name="note" rows="4" maxlength="1000" required autofocus></textarea></label><footer class="actions"><button type="submit" class="button primary">${submit}</button></footer></form>`);
  $("form", dialog).onsubmit = (event) => {
    event.preventDefault();
    const value = event.currentTarget.elements.note.value.trim();
    if (!value) return toast("請填寫說明。", true);
    if (callback(value)) dialog.close();
  };
}
export function downloadCSV(name, rows) {
  const field = (value) => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[\s\uFEFF]*[=+\-@\t\r]/.test(text)) text = "'" + text;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const blob = new Blob(["\uFEFF", rows.map((line) => line.map(field).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const chartInstances = new Map();
const observer = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    if (contentRect.width && contentRect.height) chartInstances.get(target)?.resize();
  }
});
export function draw(id, option, options = {}) {
  const element = document.getElementById(id);
  if (!element) return;
  if (!window.echarts) {
    element.innerHTML = empty("圖表元件暫時無法載入。");
    return;
  }
  let chart = chartInstances.get(element);
  if (!chart) {
    chart = echarts.init(element, null, { renderer: "canvas", locale: "ZH" });
    chartInstances.set(element, chart);
    observer.observe(element);
  }
  chart.setOption({
    animation: false, color: ["#087f78", "#489bd9", "#c58816", "#7a67c8", "#cf4354", "#60829b"],
    textStyle: { color: "#526476", fontFamily: getComputedStyle(document.body).fontFamily },
    ...option,
  }, options);
  return chart;
}
export function disposeCharts() {
  for (const [element, chart] of chartInstances) {
    observer.unobserve(element);
    chart.dispose();
  }
  chartInstances.clear();
}
export const grid = { left: 16, right: 20, top: 40, bottom: 28, containLabel: true };
export const tooltip = { trigger: "axis", confine: true, valueFormatter: (v) => v == null ? "—" : fmt(v) };
export const lines = { lineStyle: { color: "#e7eef3" } };
