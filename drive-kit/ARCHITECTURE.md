# 구현 설계 · 팀 앱의 목표 구조

기준은 루트 AGENTS.md와 기능 명세, 참가자 안내서입니다. 제공 자료 폴더는 각 개발자의 로컬에 둡니다. 아래 경로와 API는 팀이 통합할 제안입니다. starter와 참고 서버의 현재 기능은 README에서 구분합니다.

```mermaid
flowchart LR
 M[React /m] --> C[web/src/api.js]
 W[React 사원 및 관리자] --> C
 C --> E[Express /api]
 E --> B[예약 및 운행]
 E --> V[multer 사진]
 V --> O[server/ocr.js]
 E --> X[ExcelJS 정산]
 B --> D[(node:sqlite)]
 V --> D
 V --> U[uploads 비공개]
 X --> D
 X --> F[로컬 양식 복제]
```

## 모듈 경계와 통합 순서

1. T0가 package.json·lock·server/index.js·db.js·web/src/App.jsx·api.js·styles.css만 소유합니다. 하나의 Express 프로세스에서 /api 우선 등록, dev는 Vite 미들웨어, build는 정적 번들, SPA fallback은 마지막. /m과 / 분리. data/app.db에 FK 활성화, 단일 쓰기 트랜잭션. starter/schema.sql 끝의 INSERT는 테스트 전용으로 분리. 실제 조직도·프로젝트·차량은 어댑터로 주입합니다.
2. T1은 web/src/mobile/index.jsx, T2는 web/src/desktop/index.jsx를 default export합니다. T0가 {api, actor, navigate} props 제공. api는 starter/clients/shared/api.mjs와 동일 인터페이스. T3·T4·T5는 각각 server/domain/index.js, server/media/index.js, server/finance/index.js에서 createRouter({db,actor,storage})를 named export. T0는 /api에 각 라우터를 한 번만 mount. 미연결 기능은 명시적 데모 표시. 앱 구현 중 공통 계약 변경은 T0에게 요청.
3. 통합 순서 T0 → T3 초안 및 T4 수동 입력 → T1 출발/종료 → T2 검증 및 T5 XLSX → 예약 경쟁·개인 정산 → 선택 기능. T1/T2는 계약 샘플로 독립 개발. 통합 전 worker별 진행 파일과 테스트를 준비합니다.
4. GET /users, /projects?q=, /vehicles 어댑터의 합성 예시만 Git에 포함. 실제 인증은 별도 검토 대상입니다. 공개 데모에는 격리된 가상 조직 데이터만 사용하고 사용자 헤더를 신뢰하지 않습니다. 서버에서 등록자 또는 관리자 범위를 검증합니다.

## 데이터와 상태 전이

- users 1:N reservations/trips, vehicles 1:N reservations/trips, projects 1:N trips. 예약 ID는 한 운행에만 연결. owner NULL은 법인차량. 예약 구간은 KST [start,stop). PUT 시 자기 ID 제외. BEGIN IMMEDIATE 안에서 겹침 확인 후 삽입·변경, 실패 시 rollback. 동시 요청 시 1건 성공, 나머지 409. 대안 차량 및 가장 가까운 빈 슬롯을 함께 안내.
- draft → running → done. POST /trips → POST /trips/{id}/photos?kind=start (multipart file) → POST /trips/{id}/start → 필요 시 PUT /trips/{id}/fuel → photos?kind=end → POST /trips/{id}/finish. 시간은 +09:00 포함 ISO, 시각 자동 제안 후 수정 허용. 확인 요청 예시 {"at":"2026-12-19T09:00:00+09:00","odo":25086}. 도착 25214 → 128 km. 이동거리는 서버 계산. 완료 요청 재전송 시 새 운행 생성 금지.
- photos 1:N 업로드 이력. 운영용은 bytes 대신 불투명 object_key와 사진 ID, sha, captured, uploaded, first_odo, reason, 신뢰도, 최초 응답 시간을 저장. 업로드 검증 후 짧은 트랜잭션으로 사진 저장, 외부 호출은 DB 잠금 밖에서 처리. 분석 도중 재촬영 시 이전 응답으로 현재 값을 덮지 않음. 관리자 수정은 edits에 이전 JSON, 이후 JSON, actor, ts, reason을 남기고 version 비교. 최초 AI와 직원 확정값 별도 조회. review pending → attention 또는 checked. 검토 완료는 관리자만, 일괄 처리는 경고 없는 건만.
- 개인 expenses는 trip당 한 번. 190원/km 기본, 월별 단가 스냅샷. 128×190+3000+2000+10000=39320원. 실제 주유액 이중 합산 금지. 개인 시각 EXIF 누락은 미확인. 정산서 A:R, R6 단가, J=I×R6, P=SUM(J:O), 문서번호는 DB에만. 법인 A:L = 출발일·시각·도착일·시각·부서·성명·전후 ODO·거리·목적지·주유량 및 금액·카드. 27/71행 초과 시 서식 복제 분할. 출력 직후 재개봉하여 합계·드롭다운·필터 검증.
- 403 권한, 404 조회 불가, 409 SLOT_TAKEN / STALE / DUPLICATE_TRIP, 413 파일 초과, 422 REVERSED / ACK_REQUIRED, 503 양식 없음. 실패 시 초안과 파일 유지. 음수 거리·시간 역전은 차단. 0km·사진 중복은 명시 확인. 이전 반납값 불일치는 참고 경고. GPS 제외.

## 기준 계약에 추가할 작업 (아직 미구현)

|담당|추가 계약 후보|검증 기준|
|---|---|---|
|T3|PATCH /trips/{id}/details, GET /trips?from=&to=&kind=, POST /reviews/batch|목적지 수정, 동일 필터 출력, 오류 건 제외|
|T4|POST /trips/{id}/evidence-replacement, POST /receipts/analyze|S19 교체 이력, O-01 수동 보완|
|T4|GET/POST /maintenance, GET /stats|항목별 초기화·운영 집계|
|T5|GET /exports/{kind} 기간 확장|다중 시트와 단가별 분리|
|T0|데모 격리, 실제 조직 연동, 배포|인증키·원본 노출 없는 시연|
