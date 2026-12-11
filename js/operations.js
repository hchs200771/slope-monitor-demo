import { alarms, active, lifecycle, roles, statuses, projects, state, channels, recipients, legacyEvents,
  DAY, now, status, completeness, stormDay, recoveryDay, day, management, reconcile, reset } from "./model.js";
import { $, esc, icon, card, pill, badge, linkButton, table, row, fmt, when, pointLink, gated,
  noteForm, save, replace, href, alarmLink, modal, permitted, toast } from "./ui.js";

export const alarmStage = (a) => badge(lifecycle[a.stage], { new: "rose", ack: "blue", closed: "teal", false: "" }[a.stage]);
export function alarmCenter(p, global) {
  return `<div class="tabs" aria-label="警報範圍">${linkButton("目前專案", href(p, "alarms"), global ? "" : "selected")}${linkButton("全部專案", "#/alarms", global ? "selected" : "")}</div>
    ${card("", `<div class="filter-bar"><label>處理狀態<select id="alarm-filter"><option value="">全部狀態</option>${Object.entries(lifecycle).map(([key, v]) => `<option value="${key}">${v}</option>`).join("")}</select></label>
    <label>警報等級<select id="alarm-level"><option value="">全部等級</option>${statuses.slice(1).map(([v], i) => `<option value="${i + 1}">${v}</option>`).join("")}</select></label><span id="alarm-tally" class="muted"></span></div><div id="alarm-table"></div>`)}
    ${!global && p.id === "slope" ? card("歷史觸發紀錄", `<details><summary>展開既有工區監測紀錄</summary>${table(["事件時間（臺灣）", "點位", "等級", "訊息"], legacyEvents.slice().reverse().map((a) => row([when(a.time), pointLink(p, a.point.id), pill(a.level), esc(a.message.replaceAll("注意", "預警"))])).join(""))}</details>`) : ""}`;
}
export function mountAlarms(p, global) {
  function refresh() {
    const level = $("#alarm-level").value;
    const stage = $("#alarm-filter").value;
    const entries = alarms(global ? undefined : p);
    $("#alarm-tally").textContent = `${entries.filter(active).length} 件處理中 · ${entries.filter((a) => a.stage === "new").length} 件待確認`;
    replace("#alarm-table", table(["觸發時間（臺灣）", ...(global ? ["專案"] : []), "點位／儀器", "等級", "事件摘要", "狀態", "處理"],
      entries.filter((a) => (!stage || a.stage === stage) && (!level || a.level === Number(level))).map((a) => {
        const project = projects[a.project];
        return row([when(a.time), ...(global ? [project.name] : []), `${pointLink(project, a.point)}<small class="cell-note">${a.type}</small>`,
          pill(a.level), esc(a.message), alarmStage(a), linkButton("查看處置", alarmLink(project, a.id))]);
      }).join("")));
  }
  $(".filter-bar").onchange = refresh;
  refresh();
  return refresh;
}

