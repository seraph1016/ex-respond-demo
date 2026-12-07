// 화면. 받은 값은 모두 글자로만 넣는다(textContent). innerHTML 을 쓰지 않는다.
import { createApi } from "/api.js";
import { createMapView } from "/map.js";
import { toQuery, fromQuery } from "/share.js";
import { feedbackBox } from "/feedback-ui.js";
import { blockChips, readBlocked, toggleBlocked, limitBlocked, autoLanes } from "/lanemath.js";

const api = createApi();
const $ = (selector) => document.querySelector(selector);
const form = $("#form");
const results = $("#results");
let mode = "direct";
let incidents = [];
let routes = [];
let feedbackOn = false; // 의견 저장소가 설정된 경우에만 의견 칸을 보인다.
let live = false; // 공개 데모에서 사고 알림만 실시간인 상태
let demo = false; // 공개 읽기 전용 데모: 실시간 수집과 오늘 사고를 쓰지 않는다.

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== null && value !== undefined && value !== false) node.setAttribute(name, value === true ? "" : value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return node;
}

const option = (value, label = value) => el("option", { value }, label);
const text = (v) => (v === null || v === undefined || String(v).trim() === "" ? "-" : String(v).trim());

function showError(message) {
  const box = $("#error");
  box.textContent = message;
  box.hidden = !message;
}

// ---- 입력 ----

function setMode(next) {
  mode = next;
  $("#direct-fields").hidden = mode !== "direct";
  $("#type-field").hidden = mode !== "direct";
  $("#history-fields").hidden = mode !== "history";
  $("#pick-text").hidden = mode !== "history";
  $("#mode-direct").setAttribute("aria-selected", String(mode === "direct"));
  $("#mode-today").setAttribute("aria-selected", String(mode === "today"));
  $("#mode-history").setAttribute("aria-selected", String(mode === "history"));
  // 오늘 사고는 목록만 보여 준다. 고르면 직접 입력으로 옮겨 간다.
  $("#today").hidden = mode !== "today";
  form.hidden = mode === "today";
  results.hidden = mode === "today";
  if (mode === "today") return;
  // 과거 사고는 원문에서 위치를 알아내므로 '자동'이 기본이다.
  form.elements.place.value = mode === "history" ? "" : "본선";
  form.elements.place.querySelector('option[value=""]').disabled = mode !== "history";
  showError("");
  refreshLanes();
}

// ---- 차로 선택 ----

const LANE_CHOICES = [2, 3, 4, 5];
const NO_LANES = { year: null, candidates: [], auto: null };
let found = NO_LANES; // 지금 이정에서 자료로 찾은 차로 수
let laneTicket = 0;
let laneReady = Promise.resolve();

// 버튼 목록이 같으면 다시 만들지 않아야 누른 버튼의 키보드 위치가 남는다.
function chipRow(box, values, onClick) {
  if (box.dataset.values !== values.join("|")) {
    box.dataset.values = values.join("|");
    box.replaceChildren(
      ...values.map((value) => {
        const chip = el("button", { type: "button" }, value);
        chip.addEventListener("click", () => onClick(value));
        return chip;
      }),
    );
  }
  return [...box.children].map((chip, i) => [chip, values[i]]);
}

function laneNote(total) {
  const { date, candidates, auto } = found;
  if (!candidates.length) return "";
  const basis = `(${date ?? "날짜 미확인"} 자료)`;
  if (total && total === auto) return `이 이정은 편도 ${auto}차로입니다. 다르면 바꾸세요. ${basis}`;
  if (total) return `자료의 편도 차로: ${candidates.join("·")} ${basis}`;
  if (auto) return `자료는 편도 ${auto}차로인데 원문의 차로 번호가 더 큽니다. 골라 주세요. ${basis}`;
  return `이 구간은 편도 ${candidates.join("·")}차로가 섞여 있습니다. 골라 주세요. ${basis}`;
}

