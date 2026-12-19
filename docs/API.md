# REST API 명세 (`API.md`)

기본 경로: `/api` (헤더 `X-Demo-User: <userId>` 필수, `/health`, `/api/health`, `GET /api/users`는 헤더 없이도 조회 가능)
모든 시각은 KST(`+09:00`) ISO 8601 형식(`YYYY-MM-DDTHH:mm:ss+09:00`)으로 저장 및 반환됩니다.

## 1. 시스템 · 조직 · 프로젝트

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/health`, `/api/health` | 공개 | 서버·DB·OCR·양식 상태 확인 |
| GET | `/api/users?q=` | 공개 | 조직도 직원 목록 검색 (`id, name, dept, role, employee_code`) |
| GET | `/api/projects?q=` | 로그인 | 프로젝트 검색 + 최근 사용 순위(`recent_rank`) 포함 |

## 2. 차량 관리 (M-01, W-04)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/api/vehicles` | 로그인 | 활성 법인차량 + 본인 개인차량 (관리자는 전체 조회, `?includeInactive=1` 지원) |
| POST | `/api/vehicles` | 사원(개인)/관리자(법인) | 차량 등록 (`{ plate, model, personal }`) |
| PUT | `/api/vehicles/:id` | 소유자/관리자 | 차량 번호·차종 수정 |
| DELETE | `/api/vehicles/:id` | 소유자/관리자 | 소프트 삭제 (`active=0`, 과거 운행기록 보존, 예약/운행 중이면 409 `BUSY`) |

## 3. 법인차량 예약 (M-05, W-03, W-06)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/api/reservations` | 로그인 | 예약 목록 (`?vehicle=&driver=&date=&from=&to=&includeCancelled=1`), 타인 목적지 비공개(관리자 제외) |
| GET | `/api/reservations/availability` | 로그인 | 날짜·차량·시간대별 가용 현황 및 대안 슬롯/차량 제안 |
| POST | `/api/reservations` | 로그인 | 예약 등록 (`BEGIN IMMEDIATE`, 충돌 시 409 `SLOT_TAKEN` + `alternatives`) |
| PUT | `/api/reservations/:id` | 소유자/관리자 | 예약 변경 (자기 ID 제외 중복 검사, 실패 시 기존 예약 유지) |
| DELETE | `/api/reservations/:id` | 소유자/관리자 | 예약 취소 (`cancelled=1`, 즉시 슬롯 해제) |

## 4. 운행 기록 · 검증 (M-02, W-02, W-05)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| POST | `/api/trips` | 로그인 | 운행 초안(`draft`) 생성 (`{ vehicle, project, origin, destination, reservation? }`) |
| GET | `/api/trips` | 로그인 | 운행 목록 (`?vehicle=&driver=&month=&from=&to=&kind=&review=&state=&flagged=1&sort=review`) |
| GET | `/api/trips/:id` | 소유자/관리자 | 운행 상세 (`photos`, `edits`, `fuel`, `expenses`, `ai_summary`, `warnings`, `prev_arrival_odo`) |
| PATCH | `/api/trips/:id/details` | 소유자/관리자 | `draft`/`running` 중 출발지·목적지·프로젝트 수정 (S15) |
| POST | `/api/trips/:id/start` | 소유자/관리자 | `draft → running` (`{ at, odo }`), 출발 사진 필수, 법인 직전 반납 ODO 연속성 체크 |
| POST | `/api/trips/:id/finish` | 소유자/관리자 | `running → done` (`{ at, odo, acknowledge?, destination? }`), 역전 422 차단, 0km/동일사진 `ACK_REQUIRED`, 중복 409 |
| PATCH | `/api/trips/:id/review` | 관리자 | 검증 확정/재확인 및 값 수정 (`version` 낙관적 락 409 `STALE`, `audit_logs` 전후 이력 저장, 최초 AI값 불변) |
| POST | `/api/reviews/batch` | 관리자 | 경고(`flags`) 없는 완료 운행 일괄 확인 (`{ tripIds?, reason? }`) |

## 5. 사진 업로드 · AI OCR (M-02, O-01)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| POST | `/api/trips/:id/photos?kind=start\|end\|receipt` | 소유자/관리자 | multipart(`file`, max 8MB, JPEG/PNG/WEBP). 업로드 즉시 DB 잠금 밖에서 Gemini OCR 실행, EXIF 촬영시각 추출(개인차량) |
| POST | `/api/trips/:id/evidence-replacement?kind=start\|end` | 소유자/관리자 | 증빙 사진 교체(S19), 이전 사진 이력 유지 및 `audit_logs` 기록 |
| GET | `/api/photos/:id` | 소유자/관리자 | 원본 사진 바이너리 조회 (`Cache-Control: no-store`) |
| POST | `/api/receipts/analyze` | 로그인 | 주유 영수증 AI 판독(O-01) + 현재/최근 법인 운행 자동 추천 |

## 6. 주유 · 개인 경비 · 단가 · 엑셀 (M-04, W-02, W-05)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| PUT | `/api/trips/:id/fuel` | 소유자/관리자 | 법인차량 주유 내역 저장 (`{ liters, amount, card, receipt_photo_id? }`) |
| GET | `/api/rates/:month` | 로그인 | 월별 개인차량 유류비 단가 조회 (기본 190원/km) |
| PUT | `/api/rates/:month` | 관리자 | 월별 단가 수정 (기존 제출 완료된 정산 스냅샷 불변) |
| POST | `/api/trips/:id/expenses` | 소유자/관리자 | 개인차량 경비 제출 (`document, account, purpose, company, memo, waypoint?, toll, parking, daily, holiday, other`), 이중 제출 409 |
| GET | `/api/exports/:kind` | 사원(개인)/관리자(법인) | `.xlsx` 생성 및 재개봉 검증 (`kind=corporate\|personal`, `?month=&from=&to=&vehicle=&driver=&day=`) |

## 7. 선택 기능: 정비 관리(O-02) · 운영 통계(O-03)

| Method | Path | 권한 | 설명 |
|---|---|---|---|
| GET | `/api/maintenance?vehicle=` | 로그인 | 법인차량별 정비 현황, 누적거리, 교체 주기 알림 목록 |
| GET | `/api/maintenance/alerts` | 로그인 | 교체 임박(`due_soon`) 및 초과(`overdue`) 알림 요약 |
| POST | `/api/maintenance` | 관리자 | 정비/교체 이력 등록 (교체 시점 기준 누적거리 초기화) |
| PUT | `/api/maintenance/rules` | 관리자 | 항목별 교환 주기(`interval_km`) 및 사전 알림(`alert_before_km`) 설정 |
| GET | `/api/stats?month=&from=&to=&vehicle=` | 관리자 | 차량별/이용자별 누적거리, 운행 횟수, 이용 기간, 주유량·비용, 법인/개인 카드별 집계 |
