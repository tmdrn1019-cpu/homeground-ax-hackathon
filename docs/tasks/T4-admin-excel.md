# T4 관리자 운행 검토·차량 관리·엑셀 (W-02, W-04, W-05)

담당 모델: Antigravity Gemini 4 Neon, xhigh. 이유: T2의 운행 데이터·검사 함수, 두 엑셀 템플릿의 서식 보존, 관리자·사원 화면을 함께 다루는 여러 모듈에 걸친 작업 (AGENTS.md Role split의 cross-module). 리뷰는 Claude.

선행 작업: T2(운행)와 T3(예약)가 리뷰·커밋된 뒤 시작한다. T3가 `web/src/App.jsx`의 `EmployeeRoutes`·`AdminRoutes`에 예약 라우트를 넣기 때문에, 이 작업이 그 자리를 새 파일로 옮긴다.

## 목표

- 관리자가 운행을 차량·사용자·기간·법인/개인으로 걸러 보고, 경고가 있는 운행부터 사진 옆에서 바로 고치고, 경고 없는 운행은 한 번에 확인한다 (W-05).
- 관리자가 법인차량을 등록·조회·수정·삭제한다 (W-04).
- 한 번 클릭으로 지금 필터 그대로를 제공된 **법인차량 운행기록부** 양식으로 내려받는다.
- 직원이 자기 개인차량 운행 목록을 보고 정산 항목을 채운 뒤 **개인차량 경비 정산서** 양식으로 내려받는다 (W-02).
- 관리자가 개인차량 유류 단가(기본 190원/km)를 바꾼다.

시작 전에 `AGENTS.md`("Participant guide requirements"의 Admin·Excel, "Automation everywhere"의 Admin trip review·Excel, "Domain rules", "Design tokens"), `enscape_design_guide.md`, `차량관리솔루션 개발양식/차량관리_AI_해커톤_과제안내_학생용.md` 4절, `gemini-code-1797642830976.md` W-02·W-04·W-05, `server/db.js`, `server/checks.js`·`server/routes/trips.js`(T2), `web/src/pages/reservations/`(T3), `web/src/App.jsx`를 읽는다. 두 엑셀 템플릿과 예시 PDF를 직접 열어 본다.

## 수정 가능한 파일 (이 목록 밖은 건드리지 않음)

- 서버 (새 파일): `server/routes/admin.js`, `server/routes/employee.js`, `server/routes/export.js`, `server/excel.js`
- 웹 (새 파일): `web/src/pages/admin/` 아래 전부, `web/src/pages/employee/` 아래 전부
- 테스트 (새 파일): `test/admin.test.js`, `test/excel.test.js`
- 공유 파일 예외 (정확히 이 변경만. 코디네이터가 diff로 확인):
  - `server/index.js`: `/api` 404 핸들러 바로 위에 import 3줄과 `app.use('/api/admin', adminRouter)`, `app.use('/api/employee', employeeRouter)`, `app.use('/api/export', exportRouter)`
  - `web/src/App.jsx`: `EmployeeRoutes`·`AdminRoutes` 자리 컴포넌트를 `web/src/pages/employee/EmployeeRoutes.jsx`, `web/src/pages/admin/AdminRoutes.jsx` import로 바꾼다. T3가 넣은 예약 라우트 줄은 새 파일 안으로 그대로 옮기고 App.jsx에서 지운다
- `docs/tasks/T4-progress.md` (끊길 때만)

`server/db.js`, `server/checks.js`, `server/routes/trips.js`, `web/src/api.js`, `web/src/styles.css`, `package.json`은 수정하지 않는다. 검사 규칙은 `tripFlags`를 가져다 쓰기만 한다. 스키마나 T2 코드 변경이 필요하면 구현하지 말고 보고에 적는다.

## 서버 API

로그인이 없으므로 관리자 API는 시연용으로 열어 둔다 (발표에서 밝힘). 직원 API는 `actor_id`로 본인 확인. 모든 오류는 `{ error: "<한국어 메시지>" }`.