function drawChips() {
  const total = Number(form.elements.lanes.value) || null;
  const choices = [...new Set([...LANE_CHOICES, ...found.candidates, ...(total ? [total] : [])])].sort((a, b) => a - b);
  for (const [chip, n] of chipRow($("#lane-chips"), choices, chooseLanes)) {
    chip.setAttribute("aria-pressed", String(n === total));
    chip.classList.toggle("candidate", found.candidates.includes(n));
  }
  const now = readBlocked(form.elements.blocked.value);
  const toggle = (value) => {
    form.elements.blocked.value = toggleBlocked(form.elements.blocked.value, value);
    drawChips();
  };
  for (const [chip, value] of chipRow($("#block-chips"), blockChips(total), toggle)) {
    const pressed = value === "갓길" ? now.shoulder : value === "전면" ? now.full : now.lanes.includes(Number(value));
    chip.setAttribute("aria-pressed", String(pressed));
  }
  $("#lane-note").textContent = laneNote(total);
}

function chooseLanes(n) {
  const next = Number(form.elements.lanes.value) === n ? "" : n;
  form.elements.lanes.value = next;
  form.elements.blocked.value = limitBlocked(form.elements.blocked.value, Number(next));
  drawChips();
}

// 지금 입력의 사고 위치(이정)와, 원문에 적힌 가장 큰 차로 번호
function laneTarget() {
  if (mode === "direct") return { km: form.elements.km.value.trim(), direction: form.elements.direction.value, maxLane: 0 };
  const chosen = incidents.find((i) => String(i.number) === form.elements.pick.value);
  return { km: chosen?.km ?? "", direction: chosen?.direction, maxLane: chosen?.maxLane ?? 0 };
}

// 위치가 바뀌면 이전 차로 수를 지우고 다시 찾는다.
function refreshLanes() {
  const ticket = ++laneTicket;
  const { km, direction, maxLane } = laneTarget();
  found = NO_LANES;
  form.elements.lanes.value = "";
  drawChips();
  if (km === "" || !Number.isFinite(Number(km))) return (laneReady = Promise.resolve());
  laneReady = api.lanes({ route: form.elements.route.value, direction, km }).then(
    (data) => {
      if (ticket !== laneTicket) return; // 늦게 온 이전 이정의 답은 버린다.
      found = data;
      const largest = Math.max(maxLane, ...readBlocked(form.elements.blocked.value).lanes);
      if (!form.elements.lanes.value) form.elements.lanes.value = autoLanes(data, largest) ?? "";
      drawChips();
    },
    () => {}, // 차로 자료를 못 받아도 버튼으로 직접 고를 수 있다.
  );
  return laneReady;
}

async function loadIncidents() {
  const select = form.elements.pick;
  select.replaceChildren();
  $("#pick-text").textContent = "";
  const date = form.elements.history.value;
  if (!date) return;
  ({ incidents } = await api.incidents(date, form.elements.route.value));
  select.append(
    option("", `사고를 고르세요 (${incidents.length}건)`),
    ...incidents.map((i) => option(i.number, `${i.time.slice(0, 5)} ${i.direction} ${i.pointName} · ${i.status}`)),
  );
  if (!incidents.length) $("#pick-text").textContent = `이 날짜에는 ${form.elements.route.value} 사고가 없습니다.`;
}

function applyRoute() {
  const route = routes.find((r) => r.name === form.elements.route.value);
  form.elements.direction.replaceChildren(...route.directions.map((d) => option(d)));
  form.elements.km.value = "";
  form.elements.km.placeholder = route.kmRange ? `${route.kmRange[0]} ~ ${route.kmRange[1]}` : "예: 100";
}

async function init() {
  const [config, { dates }] = await Promise.all([api.config(), api.dates()]);
  routes = config.routes;
  demo = config.demo;
  live = config.live;
  feedbackOn = config.feedback;
  if (demo) {
    $("#mode-today").hidden = true;
    $("#demo-note").textContent = live
      ? "공개 데모입니다. 사고 알림만 한국도로공사 실시간 자료이고, 시설 자료는 받아 둔 것입니다. 실제 대응에는 쓰지 마세요."
      : "공개 데모입니다. 받아 둔 과거 자료로 만든 시연이며 실시간 자료는 쓰지 않습니다. 실제 대응에는 쓰지 마세요.";
    $("#demo-note").hidden = false;
  }
  form.elements.route.append(...routes.map((r) => option(r.name)));
  applyRoute();
  form.elements.type.append(...config.types.map((t) => option(t)));
  form.elements.place.append(option("", "자동 (원문으로 판단)"), option("본선"), ...config.places.map((p) => option(p)));
  form.elements.history.append(...dates.map((d) => option(d, `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`)));
  setMode("direct");
  if (!dates.length) $("#pick-text").textContent = "받아 둔 과거 이력이 없습니다. input/history.mjs 를 먼저 실행하세요.";
  await loadIncidents();
}

