// ③ 대응 자원 매칭: 노선·이정 기준으로 상·하류의 시설을 찾는다.

const round = (v) => Math.round(v * 100) / 100;
const branchKey = (s) => String(s ?? "").replace(/(지사|본부)$/, "").trim();

function haversineKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// 관할 지사: '노선관리 현황(지사별)' 중 그 노선의 가장 최근 연도 구간에서 사고 이정이 속한 곳.
// 지사끼리 묶지 않고 각자의 구간대로 판단한다.
// 조각만 있는 더 새 연도가 있어, 설정(branchYear)에 적은 연도를 먼저 쓴다.
function managingBranches(sections, km, preferredYear) {
  const years = sections.map((s) => s.year);
  const year = years.includes(preferredYear) ? preferredYear : years.length ? Math.max(...years) : null;
  const latest = sections.filter((s) => s.year === year).sort((a, b) => a.startKm - b.startKm);
  const covering = latest.map((s, i) => ({ ...s, i })).filter((s) => km >= s.startKm && km <= s.endKm);
  const names = [...new Set(covering.map((s) => s.branch))];
  // 구간 순서로 바로 앞뒤에 있는 지사
  const adjacent = covering.length
    ? [latest[covering[0].i - 1], latest[covering.at(-1).i + 1]].filter(Boolean).map((s) => s.branch)
    : [];
  return { year, names, adjacent };
}

