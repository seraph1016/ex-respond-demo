// 지도에 그릴 좌표를 만든다. 사고와 비상연결로는 좌표가 없어 VMS 좌표에서 이정 비율로 추정한다.

const MAX_GAP_KM = 15; // 이보다 먼 VMS 사이에서는 추정하지 않는다
const NEAR_KM = 5; // 한쪽 VMS 만 있을 때 그 좌표를 쓰는 거리
const MAX_BYPASS_KM = 80; // 사고에서 이보다 먼 IC 는 이름만 같은 다른 곳으로 본다

const round = (v) => Math.round(v * 1e6) / 1e6;
export const normalizeIc = (name) => String(name).replace(/\s/g, "").replace(/JCT|분기점/g, "JC").replace(/나들목/g, "IC");

// aliases: 우회도로 자료의 옛 IC 이름 → 위치 자료의 지금 이름 (config/rules.json 의 icAliases)
export function extractIcs(path, aliases = {}) {
  const text = String(path ?? "").replace(/\s+(IC|JCT|JC|나들목|분기점)/g, "$1");
  return [...text.matchAll(/[가-힣A-Za-z0-9·]+?(?:IC|JCT|JC|나들목|분기점)/g)].map((m) => {
    const name = normalizeIc(m[0]);
    return aliases[name] ?? name;
  });
}

export function estimatePosition(km, vms) {
  const points = vms.filter((v) => v.lat !== null && v.lat !== undefined).sort((a, b) => a.shiftKm - b.shiftKm);
  const below = points.filter((v) => v.shiftKm <= km).at(-1);
  const above = points.find((v) => v.shiftKm >= km);
  if (below && above && km - below.shiftKm <= MAX_GAP_KM && above.shiftKm - km <= MAX_GAP_KM) {
    const t = above.shiftKm === below.shiftKm ? 0 : (km - below.shiftKm) / (above.shiftKm - below.shiftKm);
    return { lat: round(below.lat + t * (above.lat - below.lat)), lon: round(below.lon + t * (above.lon - below.lon)) };
  }
  const [near] = [below, above]
    .filter((v) => v && Math.abs(v.shiftKm - km) <= NEAR_KM)
    .sort((a, b) => Math.abs(a.shiftKm - km) - Math.abs(b.shiftKm - km));
  return near ? { lat: near.lat, lon: near.lon } : null;
}

// 위도·경도 1도를 대략 km 로 바꿔 잰 거리(먼 곳을 거르는 용도)
export const roughKm = (a, b) => Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 89);

export function buildMap({ routeName, route, km, resources, vms, ic, roads, aliases }) {
  const bypassName = route.names?.bypass ?? routeName;
  // input/roads.mjs 가 미리 계산한 도로 선
  const roadOf = (path) => {
    const found = (roads ?? []).find((r) => r.route === bypassName && r.path === path);
    if (!found) return { road: null, rejected: false };
    const { points, km, listed, passed, guided } = found;
    // 문구의 도로를 하나도 지나지 않는 선은 다른 길이므로 보여 주지 않는다.
    if (listed.length && !passed.length) return { road: null, rejected: true };
    return { road: { points, km, listed, passed, guided }, rejected: false };
  };
  const vmsName = route.names?.vms ?? routeName;
  const routeVms = vms.filter((v) => v.route === vmsName);
  const incident = estimatePosition(km, routeVms);

  // 같은 이름의 IC 가 여러 노선에 있으면 사고 노선의 것을 먼저 쓴다.
  const locate = (name) => {
    const found = (ic ?? []).filter((x) => x.lat !== null && normalizeIc(x.icName) === name);
    const best = found.find((x) => x.route === routeName) ?? found[0];
    if (!best || (incident && roughKm(incident, best) > MAX_BYPASS_KM)) return null;
    return { name, lat: best.lat, lon: best.lon };
  };

  const bypass = resources.bypass.map((b) => {
    const located = extractIcs(b.path, aliases).map((name) => ({ name, point: locate(name) }));
    return {
      path: b.path,
      ...(roads ? { distance: b.distance ?? null, ...roadOf(b.path) } : {}),
      points: located.filter((x) => x.point).map((x) => x.point),
      missing: located.filter((x) => !x.point).map((x) => x.name),
    };
  });

  return {
    incident,
    vms: resources.vms.filter((v) => v.lat !== null && v.lat !== undefined).map((v) => ({ km: v.shiftKm, lat: v.lat, lon: v.lon })),
    ramps: resources.ramps.flatMap((r) => {
      const point = estimatePosition(r.shiftKm, routeVms);
      return point ? [{ km: r.shiftKm, ...point }] : [];
    }),
    bypass,
    selected: Boolean(resources.bypassSelected),
    note: ic ? null : "IC 위치 자료가 없습니다. 먼저 실행하세요: node --env-file=.env input/collect.mjs facilities_ic",
  };
}