// ---- 결과 ----

const table = (columns, rows) =>
  el(
    "table",
    {},
    el("thead", {}, el("tr", {}, ...columns.map((c) => el("th", { scope: "col" }, c[0])))),
    el("tbody", {}, ...rows.map((row) => el("tr", {}, ...columns.map(([label, get]) => el("td", { "data-label": label }, get(row)))))),
  );

const phone = (number) => (number ? el("a", { href: `tel:${number.replace(/[^\d+]/g, "")}` }, number) : "-");

const openingColumns = [
  ["이정", (o) => `${o.shiftKm}k`], ["위치", (o) => o.side], ["사고까지", (o) => `${o.distanceKm}km`],
  ["개방방법", (o) => text(o.openMethod)], ["지사", (o) => text(o.branch)],
];
const entryColumns = [
  ["영업소", (s) => s.stationName], ["추정 이정", (s) => `${s.estimatedKm}k`], ["사고까지", (s) => `${s.distanceKm}km`],
  ["진입 차로", (s) => `정상 ${s.normalLanes} → ${s.targetLanes}`],
];
const COLUMNS = {
  tow: [["업체", (r) => r.orgName], ["지사", (r) => text(r.branch)], ["연락처", (r) => phone(r.phone)], ["주소", (r) => text(r.address)], ["거리", () => "미확인"]],
  rescue: [["유형", (r) => r.orgType], ["기관", (r) => r.orgName], ["지사", (r) => text(r.branch)], ["연락처", (r) => phone(r.phone)], ["거리", () => "미확인"]],
  entry1: entryColumns,
  entry2: entryColumns,
  ramp: [
    ["이정", (r) => `${r.shiftKm}k`], ["연결 도로", (r) => text(r.bypassRoad)],
    ["전방 / 후방 IC", (r) => `${text(r.frontIc)} / ${text(r.backIc)}`],
  ],
  openingAccess: openingColumns,
  openingTurn: openingColumns,
};

// ---- VMS 적용(시연) ----
// 실제 전광판에는 아무것도 보내지 않는다. 화면 안에서 '적용한 것처럼' 상태만 보여 준다.
// 실제로 연결하려면 권한 확인, 최종 확인 절차, 전송 기록, VMS 운영 시스템 연동이 먼저 필요하다.
let applied = new Map(); // vmsId → 적용한 문구
const messageOf = (v) => `${v.line1}\n${v.line2}`;

// 도로전광표지(VMS) 모양 미리보기
function signs(items) {
  const box = el("div", {});
  const status = el("p", { class: "demo-status", role: "status" });
  const draw = (announce = "") => {
    const allApplied = items.every((v) => applied.get(v.vmsId) === messageOf(v));
    const all = el("button", { type: "button", class: "apply all" }, allApplied ? "모두 적용 취소" : `${items.length}곳 모두 바로 적용 (시연)`);
    all.addEventListener("click", () => {
      for (const v of items) allApplied ? applied.delete(v.vmsId) : applied.set(v.vmsId, messageOf(v));
      draw(allApplied ? `${items.length}곳의 적용을 취소했습니다.` : `${items.length}곳에 적용한 것으로 표시했습니다.`);
    });
    const cards = items.map((v) => {
      const current = applied.get(v.vmsId);
      const on = current === messageOf(v);
      const button = el("button", { type: "button", class: "apply", "aria-pressed": String(on) }, on ? "적용됨 (시연) · 취소" : "이 문구 바로 적용 (시연)");
      button.addEventListener("click", () => {
        on ? applied.delete(v.vmsId) : applied.set(v.vmsId, messageOf(v));
        draw(on ? `${v.shiftKm}k 전광판의 적용을 취소했습니다.` : `${v.shiftKm}k 전광판에 적용한 것으로 표시했습니다.`);
      });
      return el(
        "figure",
        { class: on ? "on" : null },
        el("div", { class: "sign" }, el("span", {}, v.line1), el("span", {}, v.line2)),
        el("figcaption", {}, `${v.shiftKm}k · 사고 ${v.distanceKm}km 전 · ${v.vmsId} · ${v.timing} 표출`),
        current && !on ? el("p", { class: "demo-other" }, `다른 문구 적용 중: ${current.replace("\n", " / ")}`) : null,
        button,
      );
    });
    status.textContent = announce ? `[시연] ${announce} 실제 전광판에는 전송되지 않습니다.` : "";
    box.replaceChildren(
      el("div", { class: "apply-bar" }, all, el("span", { class: "hint" }, "시연용 버튼입니다. 실제 전광판에는 전송되지 않습니다.")),
      el("div", { class: "signs" }, ...cards),
      status,
    );
  };
  draw();
  return box;
}

