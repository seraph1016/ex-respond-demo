// ④ 시나리오 생성(1차): config/rules.json 의 표대로 조치를 묶는다. 순위나 효과 비교는 하지 않는다(2차).
import { vmsMessage } from "./vms.mjs";

const TITLES = {
  vms: "VMS 표출",
  tow: "렉카 업체 연락",
  rescue: "구조기관 연락",
  entry1: "상류 영업소 진입조절 1단계",
  entry2: "상류 영업소 진입조절 2단계",
  ramp: "상류 비상연결로·우회 안내",
  openingAccess: "개구부 개방 (긴급차량 진입)",
  openingTurn: "개구부 개방 (갇힌 차량 회차)",
};

// 운전자가 이 VMS 를 지난 뒤 처음 만나는 연결로: VMS 보다 사고에 가까운 것 중 가장 먼 것
const rampAfter = (vms, resources) =>
  (resources.allRamps ?? resources.ramps)
    .filter((r) => r.distanceKm < vms.distanceKm)
    .sort((a, b) => b.distanceKm - a.distanceKm)[0];

function itemsFor(id, { incident, resources, rules, withRamp }) {
  switch (id) {
    case "vms":
      return resources.vms.map((v) => {
        const ramp = withRamp ? rampAfter(v, resources) : undefined;
        const message = vmsMessage({
          distanceKm: v.distanceKm, level: incident.level, blockage: incident.blockage,
          type: incident.type, ramp, place: incident.place, maxLength: rules.vmsLineMaxLength,
        });
        return { band: v.band, vmsId: v.vmsId, shiftKm: v.shiftKm, distanceKm: v.distanceKm, ...message };
      });
    case "tow":
      return resources.tow ?? [];
    case "rescue":
      return resources.rescue;
    case "entry1":
      return resources.entry.map((s) => ({ ...s, targetLanes: s.step1Lanes }));
    case "entry2":
      return resources.entry.map((s) => ({ ...s, targetLanes: s.step2Lanes }));
    case "ramp": {
      // 가까운 곳과 함께, VMS 문구가 가리키는 연결로도 표에 싣는다.
      const guided = resources.vms.map((v) => rampAfter(v, resources)).filter(Boolean);
      return [...new Set([...resources.ramps, ...guided].map((r) => r.shiftKm))]
        .map((km) => [...resources.ramps, ...guided].find((r) => r.shiftKm === km))
        .sort((a, b) => a.distanceKm - b.distanceKm);
    }
    case "openingAccess":
      return resources.openings;
    case "openingTurn":
      return resources.openings.filter((o) => o.side === "상류");
    default:
      throw new Error(`rules.json 에 알 수 없는 조치: ${id}`);
  }
}

export function buildScenarios({ incident, resources, rules }) {
  const table = rules.scenarios[incident.level];
  if (!table) throw new Error(`rules.json 에 '${incident.level}' 시나리오가 없습니다`);
  return table.map(({ name, actions }) => ({
    name,
    actions: actions.map((id) => {
      const items = itemsFor(id, { incident, resources, rules, withRamp: actions.includes("ramp") });
      return { id, title: TITLES[id], items, note: items.length ? null : "탐색 범위에 해당 시설이 없습니다" };
    }),
  }));
}
