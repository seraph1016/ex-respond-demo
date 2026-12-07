// 이 PC 에서만 여는 화면 서버. 계산은 처리 컴포넌트를 그대로 쓰고, 화면과 앱은 /api/v1 만 부른다.
// 실행:  node web/server.mjs   →  http://localhost:4173
// .env 에 EX_API_KEY 가 있으면 화면의 새로고침이 실시간 돌발 자료를 받아온다. 키는 화면에 보내지 않는다.
// 공개 읽기 전용 데모(demo: true)는 키와 실시간 수집 없이 받아 둔 자료만 쓴다(deploy/ 와 scripts/build-demo.mjs).
// API 설명: docs/api.md

import http from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { analyze, listIncidents, findLanes } from "../processing/run.mjs";
import { checksFor } from "../processing/render.mjs";
import { pickAlerts, pickToday, pickLive } from "../processing/alerts.mjs";
import { collectEvents, kstDate } from "../input/events.mjs";
import { supabaseStore, readEntry } from "./feedback.mjs";

const webDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(webDir, "..");
const MAX_BODY = 10_000;
const MAX_VALUE = 40;
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const INPUT_KEYS = ["route", "direction", "km", "blocked", "lanes", "type", "place", "history", "pick"];
// 명령줄 옵션 이름을 화면의 항목 이름으로 바꾼다.
const FIELD_NAMES = { "--blocked": "'차단 차로'", "--km": "'이정'", "--lanes": "'전체 차로 수'", "--place": "'발생 위치'", "--pick": "'사고 번호'", "--list": "'사고 목록'" };

// 여기 적힌 파일만 내보낸다.
const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/api.js": ["api.js", "text/javascript; charset=utf-8"],
  "/feedback-ui.js": ["feedback-ui.js", "text/javascript; charset=utf-8"],
  "/share.js": ["share.js", "text/javascript; charset=utf-8"],
  "/lanemath.js": ["lanemath.js", "text/javascript; charset=utf-8"],
  "/map.js": ["map.js", "text/javascript; charset=utf-8"],
  "/mapmath.js": ["mapmath.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
};

const SECURITY_HEADERS = {
  // 배경지도 그림만 바깥(OpenStreetMap)에서 받는다.
  "content-security-policy": "default-src 'self'; img-src 'self' https://tile.openstreetmap.org; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, type, body) {
  const cache = res.getHeader("x-live-cache") ? { "cache-control": "public, max-age=0, s-maxage=60" } : {};
  res.writeHead(status, { ...SECURITY_HEADERS, ...cache, "content-type": type });
  res.end(body);
}
const sendJson = (res, status, value) => send(res, status, "application/json; charset=utf-8", JSON.stringify(value));

async function readBody(req) {
  if (!String(req.headers["content-type"]).startsWith("application/json")) throw new HttpError(415, "JSON 으로 보내 주세요.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk); // 넘치면 저장하지 않고 끝까지 흘려보낸다
  }
  if (size > MAX_BODY) throw new HttpError(413, "요청이 너무 큽니다.");
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "요청 형식이 올바르지 않습니다.");
  }
  return body;
}

async function readInput(req) {
  const body = await readBody(req);
  const input = {};
  for (const key of INPUT_KEYS) {
    const value = body?.[key];
    if (value === undefined || value === null || value === "") continue;
    if (!["string", "number"].includes(typeof value) || String(value).length > MAX_VALUE) throw new HttpError(400, `${key} 값이 올바르지 않습니다.`);
    input[key] = String(value).trim();
  }
  return input;
}

// 포털 원본(raw)은 화면에 보내지 않는다.
const withoutRaw = (scenarios) =>
  scenarios.map((s) => ({ ...s, actions: s.actions.map((a) => ({ ...a, items: a.items.map(({ raw, ...item }) => item) })) }));

