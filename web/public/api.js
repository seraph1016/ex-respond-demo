// 서버와 이야기하는 부분만 모았다. 앱으로 만들 때는 baseUrl 만 바꾸면 된다. (docs/api.md)
export function createApi(baseUrl = "") {
  async function call(path, options) {
    let response;
    try {
      response = await fetch(`${baseUrl}/api/v1${path}`, options);
    } catch {
      throw new Error("서버에 연결할 수 없습니다. 서버가 켜져 있는지 확인하세요.");
    }
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? `오류 ${response.status}`);
    return body;
  }
  return {
    config: () => call("/config"),
    dates: () => call("/dates"),
    incidents: (date, route) => call(`/incidents?date=${encodeURIComponent(date)}&route=${encodeURIComponent(route)}`),
    lanes: (input) => call(`/lanes?${new URLSearchParams(input)}`),
    today: () => call("/today"),
    feedback: (body) =>
      call("/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    refresh: () => call("/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    alerts: (demo = false) => call(`/alerts${demo ? "?demo=1" : ""}`),
    scenarios: (input) =>
      call("/scenarios", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
  };
}
