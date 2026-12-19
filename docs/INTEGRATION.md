# 프론트엔드·백엔드 통합 가이드 (`INTEGRATION.md`)

팀원 1(`feat/t1-mobile`, `web/src/mobile/**`)과 팀원 2(`feat/t2-web`, `web/src/desktop/**`)가 공통 백엔드 및 쉘에 즉시 연동하기 위한 가이드입니다.

## 1. 빠른 실행 방법

```bash
npm install
cp .env.example .env   # 필요 시 GEMINI_API_KEY 설정 (없어도 수동 입력 모드로 전체 동작)
npm run dev            # http://localhost:3000 (Express API + Vite HMR 단일 프로세스)
```

- 웹 역할 선택: `http://localhost:3000/`
- 모바일 화면: `http://localhost:3000/m` (스마트폰 테스트: `http://<PC-LAN-IP>:3000/m`)
- 일반 사원 웹: `http://localhost:3000/employee`
- 관리자 웹: `http://localhost:3000/admin`
- 서버 상태 확인: `http://localhost:3000/health` 또는 `/api/health`
- 프로덕션 빌드 및 실행: `npm run build && npm start`
- 자동 테스트: `npm test`

## 2. 모듈 마운트 계약 (팀원별 진입점)

`web/src/App.jsx`는 `import.meta.glob`으로 각 팀의 진입점을 자동 탐색합니다. 파일이 아직 없어도 `npm run dev` 및 `npm run build`가 깨지지 않으며, 파일이 생성되면 즉시 자동 연결됩니다.

### 팀원 1 (모바일): `web/src/mobile/index.jsx`
```jsx
export default function MobileApp({ api, actor, navigate, users, setActor, pathname }) {
  // /m 및 /m/* 모든 경로가 이 컴포넌트로 전달됩니다.
  return <div>...</div>;
}
```

### 팀원 2 (웹): `web/src/desktop/index.jsx`
```jsx
export default function DesktopApp({ api, actor, navigate, users, setActor, pathname }) {
  // /employee, /employee/*, /admin, /admin/* 경로가 이 컴포넌트로 전달됩니다.
  return <div>...</div>;
}
```

> **주의**: `web/src/App.jsx`, `web/src/api.js`, `web/src/styles.css`, `package.json`, `server/index.js`, `server/db.js`는 T0(통합) 전용 소유 파일입니다.

## 3. 전달되는 Props 규격

### `actor` 객체 구조
```json
{
  "id": 1,
  "name": "데모A",
  "dept": "개발팀",
  "role": "staff",
  "employee_code": "EMP-001"
}
```
- `role`: `'staff'` (일반 사원) | `'admin'` (관리자)
- 시드된 기본 사용자:
  - `1`: 데모A (개발팀, `staff`)
  - `2`: 데모B (영업팀, `staff`)
  - `3`: 관리자 (P&C팀, `admin`)
  - `4`: 데모C (설계팀, `staff`)
  - `5`: 데모D (운영팀, `staff`)

### `navigate(path, options)`
- `navigate('/m/trips/1')`, `navigate('/employee')`, `navigate('/admin')`, `navigate('/')`
- `options.replace = true`로 히스토리 교체 가능.

### `api` 클라이언트 인터페이스 (`web/src/api.js`)
`drive-kit/starter/clients/shared/api.mjs`와 100% 호환됩니다.

```js
// 조회
const users = await api.get('/users?q=개발');
const projects = await api.get('/projects?q=AX');
const vehicles = await api.get('/vehicles');
const reservations = await api.get('/reservations?date=2026-12-19');
const availability = await api.get('/reservations/availability?date=2026-12-19&vehicle=1&start=2026-12-19T09:00:00%2B09:00&stop=2026-12-19T12:00:00%2B09:00');
const trips = await api.get('/trips?month=2026-12&kind=corporate&sort=review');
const detail = await api.get('/trips/1');

// 생성 / 수정 / 삭제
const resv = await api.post('/reservations', {
  vehicle: 1,
  project: 1,
  destination: '판교',
  start: '2026-12-19T09:00:00+09:00',
  stop: '2026-12-19T12:00:00+09:00',
});
await api.put(`/reservations/${resv.id}`, { ...resv, stop: '2026-12-19T13:00:00+09:00' });
await api.remove(`/reservations/${resv.id}`);

// 운행 초안 → 사진 업로드(AI 자동 분석) → 출발 → 도착
const draft = await api.post('/trips', { vehicle: 1, project: 1, origin: '본사', destination: '판교' });
const startPhoto = await api.upload(draft.id, 'start', fileInput.files[0]);
await api.post(`/trips/${draft.id}/start`, { at: '2026-12-19T09:00:00+09:00', odo: startPhoto.first_odo ?? 25086 });
await api.patch(`/trips/${draft.id}/details`, { destination: '판교 테크노밸리' });
const endPhoto = await api.upload(draft.id, 'end', fileInput2.files[0]);
await api.post(`/trips/${draft.id}/finish`, { at: '2026-12-19T11:30:00+09:00', odo: endPhoto.first_odo ?? 25214 });

// 법인 주유 / 개인 경비
await api.put(`/trips/${draft.id}/fuel`, { liters: 20, amount: 32000, card: 'corporate' });
await api.post(`/trips/${personalTripId}/expenses`, {
  document: 'EN-2026-1219',
  waypoint: '오창',
  account: '여비교통비',
  purpose: '국내출장',
  company: '예시 고객사',
  memo: '현장 설비 점검',
  toll: 3000,
  parking: 2000,
  daily: 10000,
});

// 엑셀 Blob 다운로드
const blob = await api.get('/exports/corporate?vehicle=1&month=2026-12');
const url = URL.createObjectURL(blob);

// 원본 사진 이미지 URL (img src 용)
const imgSrc = api.photoUrl(startPhoto.id);
```