async function scenarioResponse(input, dataDir) {
  const started = Date.now();
  const { incident, notes, resources, scenarios, rules, collectedAt, map } = await analyze(input, { dataDir });
  const { blockage, ...shown } = incident;
  return {
    incident: { ...shown, levelName: rules.levelNames[incident.level] },
    checks: checksFor({ notes, resources, rules }),
    scenarios: withoutRaw(scenarios),
    bypass: resources.bypass.map((b) => b.path),
    map,
    bypassUnknown: resources.bypassUnknown ?? [],
    basis: {
      branch: resources.branch, branchYear: resources.branchYear, searchKm: rules.searchKm,
      vmsBands: rules.vmsBands.map((b) => b.name), collectedAt,
    },
    elapsedMs: Date.now() - started,
  };
}

const STALE_MS = 5 * 60_000;

const readOptional = (file) =>
  readFile(file, "utf8").then(JSON.parse, (e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });

// 시연: 가장 최근 과거 이력의 마지막 사고 몇 건을 지금 들어온 것처럼 보여 준다.
async function demoAlerts(dataDir, routes, rules) {
  const names = (await readdir(dataDir).catch(() => [])).filter((n) => /^history_\d{8}\.json$/.test(n)).sort();
  const history = names.length ? await readOptional(path.join(dataDir, names.at(-1))) : null;
  const byCode = new Map(Object.entries(routes).map(([name, r]) => [r.routeCode, name]));
  const events = (history?.items ?? [])
    .filter((x) => byCode.has(x.routeCode) && x.type === "사고")
    .map((x) => ({ route: byCode.get(x.routeCode), direction: x.direction, pointName: x.pointName, accidentType: x.type, occurredDate: x.date, occurredHour: x.time, processName: "진행", text: x.text }));
  const times = events.map((e) => Date.parse(`${String(e.occurredDate).replaceAll(".", "-")}T${e.occurredHour}+09:00`)).filter(Number.isFinite);
  return times.length ? pickAlerts(events, { routes, rules, now: Math.max(...times) }).slice(0, 3) : [];
}

async function alertResponse(dataDir, demo) {
  const routes = JSON.parse(await readFile(path.join(root, "config", "routes.json"), "utf8"));
  const rules = JSON.parse(await readFile(path.join(root, "config", "rules.json"), "utf8"));
  const base = { demo, pollSeconds: rules.alert.pollSeconds };
  if (demo) return { ...base, alerts: await demoAlerts(dataDir, routes, rules), collectedAt: null, stale: false };
  const events = await readOptional(path.join(dataDir, "events.json"));
  if (!events) return { ...base, alerts: [], collectedAt: null, stale: true };
  return {
    ...base,
    alerts: pickAlerts(events.items, { routes, rules, now: Date.now() }),
    collectedAt: events.collectedAt,
    stale: Date.now() - Date.parse(events.collectedAt) > STALE_MS,
  };
}

async function todayResponse(dataDir) {
  const routes = JSON.parse(await readFile(path.join(root, "config", "routes.json"), "utf8"));
  const rules = JSON.parse(await readFile(path.join(root, "config", "rules.json"), "utf8"));
  const date = kstDate(Date.now());
  const file = await readOptional(path.join(dataDir, "today.json"));
  if (file?.date !== date) return { date, collectedAt: null, incidents: [] };
  return { date, collectedAt: file.collectedAt, incidents: pickToday(file.items, { routes, rules }) };
}

const REFRESH_MIN_MS = 30_000; // 포털을 이보다 자주 부르지 않는다
const NO_KEY = "인증키가 없어 새로 받지 못합니다. 12주차 폴더의 .env 에 EX_API_KEY 를 적고 화면 서버를 다시 켜세요.";
const DEMO_MESSAGE = "공개 데모에서는 실시간 자료를 받지 않습니다. 받아 둔 과거 자료로 시연합니다.";
const FETCH_FAILED = "실시간 자료를 받지 못했습니다. 저장된 자료를 보여 줍니다.";

// 의견 저장소 설정은 환경변수에서만 읽는다(저장소에 키를 넣지 않는다). 없으면 의견 칸을 쓰지 않는다.
async function configuredStore() {
  return supabaseStore({ url: process.env.SUPABASE_URL, publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY });
}