const alarmActions = {
  ack: ["確認警報", "處置說明", "已確認"],
  closed: ["結案", "結案說明", "已結案"],
  false: ["標記誤報", "誤報原因", "誤報"],
  note: ["新增處置備註", "處置備註", "新增備註"],
};
function alarmTimeline(alarm) {
  return `<ol class="timeline">${alarm.timeline.map((entry) => `<li><div><strong>${esc(entry.action)} · ${esc(entry.user)}</strong><span>${when(entry.time)}</span></div><p>${esc(entry.note)}</p></li>`).join("")}</ol>`;
}
export function alarmPage(p, alarm, user) {
  const actions = (alarm.stage === "new" ? ["ack", "false"] : alarm.stage === "ack" ? ["closed", "false"] : []).concat("note");
  return `<div class="two-col alarm-detail">${card("事件資訊", `<dl class="fields compact-fields">${[
    ["警報等級", pill(alarm.level)], ["處理狀態", alarmStage(alarm)], ["觸發時間", when(alarm.time)], ["監測點位", pointLink(p, alarm.point)],
    ["觸發讀值", alarm.value == null ? "—" : `${fmt(alarm.value)} ${alarm.kind === "rain" ? "mm（24 小時）" : p.points.find((pt) => pt.id === alarm.point)?.config.unit ?? ""}`],
    ["儀器類型", alarm.type],
  ].map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join("")}</dl><p class="event-message">${esc(alarm.message)}</p><div class="inline-actions">
    ${actions.map((action) => gated(user, "write", alarmActions[action][0], `data-alarm-action="${action}"`, ["ack", "closed"].includes(action) ? "primary" : "")).join("")}</div>`)}
    ${card("處置時間軸", `<div id="alarm-timeline">${alarmTimeline(alarm)}</div>`, { icon: "clock" })}</div>`;
}
export function mountAlarm(p, alarm, user, update) {
  $(".alarm-detail").onclick = (event) => {
    const action = event.target.closest("[data-alarm-action]")?.dataset.alarmAction;
    if (!action || !permitted(user)) return;
    const [title, label, timeline] = alarmActions[action];
    noteForm(title, label, title, (note) => {
      if (!save(p, user, "write", title, `${alarm.point} · ${alarm.sequence}`, (next) => {
        const record = next.alarms[alarm.id];
        if (action !== "note") record.stage = action;
        record.timeline.push({ user: roles[user], time: now, action: timeline, note });
      })) return false;
      update(false);
      return true;
    });
  };
  return () => {
    const latestAlarm = state.alarms[alarm.id];
    if (!latestAlarm) return;
    if (latestAlarm.stage !== alarm.stage && !$("#modal").open) update(false);
    else replace("#alarm-timeline", alarmTimeline(latestAlarm));
  };
}
export function notificationPage(p) {
  return card("通知傳送紀錄", `<div class="filter-bar"><label>通知管道<select id="notification-filter"><option value="">全部管道</option>${channels.map((c) => `<option>${c}</option>`).join("")}</select></label></div><div id="notification-table"></div>`,
    { icon: "bell", action: `${badge("模擬傳送", "blue")} ${linkButton("通知設定", href(p, "settings", "notify"))}` });
}
export function mountNotifications(p) {
  function refresh() {
    const channel = $("#notification-filter").value;
    replace("#notification-table", table(["時間（臺灣）", "警報", "等級", "收件角色", "管道", "傳送狀態"], state.notificationLog.filter((n) => n.project === p.id && (!channel || n.channel === channel))
      .map((n) => row([when(n.time), `<a class="text-link" href="${alarmLink(p, n.alarm)}">${n.point}</a>`, pill(n.level), n.role, n.channel, badge(n.delivery, n.delivery === "已送達" ? "teal" : "rose")])).join("")));
  }
  $("#notification-filter").onchange = refresh;
  refresh();
  return refresh;
}

