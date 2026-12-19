# T2 모바일 운행 (M-01 ~ M-04)

담당 모델: Antigravity Gemini 4 Neon, high. 이유: 서버 API, 검증 규칙, 모바일 화면을 함께 만드는 가장 큰 필수 기능 묶음 (AGENTS.md Role split 기본 구현자). 리뷰는 Claude.

선행 작업: T1(`POST /api/ocr/odometer`)이 리뷰·커밋되고 `server/index.js`에 연결된 뒤 시작한다.

## 목표

직원이 휴대폰(`/m`)에서 출발과 도착을 각각 약 3번 터치로 끝내게 한다: 열기 → (차량·프로젝트 자동 선택) → 계기판 촬영 → 확인 → "출발" / 운행 중 카드 → 목적지 → 촬영 → 확인 → "도착". 예약(M-05)은 T3, 관리자 화면·엑셀은 T4가 한다.

시작 전에 `AGENTS.md`(특히 "UX goal", "Automation everywhere", "Domain rules", "Design tokens"), `차량관리솔루션 개발양식/차량관리_AI_해커톤_과제안내_학생용.md` 2~4절, `gemini-code-1797642830976.md`의 M-01~M-04, `docs/tasks/T1-odometer-ai.md`(OCR 응답 형식), `server/db.js`(스키마), `web/src/api.js`, `web/src/styles.css`를 읽는다.

## 수정 가능한 파일 (이 목록 밖은 건드리지 않음)

- 서버 (새 파일): `server/routes/lookup.js`, `server/routes/vehicles.js`, `server/routes/trips.js`, `server/checks.js`
- 웹 (새 파일): `web/src/pages/mobile/` 아래 전부 (화면 파일과 `mobile.css`)
- 테스트 (새 파일): `test/trips.test.js`
- 공유 파일 예외 (정확히 이 줄만 추가, 다른 변경 금지. 코디네이터가 diff로 확인):
  - `server/index.js`: `/api` 404 핸들러 바로 위에 import 3줄과 `app.use('/api', lookupRouter)`, `app.use('/api/vehicles', vehiclesRouter)`, `app.use('/api/trips', tripsRouter)`
  - `web/src/App.jsx`: `MobileRoutes` 자리 컴포넌트를 `web/src/pages/mobile/MobileRoutes.jsx` import로 바꾸는 것만
- `docs/tasks/T2-progress.md` (끊길 때만)

`server/db.js`, `web/src/api.js`, `web/src/styles.css`, `package.json`은 수정하지 않는다. 공통 스타일이 더 필요하면 `mobile.css`에 두고 보고에 적는다. 스키마 변경이 필요하면 구현하지 말고 보고에 적는다.

## 서버 API

모든 오류는 `{ error: "<한국어 메시지>" }`와 4xx. 빈 값·형식 오류 400, 없는 id 404, 상태 충돌 409.

### 조회 (`server/routes/lookup.js`)
- `GET /api/users` → `[{ id, name, department, role }]`
- `GET /api/projects` → `[{ id, code, name }]`
- 조직도 API·프로젝트 API는 아직 없으므로 DB 시드에서 읽는다. 나중에 이 파일만 바꾸면 되도록 둔다.

### 차량 (`server/routes/vehicles.js`, M-01)
- `GET /api/vehicles?user_id=` → 법인차량 전부 + 그 사용자의 개인차량. 각 항목에 `last_odo_km`(그 차량의 가장 최근 도착 `arrive_final_km`, 없으면 `null`)를 붙인다.
- `POST /api/vehicles` `{ plate, model, owner_user_id }` → 개인차량 등록 (`kind: personal`). 차량번호 공백 제거 후 빈 값 400, 이미 있는 번호 409.
- 법인차량 등록·수정·삭제(W-04)는 T4가 별도 파일로 한다. 여기서 만들지 않는다.

### 운행 (`server/routes/trips.js`)
- `GET /api/trips/context?user_id=` → 모바일 첫 화면 자동 채움용 한 번의 호출:
  - `active_trip`: 그 사용자의 도착 안 한 운행 (없으면 `null`)
  - `reservation_now`: 지금 시각을 포함하는 그 사용자의 `active` 예약 (차량·프로젝트·목적지 포함, 없으면 `null`). 읽기만 한다
  - `defaults`: `vehicle_id`(오늘 예약 차량 → 마지막 사용 차량), `project_id`(마지막 사용 프로젝트), `depart_place`(마지막 운행 목적지 → `"사무실"`)
  - `fuel_rate_per_km`: `settings`의 값 (숫자)