### 관리자 (`server/routes/admin.js`)
- `GET /api/admin/summary` → 미확인 운행 수, 경고 있는 운행 수, 오늘 운행 수. 관리자 홈에 쓴다.
- `GET /api/admin/trips?kind=corporate|personal&vehicle_id=&user_id=&from=&to=&admin_status=` → 운행 목록. 각 항목에 차량번호·차종·구분, 사용자 이름·부서, 프로젝트명, 출발/도착 `ai_km`·`final_km`·`odo_status`, `distance_km`, `admin_status`, `flags`(`tripFlags`). 경고 있는 운행이 먼저, 그 안에서 최신순. 기간은 `depart_at` 기준, 한국 날짜로 해석.
- `GET /api/admin/trips/:id` → 상세: 위 내용 + 사진 경로 2개, `photo_taken_at`(없으면 `null` → 화면 `미확인`), `uploaded_at`, `work_doc_no`, 경유지, 개인차량 정산 항목, `fuel_logs`(영수증 경로 포함).
- `PUT /api/admin/trips/:id` → 관리자 수정: `depart_final_km`, `arrive_final_km`, `depart_at`, `arrive_at`, `depart_place`, `destination`, `waypoint`, `project_id`, `memo`. `distance_km`를 서버가 다시 계산. 도착 < 출발이면 400, 도착 시각 < 출발 시각이면 400, 빈 값·0 거부. `ai_km`·사진은 절대 바꾸지 않는다 (최초 AI 값 보존).
- `POST /api/admin/trips/:id/confirm` → `admin_status = '확인'`, 양쪽 `odo_status = '확인'`. 도착 안 한 운행은 409.
- `POST /api/admin/trips/confirm-bulk` `{ ids: [...] }` → 각 id에 대해 서버가 `tripFlags`를 다시 계산해 **경고가 없는 것만** 확인하고 `{ confirmed: [...], skipped: [{ id, reason }] }`. 화면의 "검토 완료 가능" 묶음 확인에 쓴다.
- 차량 (W-04): `GET /api/admin/vehicles`(법인·개인 모두, 구분 표시), `POST`(`plate`, `model`, `kind: corporate`), `PUT /:id`(`plate`, `model`), `DELETE /:id`. 번호 공백 제거, 빈 값 400, 중복 번호 409. 운행이나 `active` 예약이 있는 차량 삭제는 409 "운행 기록이 있는 차량은 삭제할 수 없습니다".
- 설정: `GET /api/admin/settings` → `{ fuel_rate_per_km }`, `PUT` → 양의 정수만.

### 직원 (`server/routes/employee.js`, W-02)
- `GET /api/employee/trips?actor_id=&month=YYYY-MM` → 그 직원의 개인차량 운행(도착 완료)과 행별 유류환산 금액(거리 × 단가), 합계.
- `PUT /api/employee/trips/:id` `{ actor_id, account, trip_type, company, waypoint, toll, parking, per_diem, holiday, etc_amount, memo, work_doc_no }` → 본인 개인차량 운행만 (아니면 403). 금액은 0 이상 정수. `account`·`trip_type`·`company`는 엑셀 `목록` 시트 값 중 하나 (아래 참고, `company`는 목록에 없으면 그대로 허용).

### 엑셀 (`server/routes/export.js`, `server/excel.js`)
- 템플릿은 `차량관리솔루션 개발양식/`에서 매 요청마다 읽는다 (경로 상수 하나). 파일이 없으면 500 대신 503 "엑셀 양식 파일이 서버에 없습니다". 템플릿 파일 자체는 절대 덮어쓰지 않는다.
- `GET /api/export/logbook?<관리자 운행 목록과 같은 필터>` → 법인차량 운행기록부 `.xlsx`. 법인차량, 도착 완료 운행만.
- `GET /api/export/expense?actor_id=&month=YYYY-MM` (관리자는 `user_id=`로 다른 직원 것도) → 개인차량 경비 정산서 `.xlsx`.
- 응답 헤더: `Content-Disposition`에 한글 파일명(`filename*=UTF-8''...`), 예: `운행기록부_195호6707_2026-12.xlsx`, `개인경비_김민수_2026-12.xlsx`.

## 엑셀 채우는 규칙 (템플릿 확인 결과)

### 법인차량 운행기록부 (`2. 법인차량 운행기록부 양식.xlsx`, 시트 `Sheet1`)
- A1(병합 A1:L1) 제목: `업무용 차량 운행기록부 (<차량번호> / <차종>)`.
- 헤더 2~4행은 그대로. 데이터 5~31행(27행), 열 A~L:
  - A 출발 날짜, B 출발 시간, C 도착 날짜, D 도착 시간: A·C에는 템플릿에 `/`가 들어 있다. 예시 PDF를 보고 같은 표기(`MM/DD` 텍스트 등)로 바꾸고, 시간은 `HH:MM`. 한국 시간 기준.
  - E 부서, F 성명, G 주행 전 km(`depart_final_km`), H 주행 후 km(`arrive_final_km`), I 주행거리(`distance_km`), J 목적지
  - K 주유 `ℓ / 금액`: 그 운행의 주유 기록을 `45.2 / 80,000` 형식으로 (여러 건이면 합). 없으면 템플릿의 `/` 유지
  - L 카드사용: `법인` 또는 `개인` (주유 없으면 빈칸)
