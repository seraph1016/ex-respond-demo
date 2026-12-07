// 시나리오에 대한 의견. 누구나 보낼 수 있고, 읽기는 저장소(Supabase) 주인만 한다(docs/feedback.sql).
// 여기에는 비밀값이 없다. publishableKey 는 공개용 키이고, 표는 넣기만 허용한다.

export const VERDICTS = ["합리적", "수정 필요", "부적절"];
export const CHOICES = ["1안", "2안", "3안", "없음"];
// 항목별 최대 길이
const LIMITS = { route: 20, direction: 20, km: 10, level: 40, verdict: 10, chosen: 10, comment: 1000, author: 40 };

// 올바르면 저장할 항목, 아니면 null
export function readEntry(body) {
  const entry = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    const value = body?.[key] ?? "";
    if (typeof value !== "string" || value.length > max) return null;
    entry[key] = value.trim();
  }
  if (!entry.route || !entry.km || !VERDICTS.includes(entry.verdict) || !CHOICES.includes(entry.chosen)) return null;
  return entry;
}

export function supabaseStore({ url, publishableKey } = {}, fetchImpl = fetch) {
  if (!url || !publishableKey) return null;
  return {
    async submit(entry) {
      const res = await fetchImpl(`${url}/rest/v1/feedback`, {
        method: "POST",
        headers: { apikey: publishableKey, "content-type": "application/json", prefer: "return=minimal" },
        body: JSON.stringify(entry),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new Error(`의견 저장소 HTTP ${res.status}`);
    },
  };
}