function actionBlock(action, isNew) {
  const body = action.note ? el("p", { class: "hint" }, action.note) : action.id === "vms" ? signs(action.items) : table(COLUMNS[action.id], action.items);
  return el("section", { class: "action", "data-action": action.id }, el("h3", {}, action.title, isNew ? el("em", {}, "추가·변경") : null), body);
}

function render(data) {
  const { incident, checks, scenarios, basis } = data;
  applied = new Map(); // 새 사고의 결과에는 이전 적용 상태를 남기지 않는다.
  const summary = el(
    "div",
    { class: `summary level-${incident.level}` },
    el("h2", {}, `${incident.routeName} ${incident.directionName} ${incident.km}k ${incident.type}`),
    el("p", { class: "badge" }, incident.levelName),
    incident.place ? el("p", {}, `발생 위치: ${incident.place}`) : el("p", {}, `편도 전체 차로: ${incident.totalLanes ?? "미확인"}`),
    incident.occurred ? el("p", {}, `발생(이력의 첫 시각): ${incident.occurred}`) : null,
    incident.text ? el("p", {}, `원문: ${incident.text}`) : null,
  );
  const warnings = checks.length ? el("div", { class: "checks" }, el("h2", {}, "확인할 점"), el("ul", {}, ...checks.map((c) => el("li", {}, c)))) : null;

  const tabs = el("div", { class: "tabs", role: "tablist", "aria-label": "시나리오" });
  const panel = el("div", { role: "tabpanel" });
  const select = (index) => {
    [...tabs.children].forEach((tab, i) => tab.setAttribute("aria-selected", String(i === index)));
    const before = new Set(scenarios.slice(0, index).flatMap((s) => s.actions.map((a) => JSON.stringify([a.id, a.items]))));
    panel.replaceChildren(
      el("h2", {}, scenarios[index].name),
      ...scenarios[index].actions.map((a) => actionBlock(a, index > 0 && !before.has(JSON.stringify([a.id, a.items])))),
    );
  };
  scenarios.forEach((s, i) => {
    const tab = el("button", { type: "button", role: "tab" }, s.name.split(":")[0]);
    tab.addEventListener("click", () => select(i));
    tabs.append(tab);
  });

  const mapSection = el("section", { class: "map-col", "aria-label": "우회도로 지도" }, createMapView(data.map, basis.branch, data.bypassUnknown));
  const k = basis.searchKm;
  const reason = el(
    "details",
    {},
    el("summary", {}, "근거"),
    el(
      "ul",
      {},
      el("li", {}, `탐색 범위: 개구부 상·하류 ${k.openings}km, 비상연결로 상류 ${k.ramps}km, VMS 상류 ${k.vms}km(${basis.vmsBands.join("·")}), 진입조절 상류 ${k.entry}km`),
      basis.branch ? el("li", {}, `관할 지사: ${basis.branch} (${basis.branchYear}년 노선관리 현황 기준)`) : null,
      el("li", {}, `시설 데이터 수집 시각: ${basis.collectedAt ?? "미확인"} (한국도로공사 고속도로 공공데이터 포털)`),
      el("li", {}, `생성 시간: ${(data.elapsedMs / 1000).toFixed(2)}초`),
    ),
  );

  // 바로가기: 지금 고른 안에 해당 항목이 있으면 그리로 옮긴다.
  const go = (target) => target?.scrollIntoView({ block: "start", behavior: "auto" });
  const jump = el("nav", { class: "jump", "aria-label": "결과 바로가기" });
  for (const [label, find] of [
    ["VMS", () => panel.querySelector('[data-action="vms"]')],
    ["렉카", () => panel.querySelector('[data-action="tow"]')],
    ["순찰대", () => panel.querySelector('[data-action="rescue"]')],
    ["지도", () => mapSection],
  ]) {
    // 전면 차단처럼 어느 안에도 없는 항목은 단추를 만들지 않는다.
    const id = { VMS: "vms", 렉카: "tow", 순찰대: "rescue" }[label];
    if (id && !scenarios.some((s) => s.actions.some((a) => a.id === id))) continue;
    const button = el("button", { type: "button" }, label);
    button.addEventListener("click", () => go(find()));
    jump.append(button);
  }
  const copy = el("button", { type: "button" }, "주소 복사");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      copy.textContent = "복사했습니다";
    } catch {
      copy.textContent = "주소창에서 복사하세요";
    }
  });
  jump.append(copy);

  // 넓은 화면은 왼쪽 조치·오른쪽 지도, 좁은 화면은 상황·지도·조치 순(style.css)
  results.replaceChildren(
    el(
      "div",
      { class: "board" },
      el("div", { class: "head" }, summary, jump, warnings),
      mapSection,
      el("div", { class: "actions-col" }, tabs, panel, reason, feedbackOn ? feedbackBox({ el, api, incident, scenarios }) : null),
    ),
  );
  select(0);
  results.scrollIntoView({ block: "start", behavior: "auto" });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  showError("");
  await laneReady; // 차로 수를 찾는 중이면 끝난 뒤에 만든다.
  const values = Object.fromEntries(new FormData(form));
  const common = { route: values.route, place: values.place, blocked: values.blocked.trim(), lanes: values.lanes.trim() };
  const input = mode === "direct"
    ? { ...common, direction: values.direction, km: values.km.trim(), type: values.type }
    : { ...common, history: values.history, pick: values.pick };
  if (mode === "history" && !input.pick) return showError("목록에서 사고를 골라 주세요.");
  const button = form.querySelector(".primary");
  button.disabled = true;
  try {
    const data = await api.scenarios(input);
    history.replaceState(null, "", toQuery(input)); // 주소를 복사하면 같은 결과가 열린다.
    render(data);
  } catch (e) {
    // 이전 결과가 새 입력의 결과처럼 보이지 않게 지운다.
    results.replaceChildren(el("p", { class: "empty" }, "시나리오를 만들지 못했습니다."));
    showError(e.message);
  } finally {
    button.disabled = false;
  }
});

