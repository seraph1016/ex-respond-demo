// 사고 지점을 실제로 우회할 수 있는 경로만 고른다.
// 우회도로 자료에는 이정이 없어, 경로의 IC 좌표에서 가장 가까운 VMS 의 이정으로 IC 위치를 추정한다.
import { extractIcs, normalizeIc, roughKm } from "./geo.mjs";

const NEAR_KM = 5; // IC 가 이보다 가까운 VMS 가 있어야 이 노선의 IC 로 본다

export function selectBypass({ routeName, route, km, direction, bypass, vms, ic, aliases }) {
  const vmsName = route.names?.vms ?? routeName;
  const bypassName = route.names?.bypass ?? routeName;
  const markers = vms.filter((v) => v.route === vmsName && v.lat !== null && v.lat !== undefined);

  const memo = new Map();
  const kmOf = (name) => {
    if (!memo.has(name)) {
      const [best] = ic
        .filter((x) => x.lat !== null && normalizeIc(x.icName) === name)
        .flatMap((x) => markers.map((v) => ({ km: v.shiftKm, gap: roughKm(x, v) })))
        .filter((c) => c.gap <= NEAR_KM)
        .sort((a, b) => a.gap - b.gap);
      memo.set(name, best?.km ?? null);
    }
    return memo.get(name);
  };

  const usable = [];
  const undetermined = [];
  const unique = [...new Map(bypass.filter((b) => b.route === bypassName).map((b) => [b.path, b])).values()];
  for (const entry of unique) {
    const kms = extractIcs(entry.path, aliases).map(kmOf).filter((v) => v !== null);
    const from = kms[0];
    const to = kms.at(-1);
    if (kms.length < 2 || from === to) {
      undetermined.push(entry.path);
      continue;
    }
    // 진행 방향으로 사고 지점 앞에서 나가 뒤에서 돌아와야 한다.
    const covers = direction === "end" ? from < km && km < to : from > km && km > to;
    if (covers) usable.push({ ...entry, fromKm: from, toKm: to });
  }
  usable.sort((a, b) => Math.abs(a.toKm - a.fromKm) - Math.abs(b.toKm - b.fromKm));
  return { usable, undetermined };
}