- `GET /api/trips?user_id=&limit=10` → 최근 운행 목록 (차량번호, 프로젝트명, 거리, 상태 포함)
- `GET /api/trips/:id` → 운행 한 건 + `fuel_logs` + `flags`
- `POST /api/trips` (출발) 본문: `user_id, vehicle_id, project_id, depart_place, depart_at, depart_final_km`와 OCR 응답 그대로의 `depart_photo: { photo_path, photo_hash, photo_taken_at, uploaded_at, ai_km, ai_confidence, odo_status }`
  - 필수: 사용자, 차량, 프로젝트, 사진, `depart_final_km`(양의 정수). 0이나 빈 값 저장 금지
  - `depart_at` 미입력 시 `photo_taken_at || uploaded_at`
  - 사용자가 이미 운행 중이면 409 "진행 중인 운행이 있습니다", 차량이 다른 사람 운행 중이면 409 "이 차량은 운행 중입니다"
  - 201 → 운행 + `flags`
- `PUT /api/trips/:id/arrive` 본문: `destination, arrive_at, arrive_final_km, arrive_photo{…같은 형식}`, 개인차량이면 추가로 `waypoint, work_doc_no, trip_type(외근|출장), company, toll, parking`
  - 필수: 목적지, 사진, `arrive_final_km`
  - `distance_km = arrive_final_km − depart_final_km`를 서버가 계산. 음수면 400 "도착 주행거리가 출발보다 작습니다" (저장 안 함)
  - 출발 사진과 해시가 같으면 400 "출발 사진과 같은 사진입니다"
  - `arrive_at`이 `depart_at`보다 이르면 400 "도착 시각이 출발보다 이릅니다"
  - 이미 도착한 운행이면 409
- `POST /api/trips/:id/fuel` (`multipart/form-data`): `liters`(양수), `amount`(양의 정수), `card`(`법인`|`개인`), `receipt`(이미지, 선택). 영수증은 `uploads/`에 해시 이름으로 저장하고 `receipt_path`에 기록. 빈 값 400
- 사진 필드 검증 (신뢰 경계): `photo_path`는 `/uploads/<16자 16진>.<확장자>` 형식이고 실제 파일이 있어야 한다. `photo_hash`는 64자 16진. 아니면 400. 클라이언트가 보낸 `ai_km`·`ai_confidence`·`odo_status`는 그대로 "최초 AI 값"으로 저장하고, 사용자가 확인·수정한 값은 `*_final_km`에 따로 저장한다. `odo_status`는 `미확인`|`확인 필요`만 받는다 (`확인`은 관리자만)

### 검사 (`server/checks.js`)
`tripFlags(trip)` → `[{ code, message }]`. 저장하지 않고 조회할 때마다 계산한다 (T4 관리자 화면도 이 함수를 쓴다).
- `low_confidence`: 출발/도착 중 `확인 필요`이거나 `ai_confidence < 0.7`
- `ai_changed`: `ai_km`와 `final_km`가 다름 (두 값을 메시지에 표시)
- `odo_gap`: 법인차량의 출발 `final_km`가 직전 운행 도착 `final_km`와 다름 → "기록 누락 가능 (직전 도착 X km / 이번 출발 Y km)"
- `big_jump`: `distance_km`가 300km 또는 그 차량 최근 10건 평균의 3배 중 큰 값을 넘음
- `duplicate_photo`: 출발·도착 사진 해시가 다른 운행에서도 쓰임
- `zero_distance`: `distance_km`가 0

## 모바일 화면 (`web/src/pages/mobile/`, 경로 `/m/*`)

- 사용자: 로그인 없음. 처음 열면 사용자 선택 한 번 (`/api/users`), `localStorage`에 기억, 화면 위에서 한 번 터치로 변경. 이름과 부서 표시.
- `/m` 홈: `GET /api/trips/context` 한 번으로 그린다.
  - 운행 중이면 그 운행 카드와 큰 "운행 종료" 버튼
  - 아니면 지금 예약이 있으면 "운행 시작" 카드(차량·프로젝트·목적지 채워짐), 없으면 "새 운행"
  - 최근 운행 5건 (거리, 상태 배지)
- `/m/start` 출발: 차량·프로젝트·출발지를 기본값으로 채워 보여 주고 한 번 터치로 변경 (차량 목록에서 개인차량 등록으로 이동 가능). 계기판 사진 버튼 하나:
  - `<input type="file" accept="image/*" capture="environment">`와 "앨범에서 선택"(capture 없는 input) 둘 다 제공
  - 사진을 고르는 즉시 캔버스로 긴 변 1600px JPEG(품질 0.85) 축소본을 만들고, `FormData`에 원본을 `photo`, 축소본을 `ai_image`로 담아 `upload('/api/ocr/odometer', …)` 호출. 원본은 보관·EXIF용, 축소본은 AI 속도용이다. 축소에 실패하면 원본만 보낸다. 기다리는 동안 다른 입력칸은 그대로 보이고, 사진 미리보기 위에 "읽는 중"만 표시
  - 결과: 큰 숫자 입력칸에 AI 값을 채움 (수정 가능). `확인 필요`·낮은 신뢰도·`last_odo_km`와 다름이면 그 칸만 경고색과 이유 한 줄. 인식 실패면 빈 칸 + "직접 입력하거나 다시 찍어 주세요" + 재촬영 버튼
  - 출발 일시: 사진 시각으로 채우고 수정 가능 (`datetime-local`)
  - "출발" 버튼: 필수 값이 없으면 비활성 + 빠진 항목 표시. 서버 오류 메시지는 화면에 그대로
