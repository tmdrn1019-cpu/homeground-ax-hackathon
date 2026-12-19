# 인수인계 — 통합(feat/integrate) → 쏘카식 UX

Claude 코디네이터 사용량 소진으로 Antigravity가 이어받는다. 이 문서부터 읽고, 루트 `AGENTS.md`의 규칙(공유 파일 소유, 커밋 금지, 구현자≠검토자, 제공 자료·키 비공개)을 그대로 따른다.

## 현재 상태 (2026-12-19)

- 브랜치 `feat/integrate` = `origin/main` + `origin/chore/drive-team-kit` 병합(`54a345d`). 충돌 없음. `npm test` 89 pass / 0 fail.
- 공존하는 두 갈래:
  - **main 앱**: Express + `data/app.db` + `/api/trips|reservations|admin|employee|export|ocr|vehicles|users|projects`, 구 화면 `web/src/pages/**`. 테스트 58개.
  - **키트**: 화면만 있음. `web/src/mobile/**`(T1, 36화면, `MobileApp({api, actor, navigate})`), `web/src/desktop/**`(T2, `DesktopApp({api, actor, navigate})`, api는 `(userId)=>client` 팩토리 허용). 서버 없음 — 없으면 mock(`web/src/mobile/mock/mockAdapter.js`, `web/src/desktop/mock/`)으로 동작. 계약은 `drive-kit/contracts/openapi.json`, 설계는 `drive-kit/ARCHITECTURE.md`, 역할별 원문 프롬프트는 `drive-kit/prompts/T*.md`.
- 아직 push 안 함 → 코디네이터가 확인 후 push·PR(머지는 사용자만).
- 보류 중인 UX 작업: `git stash list`의 `stash@{0}` "ux-flow WIP" (feat/ux-flow 기준). U0~U4 스펙 문서 + admin 라우트 분리 + **검토 안 된** U4 영수증 OCR 일부(`server/ocr.js`, `server/routes/ocr.js`). 구 화면 기준으로 쓴 것이라 그대로 쓰지 말고 키트 화면·계약 기준으로 다시 쓴다.

## 확정한 통합 결정 (바꾸지 말 것)

1. **DB 분리**: 키트 스키마(`drive-kit/starter/schema.sql`)는 main과 테이블명이 겹친다(users/vehicles/projects/trips). 키트용 DB를 별도 파일 `data/drive.db`로 연다. schema.sql 끝의 INSERT(seed)는 테스트 전용으로 분리하고, 운영 DB의 users/projects/vehicles는 main `data/app.db`의 같은 표에서 복사해 채운다(하드코딩 금지). 테스트는 `DRIVE_DB_PATH=:memory:` 같은 환경변수로 격리.
2. **경로 분리**: 계약 라우터는 `/api/v1`에 mount한다. 구 `/api/*`는 전환 기간 동안 그대로 둔다(테스트 58개 유지). 프론트는 `createDrive(userId, '/api/v1')`(`drive-kit/starter/clients/shared/api.mjs`와 동일 인터페이스, 헤더 `X-Demo-User`, 오류 시 `{status, detail}` throw).
3. **라우터 모듈**: `server/domain/index.js`(T3), `server/media/index.js`(T4), `server/finance/index.js`(T5)가 각각 `createRouter({ db, actor, storage })`를 named export. `server/index.js`는 동적 import로 각 모듈을 한 번만 mount하고, 모듈이 없으면 건너뛴다(앱은 계속 실행).
4. **main 모듈 재사용** (새로 쓰지 말 것):
   - OCR: `server/ocr.js` `readOdometer(buffer, mimeType)` → `{km, confidence} | null` (gemini/local 전환 포함)
   - 사진: `server/photo.js` `sha256`, `readExifTakenAt`
   - 플래그: `server/checks.js` `tripFlags(trip)` (low_confidence, ai_changed, odo_gap, big_jump, duplicate_photo, zero_distance) — 키트 행 형식에 맞게 어댑터만 작성
   - 엑셀: `server/excel.js` `generateLogbookBuffer`, `generateExpenseBuffer` (템플릿 서식 유지)
   - 예약 대안 제시: `server/routes/reservations.js`의 409 suggestions 로직 참고
5. **화면 연결**: `web/src/App.jsx`에서 `/m/*` → 키트 `MobileApp`, `/`·`/admin/*`·`/employee/*` → 키트 `DesktopApp`. 구 화면은 `/legacy/*`로 옮겨 둔다(삭제는 통합 확인 후).

## 작업 순서와 배정

