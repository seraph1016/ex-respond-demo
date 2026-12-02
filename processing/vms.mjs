// VMS 문구 초안: 정해진 틀에 거리와 상황을 채운다. 같은 입력이면 같은 문구가 나온다.

const SECOND_LINE = {
  minor: "주의 운전, 감속하세요",
  partial: "차로 감소, 감속하세요",
  full: "정지 대비, 급감속 주의",
  offMainline: "주의 운전, 감속하세요",
};

function situationLabel(blockage, level, type) {
  if (level === "full") return `전면차단 ${type}`;
  if (blockage.lanes.length) return `${blockage.lanes.join("·")}차로 ${type}`;
  if (blockage.laneCount) return `${blockage.laneCount}개차로 ${type}`;
  if (blockage.shoulder) return `갓길 ${type}`;
  return type;
}

// 본선 외 사고는 위치와 차로를 있는 그대로 알린다. 길면 거리를 지우지 않고 둘째 줄로 옮긴다.
function offMainlineMessage({ distance, blockage, type, place, maxLength }) {
  const lane = blockage.lanes.length ? `${blockage.lanes.join("·")}차로` : blockage.shoulder ? "갓길" : null;
  const label = [place, lane, type].filter(Boolean).join(" ");
  const first = `전방 ${distance} ${label}`;
  const fits = first.length <= maxLength;
  return {
    line1: fits ? first : label.slice(0, maxLength),
    line2: fits ? SECOND_LINE.offMainline : `전방 ${distance}, 감속하세요`,
    timing: "즉시",
  };
}

// ramp: 이 VMS 를 지난 뒤 사고 전에 만나는 비상연결로 (우회 안내를 넣을 때만)
export function vmsMessage({ distanceKm, level, blockage, type, ramp, place, maxLength = 24 }) {
  const distance = distanceKm < 1 ? "1km 이내" : `${Math.round(distanceKm)}km`;
  if (place) return offMainlineMessage({ distance, blockage, type, place, maxLength });
  const label = situationLabel(blockage, level, type);
  const first = `전방 ${distance} ${label}`;
  return {
    line1: first.length <= maxLength ? first : label.slice(0, maxLength),
    line2: ramp ? `비상연결로 ${ramp.shiftKm}k 우회` : SECOND_LINE[level],
    timing: "즉시",
  };
}
