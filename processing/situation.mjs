// ① 상황 정형화: 지점명·문구를 노선/방향/이정/차단 정도로 바꾼다.

const KM = /\(\s*(\d+(?:\.\d+)?)\s*K\s*\)/g;

// 지점 하나면 그 이정, 구간이면 시점(startKm)과 끝(endKm).
export function parseKm(text) {
  const found = [...String(text ?? "").matchAll(KM)].map((m) => Number(m[1]));
  return { startKm: found[0] ?? null, endKm: found[1] ?? null };
}

// "2차로"는 2번 차로 하나, "2개 차로"는 차로 두 개를 뜻한다.
export function parseBlockage(text) {
  const t = String(text ?? "");
  const lanes = new Set();
  for (const m of t.matchAll(/(\d+(?:\s*[,·~\-]\s*\d+)*)\s*차로/g)) {
    for (const part of m[1].split(/[,·]/)) {
      const [from, to = from] = part.split(/[~\-]/).map((s) => Number(s.trim()));
      for (let n = from; n <= to && n <= 10; n++) lanes.add(n);
    }
  }
  const counted = t.match(/(\d+)\s*개\s*차로/);
  const list = [...lanes].sort((a, b) => a - b);
  return {
    shoulder: /갓길/.test(t),
    full: /전면|전\s*차로/.test(t),
    lanes: list,
    laneCount: list.length || (counted ? Number(counted[1]) : null),
  };
}

// 본선이 아닌 위치(진출입로, 광장 등)를 원문에 적힌 대로 뽑는다. 본선이면 null.
export function parsePlace(text) {
  const t = String(text ?? "");
  const words = [];
  if (/요금소\s*광장/.test(t)) words.push("요금소 광장");
  else if (t.includes("광장")) words.push("광장");
  words.push(...["진출로", "진입로", "램프"].filter((w) => t.includes(w)));
  return words.join(" ") || null;
}

// 알 수 없으면 추측하지 않고 null.
export function blockLevel(blockage, totalLanes) {
  if (blockage.full) return "full";
  if (blockage.laneCount) {
    if (totalLanes && blockage.laneCount >= totalLanes) return "full";
    return blockage.laneCount >= 2 ? "partial" : "minor";
  }
  return blockage.shoulder ? "minor" : null;
}

export function resolveDirection(routeCfg, input) {
  const v = String(input ?? "").trim().replace(/방향$/, "");
  for (const [name, end] of Object.entries(routeCfg.directions)) {
    if (name.replace(/방향$/, "") === v) return end;
  }
  if (v === "종점") return "end";
  if (v === "기점") return "start";
  throw new Error(`알 수 없는 방향: ${input}. 사용 가능: ${Object.keys(routeCfg.directions).join(", ")}, 기점, 종점`);
}

// 과거 이력은 한 사고가 여러 행(발생·진행·종료)으로 온다. 날짜·방향·지점이 같으면 하나로 묶는다.
export function groupIncidents(rows, { routeCode, types }) {
  const groups = new Map();
  for (const r of rows) {
    if (r.routeCode !== routeCode || !types.includes(r.type)) continue;
    const key = `${r.date}|${r.direction}|${r.pointName}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.values()]
    .map((list) => {
      list.sort((a, b) => String(a.time).localeCompare(String(b.time)));
      const [first] = list;
      const text = [...new Set(list.map((r) => r.text).filter(Boolean))].join(" / ");
      return {
        routeCode, direction: first.direction, pointName: first.pointName, type: first.type,
        date: first.date, time: first.time, ...parseKm(first.pointName), text, blockage: parseBlockage(text),
      };
    })
    .sort((a, b) => String(a.time).localeCompare(String(b.time)));
}
