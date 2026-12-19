# T3 법인차량 예약 (M-05, W-03, W-06)

담당 모델: Antigravity Gemini 4 Neon, high. 이유: 심사위원이 직접 시험하는 겹침 예약 차단과 서버 검증이 핵심인 일상 구현 작업 (AGENTS.md Role split 기본 구현자). 리뷰는 Claude.

## 목표

직원이 모바일과 웹에서 법인차량의 예약 가능 여부를 보고 예약을 등록·변경·취소한다. 같은 차량의 시간대가 겹치면 **서버가** 막고, 화면은 이유와 함께 가장 가까운 빈 시간과 그 시간에 비어 있는 다른 차량을 한 번 터치로 고르게 보여 준다. 관리자는 전체 예약을 보고 누구의 예약이든 취소한다. 예약 때 넣은 프로젝트·목적지는 T2 모바일 홈의 "운행 시작" 카드에 그대로 쓰인다 (T2가 `reservations`를 읽기만 함).

시작 전에 `AGENTS.md`("Automation everywhere"의 Reservations, "Domain rules", "Design tokens"), `gemini-code-1797642830976.md`의 M-05·W-03·W-06, `server/db.js`(`reservations` 스키마), `web/src/api.js`, `web/src/styles.css`, `web/src/App.jsx`를 읽는다. T2가 커밋돼 있으면 `web/src/pages/mobile/`의 사용자 선택 방식(`localStorage` 키)도 확인하고 같은 키를 쓴다.

## 수정 가능한 파일 (이 목록 밖은 건드리지 않음)

- `server/routes/reservations.js` (새 파일)
- `web/src/pages/reservations/` 아래 전부 (새 폴더. 모바일·사원·관리자가 같이 쓰는 화면과 `reservations.css`)
- `test/reservations.test.js` (새 파일)
- 공유 파일 예외 (정확히 이 줄만 추가, 다른 변경 금지. 코디네이터가 diff로 확인):
  - `server/index.js`: `/api` 404 핸들러 바로 위에 import 1줄과 `app.use('/api/reservations', reservationsRouter)`
  - `web/src/App.jsx`: import 1줄, `EmployeeRoutes`에 `reservations` 라우트 1줄, `AdminRoutes`에 `reservations` 라우트 1줄
  - `web/src/pages/mobile/MobileRoutes.jsx`(T2 소유): `reservations` 라우트 1줄. T2가 아직 커밋되지 않았으면 손대지 말고 보고에 "모바일 연결 대기"라고 적는다
- `docs/tasks/T3-progress.md` (끊길 때만)

`server/db.js`, `web/src/api.js`, `web/src/styles.css`, `package.json`은 수정하지 않는다. 스키마 변경이 필요하면 구현하지 말고 보고에 적는다.

## 시간 규칙

- `start_at`, `end_at`은 서버가 `new Date(x).toISOString()`으로 정규화한 UTC ISO 문자열(`...Z`)로 저장한다. 그래야 T2의 "지금 예약" 비교와 문자열 비교가 맞는다.
- 요청 시각은 오프셋이나 `Z`가 있어야 한다. 화면은 `datetime-local` 값을 `new Date(value).toISOString()`으로 바꿔 보낸다. 오프셋 없는 문자열이나 잘못된 날짜는 400.
- 화면 표시는 한국 시간(`Asia/Seoul`).

## 서버 API (`server/routes/reservations.js`)

로그인이 없으므로 요청마다 행동하는 사용자를 `actor_id`(본문 또는 쿼리)로 받고, 관리자 여부는 `users.role`로 판단한다. 시연용 가정이며 발표에서 밝힌다. 모든 오류는 `{ error: "<한국어 메시지>" }`.

- `GET /api/reservations?vehicle_id=&user_id=&from=&to=&status=` → 예약 목록 (차량번호·차종, 예약자 이름·부서, 프로젝트명 포함). 기본은 `active`만, 시작 시각 순.
- `GET /api/reservations/availability?start_at=&end_at=` → 법인차량 전부와 각 차량의 `free`(그 시간 겹치는 `active` 예약 없음)와 겹치는 예약 요약.
- `POST /api/reservations` `{ actor_id, vehicle_id, project_id, destination, start_at, end_at }`
  - 필수 값 전부. 빈 값 400. `start_at < end_at` 아니면 400 "종료 시각이 시작보다 빨라요" 같은 명확한 문구. 시작이 지금보다 10분 넘게 과거면 400.
  - 차량은 법인차량만 (개인차량이면 400), 없는 차량·사용자·프로젝트 404.
  - 예약자는 `actor_id`.
  - 겹침: 같은 차량, `status = 'active'`, `new.start < old.end AND new.end > old.start` (끝과 시작이 같으면 겹치지 않음). 겹치면 **409**:
    ```json
    {
      "error": "195호6707 차량은 12/19 10:00~12:00에 이미 예약되어 있습니다 (예약자 김민수).",
      "conflict": { "id": 3, "start_at": "...", "end_at": "...", "user_name": "김민수" },
      "suggestions": {
        "next_free": { "start_at": "...", "end_at": "..." },
        "free_vehicles": [{ "id": 2, "plate": "...", "model": "..." }]
      }
    }
    ```
    - `next_free`: 같은 차량에서 요청과 같은 길이로 비는 가장 이른 시각 (요청 시작 이후, 7일 안. 없으면 `null`)
    - `free_vehicles`: 요청 시간에 비어 있는 다른 법인차량
  - 겹침 검사와 저장은 한 트랜잭션(`BEGIN IMMEDIATE` … `COMMIT`)으로 묶어 동시 요청에서도 둘 다 들어가지 않게 한다.
  - 201 → 생성된 예약.