form.elements.route.addEventListener("change", () => {
  applyRoute();
  form.elements.blocked.value = "";
  history.replaceState(null, "", location.pathname);
  refreshLanes();
  // 다른 노선의 결과가 남아 있지 않게 지운다.
  results.replaceChildren(el("p", { class: "empty" }, "사고를 입력하고 시나리오 만들기를 누르세요."));
  showError("");
  // 새 노선의 사고 목록을 받은 뒤 차로 수를 다시 찾는다(이전 노선의 사고가 남지 않게).
  loadIncidents().then(refreshLanes, (e) => showError(e.message));
});
$("#mode-direct").addEventListener("click", () => setMode("direct"));
$("#mode-history").addEventListener("click", () => setMode("history"));
form.elements.history.addEventListener("change", () => loadIncidents().then(refreshLanes, (e) => showError(e.message)));
form.elements.km.addEventListener("input", refreshLanes);
form.elements.direction.addEventListener("change", refreshLanes);
form.elements.blocked.addEventListener("input", drawChips);
form.elements.pick.addEventListener("change", () => {
  const chosen = incidents.find((i) => String(i.number) === form.elements.pick.value);
  $("#pick-text").textContent = chosen ? `원문: ${chosen.text || "없음"}` : "";
  form.elements.blocked.value = "";
  refreshLanes();
});

// ---- 사고 알림 팝업 ----
// 상황실 알림을 대신해 공개 실시간 돌발 자료(input/watch.mjs)를 읽는다.
// '적용하기'는 입력을 채우고 시나리오를 만들 뿐, 어떤 조치도 실행하지 않는다.
const SEEN_KEY = "ex-respond-dismissed";
const popup = $("#alert-popup");
let alerts = [];
let demoMode = false;
const dismissed = new Set(readDismissed());

function readDismissed() {
  try {
    return JSON.parse(sessionStorage.getItem(SEEN_KEY)) ?? [];
  } catch {
    return [];
  }
}
function dismiss(id) {
  dismissed.add(id);
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...dismissed]));
  } catch {
    // 저장이 막혀 있으면 이번 화면에서만 기억한다.
  }
}