- 차량마다 시트 하나, 시트 이름은 차량번호. 한 차량이 27건을 넘으면 `<차량번호> (2)` 시트로 이어 쓴다. exceljs는 시트 복사가 없으니 템플릿 시트의 모델(셀 스타일·병합·열 너비·행 높이·인쇄 설정)을 그대로 복사하는 방법을 쓰고, 원본 `Sheet1`은 결과에서 지운다.
- 운행이 0건이면 400 "내보낼 운행이 없습니다".

### 개인차량 경비 정산서 (`4. 개인 차량 경비 정산용 양식.xlsx`)
- 시트 `개인경비 청구 내역서`: A4 사용부서, B4 작성자. C4는 템플릿의 `=TODAY()`를 그대로 둔다.
- R6 단가 = `settings.fuel_rate_per_km`.
- 데이터 10~80행(71행). 열:
  - A 날짜(엑셀 날짜 값, 템플릿 서식 `yy/mm/dd` 유지), B는 템플릿 수식 유지(요일)
  - C 계정과목(`account`, 기본 `여비교통비`), D 외근/출장, E 업체명, F 출발지, G 경유지, H 도착지, I 소요거리(km)
  - J는 템플릿 수식 `=$R$6*I<n>` 유지, K 통행요금, L 주차요금, M 일비, N 휴일 근무, O 기타, P는 템플릿 수식 `=SUM(J<n>:O<n>)` 유지, Q 프로젝트명, R 적요(`memo`)
- D의 값은 `목록` 시트 문자열과 **정확히** 같아야 드롭다운과 맞는다: `외    근`(공백 4칸), `국내출장`, `해외출장`, `본    사`. T2는 `trip_type`을 `외근`|`출장`으로 저장하므로 `외근 → "외    근"`, `출장 → "국내출장"`으로 바꾼다. C는 `목록!A2:A8` 값 중 하나.
- 수식 칸(B, J, P, 7행 합계 I7:P7)은 지우지 않는다. 열 때 값이 보이도록 수식 셀에 계산 결과(`result`)도 넣고, 통합 문서에 열 때 다시 계산하도록 설정한다.
- 개인차량의 실제 주유 영수증 금액(`fuel_logs`)은 이 표에 더하지 않는다. 유류비는 J(거리 × 단가)로만 반영해 이중 계산을 막는다.
- 한 달 71건이 넘으면 400으로 알린다.
- **드롭다운 주의**: 이 템플릿의 드롭다운(`목록` 시트 참조, 예: `D10:D80 → 목록!$C$2:$C$5`, `E10 → 목록!$E$2:$E$38`)은 확장 형식(`x14:dataValidation`)이라 exceljs가 읽고 쓸 때 **사라진다**. 템플릿 XML에서 범위를 모두 확인하고, exceljs의 일반 `dataValidation`(`type: 'list'`, `formulae: ['목록!$C$2:$C$5']` 등)으로 같은 범위에 다시 넣는다.

## 화면

### 관리자 (`web/src/pages/admin/`, 경로 `/admin/*`)
- `AdminRoutes.jsx`: 홈, 운행, 차량, 예약(T3 라우트를 옮겨 옴), 설정. 위쪽 메뉴는 버튼형 (밑줄 탭 금지).
- 홈: `summary` 숫자 3개와 "검토할 운행" 바로가기. 정비 알림(O-02) 자리는 비워 둔다.
- 운행: 필터(법인/개인, 차량, 사용자, 기간 시작·끝), 내보내기 버튼(지금 필터 그대로 logbook). 목록은 두 묶음:
  - "확인 필요": 경고 있는 운행. 각 행에 경고 이유를 배지와 문장으로, 출발·도착 사진 썸네일, AI 값과 최종 값을 나란히 (다르면 둘 다 강조).
  - "검토 완료 가능": 경고 없는 미확인 운행. "N건 모두 확인" 버튼 하나 (`confirm-bulk`).