| ID | 내용 | 수정 가능 경로 | 모델 | 검토 모델 |
|---|---|---|---|---|
| I0 | 위 결정 1·2·3·5 구현: `data/drive.db` 열기·스키마·seed 분리·main 표 복사, `/api/v1` mount(모듈 없으면 skip), `web/src/api.js`에 `createDrive`형 클라이언트, App.jsx 라우팅, 진행 파일 | `package.json`, `server/index.js`, `server/db.js`(또는 새 `server/driveDb.js`), `web/src/App.jsx`, `web/src/api.js`, `test/core*`, `drive-kit/progress/T0.md` | Gemini 4 Neon xhigh | Gemini 4 Hydrogen |
| I3 | `drive-kit/prompts/T3.md` 원문 + 이 문서 결정 4. 예약 BEGIN IMMEDIATE·409 SLOT_TAKEN+대안, 운행 draft→running→done, details/edits/version, `GET /trips?from&to&kind`, `POST /reviews/batch`, 플래그 | `server/domain/**`, `test/domain*`, `drive-kit/progress/T3.md` | Gemini 4 Neon high | Gemini 4 Hydrogen |
| I4 | `drive-kit/prompts/T4.md` 원문. 사진 업로드(multipart `file`, sha·EXIF·최초 AI값 불변), `GET /photos/:id`, `POST /receipts/analyze`, `/maintenance`, `/stats`. stash의 U4 영수증 코드는 검토 후 참고만 | `server/media/**`, `test/media*`, `drive-kit/progress/T4.md` | Gemini 4 Neon high | Gemini 4 Hydrogen |
| I5 | `drive-kit/prompts/T5.md` 원문. rates(월별 스냅숏), expenses(운행당 1회), fuel, `GET /exports/{kind}` → main `excel.js` | `server/finance/**`, `test/finance*`, `drive-kit/progress/T5.md` | Gemini 4 Hydrogen | Gemini 4 Neon high |
| U* | I0·I3·I4·I5 통합 후. stash U0~U4를 키트 화면·`/api/v1` 기준으로 다시 작성(아래 UX 목표) | 키트 화면 파일(T1/T2 소유 경로) | Gemini 4 Neon high | Gemini 4 Hydrogen |

- I0 먼저. I3·I4·I5는 I0의 mount 규약만 맞으면 병렬 가능(서로 파일 겹치지 않음).
- 같은 파일 묶음에 쓰기 권한은 한 worker만. 다른 포트 사용(`PORT=3001…`).
- 각 worker는 진행 파일(완료/남음/다음/테스트/변경 파일)을 남긴다. 할당량 끊기면 같은 작업을 다른 모델로 `--retry-of` 재시도, 3회 실패 시 사용자에게 보고.

## 각 단계 완료 증거

- `npm test` 전부 통과(기존 89 + 신규), `npx vite build` 성공.
- I0: `npm run dev` 후 `/m`, `/`, `/api/health`, `/api/v1/...` 200. 모듈 하나를 지워도 앱 기동.
- I3: 같은 슬롯 동시 예약 200/409, 경계 시각(끝=시작) 허용, 실패 시 롤백, 0km·음수 거절, 최초 AI값 불변.
- I4: 같은 사진 재업로드 → duplicate 플래그, EXIF 없으면 captured=null(화면 `미확인`), OCR 실패 → `확인 필요`(0km 저장 금지). 테스트는 OCR을 가짜로 대체(실제 Gemini·사내 LLM 호출 금지).
- I5: 엑셀 출력을 다시 열어 합계·수식(J=R6×I, P=SUM(J:O)) 확인.

## UX 목표 (U* 단계, 요약)

모바일 홈 상태별 주요 버튼: 예약 없음 `차량 예약`(보조 `바로 운행 등록`) · 시작 전 `예약 상세` · 이용 가능 `운행 시작` · 운행 중 `도착하기` · AI 분석 중 상태 표시 · AI 확인 필요 `다시 촬영`/`직접 입력` · 저장됨 `홈으로` · 예약 충돌 `다른 시간`/`다른 차량`(한 번 탭).
출발: 예약에서 차량·프로젝트·목적지 자동, 출발지=직전 목적지 또는 사무실, 사진 고르는 즉시 AI 시작(다른 정보는 계속 보임). 도착: 목적지 → 사진 → AI → 주유(기본 접힘: L·금액·법인/개인·영수증, 영수증 AI 자동 채움) → `도착 완료`. 거리=도착−출발, 음수 차단·두 값 표시. 완료 화면: 차량·시각·목적지·두 ODO·총 km·관리자 검토 상태.
관리자: 플래그 건 먼저(사유·사진·AI값·최종값), 수정 후 확인. 무플래그는 `검토 완료 가능`으로 일괄 확인.
쏘카 브랜드 색·로고·이미지·아이콘 복제 금지, 디자인 토큰은 AGENTS.md·디자인 가이드 유지. GPS·원격제어·결제·보험 제외. 필수 M-01~05, W-01~06 유지.

## 금지 사항 재확인

- 커밋·push·merge·자기 승인 금지(코디네이터만 커밋, main 머지는 사용자만, force push 금지).
- `.env`, `LLM_KEY`, `개발용/`, `차량관리솔루션 개발양식/`, `data/`, 업로드, 추출 PNG, 실명, 루트의 `해커톤 ERP API.docx` 커밋 금지.
- 스펙 파일·`AGENTS.md`·제공 자료 수정 금지.
