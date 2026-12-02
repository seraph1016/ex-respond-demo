// 우회도로 지도. 배경 그림만 OpenStreetMap 에서 받고, 점과 선은 여기서 그린다. 외부 스크립트는 쓰지 않는다.
// OpenStreetMap 공개 지도 서버는 가벼운 사용만 허용한다. 여러 사람이 쓰게 되면 지도 제공처를 바꿔야 한다.
import { project, fitView, tilesFor, TILE } from "/mapmath.js";

const TILE_URL = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
const SVG = "http://www.w3.org/2000/svg";
const MIN_ZOOM = 6;
const MAX_ZOOM = 16;

function node(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

function shape(tag, attributes, text) {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

// 고른 경로의 선이 어떤 선인지 알려 준다.
function describe(route) {
  if (route.rejected) return "자동 계산한 길이 문구의 도로를 하나도 지나지 않아 선을 그리지 않았습니다. 경로 문구를 따르세요.";
  if (!route.road) {
    return route.points.length < 2
      ? "이 경로는 IC 위치를 한 곳만 찾아 선을 그릴 수 없습니다. 경로 문구를 확인하세요."
      : "이 경로의 도로 선이 아직 없어 IC 사이를 직선으로 보여 줍니다. input/roads.mjs 를 실행하면 도로를 따라 그립니다.";
  }
  const { km, listed, passed } = route.road;
  const length = `도로를 따라 ${km}km${route.distance ? ` (자료의 우회거리 ${route.distance}km)` : ""}`;
  if (!listed.length) return `${length}. 문구에 도로 번호가 없어 일치 여부를 확인할 수 없습니다.`;
  const missed = listed.filter((r) => !passed.includes(r));
  return missed.length
    ? `${length}. 주의: 문구의 도로 ${listed.length}개 중 ${passed.length}개만 지납니다(지나지 않음: ${missed.join(", ")}번). 실제 안내 경로는 문구를 따르세요.`
    : `${length}. 문구의 도로(${listed.join(", ")}번)를 모두 지납니다.`;
}

function detourText(detour) {
  if (!detour) return [node("p", { class: "hint" }, "사고 앞뒤의 IC 를 찾지 못해 우회 경로를 만들 수 없습니다.")];
  const title = node("strong", {}, `우회: ${detour.from} → ${detour.to}`);
  if (detour.road) return [title, node("span", {}, `고속도로 제외 ${detour.road.km}km · ${detour.road.roads.slice(0, 8).join(", ")}`)];
  const why = detour.computed ? "고속도로를 빼고는 갈 수 있는 길을 찾지 못했습니다." : "도로 경로가 아직 없습니다. input/detours.mjs 를 실행하세요.";
  return [title, node("span", {}, why)];
}

function listTitle(map, branch) {
  if (map.selected) return map.bypass.length ? `자료의 우회도로 ${map.bypass.length}건` : "이 지점의 우회도로는 자료에 없습니다";
  return map.bypass.length ? `${branch} 관할 우회도로 ${map.bypass.length}건` : "관할 우회도로 자료가 없습니다";
}

export function createMapView(map, branch, unknown = []) {
  const root = node("div", { class: "map-view" });
  if (map.note) root.append(node("p", { class: "hint" }, map.note));
  const base = [...(map.incident ? [map.incident] : []), ...map.vms, ...map.ramps];
  const detourLine = (map.detour?.road?.points ?? []).map(([lat, lon]) => ({ lat, lon }));
  const detourEnds = map.detour?.ends ?? [];
  const all = [...base, ...detourEnds, ...map.bypass.flatMap((b) => b.points)];
  if (!all.length) {
    root.append(node("p", { class: "hint" }, "지도에 표시할 좌표가 없습니다."));
    return root;
  }

  const canvas = node("div", { class: "map", role: "img", "aria-label": "사고 위치, VMS, 비상연결로, 우회도로 IC 지도" });
  const tileLayer = node("div", { class: "map-tiles" });
  const overlay = shape("svg", { class: "map-overlay" });
  const failed = node("p", { class: "map-failed" }, "배경지도를 불러오지 못했습니다. 인터넷 연결을 확인하세요.");
  failed.hidden = true;
  canvas.append(tileLayer, overlay, failed);

  let selected = null; // 고른 우회 경로. null 이면 사고 주변
  let view = null;
  const cache = new Map();

  // 도로 선이 있으면 도로를 따라, 없으면 IC 사이를 직선으로 그린다.
  const lineOf = (route) => {
    if (route.road) return route.road.points.map(([lat, lon]) => ({ lat, lon }));
    return route.rejected ? [] : route.points; // 다른 길로 계산된 경로는 선을 그리지 않는다
  };
  // 문구의 도로를 일부만 지나는 선은 색을 달리한다.
  const partial = (route) => Boolean(route.road && route.road.passed.length < route.road.listed.length);

  function focusPoints() {
    if (selected !== null) return [...(map.incident ? [map.incident] : []), ...lineOf(map.bypass[selected]), ...map.bypass[selected].points];
    // 처음에는 인근 IC 우회 경로가 한눈에 들어오게 한다.
    const near = [...(map.incident ? [map.incident] : []), ...detourEnds, ...detourLine];
    return near.length > 1 ? near : base.length ? base : all;
  }

  function draw() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    view ??= fitView(focusPoints(), width, height);

    const wanted = tilesFor(view, width, height).map((t) => {
      const key = `${view.zoom}/${t.x}/${t.y}`;
      if (!cache.has(key)) {
        const image = node("img", { alt: "", width: TILE, height: TILE, referrerpolicy: "strict-origin-when-cross-origin", draggable: "false" });
        image.addEventListener("error", () => (failed.hidden = false));
        image.addEventListener("load", () => (failed.hidden = true));
        image.src = TILE_URL(view.zoom, t.x, t.y);
        cache.set(key, image);
      }
      const image = cache.get(key);
      image.style.left = `${t.left}px`;
      image.style.top = `${t.top}px`;
      return image;
    });
    tileLayer.replaceChildren(...wanted);

    const at = (point) => {
      const p = project(point, view.zoom);
      return { x: p.x - view.x + width / 2, y: p.y - view.y + height / 2 };
    };
    const label = (point, text, kind) => {
      const p = at(point);
      return shape("text", { x: p.x + 9, y: p.y - 7, class: `map-label ${kind}` }, text);
    };
    const parts = [];
    if (selected === null && detourLine.length > 1) {
      const line = detourLine.map((point) => `${at(point).x},${at(point).y}`).join(" ");
      parts.push(shape("polyline", { points: line, class: "map-route-casing" }), shape("polyline", { points: line, class: "map-detour" }));
    }
    map.bypass.forEach((route, i) => {
      // 자료의 우회도로는 목록에서 고른 것만 그린다.
      if (selected !== i) return;
      const course = lineOf(route);
      if (course.length > 1) {
        const line = course.map((point) => `${at(point).x},${at(point).y}`).join(" ");
        // 고른 경로는 흰 테두리를 두른 굵은 선, 나머지는 가는 점선
        if (selected === i) {
          parts.push(shape("polyline", { points: line, class: "map-route-casing" }), shape("polyline", { points: line, class: partial(route) ? "map-route-selected partial" : "map-route-selected" }));
        } else {
          parts.push(shape("polyline", { points: line, class: route.road ? "map-route" : "map-route straight" }));
        }
      }
      for (const point of route.points) {
        parts.push(shape("circle", { cx: at(point).x, cy: at(point).y, r: 5, class: "map-ic" }));
        if (selected !== null) parts.push(label(point, point.name, "ic"));
      }
    });
    if (selected === null) {
      for (const end of detourEnds) {
        parts.push(shape("circle", { cx: at(end).x, cy: at(end).y, r: 7, class: "map-detour-ic" }), label(end, end.name, "ic"));
      }
    }
    for (const v of map.vms) {
      const p = at(v);
      parts.push(shape("rect", { x: p.x - 5, y: p.y - 5, width: 10, height: 10, class: "map-vms" }));
    }
    for (const r of map.ramps) {
      const p = at(r);
      parts.push(shape("path", { d: `M${p.x} ${p.y - 7} L${p.x + 7} ${p.y + 6} L${p.x - 7} ${p.y + 6} Z`, class: "map-ramp" }));
      if (selected === null) parts.push(label(r, `${r.km}k`, "ramp"));
    }
    if (map.incident) {
      const p = at(map.incident);
      parts.push(shape("circle", { cx: p.x, cy: p.y, r: 9, class: "map-incident" }), label(map.incident, "사고", "incident"));
    }
    overlay.setAttribute("viewBox", `0 0 ${width} ${height}`);
    overlay.replaceChildren(...parts);
  }

  function zoom(step) {
    if (!view) return;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom + step));
    const scale = 2 ** (next - view.zoom);
    view = { zoom: next, x: view.x * scale, y: view.y * scale };
    draw();
  }

  // 끌어서 옮기기
  let drag = null;
  canvas.addEventListener("pointerdown", (event) => {
    drag = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!drag || !view) return;
    view = { ...view, x: view.x - (event.clientX - drag.x), y: view.y - (event.clientY - drag.y) };
    drag = { x: event.clientX, y: event.clientY };
    draw();
  });
  for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => (drag = null));

  const zoomIn = node("button", { type: "button", "aria-label": "확대" }, "+");
  const zoomOut = node("button", { type: "button", "aria-label": "축소" }, "−");
  zoomIn.addEventListener("click", () => zoom(1));
  zoomOut.addEventListener("click", () => zoom(-1));

  const choices = node("div", { class: "map-routes" });
  const choose = (index) => {
    selected = index;
    view = null;
    [...choices.children].forEach((button, i) => button.setAttribute("aria-pressed", String(i === (index === null ? 0 : index + 1))));
    const message = index === null ? "" : describe(map.bypass[index]);
    noLine.textContent = message;
    noLine.hidden = !message;
    draw();
    canvas.scrollIntoView({ block: "nearest" }); // 목록을 누른 뒤 지도가 보이게
  };
  const around = node("button", { type: "button", "aria-pressed": "true" }, "사고 주변 보기");
  around.addEventListener("click", () => choose(null));
  choices.append(around);
  map.bypass.forEach((route, i) => {
    const missing = route.missing.length ? ` (위치 모름: ${route.missing.join(", ")})` : "";
    const button = node("button", { type: "button", "aria-pressed": "false" }, `${String(route.path).trim()}${missing}`);
    if (!route.points.length && !route.road) button.setAttribute("disabled", "");
    button.addEventListener("click", () => choose(i));
    choices.append(button);
  });

  const noLine = node("p", { class: "map-noline", role: "status" });
  noLine.hidden = true;

  root.append(node("div", { class: "detour" }, ...detourText(map.detour)));
  root.append(
    node("div", { class: "map-canvas" }, canvas, node("div", { class: "map-tools" }, zoomIn, zoomOut)),
    noLine,
    node(
      "p",
      { class: "map-credit" },
      node("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noreferrer" }, "© OpenStreetMap contributors"),
    ),
    node("p", { class: "map-legend" }, "● 사고(추정 위치) · ■ VMS · ▲ 비상연결로(추정 위치) · ○ 우회 경로의 IC"),
    node("p", { class: "hint" }, "초록 선은 인근 IC 사이의 일반도로 경로를 자동 계산한 것입니다. 현장 통제와 도로 폭·높이 제한은 반영하지 않습니다."),
  );
  // 휴대폰에서는 목록이 조치를 밀어내지 않게 접어 둔다.
  const list = node(
    "details",
    { class: "map-list" },
    node("summary", {}, listTitle(map, branch)),
    choices,
    ...(unknown.length
      ? [node("p", { class: "hint" }, `IC 위치를 확인하지 못해 판단하지 못한 관할 경로: ${unknown.join(" / ")}`)]
      : []),
  );
  list.open = window.matchMedia("(min-width: 901px)").matches;
  root.append(list);
  new ResizeObserver(() => draw()).observe(canvas);
  return root;
}
