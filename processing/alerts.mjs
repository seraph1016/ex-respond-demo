// 실시간 돌발 자료에서 화면에 알릴 사고를 고른다.
import { parseKm, parseBlockage, parsePlace } from "./situation.mjs";

const blockedText = ({ full, lanes, shoulder }) => (full ? "전면" : lanes.length ? lanes.join(",") : shoulder ? "갓길" : null);

// 지원하는 노선·방향·유형이고 이정을 알 수 있는 돌발상황만 화면에 쓰는 모양으로 바꾼다.
function toIncident(e, { routes, rules }) {
  const route = routes[e.route];
  if (!route || !Object.hasOwn(route.directions, e.direction ?? "")) return null;
  if (!rules.alert.types.includes(e.accidentType)) return null;
  const km = parseKm(e.pointName).startKm;
  const [min, max] = route.kmRange ?? [-Infinity, Infinity];
  if (km === null || km < min || km > max) return null;
  // 포털의 발생 일시는 한국 시각이다.
  const at = Date.parse(`${String(e.occurredDate).replaceAll(".", "-")}T${e.occurredHour}+09:00`);
  if (!Number.isFinite(at)) return null;
  const id = [e.route, e.direction, e.pointName, e.occurredDate].join("|");
  return {
    at,
    alert: {
      id, route: e.route, direction: e.direction, km, pointName: e.pointName, type: e.accidentType,
      time: `${e.occurredDate} ${String(e.occurredHour).slice(0, 5)}`, text: e.text ?? "",
      blocked: blockedText(parseBlockage(e.text)), place: parsePlace(e.text),
    },
  };
}

const newestFirst = (list) => list.sort((a, b) => b.at - a.at).map((x) => x.alert);

export function pickAlerts(events, { routes, rules, now }) {
  const { maxAgeMinutes } = rules.alert;
  const nowMs = new Date(now).getTime();
  const latest = new Map();
  for (const e of events) {
    if (e.processName === "종료") continue;
    const found = toIncident(e, { routes, rules });
    if (!found) continue;
    const age = (nowMs - found.at) / 60000;
    if (age > maxAgeMinutes || age < -10) continue;
    const { id } = found.alert;
    if (latest.has(id) && latest.get(id).at >= found.at) continue;
    latest.set(id, found);
  }
  return newestFirst([...latest.values()]);
}

// 오늘 쌓은 자료(data/today.json)의 사고 목록. 끝난 것도 남기고, 같은 사고는 하나로 묶는다.
export function pickToday(rows, { routes, rules }) {
  const groups = new Map();
  for (const e of rows) {
    const found = toIncident(e, { routes, rules });
    if (!found) continue;
    const { id } = found.alert;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ ...found, state: e.processName ?? null, current: Boolean(e.current) });
  }
  return newestFirst(
    [...groups.values()].map((list) => {
      list.sort((a, b) => b.at - a.at);
      const [newest] = list;
      // 뒤에 온 문구에 차로나 위치가 없으면 앞의 것을 쓴다.
      const earlier = (field) => list.find((x) => x.alert[field] !== null)?.alert[field] ?? null;
      return {
        at: newest.at,
        alert: {
          ...newest.alert, blocked: earlier("blocked"), place: earlier("place"),
          state: newest.state, current: list.some((x) => x.current),
        },
      };
    }),
  );
}

// 공개 데모의 '오늘 현황': 모든 노선의 오늘 사고. 지원 노선만 시나리오를 만들 수 있다(supported).
export function pickLive(rows, { routes, rules, date }) {
  const latest = new Map();
  for (const e of rows) {
    if (e.occurredDate !== date || !rules.alert.types.includes(e.accidentType)) continue;
    const id = [e.route, e.direction, e.pointName, e.occurredDate].join("|");
    if (latest.has(id) && String(latest.get(id).occurredHour) >= String(e.occurredHour)) continue;
    latest.set(id, e);
  }
  return [...latest.entries()]
    .sort(([, a], [, b]) => String(b.occurredHour).localeCompare(String(a.occurredHour)))
    .map(([id, e]) => {
      const route = routes[e.route];
      const km = parseKm(e.pointName).startKm;
      const [min, max] = route?.kmRange ?? [-Infinity, Infinity];
      return {
        id, route: e.route, direction: e.direction, km, pointName: e.pointName, type: e.accidentType,
        time: `${e.occurredDate} ${String(e.occurredHour).slice(0, 5)}`, text: e.text ?? "",
        blocked: blockedText(parseBlockage(e.text)), place: parsePlace(e.text), state: e.processName ?? null,
        supported: Boolean(route && Object.hasOwn(route.directions, e.direction ?? "") && km !== null && km >= min && km <= max),
      };
    });
}
