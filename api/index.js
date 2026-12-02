// Vercel 함수: 모든 요청(vercel.json 의 rewrites)을 화면 서버의 처리기 하나에 넘긴다.
// 공개 읽기 전용 데모라서 인증키와 실시간 수집은 쓰지 않는다.
import { createHandler } from "../web/server.mjs";

export default createHandler({ demo: true });
