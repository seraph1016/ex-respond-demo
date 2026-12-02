// 처리 컴포넌트 실행. data/ 의 표준 파일만 읽는다(API 와 키를 쓰지 않는다).
// analyze 와 listIncidents 는 명령줄과 화면(web/server.mjs)이 함께 쓴다.
//
// 직접 입력:   node processing/run.mjs --direction 서울방향 --km 380 --blocked 2 --lanes 4
// 이력 목록:   node processing/run.mjs --history 20261123 --list
// 이력 선택:   node processing/run.mjs --history 20261123 --pick 3

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import path from "node:path";
import { fromInput, fromHistory } from "./incident.mjs";
import { groupIncidents, blockLevel, parsePlace, resolveDirection } from "./situation.mjs";
import { matchResources } from "./match.mjs";
import { buildScenarios } from "./scenario.mjs";
import { renderCard } from "./render.mjs";
import { buildMap } from "./geo.mjs";
import { selectBypass } from "./bypass.mjs";
import { icPositions, pickDetour } from "./detour.mjs";
import { lanesAt } from "./lanes.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultDataDir = path.join(root, "data");
const FACILITIES = ["openings", "ramps", "vms", "entry", "rescue", "bypass"];

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

async function readData(dataDir, name, howTo) {
  try {
    return await readJson(path.join(dataDir, `${name}.json`));
  } catch (e) {
    if (e.code === "ENOENT") throw new Error(`data/${name}.json 이 없습니다. 먼저 실행하세요: ${howTo}`);
    throw e;
  }
}

async function loadContext(args) {
  const routes = await readJson(path.join(root, "config", "routes.json"));
  const rules = await readJson(path.join(root, "config", "rules.json"));
  const routeName = args.route ?? "경부선";
  const route = routes[routeName];
  if (!route) throw new Error(`아직 지원하지 않는 노선입니다: ${routeName}. 지원 노선: ${Object.keys(routes).join(", ")}`);
  return { rules, routeName, route };
}

async function historyRecords(args, { route }, dataDir) {
  // 날짜는 파일 이름에 들어가므로 숫자 8자리만 받는다.
  if (!/^\d{8}$/.test(args.history ?? "")) throw new Error("이력 날짜는 8자리 숫자여야 합니다. 예: 20261123");
  const history = await readData(dataDir, `history_${args.history}`, `node --env-file=.env input/history.mjs ${args.history}`);
  return groupIncidents(history.items, { routeCode: route.routeCode, types: [args.type ?? "사고"] });
}

export async function listIncidents(args, { dataDir = defaultDataDir } = {}) {
  const context = await loadContext(args);
  const records = await historyRecords(args, context, dataDir);
  return records.map((r, i) => {
    const level = blockLevel(r.blockage, null);
    const place = parsePlace(r.text);
    const status = place ? `본선 외: ${place}` : level ? context.rules.levelNames[level] : "차단 정보 없음";
    return {
      number: i + 1, time: r.time, direction: r.direction, pointName: r.pointName, status, text: r.text,
      km: r.startKm, maxLane: place ? 0 : Math.max(0, ...r.blockage.lanes),
    };
  });
}

