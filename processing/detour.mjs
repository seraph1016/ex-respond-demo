// 사고 앞의 IC 에서 나가 다음 IC 로 돌아오는 우회 경로를 고른다.
// IC 에는 이정이 없어, 가장 가까운 VMS 의 이정으로 추정한다.
import { normalizeIc, roughKm } from "./geo.mjs";

const NEAR_KM = 3; // 이보다 가까운 VMS 가 있어야 본선 위의 IC 로 본다

// 노선의 IC 를 이정 순으로. 분기점(JC)은 일반도로로 나갈 수 없어 뺀다.
export function icPositions({ routeName, route, vms, ic }) {
  const vmsName = route.names?.vms ?? routeName;
  const icName = route.names?.ic ?? routeName;
  const markers = vms.filter((v) => v.route === vmsName && v.lat !== null && v.lat !== undefined);
  const best = new Map();
  for (const x of ic) {
    const name = normalizeIc(x.icName);
    if (x.route !== icName || x.lat === null || !name.endsWith("IC")) continue;
    const [near] = markers.map((v) => ({ km: v.shiftKm, gap: roughKm(x, v) })).sort((a, b) => a.gap - b.gap);
    if (!near || near.gap > NEAR_KM || best.get(name)?.gap <= near.gap) continue;
    best.set(name, { name, km: near.km, gap: near.gap, lat: x.lat, lon: x.lon });
  }
  return [...best.values()].map(({ gap, ...p }) => p).sort((a, b) => a.km - b.km);
}

export function pickDetour(positions, km, direction) {
  const below = positions.filter((p) => p.km < km).at(-1);
  const above = positions.find((p) => p.km > km);
  if (!below || !above) return null;
  return direction === "end" ? { from: below, to: above } : { from: above, to: below };
}
