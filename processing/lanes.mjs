// 이정의 편도 차로 수 후보를 찾는다. 자료(data/lanes.json)에는 이정이 없어 콘존 길이를 쌓아 맞춘다.

// route.lanesFromEnd: 노선 일부만 다루고 끝 이정이 맞는 노선(중부선)은 끝에서부터 맞춘다.
// direction: 콘존 방향 코드(E·S). S 의 구성 순번은 종점에서 시작하므로 뒤집어 이정 순으로 만든다.
export function lanesAt(data, { route, direction, km, marginKm }) {
  const none = { date: null, candidates: [], auto: null };
  const sections = (data?.items ?? [])
    .filter((r) => r.routeCode === route.routeCode && r.direction === direction)
    .sort((a, b) => (direction === "S" ? b.order - a.order : a.order - b.order));
  const total = sections.reduce((sum, r) => sum + r.lengthKm, 0);
  let start = route.lanesFromEnd ? route.kmRange[1] - total : 0;
  const found = new Set();
  for (const r of sections) {
    // 구간 이정은 어림이므로, 경계에서 marginKm 안이면 그 구간도 후보에 넣는다.
    if (km >= start - marginKm && km <= start + r.lengthKm + marginKm) found.add(r.lanes);
    start += r.lengthKm;
  }
  if (!found.size) return none;
  const candidates = [...found].sort((a, b) => a - b);
  return { date: data.dataDate ?? null, candidates, auto: candidates.length === 1 ? candidates[0] : null };
}