// 이정의 편도 차로 수 후보. 자료(data/lanes.json)가 없으면 빈 값이다.
export async function findLanes(args, { dataDir = defaultDataDir } = {}) {
  const { rules, route } = await loadContext(args);
  const direction = route.vmsDirection[resolveDirection(route, args.direction)];
  const km = Number(args.km);
  if (!String(args.km ?? "").trim() || !Number.isFinite(km)) throw new Error("--km 에 이정(km)을 숫자로 입력하세요.");
  const file = await readJson(path.join(dataDir, "lanes.json")).catch((e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  return lanesAt(file, { route, direction, km, marginKm: rules.laneBoundaryKm });
}

export async function analyze(args, { dataDir = defaultDataDir } = {}) {
  const context = await loadContext(args);
  const { rules, routeName, route } = context;

  let built;
  if (args.history) {
    const records = await historyRecords(args, context, dataDir);
    const pick = Number(args.pick);
    if (!Number.isInteger(pick) || pick < 1 || pick > records.length) {
      throw new Error(`--pick 에는 1~${records.length} 사이의 번호를 주세요. 목록은 --list 로 봅니다.`);
    }
    built = fromHistory(records[pick - 1], args, { routeName, route });
  } else {
    built = fromInput(args, { routeName, route });
  }

  const [minKm, maxKm] = route.kmRange ?? [-Infinity, Infinity];
  if (built.incident.km < minKm || built.incident.km > maxKm) {
    throw new Error(`${routeName}은 이정 ${minKm}~${maxKm}k 만 지원합니다.`);
  }

  const data = {};
  let collectedAt = null;
  for (const name of FACILITIES) {
    const file = await readData(dataDir, `facilities_${name}`, "node --env-file=.env input/collect.mjs");
    data[name] = file.items;
    collectedAt ??= file.collectedAt;
  }
  data.branches = (await readData(dataDir, "branches", "node input/branches.mjs")).items;

  const { incident, notes } = built;
  const resources = matchResources(incident, data, { rules, route });
  const scenarios = buildScenarios({ incident, resources, rules });
  // 지도용 IC 위치와 도로 선은 없어도 시나리오를 만들 수 있다.
  const optional = (name) =>
    readJson(path.join(dataDir, `${name}.json`)).then(
      (file) => file.items,
      (e) => {
        if (e.code === "ENOENT") return null;
        throw e;
      },
    );
  const ic = await optional("facilities_ic");
  const roads = await optional("bypass_roads");
  // IC 위치가 있으면 사고 지점을 우회할 수 있는 경로만 남긴다. 위치를 몰라 판단 못 한 관할 경로는 따로 알린다.
  if (ic) {
    const { usable, undetermined } = selectBypass({ routeName, route, km: incident.km, direction: incident.direction, bypass: data.bypass, vms: data.vms, ic, aliases: rules.icAliases });
    resources.bypassUnknown = resources.bypass.map((b) => b.path).filter((p) => undetermined.includes(p));
    resources.bypass = usable;
    resources.bypassSelected = true;
  }
  // 사고 앞 IC → 다음 IC 의 일반도로 경로(input/detours.mjs 가 미리 계산)
  let detour = null;
  const picked = ic && pickDetour(icPositions({ routeName, route, vms: data.vms, ic }), incident.km, incident.direction);
  if (picked) {
    const saved = (await optional("ic_detours"))?.find((x) => x.route === routeName && x.from === picked.from.name && x.to === picked.to.name);
    detour = { from: picked.from.name, to: picked.to.name, ends: [picked.from, picked.to], road: saved?.road ?? null, computed: Boolean(saved) };
  }
  resources.detour = detour;
  const map = buildMap({ routeName, route, km: incident.km, resources, vms: data.vms, ic, roads, aliases: rules.icAliases });
  map.detour = detour;
  return { incident, notes, resources, scenarios, rules, collectedAt, map };
}

const stamp = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

export async function run(argv, { dataDir = defaultDataDir, outDir = path.join(root, "output"), fileName } = {}) {
  const started = Date.now();
  const options = Object.fromEntries(
    ["route", "direction", "km", "blocked", "lanes", "type", "place", "history", "pick"].map((n) => [n, { type: "string" }]),
  );
  const { values: args } = parseArgs({ args: argv, options: { ...options, list: { type: "boolean" } } });

  if (args.history && args.list) {
    const list = await listIncidents(args, { dataDir });
    return { lines: list.map((r) => `${r.number}. ${r.time} ${r.direction} ${r.pointName} | ${r.status} | ${r.text.slice(0, 50)}`) };
  }

  const result = await analyze(args, { dataDir });
  const { incident, notes, scenarios } = result;
  const markdown = renderCard(result);

  await mkdir(outDir, { recursive: true });
  const file = path.join(outDir, fileName ?? `card_${incident.routeName}_${incident.directionName}_${incident.km}k_${stamp(new Date())}.md`);
  await writeFile(file, markdown, "utf8");
  return { file, incident, scenarios, notes, ms: Date.now() - started };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await run(process.argv.slice(2));
    if (result.lines) {
      console.log(result.lines.length ? result.lines.join("\n") : "해당 조건의 사고가 없습니다.");
    } else {
      console.log(`카드를 만들었습니다: ${path.relative(process.cwd(), result.file)}`);
      for (const s of result.scenarios) console.log(`  - ${s.name}`);
      for (const n of result.notes) console.log(`  ! ${n}`);
      console.log(`생성 시간: ${(result.ms / 1000).toFixed(2)}초`);
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
