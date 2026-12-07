// 결과를 주소로 나누기. 주소에는 화면 입력값만 담는다.
const KEYS = ["route", "direction", "km", "blocked", "lanes", "type", "place", "history", "pick"];

export function toQuery(input) {
  const query = new URLSearchParams();
  for (const key of KEYS) if (input[key]) query.set(key, input[key]);
  query.set("auto", "1"); // 열면 바로 만든다
  return `?${query}`;
}

export function fromQuery(search) {
  const query = new URLSearchParams(search);
  if (!query.has("km") && !query.has("history")) return null;
  const input = Object.fromEntries(KEYS.map((k) => [k, query.get(k) ?? undefined]));
  input.route ??= "경부선";
  return { ...input, auto: query.get("auto") === "1" };
}
