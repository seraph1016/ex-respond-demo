// 입력 컴포넌트: 실시간 돌발상황을 한 번 받아 data/events.json 을 갱신하고, 오늘 것은 data/today.json 에 쌓는다.
// 주기 수집(watch.mjs)과 화면 서버의 새로고침이 함께 쓴다.

import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { SOURCES } from "./sources.mjs";
import { fetchAll } from "./client.mjs";

const source = SOURCES.find((s) => s.name === "events");

// 포털의 발생 일자와 같은 모양(2026.11.30), 한국 시각 기준
export const kstDate = (now) => new Date(new Date(now).getTime() + 9 * 3600_000).toISOString().slice(0, 10).replaceAll("-", ".");

const rowKey = (r) => [r.route, r.direction, r.pointName, r.occurredDate, r.occurredHour].join("|");

// 실시간 자료에서 사라진 사고도 그날은 남긴다. current 는 이번 자료에도 있었는지다.
export function mergeToday(previous, items, date) {
  const kept = new Map((previous?.date === date ? previous.items : []).map((r) => [rowKey(r), { ...r, current: false }]));
  for (const r of items) {
    if (r.occurredDate === date) kept.set(rowKey(r), { ...r, current: true });
  }
  return [...kept.values()];
}

const readPrevious = (file) =>
  readFile(file, "utf8").then(JSON.parse, (e) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });

// 두 프로그램이 함께 써도 임시 파일이 겹치지 않게 한다.
async function save(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value), "utf8");
  await rename(tmp, file);
}

// 파일에 쓰지 않고 실시간 돌발만 받는다(공개 데모의 알림).
export async function fetchEvents({ key, fetchImpl }) {
  const { items } = await fetchAll(source.apiPath, { key, fetchImpl });
  return items.map(source.normalize).map(({ raw, ...r }) => r);
}

export async function collectEvents({ dataDir, key, fetchImpl, now = new Date() }) {
  const { items } = await fetchAll(source.apiPath, { key, fetchImpl });
  const normalized = items.map(source.normalize);
  const collectedAt = new Date(now).toISOString();
  await mkdir(dataDir, { recursive: true });
  await save(path.join(dataDir, "events.json"), {
    source: source.name, apiPath: `/openapi${source.apiPath}`, collectedAt, count: normalized.length, items: normalized,
  });

  const date = kstDate(now);
  const file = path.join(dataDir, "today.json");
  const today = mergeToday(await readPrevious(file), normalized.map(({ raw, ...r }) => r), date);
  await save(file, { source: "today", date, collectedAt, count: today.length, items: today });
  return { count: normalized.length };
}