export function devicesPage(p) {
  return `<div id="gateway-cards" class="gateway-grid"></div>${card("設備清單", '<div id="device-table"></div>', { icon: "sensor" })}`;
}
export function refreshDevices(p) {
  replace("#gateway-cards", p.gateways.map((g) => `<article class="card gateway"><div><span class="project-glyph tone-0">${icon("layers")}</span><div><h2>${g.id}</h2><p>${g.zone} · ${g.model}</p></div>${badge("連線", "teal")}</div>
    <dl class="fields">${[["韌體", g.firmware], ["電池", `${fmt(g.battery, 1)} V`], ["RSSI／SNR", `${g.rssi} dBm／${g.snr} dB`], ["最近上傳", when(now)]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
    <p>${p.points.filter((pt) => pt.type !== "PR" && pt.gateway === g.id && status(p, pt) !== 4).length} 個節點回傳中</p></article>`).join(""));
  replace("#device-table", table(["設備／點位", "類別", "型號", "韌體", "電池（V）", "RSSI（dBm）", "SNR（dB）", "最近上傳（臺灣）", "取樣間隔", "狀態"], [
    ...p.gateways.map((g) => row([g.id, "閘道器", g.model, g.firmware, fmt(g.battery), g.rssi, g.snr, when(now), "持續接收", badge("連線", "teal")])),
    ...p.points.map((pt, i) => {
      const manual = pt.type === "PR";
      const last = pt.history.findLast((s) => s.value !== null);
      return row([`${pointLink(p, pt.id)}<small class="cell-note">${manual ? "人工測量" : pt.device}</small>`, manual ? "測量點" : "感測器／節點", manual ? "光學稜鏡" : `${pt.config.name}模組`, manual ? "—" : `1.${i % 4}.2`,
        manual ? "—" : fmt(pt.battery), manual ? "—" : pt.rssi, manual ? "—" : fmt(pt.snr, 1), manual || !last ? "—" : when(last.time),
        manual ? "依測量期別" : `${pt.interval / 60_000} 分鐘`, manual ? badge("人工測量") : status(p, pt) === 4 ? pill(4) : badge("連線", "teal")]);
    }),
  ].join("")));
}
export function qualityPage(p) {
  return `${card("每日資料完整率", `<div class="subhead quality-key">${p.id === "rail" ? `暴雨模擬 ${stormDay} · 資料於 ${recoveryDay} 陸續補傳` : "近 14 日資料品質"}<span>${badge("完整", "teal")} ${badge("有缺測", "amber")} ${badge("補傳", "blue")}</span></div><div id="quality-heat"></div>`, { icon: "chart" })}
    ${card("校正排程", '<div id="calibration-table"></div>', { icon: "clock" })}`;
}
export function refreshQuality(p) {
  const days = Array.from({ length: 14 }, (_, i) => day(now - (13 - i) * DAY));
  replace("#quality-heat", table(["點位", ...days.map((d) => d.slice(5))], p.points.filter((pt) => pt.type !== "PR").map((pt) => row([pointLink(p, pt.id), ...days.map((date) => {
    const data = completeness(p, pt, date);
    const desc = `${date} · 有效 ${data.valid}/${data.total}${data.recovered ? ` · 補傳 ${data.recovered} 筆` : ""}`;
    return `<span class="heat ${data.recovered ? "backfill" : data.percent === 100 ? "full" : data.percent >= 90 ? "some" : "lost"}" title="${desc}" aria-label="${desc}">${fmt(data.percent, 0)}%${data.recovered ? " ↻" : ""}</span>`;
  })])).join("")));
  replace("#calibration-table", table(["點位", "儀器類型", "最近校正", "下次到期", "狀態"], p.points.filter((pt) => pt.type !== "PR").slice().sort((a, b) => a.due.localeCompare(b.due)).map((pt) =>
    row([pointLink(p, pt.id), pt.config.name, pt.calibrated, pt.due, pt.due < day(now) ? badge("已逾期", "rose") : pt.due <= day(now + 30 * DAY) ? badge("30 日內到期", "amber") : badge("排程中", "teal")])).join("")));
}