// 알림이나 주소(URL)에서 받은 사고를 입력에 채우고, 정보가 충분하면 바로 만든다.
async function applyIncident(incident, { submit = true } = {}) {
  if (!routes.some((r) => r.name === incident.route)) return showError(`지원하지 않는 노선입니다: ${incident.route}`);
  setMode("direct");
  form.elements.route.value = incident.route;
  applyRoute();
  form.elements.direction.value = incident.direction;
  form.elements.km.value = incident.km ?? "";
  form.elements.type.value = incident.type ?? "사고";
  form.elements.place.value = incident.place ?? "본선";
  form.elements.blocked.value = incident.blocked ?? "";
  await refreshLanes();
  if (incident.lanes) form.elements.lanes.value = incident.lanes;
  drawChips();
  if (!submit) return;
  if (!incident.blocked && !incident.place) {
    results.replaceChildren(el("p", { class: "empty" }, "차단 차로를 고른 뒤 시나리오 만들기를 누르세요."));
    showError("받은 자료에 차단 차로 정보가 없습니다. 차단 차로를 선택해 주세요.");
    form.elements.blocked.focus();
    return;
  }
  form.requestSubmit();
}

function drawAlerts() {
  const open = alerts.filter((a) => !dismissed.has(a.id));
  $("#alert-count").textContent = open.length;
  $("#alert-open").classList.toggle("has", open.length > 0);
  $("#alert-title").textContent = demoMode ? "[시연] 사고 알림" : live ? "오늘 사고 현황" : "새 사고 알림";
  $("#alert-list").replaceChildren(
    ...open.map((a) => {
      const apply = el("button", { type: "button", class: "primary" }, "적용하기");
      apply.addEventListener("click", () => {
        dismiss(a.id);
        popup.hidden = true;
        drawAlerts();
        applyIncident(a);
      });
      const close = el("button", { type: "button" }, "확인");
      close.addEventListener("click", () => {
        dismiss(a.id);
        drawAlerts();
      });
      if (a.supported === false) apply.hidden = true;
      return el(
        "li",
        {},
        el("strong", {}, `${a.route} ${a.direction ?? ""} ${a.km === null ? "" : `${a.km}k`} ${a.type}${a.state ? ` · ${a.state}` : ""}`),
        a.supported === false ? el("span", { class: "hint" }, "시나리오를 지원하지 않는 노선·구간입니다.") : null,
        el("span", {}, `${a.time} · ${a.pointName}`),
        el("span", {}, a.text || "내용 없음"),
        el("span", { class: "hint" }, a.place ? `본선 외: ${a.place}` : a.blocked ? `차단 차로: ${a.blocked}` : "차단 차로 정보 없음"),
        el("div", {}, apply, close),
      );
    }),
  );
  if (!open.length) $("#alert-list").replaceChildren(el("li", {}, live && !demoMode && !alerts.length ? "오늘 받은 사고가 없습니다." : "확인하지 않은 알림이 없습니다."));
}

async function pollAlerts({ demo = false, show = false } = {}) {
  const data = await api.alerts(demo);
  const known = new Set(alerts.map((a) => a.id));
  demoMode = data.demo;
  alerts = data.alerts;
  if (demo) for (const a of alerts) dismissed.delete(a.id);
  const fresh = alerts.some((a) => !known.has(a.id) && !dismissed.has(a.id));
  $("#alert-status").textContent = data.live
    ? data.message ?? `한국도로공사 실시간 자료 · ${new Date(data.collectedAt).toLocaleTimeString("ko-KR")} 수집 · 오늘 ${alerts.length}건`
    : data.demo
    ? "과거 이력의 사고를 지금 들어온 것처럼 보여 주는 시연입니다."
    : !data.collectedAt
      ? "실시간 자료가 없습니다. '오늘 사고'의 새로고침을 누르세요."
      : `자료 수집 ${new Date(data.collectedAt).toLocaleString("ko-KR")}${data.stale ? " · 오래된 자료입니다. '오늘 사고'의 새로고침을 누르세요." : ""}`;
  drawAlerts();
  if (fresh || show) popup.hidden = false;
  return data;
}

async function watchAlerts() {
  let seconds = 30;
  try {
    // 시연 중에는 실시간 갱신이 목록을 덮지 않게 건너뛴다.
    if (!(demoMode && !popup.hidden)) seconds = (await pollAlerts()).pollSeconds;
  } catch (e) {
    $("#alert-status").textContent = e.message;
  }
  setTimeout(watchAlerts, seconds * 1000);
}

