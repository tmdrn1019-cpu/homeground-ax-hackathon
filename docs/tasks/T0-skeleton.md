# T0 프로젝트 뼈대

담당 모델: Antigravity Gemini 4 Neon, high. 이유: 저장소 전체 구조를 처음 잡는 일상 구현 작업 (AGENTS.md Role split 기본 구현자).

## 목표

이후 병렬 작업(T1 계기판 AI, T2 모바일 운행, T3 예약, T4 관리자·엑셀)이 각자 파일만 추가해서 붙일 수 있는 빈 앱을 만든다. 기능 화면은 만들지 않는다. 시작 전에 `AGENTS.md`와 `차량관리솔루션 개발양식/차량관리_AI_해커톤_과제안내_학생용.md`를 읽는다.

## 수정 가능한 파일 (이 목록 밖은 건드리지 않음)

- `package.json`, `package-lock.json`
- `server/index.js`, `server/db.js`, `server/ocr.js`(빈 인터페이스만), `server/routes/health.js`
- `web/index.html`, `web/src/main.jsx`, `web/src/App.jsx`, `web/src/api.js`, `web/src/styles.css`
- `vite.config.js`, `.env.example`, `test/health.test.js`, `README.md`(실행 방법 절만)

## 만들 것

1. `package.json`
   - `"type": "module"`, `"engines": { "node": ">=24" }`
   - 의존성: express, multer, exceljs, @google/genai, react, react-dom, react-router-dom
   - 개발 의존성: vite, @vitejs/plugin-react
   - 스크립트: `dev` = `node server/index.js`, `build` = `vite build`, `start` = `node server/index.js --prod` (Windows에서도 돌도록 환경 변수 대신 `--prod` 인자로 운영 모드 판단, 배포 호스트의 `NODE_ENV=production`도 인정), `test` = `node --test`
2. `server/index.js`
   - 포트 `process.env.PORT || 3000`, `0.0.0.0`에 바인딩 (휴대폰에서 `http://<PC IP>:3000/m` 접속)
   - `.env`는 Node 내장 `process.loadEnvFile()`로 읽기 (파일 없으면 무시). dotenv 추가 금지
   - 개발: Vite를 middleware 모드로 붙임. 운영: `dist/` 정적 서빙 + SPA 폴백
   - `/api/*`는 라우터 파일을 `app.use('/api/...', router)`로 연결. 지금은 `/api/health`만
   - 업로드 사진은 `uploads/`에 저장하고 `/uploads`로 서빙 (폴더 없으면 생성)
   - JSON 에러 핸들러: `{ error: "<한국어 메시지>" }`와 적절한 상태 코드
3. `server/db.js`
   - `node:sqlite`의 `DatabaseSync`, 파일 `data/app.db` (폴더 없으면 생성). 테스트용으로 `DB_PATH` 환경 변수가 있으면 그 경로 사용 (`:memory:` 허용)
   - 시작 시 `CREATE TABLE IF NOT EXISTS`로 아래 테이블 생성, `PRAGMA foreign_keys = ON`
   - `users`(id, name, department, role: `employee`|`admin`)
   - `vehicles`(id, plate UNIQUE, model, kind: `corporate`|`personal`, owner_user_id NULL)
   - `projects`(id, code, name)
   - `trips`(id, user_id, vehicle_id, project_id, depart_at, arrive_at, depart_place, waypoint, destination, work_doc_no, 출발/도착 각각: photo_path, photo_hash, photo_taken_at(EXIF, 없으면 NULL), uploaded_at, ai_km, ai_confidence, final_km, odo_status: `미확인`|`확인 필요`|`확인`; distance_km, trip_type(외근/출장), company, account, toll, parking, per_diem, holiday, etc_amount, memo, admin_status: `미확인`|`확인`, created_at)
   - `fuel_logs`(id, trip_id, liters, amount, card: `법인`|`개인`, receipt_path, ai_raw JSON, created_at)
   - `reservations`(id, vehicle_id, user_id, project_id, destination, start_at, end_at, status: `active`|`cancelled`, created_at). 겹침 검사는 T3가 함
   - `maintenance`(id, vehicle_id, item: `engine_oil`|`tire`, replaced_at, odo_at_replace, interval_km)
   - `settings`(key PRIMARY KEY, value). 초기값 `fuel_rate_per_km = 190`
   - 시간은 ISO 문자열(TEXT), 금액·거리는 INTEGER, 주유량은 REAL
   - `export const db`와 작은 헬퍼 `all(sql, ...p)`, `get(sql, ...p)`, `run(sql, ...p)`만 내보냄. ORM 금지
   - 시드: 테이블이 비어 있을 때만 데모 사용자(직원 2명, 관리자 1명)와 프로젝트 2개, 법인차량 1대(`195호6707`, 카니발)를 넣음. 시드 데이터는 `server/db.js` 안 한 곳에 모으고 `// shortcut: 조직도 API·차량 목록 받으면 교체` 주석