const settingsTabs = [["users", "使用者與權限"], ["limits", "管理值設定"], ["notify", "通知設定"], ["audit", "操作紀錄"], ["general", "一般設定"]];
export function settingsPage(p, user, tab) {
  const sections = {
    users: () => card("示範帳號與權限", table(["角色", "檢視", "警報處置", "測量匯入／品管", "管理值與設定"], Object.entries(roles).map(([id, name]) =>
      row([name, "可用", id !== "viewer" ? "可用" : "僅檢視", id !== "viewer" ? "可用" : "僅檢視", id === "admin" ? "可編輯" : "僅檢視"])).join(""))),
    limits: () => card("點位管理值", `<p class="subhead">讀值依絕對值比對。日變化速率達管理值會觸發預警。</p><form id="limits-form">${table(["點位", "儀器／單位", "預警值", "警戒值", "行動值", "變化速率／日"], p.points.map((pt) =>
      row([pointLink(p, pt.id), `${pt.config.name}（${pt.config.unit}）`, ...management(p, pt).map((value, i) =>
        `<input class="number-cell" type="number" min="0.001" step="any" name="${pt.id}-${i}" value="${value}" aria-label="${pt.id} ${["預警值", "警戒值", "行動值", "日變化速率"][i]}" required ${permitted(user, "admin") ? "" : 'disabled title="僅系統管理者可編輯"'}>`)] )).join(""))}
        <div class="form-bottom">${gated(user, "admin", "儲存管理值", 'id="save-limits"', "primary")}</div></form>`),
    notify: () => card("警報通知矩陣", `<p class="subhead">依警報等級選擇各收件角色的通知管道。設定套用於後續新警報。</p><form id="matrix-form">${table(["等級", "收件角色", ...channels], state.matrix[p.id].map((group, level) => recipients.map((role) =>
      row([pill(level + 1), role, ...channels.map((channel, i) => `<input type="checkbox" name="rule-${level}-${recipients.indexOf(role)}-${i}" aria-label="${statuses[level + 1][0]} ${role} ${channel}" ${group[role].includes(channel) ? "checked" : ""} ${permitted(user, "admin") ? "" : 'disabled title="僅系統管理者可編輯"'}>`)] )).join("")).join(""))}
      <div class="form-bottom">${gated(user, "admin", "儲存通知設定", 'id="save-matrix"', "primary")}</div></form>`),
    audit: () => card("專案操作紀錄", table(["時間（臺灣）", "使用者", "操作", "對象"], state.audit.filter((a) => a.project === p.id).map((a) =>
      row([when(a.time), esc(a.user), esc(a.action), esc(a.subject)])).join(""), "尚無操作紀錄")),
    general: () => card("示範資料", `<div class="general-settings"><div><strong>重置所有專案</strong><p>清除本瀏覽器的警報處置、匯入、備註與所有設定，恢復初始示範資料。</p></div>
      ${gated(user, "admin", "重置示範資料", 'id="reset-data"', "danger")}</div>`),
  };
  return `<div class="tabs" aria-label="設定分類">${settingsTabs.map(([key, label]) => linkButton(label, href(p, "settings", key), tab === key ? "selected" : "")).join("")}</div>${sections[tab]()}`;
}
export { settingsTabs };
export function mountSettings(p, user, update) {
  $("#save-limits")?.addEventListener("click", () => {
    if (!permitted(user, "admin")) return;
    const form = $("#limits-form");
    if (!form.reportValidity()) return;
    const edits = [];
    for (const pt of p.points) {
      const values = [0, 1, 2, 3].map((i) => Number(form.elements[`${pt.id}-${i}`].value));
      if (!(values[0] < values[1] && values[1] < values[2])) {
        form.elements[`${pt.id}-1`].focus();
        return toast(`${pt.id} 的預警、警戒、行動值須依序遞增。`, true);
      }
      if (values.some((v, i) => v !== management(p, pt)[i])) edits.push([pt.id, values]);
    }
    if (!edits.length) return toast("目前沒有管理值變更。");
    if (save(p, user, "admin", "更新管理值", edits.map(([id]) => id).join("、"), (next) => {
      for (const [id, values] of edits) next.thresholds[`${p.id}/${id}`] = values;
    })) {
      try { reconcile(); } catch { toast("管理值已儲存，警報暫無法更新。", true); }
      update(false);
    }
  });
  $("#save-matrix")?.addEventListener("click", () => {
    if (!permitted(user, "admin")) return;
    const form = $("#matrix-form");
    save(p, user, "admin", "更新通知矩陣", p.number, (next) => {
      next.matrix[p.id] = [0, 1, 2].map((level) => Object.fromEntries(recipients.map((role, r) =>
        [role, channels.filter((_, c) => form.elements[`rule-${level}-${r}-${c}`].checked)])));
    });
  });
  $("#reset-data")?.addEventListener("click", () => {
    if (!permitted(user, "admin")) return;
    const dialog = modal("重置示範資料", '<p>這會清除本瀏覽器中所有專案的操作紀錄與變更。</p><div class="actions"><button class="button danger" type="button" id="confirm-reset">確認重置</button></div>');
    $("#confirm-reset", dialog).onclick = () => {
      try { reset(); location.reload(); }
      catch { toast("無法重置瀏覽器中的資料。", true); }
    };
  });
}