- `/m/arrive/:id` 도착: 목적지 입력 (예약 목적지가 있으면 채움), 같은 방식의 사진·숫자 확인, 거리 = 도착 − 출발을 실시간 표시. 도착 값이 출발보다 작으면 빨간 경고와 함께 "도착" 비활성.
  - "주유했어요" 펼침: 주유량(L), 금액, 카드(법인/개인 두 버튼), 영수증 사진(선택). 도착 저장 후 `/fuel`로 전송
  - 개인차량이면 "정산 정보" 칸: 경유지(선택), 업무 문서번호, 외근/출장, 업체명, 통행료, 주차료. 유류비 = 거리 × 단가를 계산해 보여 줌 (입력 아님). 사진 촬영 시각을 표시하고 EXIF가 없으면 "촬영 시각: 미확인 (업로드 시각 HH:MM)"
  - 저장 후 결과 화면: 거리, 경고(`flags`)가 있으면 이유와 함께, "홈으로"
- `/m/vehicles/new` 개인차량 등록 (M-01): 차량번호, 차종. 저장 후 출발 화면으로 돌아가 그 차량 선택.
- 디자인: `enscape_design_guide.md`(제공 자료, 커밋 안 됨)의 색·글자 크기·간격 값을 따른다. AGENTS.md 토큰과 다르면 가이드가 이긴다. `styles.css` 토큰과 `.m .btn`(52px)을 쓴다. 한 손 조작, 주요 버튼은 화면 아래. 그라데이션·불투명 흰 카드·알약형 버튼·밑줄 탭·이모지·다크 모드 금지. 실제 휴대폰 폭(360~430px)에서 가로 스크롤 없음.

## 테스트 (`test/trips.test.js`)

`DB_PATH=:memory:`, 테스트용 express 앱에 라우터를 붙인다 (`test/health.test.js` 방식). 사진은 테스트가 `uploads/`에 만든 작은 파일로 흉내 내고 끝나면 지운다. Gemini는 부르지 않는다.
- 출발 → 도착 → `distance_km` 계산 (예: 25086 → 25214 = 128)
- 필수 값 누락 400, `depart_final_km` 0 거부, 도착 < 출발 400, 같은 사진 400, 도착 시각 역전 400, 중복 도착 409, 이미 운행 중 409
- 잘못된 `photo_path`(`../` 포함, 없는 파일) 400, `odo_status: "확인"` 거부
- `context`: 마지막 운행 후 기본 차량·프로젝트·출발지가 채워짐
- 개인차량 등록, 중복 번호 409
- `tripFlags`: `ai_changed`, `odo_gap`, `low_confidence` 각 1건
- 주유 기록 저장과 빈 값 400
- `npm test` 전체 통과

## 제약

- 커밋하지 않는다. 끝나면 코디네이터가 리뷰하고 커밋한다.
- `.env`를 만들거나 출력하지 않는다. API 키를 출력하지 않는다.
- `개발용/`, `차량관리솔루션 개발양식/`, 명세 파일, `.gitignore` 수정 금지.
- 새 의존성, TypeScript, ORM, CSS 프레임워크, 상태관리 라이브러리 금지.
- 예약 생성·겹침 검사(T3), 관리자 확인·수정·엑셀(T4), 영수증 AI(O-01)는 만들지 않는다.
- 띄운 서버 프로세스는 확인 후 반드시 종료한다.

## 완료 증거 (작업 끝에 결과를 그대로 보고)

1. `npm test` 통과 출력 (전체)
2. `npm run dev` 상태에서 curl로 출발(POST) → 도착(PUT) 한 번의 요청·응답 본문 (거리와 `flags` 포함), 그리고 도착 < 출발 요청의 400 응답
3. 휴대폰 폭(390×844)으로 `/m`, `/m/start`, `/m/arrive/:id` 화면 확인 결과. 브라우저 도구가 있으면 스크린샷 경로, 없으면 확인 못 했다고 적는다
4. 출발·도착 각각 실제 터치 수 (변경 없이 진행할 때)
5. 만든·수정한 파일 목록과 각 한 줄 설명, 공유 파일에 추가한 줄의 diff. 진행 중 끊기면 `docs/tasks/T2-progress.md`에 완료·남은 일·다음 단계를 적는다
