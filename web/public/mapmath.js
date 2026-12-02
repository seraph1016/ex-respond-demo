// 배경지도 계산(웹 메르카토르). 화면 없이 시험할 수 있게 따로 둔다.
export const TILE = 256;

export function project({ lat, lon }, zoom) {
  const size = TILE * 2 ** zoom;
  const rad = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * size,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * size,
  };
}

// 모든 점이 여백을 두고 들어오는 가장 큰 확대 단계와 가운데 픽셀
export function fitView(points, width, height, { padding = 40, maxZoom = 13, minZoom = 6 } = {}) {
  for (let zoom = maxZoom; ; zoom--) {
    const pixels = points.map((p) => project(p, zoom));
    const xs = pixels.map((p) => p.x);
    const ys = pixels.map((p) => p.y);
    const fits = Math.max(...xs) - Math.min(...xs) <= width - 2 * padding && Math.max(...ys) - Math.min(...ys) <= height - 2 * padding;
    if (fits || zoom <= minZoom) {
      return { zoom, x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    }
  }
}

// 화면을 덮는 지도 조각과 화면 안에서의 위치
export function tilesFor({ zoom, x, y }, width, height) {
  const left = x - width / 2;
  const top = y - height / 2;
  const count = 2 ** zoom;
  const tiles = [];
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height - 1) / TILE); ty++) {
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width - 1) / TILE); tx++) {
      if (tx >= 0 && ty >= 0 && tx < count && ty < count) {
        tiles.push({ x: tx, y: ty, left: Math.round(tx * TILE - left), top: Math.round(ty * TILE - top) });
      }
    }
  }
  return tiles;
}