// ---- 오늘 사고 ----
// 화면을 열거나 새로고침을 누를 때 서버가 실시간 자료를 받고, 그날 받은 사고를 쌓아 보여 준다.

function todayItem(a) {
  const state = a.current ? a.state ?? "진행" : a.state === "종료" ? "종료" : "최신 자료에 없음";
  const make = el("button", { type: "button", class: "primary" }, "시나리오 만들기");
  make.addEventListener("click", () => applyIncident(a));
  return el(
    "li",
    {},
    el("em", { class: a.current && a.state !== "종료" ? "running" : null }, state),
    el("strong", {}, `${a.time.slice(11)} ${a.route} ${a.direction} ${a.km}k ${a.type}`),
    el("span", {}, a.pointName),
    el("span", {}, a.text || "내용 없음"),
    el("span", { class: "hint" }, a.place ? `본선 외: ${a.place}` : a.blocked ? `차단 차로: ${a.blocked}` : "차단 차로 정보 없음"),
    make,
  );
}

function drawToday(data, note) {
  const { incidents, collectedAt } = data;
  $("#today-count").textContent = incidents.length || "";
  const summary = collectedAt
    ? `마지막 수집 ${new Date(collectedAt).toLocaleTimeString("ko-KR")} · 오늘 사고 ${incidents.length}건`
    : "오늘 받은 자료가 없습니다.";
  $("#today-status").textContent = note ? `${summary} · ${note}` : summary;
  const empty = collectedAt ? "오늘 받은 자료에는 지원하는 노선의 사고가 없습니다." : "새로고침을 눌러 받아 주세요.";
  $("#today-list").replaceChildren(...(incidents.length ? incidents.map(todayItem) : [el("li", {}, empty)]));
}

async function refreshToday() {
  const button = $("#today-refresh");
  button.disabled = true;
  $("#today-status").textContent = "실시간 자료를 받는 중입니다.";
  try {
    let note = "";
    try {
      const result = await api.refresh();
      if (!result.ok) note = result.message;
      else if (!result.fetched) note = "30초 안에 받은 자료입니다.";
    } catch (e) {
      note = e.message;
    }
    drawToday(await api.today(), note);
  } catch (e) {
    $("#today-status").textContent = e.message;
  } finally {
    button.disabled = false;
  }
}

$("#mode-today").addEventListener("click", () => setMode("today"));
$("#today-refresh").addEventListener("click", () =>
  refreshToday()
    .then(() => (demoMode && !popup.hidden ? null : pollAlerts()))
    .catch((e) => ($("#alert-status").textContent = e.message)),
);

$("#alert-open").addEventListener("click", () => {
  if (demoMode) alerts = [];
  pollAlerts({ show: true }).catch((e) => showError(e.message));
});
$("#alert-demo").addEventListener("click", () => pollAlerts({ demo: true, show: true }).catch((e) => showError(e.message)));
$("#alert-close").addEventListener("click", () => (popup.hidden = true));

// 상황실의 다른 프로그램이 주소로 사고를 넘길 수 있다(docs/api.md). auto=1 이면 바로 만든다.
async function fromAddress() {
  const incident = fromQuery(location.search);
  if (!incident) return;
  if (!incident.history) return applyIncident(incident.auto ? incident : { ...incident, place: undefined }, { submit: incident.auto });
  // 과거 사고: 날짜와 번호를 고른 상태로 만든다.
  if (!routes.some((r) => r.name === incident.route)) return showError(`지원하지 않는 노선입니다: ${incident.route}`);
  form.elements.route.value = incident.route;
  applyRoute();
  setMode("history");
  form.elements.history.value = incident.history;
  await loadIncidents();
  form.elements.pick.value = incident.pick ?? "";
  if (!form.elements.pick.value) return showError("주소의 사고를 찾지 못했습니다. 목록에서 골라 주세요.");
  await refreshLanes();
  form.elements.blocked.value = incident.blocked ?? "";
  form.elements.place.value = incident.place ?? "";
  if (incident.lanes) form.elements.lanes.value = incident.lanes;
  drawChips();
  form.requestSubmit();
}

init()
  .then(() => {
    fromAddress().catch((e) => showError(e.message));
    // 새로 받은 뒤에 알림을 확인해야 팝업도 최신이다.
    (demo ? Promise.resolve() : refreshToday()).then(watchAlerts);
  })
  .catch((e) => showError(e.message));
