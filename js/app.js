import { allProjects, projects, roles, datetime, now, advance, alarms, state, epochs } from "./model.js";
import { $, $$, esc, icon, demo, badge, empty, href, heading, linkButton, button, modal, disposeCharts } from "./ui.js";
import { mapCard, mountMap } from "./maps.js";
import { portal, refreshPortal, dashboard, refreshDashboard, pointList, mountPointList, pointPage, mountPoint,
  rainPage, refreshRain } from "./monitoring.js";
import { surveyActions, surveyPage, mountSurvey } from "./survey.js";
import { alarmCenter, mountAlarms, alarmPage, mountAlarm, notificationPage, mountNotifications, devicesPage,
  refreshDevices, qualityPage, refreshQuality, settingsPage, settingsTabs, mountSettings } from "./operations.js";
import { buildCtx, notifyR2 } from "./r2/adapter.js";
import { guide } from "./guides.js";
import { mountTwin3D } from "./r2/twin3d.js";
import { mountAssistant, mountChatFab, mountRiskCard } from "./r2/ai.js";
import { mountCatalog } from "./r2/catalog.js";
import { mountAbout } from "./r2/about-snippet.js";
import { reportsPage, mountReports, printPage, mountPrint } from "./reports.js";

const app = $("#app");
const subtitle = "邊坡・軌道・結構 自動化監測與數位孿生平台";
const roleKey = "geotwin-demo-role";
const projectKey = "geotwin-demo-project";
const getSession = (key) => {
  try { return sessionStorage.getItem(key); } catch { return null; }
};
const setSession = (key, value) => {
  try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch { /* session stays in memory */ }
};
const nav = [
  ["監測", [["dashboard", "總覽儀表板", "grid"], ["map", "地圖", "pin"], ["points", "監測點位", "target"],
    ["survey", "測量資料庫", "db"], ["catalog", "資料資產庫", "layers"], ["rain", "降雨", "rain"]]],
  ["警報", [["alarms", "警報中心", "bell"], ["notifications", "通知紀錄", "health"]]],
  ["管理", [["devices", "設備管理", "sensor"], ["quality", "資料品質", "chart"], ["reports", "報表", "health"], ["settings", "設定", "settings"]]],
  ["進階", [["twin", "3D 數位孿生", "cube"], ["assistant", "AI 助理", "ai"]]],
  ["", [["about", "關於", "info"]]],
];
const routes = Object.fromEntries(nav.flatMap(([, links]) => links.map(([key, name, glyph]) => [key, { name, glyph }])));
let user = Object.hasOwn(roles, getSession(roleKey)) ? getSession(roleKey) : "";
const previousProject = getSession(projectKey);
let currentProject = Object.hasOwn(projects, previousProject) ? projects[previousProject] : projects.slope;
let resumeHash = "";
let mounted = false;
let map = {};
let refresh;
let r2 = null;
let fab = null;
let fabProject = "";
const r2Store = { get: (k) => { try { return JSON.parse(localStorage.getItem("geotwin-r2:" + k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem("geotwin-r2:" + k, JSON.stringify(v)); } catch { /* storage full */ } } };
const r2Ctx = (p) => buildCtx(p, { role: user, toast: (m, kind) => toast(m, kind === "error"), store: r2Store });
let collapsed = false;
let menuOpen = false;
let routeContext;
const mobile = matchMedia("(max-width: 760px)");

function route() {
  const [path, query] = location.hash.slice(1).split("?");
  const params = new URLSearchParams(query);
  const legacy = { dashboard: "dashboard", points: "points", rain: "rain", alerts: "alarms", about: "about" };
  if (legacy[path]) return { p: projects.slope, view: legacy[path], params };
  const [, scope, id, view = "dashboard", item] = path.split("/");
  if (scope === "p" && Object.hasOwn(projects, id)) {
    let detail;
    try { detail = item ? decodeURIComponent(item) : undefined; } catch { detail = "無效網址"; }
    return { p: projects[id], view: Object.hasOwn(routes, view) ? view : "missing", detail, params };
  }
  if (scope === "alarms") return { p: currentProject, view: "alarms", global: true, params };
  return { p: currentProject, view: scope && !["projects", "login"].includes(scope) ? "missing" : "portal", params };
}
function loginPage() {
  mounted = false;
  document.title = "登入 · GeoTwin 監測雲";
  app.innerHTML = `<div class="login"><section class="login-visual"><div class="login-art" aria-hidden="true"><div></div><div></div><div></div><div></div><i></i><i></i><i></i></div>
    <div class="login-brand"><span class="brand-icon">${icon("mountain")}</span><strong>GeoTwin 監測雲</strong></div>
    <div class="login-intro"><h1>GeoTwin<br>監測雲</h1><p>${subtitle}</p></div>
    <div class="login-sites"><span>${icon("mountain")} 道路邊坡</span><span>${icon("layers")} 捷運沿線</span><span>${icon("sensor")} 鐵路監測</span></div></section>
    <main class="login-main"><div class="login-panel">${demo}<h2>登入監測工作區</h2><p>選擇示範角色，直接進入專案。</p><div class="login-roles">
    ${Object.entries(roles).map(([id, label], i) => `<button type="button" class="login-role" data-role="${id}"><span class="project-glyph tone-${i}">${icon(["settings", "target", "user"][i])}</span><span><strong>${label}</strong><small>${["管理權限、管理值與通知策略", "處理警報、匯入測量與維護資料", "檢視監測成果、地圖與報表"][i]}</small></span>${icon("arrow")}</button>`).join("")}</div></div></main></div>`;
  $(".login-roles").onclick = (event) => {
    const role = event.target.closest("[data-role]")?.dataset.role;
    if (!role || !Object.hasOwn(roles, role)) return;
    user = role;
    setSession(roleKey, user);
    const next = resumeHash || "#/projects";
    resumeHash = "";
    history.replaceState(null, "", next);
    render();
  };
}
function brand() {
  return `<a href="#/projects" class="brand" aria-label="GeoTwin 監測雲，專案總覽"><span class="brand-icon">${icon("mountain")}</span><span>GeoTwin <small>監測雲</small></span></a>`;
}
function workspace() {
  app.innerHTML = `<div class="shell"><aside id="sidebar" class="sidebar" aria-label="主導覽">
    <div class="sidebar-brand">${brand()}</div><nav id="nav" aria-label="主選單"></nav>
    <div class="sidebar-footer"><span class="sidebar-signal"><i></i> 模擬資料串流</span><time id="clock"></time></div></aside>
    <div class="workspace"><header class="topbar"><button id="nav-toggle" type="button" class="icon-button" aria-controls="sidebar" aria-label="切換導覽">${icon("panel")}</button>
    <a href="#/projects" class="mobile-brand" aria-label="回專案總覽">GeoTwin</a>
    <label class="project-switch"><span class="sr-only">切換監測專案</span>${icon("layers")}<select id="project-switch" aria-label="切換監測專案">
      <option value="">專案總覽</option>${allProjects.map((p) => `<option value="${p.id}">${p.name}</option>`).join("")}</select></label>
    <div class="topbar-tools">${demo}<button type="button" class="search-button" id="open-search" aria-label="全站搜尋">${icon("search")}<span>搜尋</span><kbd>⌘ K</kbd></button>
    <details class="user-menu"><summary aria-label="使用者選單"><span class="avatar">${roles[user].slice(0, 1)}</span><span class="user-role">${roles[user]}</span><span class="chevron">⌄</span></summary>
    <div class="user-popover"><strong>${roles[user]}</strong><span>示範帳號</span><button class="button" type="button" id="logout">登出</button></div></details></div></header>
    <a class="global-alarm" href="#/alarms">${icon("bell")}<span id="global-count"></span><span class="banner-action">開啟警報中心 ${icon("arrow")}</span></a>
    <main id="main"></main></div><button type="button" class="nav-scrim" aria-label="關閉導覽" hidden></button></div>`;
  mounted = true;
  $("#nav-toggle").onclick = () => {
    if (mobile.matches) menuOpen = !menuOpen;
    else collapsed = !collapsed;
    updateNavState();
  };
  $(".nav-scrim").onclick = () => { menuOpen = false; updateNavState(); };
  $("#open-search").onclick = search;
  $("#logout").onclick = () => {
    setSession(roleKey, null);
    user = "";
    resumeHash = "";
    history.replaceState(null, "", "#/login");
    render();
  };
  $("#project-switch").onchange = (event) => {
    const next = projects[event.target.value];
    const view = routeContext.view;
    location.hash = next ? href(next, Object.hasOwn(routes, view) && !routeContext.global ? view : "dashboard") : "#/projects";
  };
  updateNavState();
}
function updateNavState() {
  if (!mounted) return;
  $(".shell").classList.toggle("nav-collapsed", collapsed);
  $(".shell").classList.toggle("nav-open", menuOpen && mobile.matches);
  $(".nav-scrim").hidden = !menuOpen || !mobile.matches;
  $("#nav-toggle").setAttribute("aria-expanded", String(mobile.matches ? menuOpen : !collapsed));
}
function updateNav(p, view) {
  const local = (key) => href(p, key);
  $("#nav").innerHTML = `<a href="#/projects" aria-label="專案總覽" title="專案總覽" ${view === "portal" ? 'aria-current="page"' : ""}>${icon("layers")}<span>專案總覽</span></a>`
    + nav.map(([group, links]) => `<section>${group ? `<h2>${group}</h2>` : ""}${links.map(([key, name, glyph]) =>
      `<a href="${local(key)}" aria-label="${name}" title="${name}" ${key === view ? 'aria-current="page"' : ""}>${icon(glyph)}<span>${name}</span></a>`).join("")}</section>`).join("");
}
function banner() {
  const count = alarms().filter((a) => a.stage === "new").length;
  $("#global-count").textContent = `全站警報 · ${count} 件待確認`;
  $(".global-alarm").classList.toggle("quiet", count === 0);
  $("#clock").textContent = `${datetime(now)} 臺灣時間`;
}
const descriptions = {
  dashboard: "查看監測點位狀態、工區資料與最新警報。",
  map: "檢視工區點位、工程範圍、降雨圖層與水平位移向量。",
  points: "依儀器類型、區域或狀態查詢監測點位。",
  survey: "管理人工測量期別與 TWD97 TM2 三維位移成果。",
  rain: "最近 1、3、24 小時雨量與道路降雨預警。",
  alarms: "檢視警報、追蹤處置進度與事件時間軸。",
  notifications: "查閱各通知管道的模擬傳送結果。",
  devices: "監控閘道器、節點連線與設備電力。",
  quality: "追蹤缺測、資料補傳與校正期限。",
  reports: "依期間與章節產生可列印的監測報表。",
  settings: "管理專案管理值、通知規則與操作紀錄。",
};
const crumbs = (p, view, detail = false, global = false) => `<a href="#/projects">專案總覽</a><span aria-hidden="true">／</span>${global
  ? '<span>全部專案</span>'
  : `<a href="${href(p)}">${p.name}</a>${detail ? `<span aria-hidden="true">／</span><a href="${href(p, view)}">${routes[view].name}</a>` : ""}`}`;
function render(scroll = true) {
  const focused = document.activeElement;
  disposeCharts();
  map.dispose?.();
  map = {};
  refresh = undefined;
  r2?.destroy?.();
  r2 = null;
  if (!user) { fab?.destroy?.(); fab = null; fabProject = ""; }
  if (!user) {
    if (location.hash && !["#/login", "#/projects"].includes(location.hash)) resumeHash = location.hash;
    loginPage();
    app.setAttribute("aria-busy", "false");
    return;
  }
  if (!mounted) workspace();
  if (scroll && $("#modal").open) $("#modal").close();
  const context = route();
  routeContext = context;
  const { p, view, detail, global, params } = context;
  if (view !== "portal" && !global) {
    currentProject = p;
    setSession(projectKey, p.id);
  }
  menuOpen = false;
  updateNavState();
  updateNav(p, view);
  $("#project-switch").value = view === "portal" || global ? "" : p.id;
  banner();
  let title = routes[view]?.name ?? "專案總覽";
  let description = descriptions[view] ?? "";
  let actions = "";
  let body;
  let mount;
  let crumb = view === "portal" ? "" : crumbs(p, view, Boolean(detail && routes[view]), global);
  switch (view) {
    case "portal":
      description = "掌握各工區的監測狀態、待處置警報及資料品質。";
      actions = '<span class="live-badge"><i></i>即時模擬中</span>';
      body = portal();
      mount = () => { map = mountMap(); refresh = refreshPortal; };
      break;
    case "dashboard":
      description = `${p.number} · ${p.subtitle} · ${p.kind}`;
      actions = '<span class="live-badge"><i></i>即時模擬中</span>';
      body = dashboard(p);
      body += '<div id="r2-risk" class="r2-risk-host"></div>';
      mount = () => { map = mountMap(p); refresh = () => refreshDashboard(p); r2 = mountRiskCard($("#r2-risk"), r2Ctx(p)); };
      break;
    case "map":
      actions = linkButton("在 3D 檢視", href(p, "twin"), "primary");
      body = mapCard();
      mount = () => { map = mountMap(p); };
      break;
    case "points": {
      const pt = p.points.find((point) => point.id === detail);
      if (detail && !pt) body = empty("查無此點位");
      else if (pt) {
        title = pt.id;
        description = `${pt.config.name} · ${pt.zone}`;
        body = pointPage(p, pt);
        actions = linkButton("返回監測點位", href(p, "points"));
        mount = () => { refresh = mountPoint(p, pt, user, disposeCharts); };
      } else {
        body = pointList(p);
        mount = () => { refresh = mountPointList(p); };
      }
      break;
    }
    case "survey": {
      const epoch = detail ? epochs(p).find((e) => e.id === detail) : null;
      if (detail && !epoch) { body = empty("查無此測量期別"); break; }
      if (epoch) {
        title = epoch.id;
        description = `${epoch.date} · ${epoch.instrument} · ${esc(epoch.surveyor)} · ${epoch.status}`;
      }
      actions = surveyActions(user, epoch);
      body = surveyPage(p, epoch);
      mount = () => mountSurvey(p, epoch, user);
      break;
    }
    case "rain":
      body = rainPage();
      refresh = () => refreshRain(p);
      break;
    case "alarms": {
      const a = detail ? state.alarms[detail] : null;
      if (detail && (!a || a.project !== p.id)) { body = empty("查無此警報"); break; }
      if (a) {
        title = `${a.point} 警報處置`;
        description = a.message;
        actions = linkButton("返回警報中心", href(p, "alarms"));
        body = alarmPage(p, a, user);
        mount = () => { refresh = mountAlarm(p, a, user, render); };
      } else {
        if (global) description = "跨專案檢視所有警報與待確認事項。";
        body = alarmCenter(p, global);
        mount = () => { refresh = mountAlarms(p, global); };
      }
      break;
    }
    case "notifications":
      body = notificationPage(p);
      mount = () => { refresh = mountNotifications(p); };
      break;
    case "devices":
      body = devicesPage(p);
      refresh = () => refreshDevices(p);
      break;
    case "quality":
      body = qualityPage(p);
      refresh = () => refreshQuality(p);
      break;
    case "reports":
      if (detail === "print") {
        title = "報表預覽";
        actions = linkButton("返回報表設定", href(p, "reports")) + button("匯出 PDF", 'id="print-button"', "primary");
        body = printPage(p, params);
        mount = () => mountPrint(p, params);
      } else {
        body = reportsPage(p, user, detail === "schedule");
        mount = () => mountReports(p, user, detail === "schedule", render);
      }
      break;
    case "settings":
      body = settingsPage(p, user, settingsTabs.some(([id]) => id === detail) ? detail : "users");
      mount = () => mountSettings(p, user, render);
      break;
    case "twin":
      body = '<div id="r2-host" class="r2-host r2-host-twin"></div>';
      mount = () => { r2 = mountTwin3D($("#r2-host"), r2Ctx(p), { layer: params.get("layer"), focusId: params.get("focus") }); };
      break;
    case "assistant":
      body = '<div id="r2-host" class="r2-host"></div>';
      mount = () => { r2 = mountAssistant($("#r2-host"), r2Ctx(p)); };
      break;
    case "catalog":
      body = '<div id="r2-host" class="r2-host"></div>';
      mount = () => { r2 = mountCatalog($("#r2-host"), r2Ctx(p)); };
      break;
    case "r2-unused":
      body = `<section class="card coming"><span class="project-glyph tone-0">${icon(routes[view].glyph)}</span>${badge("第 2 階段／即將推出", "blue")}<h2>${title}</h2><p>${view === "twin" ? "以 CesiumJS 檢視工區模型、監測點位和公共圖資，並對照不同時期的位移變化。" : "以問答方式查詢工區點位、警報處置、趨勢與報表摘要。"}</p>${linkButton("返回總覽儀表板", href(p))}</section>`;
      break;
    case "about":
      body = '<div id="r2-host" class="r2-host"></div>';
      mount = () => { r2 = mountAbout($("#r2-host")); };
      break;
    default:
      title = "找不到頁面";
      body = empty("此網址沒有可用的監測頁面。");
      actions = linkButton("返回專案總覽", "#/projects");
  }
  const main = $("#main");
  main.innerHTML = heading(title, description, actions, crumb) + `<div class="page-content">${detail ? "" : guide(view === "missing" ? "" : view)}${body}</div>`;
  document.title = `${title} · GeoTwin 監測雲`;
  mount?.();
  refresh?.();
  const fabKey = view === "portal" || global || view === "assistant" ? "" : `${p.id}:${user}`;
  if (fabKey !== fabProject) { fab?.destroy?.(); fab = null; fabProject = fabKey; if (fabKey) fab = mountChatFab(r2Ctx(p)); }
  if (!scroll) {
    const key = focused?.id;
    if (key) document.getElementById(key)?.focus({ preventScroll: true });
  } else {
    window.scrollTo(0, 0);
  }
  app.setAttribute("aria-busy", "false");
}

function search() {
  if (!user) return;
  const p = route().p;
  const dialog = modal("搜尋監測工作區", `<label class="search-field">${icon("search")}<input id="global-search" type="search" placeholder="輸入點位、儀器或頁面名稱" autocomplete="off" autofocus aria-label="搜尋點位或頁面"></label><div id="search-results"></div>`);
  const input = $("#global-search", dialog);
  const results = $("#search-results", dialog);
  const entries = Object.entries(routes).map(([key, item]) => [item.name, p.name, href(p, key), item.glyph]);
  entries.unshift(["專案總覽", "所有專案", "#/projects", "layers"]);
  for (const project of allProjects) for (const pt of project.points) entries.push(
    [pt.id, `${project.name} · ${pt.config.name}`, href(project, "points", pt.id), "target"]);
  function resultsForQuery() {
    const terms = input.value.trim().toUpperCase().split(/\s+/);
    const matches = entries.filter(([name, context]) => terms.every((q) => `${name} ${context}`.toUpperCase().includes(q))).slice(0, 15);
    results.innerHTML = matches.length ? matches.map(([name, context, url, glyph]) =>
      `<a class="search-result" href="${url}">${icon(glyph)}<span><strong>${name}</strong><small>${context}</small></span>${icon("arrow")}</a>`).join("") : empty("找不到符合條件的結果");
  }
  input.oninput = resultsForQuery;
  input.onkeydown = (event) => {
    if (event.key === "ArrowDown") { event.preventDefault(); $("a", results)?.focus(); }
    if (event.key === "Enter") $("a", results)?.click();
  };
  results.onclick = (event) => { if (event.target.closest("a")) dialog.close(); };
  results.onkeydown = (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const links = $$("a", results);
    const index = links.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1);
    (links[index] ?? input).focus();
  };
  resultsForQuery();
  input.focus();
}
window.addEventListener("hashchange", () => render());
mobile.addEventListener("change", updateNavState);
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && user) {
    event.preventDefault();
    if (!$("#modal").open) search();
  }
  if (event.key === "Escape" && menuOpen) { menuOpen = false; updateNavState(); $("#nav-toggle")?.focus(); }
});
window.setInterval(() => {
  if (!user) return;
  advance();
  banner();
  map.refresh?.();
  refresh?.();
  notifyR2();
}, 5000);
requestAnimationFrame(() => requestAnimationFrame(() => render()));
