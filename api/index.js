// Vercel 함수: 모든 요청(vercel.json 의 rewrites)을 화면 서버의 처리기 하나에 넘긴다.
// 공개 읽기 전용 데모다. 환경변수 EX_API_KEY 가 있으면 사고 알림만 실시간으로 받는다(키는 화면에 보내지 않는다).
import { createHandler } from "../web/server.mjs";
import { fetchEvents } from "../input/events.mjs";

const key = process.env.EX_API_KEY;

export default createHandler({ demo: true, live: key ? () => fetchEvents({ key }) : null });