- 운행 상세: 출발·도착 사진을 크게 나란히, 각 사진 아래 최초 AI 값 / 최종 값 / 상태 / 촬영 시각(없으면 `미확인`, 업로드 시각 따로) / 사진 해시 중복 여부. 최종 km·시각·목적지 등을 고치면 거리가 바로 다시 계산되어 보이고, 저장 후 "확인" 버튼. 업무 문서번호, 경유지, 주유 기록과 영수증 사진도 보여 준다.
- 차량: 법인차량 표 + 등록 폼 + 행별 수정·삭제 (삭제는 확인 한 번, 409 문구를 그대로 표시).
- 설정: 유류 단가 입력 + 저장.

### 직원 (`web/src/pages/employee/`, 경로 `/employee/*`)
- `EmployeeRoutes.jsx`: 내 기록, 예약(T3 라우트를 옮겨 옴).
- 사용자: T2와 같은 `localStorage` 키. 없으면 사용자 선택.
- 내 기록: 월 선택, 개인차량 운행 표(날짜, 출발지→경유지→도착지, 거리, 유류환산, 통행료, 주차료, 일비, 휴일, 기타, 합계, 프로젝트). 행을 누르면 정산 항목 편집(계정과목·외근/출장은 목록에서 선택). 아래 월 합계. "엑셀 다운로드" 버튼.

웹 버튼 38px, 디자인 가이드·토큰 준수. 그라데이션·불투명 흰 카드·알약형 버튼·밑줄 탭·이모지·다크 모드 금지.

## 테스트

`DB_PATH=:memory:`, 테스트용 express 앱에 라우터를 붙인다. 운행 데이터는 테스트가 DB에 직접 넣는다. 엑셀 템플릿이 없는 환경(공개 저장소 클론)에서는 엑셀 테스트를 `skip`한다.
- `test/admin.test.js`: 필터(법인/개인, 차량, 사용자, 기간), 경고 있는 운행이 먼저, 수정 시 거리 재계산·역전 400·`ai_km` 불변, 단건 확인, `confirm-bulk`가 경고 있는 id를 건너뜀, 차량 CRUD·중복 409·운행 있는 차량 삭제 409, 단가 변경, 직원 수정 본인 아님 403.
- `test/excel.test.js`: 만든 파일을 exceljs로 **다시 열어** 확인한다.
  - logbook: A1 제목, 5행 값(날짜·시간 표기, km, 거리, 목적지, 주유 `ℓ / 금액`, 카드), 병합 범위·열 너비가 템플릿과 같음, 28건이면 시트 2개.
  - expense: A4·B4, R6, 10행 값, D가 `외    근`, J·P·I7·J7·P7에 수식이 남아 있고 `result`가 직접 계산한 값과 같음 (예: 128km × 190 = 24,320, 통행료 3,000 → P = 27,320), 행 합계와 월 합계에 금액이 한 번씩만 들어감, D10과 C10에 드롭다운 검증이 있음.
- `npm test` 전체 통과.

## 제약

- 커밋하지 않는다. 끝나면 코디네이터가 리뷰하고 커밋한다.
- `.env`를 만들거나 출력하지 않는다.
- `개발용/`, `차량관리솔루션 개발양식/`(템플릿 덮어쓰기 포함), 명세 파일, `.gitignore`, `AGENTS.md`, 제공 문서 수정 금지. 템플릿·예시를 테스트 픽스처로 복사하지 않는다.
- 새 의존성, TypeScript, ORM, CSS 프레임워크, 상태관리 라이브러리 금지.
- 예약(T3), 운행 등록(T2), 정비 알림·운영 통계(O-02·O-03)는 만들지 않는다.
- 띄운 서버 프로세스는 확인 후 반드시 종료한다.

## 완료 증거 (작업 끝에 결과를 그대로 보고)

1. `npm test` 통과 출력 (전체)
2. `npm run dev` 상태에서 내려받은 logbook·expense 파일을 다시 열어 읽은 셀 값 덤프: logbook A1과 5~7행, expense A4·B4·R6, 10~12행, 7행 합계 (수식과 결과 둘 다)
3. 결과 파일의 드롭다운이 남아 있는지 확인한 방법과 결과
4. 관리자 운행 화면에서 경고 운행 수정 → 확인, "검토 완료 가능" 일괄 확인을 해 본 결과. 브라우저 도구가 있으면 스크린샷 경로, 없으면 API 호출 결과로 대신하고 그렇게 적는다
5. 만든·수정한 파일 목록과 각 한 줄 설명, 공유 파일 diff. 진행 중 끊기면 `docs/tasks/T4-progress.md`에 완료·남은 일·다음 단계를 적는다
