// 한국도로공사 고속도로 공공데이터 포털 OpenAPI 호출기.
// 키는 호출하는 쪽이 넘겨 주며, 이 파일은 키를 로그나 오류 메시지에 남기지 않는다.

const BASE = "https://data.ex.co.kr/openapi";

/**
 * 한 API의 모든 쪽(page)을 받아 하나의 배열로 돌려준다.
 * 응답의 개수(count)만큼 다 받아야 성공으로 본다.
 */
export async function fetchAll(apiPath, opts) {
  const { key, numOfRows = 500, extraParams = {}, fetchImpl = fetch, maxPages = 200 } = opts;
  if (!key) throw new Error("API 키가 없습니다. .env 의 EX_API_KEY 를 확인하세요.");

  const items = [];
  let total = null;
  let listKey = null;

  for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
    const url = new URL(BASE + apiPath);
    url.searchParams.set("key", key);
    url.searchParams.set("type", "json");
    url.searchParams.set("numOfRows", String(numOfRows));
    url.searchParams.set("pageNo", String(pageNo));
    for (const [k, v] of Object.entries(extraParams)) url.searchParams.set(k, String(v));

    let res;
    try {
      res = await fetchImpl(url, { signal: AbortSignal.timeout(30000) });
    } catch (e) {
      // 오류 객체에 주소(키 포함)가 들어 있을 수 있어 종류만 남긴다.
      throw new Error(`${apiPath}: 요청 실패 (${e.name})`);
    }
    if (!res.ok) throw new Error(`${apiPath}: HTTP ${res.status}`);

    let json;
    try {
      json = await res.json();
    } catch {
      throw new Error(`${apiPath}: 응답이 JSON 이 아닙니다`);
    }
    if (json.code !== "SUCCESS") throw new Error(`${apiPath}: ${json.code ?? "코드 없음"} ${json.message ?? ""}`.trim());

    listKey ??= Object.keys(json).find((k) => Array.isArray(json[k]));
    if (!listKey) throw new Error(`${apiPath}: 응답에서 목록을 찾지 못했습니다`);

    const rows = json[listKey];
    items.push(...rows);
    const count = Number(json.count);
    total = Number.isFinite(count) ? count : null;

    if (rows.length === 0) break;
    if (total !== null ? items.length >= total : rows.length < numOfRows) break;
  }

  return { items, total, listKey };
}