4. `server/ocr.js`: 구현하지 않음. 아래 시그니처만 두고 `null` 반환. T1이 채움
   ```js
   // 성공: { km: number, confidence: number } / 실패·키 없음: null
   export async function readOdometer(buffer, mimeType) { return null }
   ```
5. 웹
   - `web/index.html`에 Pretendard CDN 링크, `lang="ko"`
   - `App.jsx`: react-router 라우트 자리만. `/` 첫 화면(일반 사원 / 관리자 두 버튼, W-01), `/m/*` 모바일, `/employee/*` 사원 웹, `/admin/*` 관리자. 각 자리에는 제목만 있는 빈 컴포넌트. 다른 작업자가 `web/src/pages/<영역>/`에 화면을 추가하고 App.jsx에는 한 줄만 추가하면 되게 구성
   - `api.js`: `get(path)`, `post(path, body)`, `put`, `del`, `upload(path, formData)`. 실패 시 서버의 `error` 메시지로 `Error`를 throw
   - `styles.css`: AGENTS.md Design tokens를 CSS 변수로 (`--primary: #003B90`, `--bg: #EDF1F6`, 유리 패널 `.panel` 18px, 버튼 `.btn` 12px·웹 38px, `.m .btn` 52px, 상태 배지 `.badge.success|info|warning|danger` 알약형). 그라데이션, 불투명 흰 카드, 알약형 버튼, 밑줄 탭, 이모지, 다크 모드 금지
6. `.env.example`: `GEMINI_API_KEY=` 와 `PORT=3000` 두 줄. 실제 키는 절대 쓰지 않음
7. `test/health.test.js`: `DB_PATH=:memory:`로 서버를 띄워 `GET /api/health`가 `{ ok: true }`를 주는지, 시드 후 `vehicles`가 1건 이상인지 확인. 서버는 `server/index.js`에서 `app`을 export해서 테스트가 임의 포트로 listen

## 제약

- 커밋하지 않는다. 끝나면 코디네이터가 리뷰하고 커밋한다
- `개발용/`, `차량관리솔루션 개발양식/`, 명세 파일, `.gitignore`는 수정 금지
- TypeScript, ORM, CSS 프레임워크, 상태관리 라이브러리, dotenv 추가 금지
- API 키를 출력하거나 파일에 쓰지 않는다

## 완료 증거 (작업 끝에 결과를 그대로 보고)

1. `npm install` 성공
2. `npm test` 통과 출력
3. `npm run dev` 후 `curl http://localhost:3000/api/health` 결과, 그리고 `/`, `/m`, `/admin`이 200으로 열리는지
4. `npm run build` 성공 후 운영 모드로 `/`가 열리는지
5. 만든 파일 목록과 각 한 줄 설명. 진행 중 끊기면 `docs/tasks/T0-progress.md`에 완료·남은 일·다음 단계를 적는다