## 4. 오류 응답 형식

모든 `/api/*` 오류는 아래 JSON 형식을 반환하며, `api` 클라이언트는 `err.status`, `err.code`, `err.detail`, `err.userMessage`, `err.data`를 채워 `throw`합니다.

```json
{
  "detail": "SLOT_TAKEN",
  "code": "SLOT_TAKEN",
  "message": "선택한 시간대에 이미 다른 예약이 있습니다.",
  "alternatives": {
    "conflict": { "id": 1, "start": "...", "stop": "...", "driver_name": "데모A" },
    "nearestSlot": { "vehicle": 1, "start": "...", "stop": "...", "durationMinutes": 180 },
    "otherVehicles": [{ "id": 3, "plate": "34나 7890", "model": "그랜저" }]
  }
}
```

| HTTP | 코드(`detail`/`code`) | 의미 및 UI 권장 처리 |
|---|---|---|
| 400 | `INVALID_ID`, `INVALID_JSON` | 입력 형식 오류 |
| 401 | `UNAUTHORIZED` | `X-Demo-User` 누락 |
| 403 | `FORBIDDEN` | 본인/관리자 권한 없음 |
| 404 | `NOT_FOUND`, `EMPTY` | 대상 데이터 없음 / 출력 대상 없음 |
| 409 | `SLOT_TAKEN` | 예약 시간 충돌 (`err.data.alternatives`로 대안 원탭 제안) |
| 409 | `VEHICLE_BUSY`, `DRIVER_BUSY` | 차량 또는 운전자 이미 운행 중 |
| 409 | `DUPLICATE_TRIP` | 동일 차량/운전자 시간 중복 완료 (`err.data.conflictTrip` 표시) |
| 409 | `STALE` | 관리자 검토 버전 충돌 (새로고침 유도) |
| 409 | `ALREADY_SUBMITTED`, `IN_USE`, `BUSY`, `STATE` | 상태 전이 불가 / 중복 제출 / 사용 중 |
| 413 | `TOO_LARGE` | 업로드 파일 8MB 초과 |
| 422 | `REVERSED` | 도착 ODO < 출발 ODO 또는 도착 시각 < 출발 시각 차단 |
| 422 | `ACK_REQUIRED` | 0km 또는 동일 사진 감지 (`acknowledge: true` 재확인 유도) |
| 422 | `BAD_IMAGE`, `TIME`, `ODO_INVALID`, `MONTH_CHANGE` | 업무 검증 실패 |
| 503 | `TEMPLATE_MISSING` | 공식 엑셀 양식 파일 누락 (`ALLOW_SYNTHETIC_TEMPLATE=false`일 때) |

## 5. Mock Adapter 교체 방법

독립 개발 중 Mock Adapter를 사용하던 컴포넌트는 props로 전달되는 `api`를 그대로 주입받으면 즉시 실제 Express + SQLite 백엔드로 전환됩니다.

```jsx
// 기존 독립 개발용 Mock 대신 props.api 우선 사용
export default function MobileApp({ api, actor, navigate }) {
  const client = api || mockApi;
  ...
}
```

프론트엔드를 별도 도메인(예: Vercel)에 배포할 때는 `.env` 또는 Vercel 환경변수에 `VITE_API_BASE_URL=https://<your-api-host>/api`만 지정하면 코드 변경 없이 원격 백엔드에 연결됩니다.
