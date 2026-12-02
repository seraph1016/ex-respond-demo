// 차로 버튼의 계산. 화면(app.js)과 시험이 함께 쓴다.
// 차단 입력 글자는 처리 컴포넌트(situation.mjs)가 읽는 모양을 지킨다.
const UNKNOWN_MAX = 5;
const PLAIN = /^[\d\s,]*$/;

export const blockChips = (total) => ["갓길", ...Array.from({ length: total || UNKNOWN_MAX }, (_, i) => String(i + 1)), "전면"];

export function readBlocked(text) {
  const rest = String(text ?? "").replace(/갓길|전면|차로/g, "");
  return {
    shoulder: String(text).includes("갓길"),
    full: String(text).includes("전면"),
    lanes: PLAIN.test(rest) ? [...new Set((rest.match(/\d+/g) ?? []).map(Number))].sort((a, b) => a - b) : [],
  };
}

// "1,2" · "갓길" · "갓길, 1,2차로" · "전면"
function write({ shoulder, lanes }) {
  const list = lanes.join(",");
  if (!shoulder) return list;
  return list ? `갓길, ${list}차로` : "갓길";
}

export function toggleBlocked(text, chip) {
  const now = readBlocked(text);
  if (chip === "전면") return now.full ? "" : "전면";
  if (chip === "갓길") return write({ ...now, shoulder: !now.shoulder });
  const n = Number(chip);
  const lanes = now.lanes.includes(n) ? now.lanes.filter((x) => x !== n) : [...now.lanes, n].sort((a, b) => a - b);
  return write({ ...now, lanes });
}

// 직접 쓴 다른 모양의 글자("2개 차로")는 건드리지 않는다.
export function limitBlocked(text, total) {
  const now = readBlocked(text);
  if (!total || !now.lanes.some((n) => n > total)) return text;
  return write({ ...now, lanes: now.lanes.filter((n) => n <= total) });
}

// 원문에 적힌 차로 번호보다 작은 값은 자동으로 고르지 않는다.
export const autoLanes = ({ auto }, maxBlocked) => (auto && auto >= (maxBlocked || 0) ? auto : null);
