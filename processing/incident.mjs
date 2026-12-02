// 직접 입력 또는 과거 이력 한 건을 같은 모양의 '사고'로 만든다.
import { parseBlockage, blockLevel, resolveDirection, parsePlace } from "./situation.mjs";

const HOW_TO_BLOCK = "--blocked 로 입력하세요 (예: 갓길, 2, 1,2, 전면)";

function toKm(value) {
  const km = Number(value);
  if (value === undefined || value === "" || !Number.isFinite(km) || km < 0) throw new Error("--km 에 이정(km)을 숫자로 입력하세요. 예: --km 380");
  return km;
}

function toLanes(value) {
  if (value === undefined) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error("--lanes 에는 편도 전체 차로 수(1 이상)를 입력하세요.");
  return n;
}

// "2" 나 "1,2" 처럼 숫자만 주면 차로 번호로 읽는다.
// "갓길,2" 처럼 '차로' 없이 섞어 써도 번호를 읽는다.
const toBlockage = (value) => parseBlockage(/차로/.test(value) ? value : value.replace(/\d+(?:\s*[,·~\-]\s*\d+)*/, "$&차로"));

// --place 를 주면 그 값을, 아니면 원문에서 본선 외 위치를 찾는다.
function toPlace(arg, text) {
  if (arg === undefined) return parsePlace(text);
  if (arg === "본선") return null;
  const place = parsePlace(arg);
  if (!place) throw new Error("--place 에는 진출로, 진입로, 램프, 요금소 광장, 본선 중에서 입력하세요.");
  return place;
}

function finish(base, blockage, totalLanes, place) {
  // 본선 외 사고는 본선 차단으로 계산하지 않는다.
  if (place) return { incident: { ...base, blockage, totalLanes, place, level: "offMainline" }, notes: [] };
  const level = blockLevel(blockage, totalLanes);
  if (!level) throw new Error(`차단 정보를 알 수 없습니다. ${HOW_TO_BLOCK}`);
  const notes = totalLanes || level === "full" ? [] : ["전체 차로 수를 몰라, 전면 차단 여부는 '전면' 입력이나 문구로만 판단했습니다."];
  if (totalLanes && blockage.lanes.some((n) => n > totalLanes)) notes.push(`차단 차로 번호가 편도 차로 수(${totalLanes})보다 큽니다. 차로 수를 확인하세요.`);
  return { incident: { ...base, blockage, totalLanes, place: null, level }, notes };
}

export function fromInput(args, { routeName, route }) {
  const direction = resolveDirection(route, args.direction);
  const km = toKm(args.km);
  const place = toPlace(args.place, "");
  if (!place && !args.blocked) throw new Error(`차단 정보가 없습니다. ${HOW_TO_BLOCK}`);
  return finish(
    { routeName, direction, directionName: args.direction, km, endKm: null, type: args.type ?? "사고" },
    args.blocked ? toBlockage(args.blocked) : parseBlockage(""),
    toLanes(args.lanes),
    place,
  );
}

export function fromHistory(record, args, { routeName, route }) {
  const direction = resolveDirection(route, args.direction ?? record.direction);
  const km = toKm(args.km ?? record.startKm ?? undefined);
  const blockage = args.blocked ? toBlockage(args.blocked) : record.blockage;
  return finish(
    {
      routeName, direction, directionName: args.direction ?? record.direction, km, endKm: null,
      type: args.type ?? record.type, text: record.text || null,
      occurred: `${record.date} ${record.time}`, pointName: record.pointName,
    },
    blockage,
    toLanes(args.lanes),
    toPlace(args.place, record.text),
  );
}
