# 테스트 및 검증 결과 (`TEST_RESULTS.md`)

실행 일시: 2026-12-19 (KST)
환경: Node.js v24.14.1, Windows, `node:sqlite`, Express 5, Vite 6, ExcelJS 4

## 1. 실행 명령 및 결과 요약

| 명령 | 결과 | 비고 |
|---|---|---|
| `node drive-kit/tools/board.mjs` | **PASS** (`57 screens OK`) | 57개 화면 및 OpenAPI 계약 정합성 통과 |
| `node --test drive-kit/starter/rules.test.mjs` | **PASS** (2/2) | `km`, `expense`, `reserve` 순수 도메인 규칙 통과 |
| `npm test` (`node --test test/*.test.js`) | **PASS** (12/12, 4.38s) | 필수 15개 시나리오 + O-01~O-03 + 경계/경쟁 테스트 전부 통과 |
| `npm run build` | **PASS** (1.05s) | `dist/index.html`, CSS/JS 번들 생성 (T1/T2 폴더 미존재 상태에서도 정상 빌드) |
| Express `dev` & `prod` 라우팅 스모크 테스트 | **PASS** (16/16 HTTP 200) | `/health`, `/api/health`, `/api/users`, `/`, `/m`, `/m/trips`, `/employee`, `/admin` |
| `node ../ax-design/drive-kit/tools/extract.mjs` | **PASS** | PR #1 최신 `chore/drive-team-kit` 57장 원본 PNG SHA-256 검증 및 추출 완료 |

## 2. 필수 15개 시나리오 검증 매트릭스

| # | 시나리오 | 테스트 파일 | 결과 |
|---|---|---|---|
| 1 | 정상 법인차량 출발 및 도착 (+ 운행 중 목적지 수정, 직전 ODO 연속성 체크) | `test/domain.test.js` | PASS |
| 2 | 개인차량 운행 및 정산 (`25,086→25,214 = 128km`, `128×190=24,320`, `총 39,320원`, 월 단가 스냅샷 불변) | `test/finance.test.js` | PASS |
| 3 | AI 판독 실패 (`first_odo: null`, 상태 `확인 필요`, 0km 저장 차단, 수동 입력) | `test/media.test.js` | PASS |
| 4 | 최초 AI 값 수정 (`first_odo` 불변 보존, `EDITED` 플래그, 재촬영 경쟁 보호) | `test/media.test.js` | PASS |
| 5 | 음수 운행거리 (`422 REVERSED` 차단) | `test/domain.test.js` | PASS |
| 6 | 시간 역전 (`422 REVERSED` 차단) | `test/domain.test.js` | PASS |
| 7 | 동일 사진 중복 & 0 km 운행 (`422 ACK_REQUIRED` → `acknowledge: true` 재확인 + 플래그 유지) | `test/domain.test.js` | PASS |
| 8 | 동시 예약 충돌 (`BEGIN IMMEDIATE` → 200 / 409 `SLOT_TAKEN` + 대안 슬롯·타 차량 제안) | `test/domain.test.js` | PASS |
| 9 | 예약 변경 실패 롤백 (기존 예약 시간 보존, 경계 시간 허용) | `test/domain.test.js` | PASS |
| 10 | 예약 취소 후 재예약 (타인 취소 403 차단, 관리자 취소 허용) | `test/domain.test.js` | PASS |
| 11 | 관리자 확인·수정·변경 이력·버전 충돌(`409 STALE`)·이상 없음 일괄 확인 | `test/domain.test.js` | PASS |
| 12 | 권한 검증 (미인증 401, 타인 운행/사진/예약 403, 비관리자 법인차량 CRUD/검토/법인엑셀 403) | `test/core.test.js`, `test/domain.test.js`, `test/finance.test.js` | PASS |
| 13 | 법인차량 엑셀 (12열 A–L, 차량별 제목, 5~31행, 주유/카드, 재개봉 검증, 28건 다중 시트 분할) | `test/finance.test.js` | PASS |
| 14 | 개인차량 엑셀 (18열 A–R, R6=190, J/P 수식, `=1+1` 텍스트 방어, 숨김 `목록`+드롭다운, 72건 다중 시트 분할) | `test/finance.test.js` | PASS |
| 15 | 서버 재시작 후 SQLite DB 및 업로드 사진 파일 영속 유지 | `test/core.test.js` | PASS |

## 3. 추가 검증 항목 (확장 및 선택 기능)

- **개인차량 EXIF 촬영시각 vs 미확인 분리 + 증빙 사진 교체(S19)**: `test/media.test.js` PASS
- **O-01 주유 영수증 AI 판독 및 진행 중 법인 운행 추천**: `test/media.test.js` PASS
- **O-02 정비 주기(엔진오일/타이어) 교체 임박 알림(909 km) 및 교체 등록 시 누적거리 초기화**: `test/media.test.js` PASS
- **O-03 차량 운영 통계(차량별/이용자별 거리, 횟수, 주유량·금액, 법인/개인 카드별 집계)**: `test/media.test.js` PASS

## 4. 미실행·로컬 의존 항목 (명시)

- **실제 Gemini API 네트워크 호출**: 로컬 `.env`에 `GEMINI_API_KEY`가 설정되지 않아 Mock/Manual Fallback 및 구조화 JSON 스키마 검증으로 자동 테스트 완료. 운영진 승인 키를 `.env`에 입력하면 `server/ocr.js`가 `@google/genai` SDK를 통해 즉시 실제 호출로 전환됩니다.
- **실제 회사 원본 양식(`.xlsx`) 파일 및 계기판 13장 실사진**: 저장소 내 미존재(`개발용/`, `차량관리솔루션 개발양식/` 미포함)로 합성 스펙 양식 및 합성 PNG/EXIF JPEG fixture로 검증 완료. 로컬 폴더에 원본 양식을 배치하면 `locateTemplatePath()`가 자동으로 원본 양식을 복제해 출력합니다.
