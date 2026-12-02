// 시나리오 카드를 마크다운 문서로 만든다.

const cell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim() || "-";
const table = (head, rows) =>
  [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");

const openingTable = (items) =>
  table(["이정", "위치", "사고까지", "개방방법", "지사"], items.map((o) => [`${o.shiftKm}k`, o.side, `${o.distanceKm}km`, o.openMethod, o.branch]));
const entryTable = (items) =>
  table(["영업소", "추정 이정", "사고까지", "진입 차로"], items.map((s) => [s.stationName, `${s.estimatedKm}k`, `${s.distanceKm}km`, `정상 ${s.normalLanes} → ${s.targetLanes}`]));

const TABLES = {
  vms: (items) =>
    table(["이정", "VMS", "사고까지", "1행", "2행", "표출"], items.map((v) => [`${v.shiftKm}k`, v.vmsId, `${v.distanceKm}km`, v.line1, v.line2, v.timing])),
  tow: (items) => table(["업체", "지사", "연락처", "주소", "거리"], items.map((r) => [r.orgName, r.branch, r.phone, r.address, "거리 미확인"])),
  rescue: (items) => table(["유형", "기관", "지사", "연락처", "거리"], items.map((r) => [r.orgType, r.orgName, r.branch, r.phone, "거리 미확인"])),
  entry1: entryTable,
  entry2: entryTable,
  ramp: (items) =>
    table(["이정", "연결 도로", "전방 / 후방 IC"], items.map((r) => [`${r.shiftKm}k`, r.bypassRoad, `${r.frontIc || "-"} / ${r.backIc || "-"}`])),
  openingAccess: openingTable,
  openingTurn: openingTable,
};

// '확인할 점' 목록. 문서와 화면이 함께 쓴다.
export function checksFor({ notes = [], resources, rules }) {
  const missing = (resources.vmsMissing ?? []).map((name) => `'${name}' 구간(상류 ${rules.searchKm.vms}km 안)에 해당하는 VMS가 없습니다.`);
  return [...notes, ...(resources.branchNotes ?? []), ...missing];
}

export function renderCard({ incident, resources, scenarios, rules, notes = [], collectedAt }) {
  const { routeName, directionName, direction, km, endKm, type, level, totalLanes, text, occurred, place } = incident;
  const out = [
    `# 대응 시나리오 카드: ${routeName} ${directionName} ${km}k`,
    "",
    "> 의사결정 **지원** 자료입니다. 이 시스템은 어떤 조치도 자동으로 실행하지 않으며 최종 결정은 운영자가 합니다.",
    "",
    "## 사고 상황",
    "",
    table(
      ["항목", "내용"],
      [
        ["노선·방향", `${routeName} ${directionName} (${direction === "end" ? "종점" : "기점"} 방향)`],
        ["이정", endKm === null || endKm === undefined ? `${km}k` : `${km}k (구간 ${km}k~${endKm}k)`],
        ["유형", type],
        ...(place ? [["발생 위치", place]] : []),
        ["차단 정도", rules.levelNames[level]],
        ...(place ? [] : [["전체 차로 수", totalLanes ?? "미확인"]]),
        ...(occurred ? [["발생(이력의 첫 시각)", occurred]] : []),
        ...(text ? [["원문", text]] : []),
      ],
    ),
    "",
  ];
  const checks = checksFor({ notes, resources, rules });
  if (checks.length) out.push("## 확인할 점", "", ...checks.map((n) => `- ${n}`), "");

  out.push("## 시나리오", "");
  const seen = new Map(); // 같은 조치가 앞 안에 있으면 줄여 쓴다
  scenarios.forEach((s, i) => {
    out.push(`### ${s.name}`, "");
    for (const a of s.actions) {
      const key = JSON.stringify([a.id, a.items]);
      if (seen.has(key)) {
        out.push(`- **${a.title}:** ${seen.get(key)}안과 같음`, "");
        continue;
      }
      seen.set(key, i + 1);
      out.push(`**${a.title}**`, "", a.note ? `- ${a.note}` : TABLES[a.id](a.items), "");
    }
  });

  const d = resources.detour;
  if (d) {
    out.push("## 인근 IC 우회 경로 (고속도로 제외)", "", `- ${d.from} → ${d.to}`);
    out.push(d.road ? `- 일반도로 ${d.road.km}km: ${d.road.roads.map(cell).join(", ")}` : "- 계산된 도로 경로가 없습니다.", "");
  }
  const paths = (list) => list.map((p) => `- ${cell(p)}`);
  if (resources.bypassSelected) {
    out.push("## 사고 지점을 우회할 수 있는 경로 (IC 위치로 판단)", "");
    out.push(...(resources.bypass.length ? paths(resources.bypass.map((b) => b.path)) : ["우회할 수 있는 경로가 자료에 없습니다."]), "");
    if (resources.bypassUnknown?.length) {
      out.push("IC 위치를 확인하지 못해 판단하지 못한 관할 우회도로:", "", ...paths(resources.bypassUnknown), "");
    }
  } else if (resources.bypass?.length) {
    out.push(`## 참고: ${resources.branch} 관할 우회도로 (위치 미확인)`, "", ...paths(resources.bypass.map((b) => b.path)), "");
  }
  const k = rules.searchKm;
  out.push(
    "## 근거",
    "",
    `- 탐색 범위: 개구부 상·하류 ${k.openings}km, 비상연결로 상류 ${k.ramps}km, VMS 상류 ${k.vms}km(${rules.vmsBands.map((b) => b.name).join("·")}에서 하나씩), 진입조절 상류 ${k.entry}km`,
    ...(resources.branches?.length ? [`- 관할 지사: ${resources.branch} (${resources.branchYear}년 노선관리 현황 기준)`] : []),
    `- 시설 데이터 수집 시각: ${collectedAt ?? "미확인"} (한국도로공사 고속도로 공공데이터 포털)`,
    "",
  );
  return out.join("\n");
}