- `PUT /api/reservations/:id` `{ actor_id, vehicle_id?, project_id?, destination?, start_at?, end_at? }` → 변경. 예약자 본인만 (아니면 403 "본인 예약만 변경할 수 있습니다"). 같은 검증과 겹침 검사 (자기 자신은 제외). 취소된 예약은 409.
- `DELETE /api/reservations/:id?actor_id=` → `status = 'cancelled'`로 바꿈 (행 삭제 아님). 예약자 본인 또는 관리자만, 아니면 403. 이미 취소면 409.

## 화면 (`web/src/pages/reservations/`)

하나의 화면 묶음을 `mode`(`mobile` | `employee` | `admin`)로 세 곳에서 쓴다. 경로: `/m/reservations`, `/employee/reservations`, `/admin/reservations`.

- 행동 사용자: T2와 같은 `localStorage` 키를 쓴다. 값이 없으면 사용자 선택을 한 번 보여 준다 (T2가 없으면 이 폴더 안에 작은 선택기를 둔다). 관리자 모드는 관리자 역할 사용자로 동작한다.
- 날짜 선택(기본 오늘) + 차량별 그날 예약 현황: 차량마다 한 줄, 08:00~20:00 시간 막대에 예약 구간 표시. 빈 구간을 누르면 그 차량·시각으로 예약 폼이 채워진다.
- 예약 폼: 차량, 시작, 종료, 프로젝트(`/api/projects`), 목적지. 빈 값이면 저장 버튼 비활성 + 빠진 항목 표시.
- 409를 받으면 폼 위에 서버 `error` 문구를 그대로 보여 주고, 아래에 "가장 가까운 빈 시간 HH:MM~HH:MM" 버튼과 "같은 시간 빈 차량" 버튼들을 보여 준다. 누르면 그 값으로 바로 다시 예약 요청 (한 번 터치).
- 내 예약 목록: 변경(폼에 채워 열기), 취소(확인 한 번).
- 관리자 모드: 전체 예약 목록 + 차량·사용자·기간 필터, 누구 예약이든 취소. 상태 배지(`active` 정보색, `cancelled` 회색).
- 모바일 모드는 `.m` 클래스 아래에서 52px 버튼, 360~430px 폭 가로 스크롤 없음. 웹은 38px 버튼.
- `enscape_design_guide.md`(제공 자료, 커밋 안 됨)의 색·글자 크기·간격 값을 따른다. AGENTS.md 토큰과 다르면 가이드가 이긴다. 그라데이션·불투명 흰 카드·알약형 버튼·밑줄 탭·이모지·다크 모드 금지.

## 테스트 (`test/reservations.test.js`)

`DB_PATH=:memory:`, 테스트용 express 앱에 라우터를 붙인다 (`test/health.test.js` 방식). 시각은 테스트 안에서 "지금 + n시간"으로 만든다.
- 정상 예약 201
- 겹침 409: 완전 포함, 앞쪽 걸침, 뒤쪽 걸침, 감싸기 각각. 응답에 `conflict`, `suggestions.next_free`, `suggestions.free_vehicles`
- 끝 = 다음 시작(맞닿음)은 201
- 취소된 예약과는 겹쳐도 201
- 다른 차량은 같은 시간 201
- 빈 값 400, 시작 ≥ 종료 400, 오프셋 없는 시각 400, 개인차량 예약 400
- 변경: 본인 성공, 타인 403, 변경 결과가 다른 예약과 겹치면 409, 자기 자신과는 겹침 아님
- 취소: 본인 성공, 관리자가 타인 예약 취소 성공, 일반 직원이 타인 예약 취소 403, 두 번 취소 409
- `availability`가 겹치는 차량을 `free: false`로 표시
- `npm test` 전체 통과

## 제약

- 커밋하지 않는다. 끝나면 코디네이터가 리뷰하고 커밋한다.
- `.env`를 만들거나 출력하지 않는다.
- `개발용/`, `차량관리솔루션 개발양식/`, 명세 파일, `.gitignore` 수정 금지.
- 새 의존성(날짜·달력 라이브러리 포함), TypeScript, ORM, CSS 프레임워크, 상태관리 라이브러리 금지.
- 운행 기록(T2), 차량 등록·수정·삭제(T4)는 만들지 않는다. 차량 목록은 DB에서 읽기만 한다.
- 띄운 서버 프로세스는 확인 후 반드시 종료한다.

## 완료 증거 (작업 끝에 결과를 그대로 보고)

1. `npm test` 통과 출력 (전체)
2. `npm run dev` 상태에서 curl로 예약 1건 생성 → 겹치는 예약 요청의 409 응답 본문 전체 → 맞닿는 예약 201
3. 409 화면 확인: 브라우저 도구가 있으면 겹침 안내와 대안 버튼이 보이는 스크린샷(모바일 390×844, 웹 각 1장) 경로, 없으면 확인 못 했다고 적는다
4. 대안 버튼 한 번으로 예약이 성공하는지 확인 결과
5. 만든·수정한 파일 목록과 각 한 줄 설명, 공유 파일에 추가한 줄의 diff. 진행 중 끊기면 `docs/tasks/T3-progress.md`에 완료·남은 일·다음 단계를 적는다