async function feedbackResponse(req, store) {
  if (!store) throw new HttpError(404, "의견 칸을 쓰지 않는 설정입니다.");
  const entry = readEntry(await readBody(req));
  if (!entry) throw new HttpError(400, "판정과 채택한 안을 고르고, 의견은 1000자 안으로 적어 주세요.");
  try {
    await store.submit(entry);
  } catch (e) {
    console.error(e.message);
    throw new HttpError(502, "의견 저장소에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.");
  }
  return { ok: true };
}

const LIVE_MS = 60_000; // 공개 데모가 포털을 부르는 최소 간격
const LIVE_FAILED = "실시간 자료를 받지 못했습니다. 잠시 뒤 다시 확인합니다.";

// 결과와 실패를 모두 60초 동안 함께 써서, 방문자가 많아도 포털을 자주 부르지 않는다.
function createLive(live) {
  let last = null;
  return async () => {
    if (!last || Date.now() - last.at >= LIVE_MS) {
      const result = Promise.resolve().then(live).then(
        (items) => ({ items, collectedAt: new Date().toISOString() }),
        (e) => {
          console.error(`실시간 수집 실패: ${e.message}`);
          return { items: [], collectedAt: null, message: LIVE_FAILED };
        },
      );
      last = { at: Date.now(), result };
    }
    return last.result;
  };
}

async function liveResponse(current) {
  const routes = JSON.parse(await readFile(path.join(root, "config", "routes.json"), "utf8"));
  const rules = JSON.parse(await readFile(path.join(root, "config", "rules.json"), "utf8"));
  const { items, collectedAt, message } = await current();
  return {
    live: true, demo: false, pollSeconds: LIVE_MS / 1000, collectedAt, message,
    alerts: pickLive(items, { routes, rules, date: kstDate(Date.now()) }),
  };
}

// 간격 안의 요청과 동시에 온 요청은 마지막 호출의 결과를 함께 쓴다.
function createRefresher(collect) {
  let last = null;
  return async () => {
    if (!collect) return { ok: false, fetched: false, message: NO_KEY };
    const fetched = !last || Date.now() - last.at >= REFRESH_MIN_MS;
    if (fetched) {
      const result = Promise.resolve().then(collect).then(
        () => ({ ok: true }),
        (e) => {
          console.error(`실시간 수집 실패: ${e.message}`);
          return { ok: false, message: FETCH_FAILED };
        },
      );
      last = { at: Date.now(), result };
    }
    return { ...(await last.result), fetched };
  };
}

async function api(req, res, url, dataDir, refresh, demo, feedback, live) {
  const route = `${req.method} ${url.pathname}`;
  if (route === "GET /api/v1/config") {
    const routes = JSON.parse(await readFile(path.join(root, "config", "routes.json"), "utf8"));
    return sendJson(res, 200, {
      demo,
      feedback: Boolean(await feedback()),
      live: Boolean(live),
      routes: Object.entries(routes).map(([name, r]) => ({ name, directions: Object.keys(r.directions), kmRange: r.kmRange ?? null })),
      places: ["진출로", "진입로", "램프", "요금소 광장"],
      types: ["사고", "고장"],
    });
  }
  if (route === "GET /api/v1/dates") {
    const names = await readdir(dataDir).catch(() => []);
    const dates = names.map((n) => n.match(/^history_(\d{8})\.json$/)?.[1]).filter(Boolean).sort().reverse();
    return sendJson(res, 200, { dates });
  }
  if (route === "GET /api/v1/incidents") {
    const input = { history: url.searchParams.get("date") ?? "", route: url.searchParams.get("route") ?? undefined };
    return sendJson(res, 200, { incidents: await listIncidents(input, { dataDir }) });
  }
  if (route === "GET /api/v1/lanes") {
    const input = Object.fromEntries(["route", "direction", "km"].map((k) => [k, url.searchParams.get(k) ?? undefined]));
    return sendJson(res, 200, await findLanes(input, { dataDir }));
  }
  if (route === "GET /api/v1/alerts" && live && url.searchParams.get("demo") !== "1") {
    // CDN 도 60초 동안 같은 답을 준다.
    res.setHeader("x-live-cache", "60");
    return sendJson(res, 200, await liveResponse(live));
  }
  if (route === "GET /api/v1/alerts") {
    return sendJson(res, 200, await alertResponse(dataDir, demo || url.searchParams.get("demo") === "1"));
  }
  if (route === "GET /api/v1/today") {
    return sendJson(res, 200, demo ? { date: kstDate(Date.now()), collectedAt: null, incidents: [] } : await todayResponse(dataDir));
  }
  if (route === "POST /api/v1/refresh") {
    await readInput(req); // JSON 요청만 받아, 다른 사이트의 양식으로는 부를 수 없게 한다.
    return sendJson(res, 200, demo ? { ok: false, fetched: false, demo: true, message: DEMO_MESSAGE } : await refresh());
  }
  if (route === "POST /api/v1/feedback") {
    return sendJson(res, 200, await feedbackResponse(req, await feedback()));
  }
  if (route === "POST /api/v1/scenarios") {
    return sendJson(res, 200, await scenarioResponse(await readInput(req), dataDir));
  }
  throw new HttpError(404, "없는 주소입니다.");
}