// incident: { routeName, direction: "end"|"start", km }
export function matchResources(incident, data, { rules, route }) {
  const { routeName, direction, km } = incident;
  const { searchKm, limits, rescueTypes } = rules;
  // 자료마다 노선 이름이 다를 수 있고(config 의 names), 합친 노선은 지원 이정(kmRange) 안만 쓴다.
  const [minKm, maxKm] = route.kmRange ?? [-Infinity, Infinity];
  const onRoute = (kind) =>
    data[kind].filter((x) => {
      if (x.route !== (route.names?.[kind] ?? routeName)) return false;
      if (kind === "branches") return x.endKm >= minKm && x.startKm <= maxKm;
      return x.shiftKm === null || x.shiftKm === undefined || (x.shiftKm >= minKm && x.shiftKm <= maxKm);
    });
  // 양수면 상류(뒤에서 오는 차 쪽). 종점 방향은 km 가 커지며 달리므로 상류는 km 가 작은 쪽이다.
  const upstream = (k) => (direction === "end" ? km - k : k - km);
  const byDistance = (a, b) => a.distanceKm - b.distanceKm;
  const upstreamWithin = (list, max) =>
    list
      .map((x) => ({ ...x, distanceKm: round(upstream(x.shiftKm)) }))
      .filter((x) => x.distanceKm > 0 && x.distanceKm <= max)
      .sort(byDistance);

  const nearOpenings = onRoute("openings")
    .map((x) => ({ ...x, side: upstream(x.shiftKm) >= 0 ? "상류" : "하류", distanceKm: round(Math.abs(km - x.shiftKm)) }))
    .filter((x) => x.distanceKm <= searchKm.openings)
    .sort(byDistance);
  // 한쪽이 목록을 다 차지하지 않도록 상류·하류 각각 limits.openings 곳까지
  const openings = ["상류", "하류"]
    .flatMap((side) => nearOpenings.filter((x) => x.side === side).slice(0, limits.openings))
    .sort(byDistance);

  // 가까운 곳에만 몰리지 않도록 거리 구간마다 하나씩, 목표 거리에 가장 가까운 VMS 를 고른다.
  const vmsCandidates = upstreamWithin(
    onRoute("vms").filter((x) => x.direction === route.vmsDirection[direction]),
    searchKm.vms,
  );
  const picked = [];
  const vmsMissing = [];
  for (const band of rules.vmsBands) {
    const [best] = vmsCandidates
      .filter((v) => v.distanceKm >= band.minKm && v.distanceKm <= (band.maxKm ?? Infinity))
      .filter((v) => !picked.some((p) => p.vmsId === v.vmsId))
      .sort((a, b) => Math.abs(a.distanceKm - band.targetKm) - Math.abs(b.distanceKm - band.targetKm));
    if (best) picked.push({ ...best, band: band.name });
    else vmsMissing.push(band.name);
  }
  const vms = picked.sort(byDistance);

  const allRamps = upstreamWithin(
    onRoute("ramps").filter((x) => x.direction === route.rampDirection[direction] || x.direction === "양방향"),
    searchKm.ramps,
  );
  const ramps = allRamps.slice(0, limits.ramps); // 카드의 표에는 사고에서 가까운 곳만

  // 진입조절 영업소에는 이정이 없어, 가장 가까운 VMS 의 이정으로 추정한다.
  const located = onRoute("vms").filter((v) => v.lat !== null);
  const stations = onRoute("entry").flatMap((s) => {
    if (s.lat === null) return [];
    const nearest = located.map((v) => ({ v, d: haversineKm(s, v) })).sort((a, b) => a.d - b.d)[0];
    if (!nearest || nearest.d > searchKm.entryStationToVms) return [];
    return [{ ...s, estimatedKm: nearest.v.shiftKm, shiftKm: nearest.v.shiftKm }];
  });
  const entry = upstreamWithin(stations, searchKm.entry);

  // 구조기관·우회도로에는 이정이 없어, 사고 이정을 관리하는 지사의 것만 보여 준다.
  const managing = managingBranches(onRoute("branches"), km, route.branchYear);
  const branches = managing.names;
  const branch = branches.join("·") || null;
  const branchNotes = [];
  if (!branches.length) {
    branchNotes.push(`사고 이정 ${km}k 를 포함하는 지사 관리구간이 자료에 없습니다. 관할 지사를 확인하세요.`);
  }
  if (branches.length > 1) {
    branchNotes.push(`${km}k 는 ${branch} 관리구간이 겹치는 곳이라 함께 보여 줍니다.`);
  }
  const ownKeys = new Set(branches.map(branchKey));
  const [closest] = onRoute("openings")
    .filter((o) => Math.abs(o.shiftKm - km) <= searchKm.openings)
    .sort((a, b) => Math.abs(a.shiftKm - km) - Math.abs(b.shiftKm - km));
  if (branches.length && closest && !ownKeys.has(branchKey(closest.branch))) {
    branchNotes.push(`개구부 자료는 이 부근을 ${closest.branch}로, 관리구간 자료(${managing.year}년)는 ${branch}로 적고 있습니다. 관할을 확인하세요.`);
  }
  const sameBranch = (kind) => onRoute(kind).filter((x) => ownKeys.has(branchKey(x.branch)));
  // 원본에 같은 기관이 여러 번 있어 한 번만 남긴다.
  const dedupe = (list, key) => [...new Map(list.map((x) => [key(x), x])).values()];
  const patrolName = new RegExp(rules.patrolNamePattern);
  const towName = new RegExp(rules.towNamePattern);
  // 순찰대는 유형이 '유관기관' 등으로 적힌 줄도 있어 이름으로도 알아본다.
  const agencies = dedupe(
    onRoute("rescue").map((x) => (patrolName.test(x.orgName ?? "") ? { ...x, orgType: rules.patrolType } : x)),
    (x) => `${x.branch}|${x.orgType}|${x.orgName}|${x.phone}`,
  );
  const nearbyKeys = new Set(managing.adjacent.map(branchKey).filter((k) => !ownKeys.has(k)));
  const own = agencies.filter((x) => ownKeys.has(branchKey(x.branch)));
  const neighbors = agencies.filter((x) => nearbyKeys.has(branchKey(x.branch)));
  // 관할 지사에 없으면 앞뒤로 맞닿은 지사에서 찾는다.
  const ownOrNearby = (wanted) => (own.some(wanted) ? own : neighbors).filter(wanted);

  const isTow = (x) => towName.test(x.orgName ?? "");
  const tow = dedupe(ownOrNearby(isTow), (x) => `${x.orgName}|${x.phone}`).slice(0, limits.tow);

  const isPatrol = (x) => x.orgType === rules.patrolType;
  const isMedical = (x) => rules.medicalTypes.includes(x.orgType);
  const found = [...ownOrNearby(isPatrol), ...ownOrNearby(isMedical), ...own.filter((x) => !isPatrol(x) && !isMedical(x))].filter((x) => !isTow(x));
  // 한 유형이 목록을 다 차지하지 않게 유형별로 제한한다.
  const rescue = rescueTypes
    .flatMap((type) => found.filter((x) => x.orgType === type).slice(0, limits.rescuePerType))
    .slice(0, limits.rescue);
  const bypass = sameBranch("bypass").slice(0, limits.bypass);

  return { openings, vms, vmsMissing, ramps, allRamps, entry, branch, tow, rescue, bypass, branches, branchYear: managing.year, branchNotes };
}
