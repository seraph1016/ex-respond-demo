// 시나리오 아래의 의견 칸. 보내기만 한다(모아 보기는 저장소 주인이 Supabase 에서).
export function feedbackBox({ el, api, incident, scenarios }) {
  const radios = (name, legend, values) =>
    el("fieldset", {}, el("legend", {}, legend), ...values.map((v) => el("label", {}, el("input", { type: "radio", name, value: v, required: true }), ` ${v}`)));
  const comment = el("textarea", { name: "comment", rows: "4", maxlength: "1000" });
  const status = el("p", { class: "hint", role: "status" });
  const send = el("button", { type: "submit", class: "primary" }, "의견 보내기");
  const form = el(
    "form",
    { class: "feedback", "aria-label": "의견" },
    el("h2", {}, "이 시나리오에 대한 의견"),
    el("p", { class: "hint" }, `${incident.routeName} ${incident.directionName} ${incident.km}k · 개인정보는 적지 마세요.`),
    radios("verdict", "판정", ["합리적", "수정 필요", "부적절"]),
    radios("chosen", "채택한 안", [...scenarios.map((_, i) => `${i + 1}안`), "없음"]),
    el("label", { class: "field" }, "의견", comment),
    el("label", { class: "field" }, "소속 (선택)", el("input", { name: "author", maxlength: "40", autocomplete: "off" })),
    el("div", { class: "buttons" }, send),
    status,
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    send.disabled = true;
    status.textContent = "보내는 중입니다.";
    try {
      await api.feedback({
        ...Object.fromEntries(new FormData(form)),
        route: incident.routeName, direction: incident.directionName, km: String(incident.km), level: incident.levelName,
      });
      comment.value = "";
      status.textContent = "의견을 저장했습니다. 고맙습니다.";
    } catch (e) {
      status.textContent = e.message;
    } finally {
      send.disabled = false;
    }
  });
  return form;
}