// 요청 하나를 처리하는 함수. 로컬 서버(createServer)와 Vercel 함수(deploy/api/index.js)가 함께 쓴다.
// collect: 실시간 자료를 받아 data/ 를 갱신하는 함수. 없으면 새로고침은 안내만 한다.
// demo: 공개 읽기 전용. 어떤 주소로 열어도 되고, 실시간 수집과 오늘 사고는 쓰지 않는다.
// feedback: 의견 저장소. 주지 않으면 환경변수 설정을 쓰고, null 이면 끈다.
export function createHandler({ dataDir = path.join(root, "data"), collect = null, demo = false, feedback, live = null } = {}) {
  const current = demo && live ? createLive(live) : null;
  const refresh = createRefresher(collect);
  const store = feedback === undefined ? configuredStore : async () => feedback;
  return async (req, res) => {
    try {
      // 다른 이름(주소)으로 이 PC 에 접근하게 만드는 공격을 막는다. 공개 데모는 이 PC 밖에서 열리므로 건너뛴다.
      const host = String(req.headers.host).replace(/:\d+$/, "");
      if (!demo && !LOCAL_HOSTS.includes(host)) throw new HttpError(403, "허용되지 않은 주소입니다.");

      const url = new URL(req.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) return await api(req, res, url, dataDir, refresh, demo, store, current);

      const file = req.method === "GET" && Object.hasOwn(FILES, url.pathname) ? FILES[url.pathname] : null;
      if (!file) throw new HttpError(404, "없는 주소입니다.");
      send(res, 200, file[1], await readFile(path.join(webDir, "public", file[0])));
    } catch (e) {
      // 우리가 만든 안내 오류는 그대로, 그 밖의 오류는 내용을 숨기고 기록만 한다.
      const unexpected = !e.status && (e.code || e instanceof TypeError || e instanceof SyntaxError);
      if (unexpected) console.error(e);
      const status = e.status ?? (unexpected ? 500 : 400);
      const message = unexpected ? "처리 중 오류가 났습니다. 서버 창의 메시지를 확인하세요." : e.message.replace("예: --km ", "예: ").replace(/--[a-z]+/g, (m) => FIELD_NAMES[m] ?? m);
      sendJson(res, status, { error: message });
    }
  };
}

export const createServer = (options) => http.createServer(createHandler(options));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4173;
  try {
    process.loadEnvFile(path.join(root, ".env"));
  } catch (e) {
    if (e.code !== "ENOENT") console.error(".env 를 읽지 못했습니다.");
  }
  const key = process.env.EX_API_KEY;
  const dataDir = path.join(root, "data");
  const collect = key ? () => collectEvents({ dataDir, key }) : null;
  // 127.0.0.1 에만 연다. 같은 네트워크의 다른 기기에서는 접속할 수 없다.
  createServer({ dataDir, collect }).listen(port, "127.0.0.1", () => console.log(`화면: http://localhost:${port}`));
}
