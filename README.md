# EX-RESPOND 공개 데모 (읽기 전용)

고속도로 사고 대응 시나리오 추천 시스템의 **공개 시연판**입니다. 받아 둔 과거 자료로 시나리오 카드, 지도, VMS 문구 시연을 보여 줍니다.

- 인증키와 실시간 수집이 없습니다. 새로고침과 "오늘 사고"는 꺼져 있습니다.
- 구조기관·렉카 업체의 전화번호와 주소는 **포털 공개 자료 그대로**입니다(숨기려면 만들 때 `--hide-contacts`).
- 의사결정 지원용 시연이며 실제 대응에는 쓰지 않습니다.
- 자료 출처: 한국도로공사 고속도로 공공데이터 포털, 공공데이터포털(노선관리 현황), OpenStreetMap(지도 배경).

## 구성
- `api/index.js` Vercel 함수 하나. 모든 주소가 이 함수로 들어옵니다(`vercel.json` 의 rewrites).
- `web/` 화면과 서버 처리기, `processing/` 시나리오 계산, `config/` 규칙, `data/` 받아 둔 자료.

이 폴더는 원본 프로젝트의 `scripts/build-demo.mjs` 가 만든 결과물입니다. 직접 고치지 말고 원본에서 고친 뒤 다시 만드세요.

## Vercel에 올리기
1. 이 폴더를 GitHub 저장소로 올립니다(저장소는 비공개로 둘 수 있습니다).
2. Vercel에서 그 저장소를 가져옵니다. Framework Preset 은 **Other**, 빌드 명령은 비워 둡니다(출력 폴더는 `vercel.json` 이 정합니다).
3. 의견 칸을 쓰려면 Vercel 환경변수 `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` 를 넣고 다시 배포합니다. 없으면 의견 칸이 숨겨집니다. 키는 저장소에 넣지 않습니다.

`vercel.json` 의 `outputDirectory: "public"` 은 저장소의 `data/`, `config/`, `web/` 같은 폴더가 정적 파일로 내려받아지는 것을 막습니다. 지우지 마세요.
