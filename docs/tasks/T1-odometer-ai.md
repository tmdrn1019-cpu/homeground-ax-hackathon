# T1 계기판 AI (ODO 인식 + 사진 메타데이터)

담당 모델: Antigravity Gemini 4 Neon, high. 이유: 정확도가 심사 대상인 프롬프트 설계와 EXIF 파서, 업로드 라우트를 함께 다루는 일상 구현 작업 (AGENTS.md Role split 기본 구현자). 리뷰는 Claude.

## 목표

사진 한 장을 받으면 바로 저장하고, 해시와 촬영 시각(EXIF)을 뽑고, Gemini로 누적 주행거리(ODO, km)를 읽어 돌려주는 서버 기능을 만든다. T2(모바일 운행)는 사진을 찍는 즉시 이 API를 호출하고, 결과를 운행 저장 때 그대로 넘긴다. 화면은 만들지 않는다.

시작 전에 `AGENTS.md`, `차량관리솔루션 개발양식/차량관리_AI_해커톤_과제안내_학생용.md` 3절(AI가 읽어야 하는 값)·8절(평가), `server/index.js`, `server/db.js`, `server/ocr.js`를 읽는다.

## 수정 가능한 파일 (이 목록 밖은 건드리지 않음)

- `server/ocr.js` (T0의 빈 인터페이스를 채움. 시그니처 유지)
- `server/photo.js` (새 파일)
- `server/routes/ocr.js` (새 파일)
- `test/ocr.test.js` (새 파일)
- `scripts/ocr-eval.js` (새 파일)
- `docs/tasks/T1-progress.md` (끊길 때만)

`server/index.js`, `package.json`은 T0 소유라 수정하지 않는다. 라우터 연결 한 줄(`app.use('/api/ocr', ocrRouter)`, `/api` 404 핸들러보다 위)은 리뷰 후 코디네이터가 넣는다. 새 의존성은 추가하지 않는다 (express, multer, `@google/genai`, `node:crypto`만으로 충분).

## 만들 것

### 1. `server/ocr.js` — `readOdometer(buffer, mimeType)`

- 반환: 성공 `{ km: number, confidence: number }`, 실패·키 없음·타임아웃·API 오류 `null`. 예외를 밖으로 던지지 않는다.
- `GEMINI_API_KEY`가 없으면 API를 부르지 않고 바로 `null`.
- 모델: `process.env.GEMINI_MODEL || 'gemini-4-hydrogen'`. 시연 당일 코드 수정 없이 모델을 바꾸기 위한 환경 변수다.
- `@google/genai` SDK로 한 번 호출한다. 사진은 inline base64 이미지로, 응답은 `responseMimeType: 'application/json'`과 JSON 스키마로 받는다. SDK 사용법은 최신 문서를 확인한다.
  - 스키마: `{ odometer_km: integer | null, confidence: number (0~1) }`
- 프롬프트 요구 (한 번만 정확히 읽는 게 목표. 첫 AI 값으로 채점됨):
  - 읽을 값은 누적 주행거리 ODO 하나. 현재 속도(km/h), 주행 가능 거리(DTE / 주행가능, km), 구간 거리(TRIP A/B, 소수점이 흔함), 평균 연비, 시계, 외기 온도는 읽지 않는다.
  - 디지털 클러스터와 아날로그 바늘 계기판, LCD 세그먼트 표시, 사진 기울기·반사·흐림에 대응한다. 특정 차종이나 숫자 위치를 가정하지 않는다 (처음 보는 계기판도 같은 코드로 처리).
  - ODO 라벨이 있으면 그 옆 값을 쓴다. 라벨이 없으면 TRIP·DTE가 아닌, 소수점 없는 가장 큰 누적 거리 값을 고른다.
  - 확실하지 않으면 추측하지 말고 `odometer_km: null`, 낮은 confidence.
- 응답 검증: 정수가 아니거나 0 이하이거나 2,000,000 이상이면 `null`.
- 타임아웃 10초. 넘으면 `null` (사용자가 직접 입력).
- 키 값을 로그나 오류 메시지에 남기지 않는다.

### 2. `server/photo.js` — 사진 메타데이터

- `sha256(buffer)`: `node:crypto`로 16진 해시. 같은 사진 두 번 사용을 잡는 데 쓴다 (중복 판정 자체는 T2/T4가 함).
- `readExifTakenAt(buffer)`: JPEG APP1 EXIF에서 `DateTimeOriginal`(0x9003)를, 없으면 `DateTime`(0x0132)을 읽는다. 엔디언 두 가지(II/MM)를 처리한다. `OffsetTimeOriginal`이 있으면 그 오프셋을, 없으면 `+09:00`을 붙인 ISO 문자열(`2026-12-19T09:12:30+09:00`)을 돌려준다. EXIF가 없거나 PNG이거나 파싱에 실패하면 `null` (화면에서는 `미확인`). 업로드 시각과 섞지 않는다.
- 의존성 없이 직접 파싱한다. 짧게 쓰고, 잘못된 입력에 예외 대신 `null`.

### 3. `server/routes/ocr.js` — `POST /api/ocr/odometer`

- 요청: `multipart/form-data`, 필드 `photo` 하나. multer 메모리 저장, 최대 15MB, `image/*`만 허용. 사진이 없거나 이미지가 아니면 400 `{ error: "<한국어 메시지>" }`.
- 처리 순서: 해시·EXIF 계산 → `uploads/<해시 앞 16자>.<확장자>`로 저장 (같은 사진이면 같은 파일) → `readOdometer` 호출.
- 응답 200:
  ```json
  {
    "photo_path": "/uploads/ab12....jpg",
    "photo_hash": "<sha256>",
    "photo_taken_at": "2026-12-19T09:12:30+09:00 또는 null",
    "uploaded_at": "<서버 수신 시각 ISO>",
    "ai_km": 25086,
    "ai_confidence": 0.93,
    "odo_status": "미확인",
    "elapsed_ms": 1840
  }
  ```
- `odo_status`: 인식 실패(`null`)거나 confidence < 0.7이면 `확인 필요`, 그 외 `미확인`. 인식 실패 시 `ai_km`, `ai_confidence`는 `null`이다. 절대 0을 넣지 않는다.
- AI 실패도 200으로 답한다 (사진 저장과 메타데이터는 성공). 사용자는 바로 직접 입력으로 넘어간다.
- DB에는 쓰지 않는다. 운행 저장은 T2가 이 응답 값을 trips의 출발/도착 컬럼에 넣는다.
- 업로드 폴더 경로는 `server/index.js`와 같은 `<루트>/uploads`를 쓴다.

### 4. `scripts/ocr-eval.js` — 개발용 사진 일괄 확인

- `node scripts/ocr-eval.js [폴더]` (기본 `개발용/`). 폴더의 jpg/png마다 `readOdometer`를 부르고 `파일명 | km | confidence | ms`를 표로 출력, 마지막에 성공 수와 평균·최대 ms.
- `.env`는 `process.loadEnvFile()`로 읽는다 (없으면 무시). 키가 없으면 그 사실만 알리고 끝낸다.
- 정답 데이터는 없다. 출력 표를 보고 사람이 사진과 대조한다.

### 5. `test/ocr.test.js` (Gemini를 실제로 부르지 않음)

- `GEMINI_API_KEY`를 지운 상태에서 `readOdometer`가 `null`을 돌려준다.
- `readExifTakenAt`: 테스트 안에서 만든 최소 EXIF JPEG 버퍼(II, MM 각 1개)에서 시각과 오프셋을 읽고, EXIF 없는 버퍼와 깨진 버퍼에서는 `null`.
- 라우트: 테스트용 express 앱에 라우터를 붙여 작은 이미지 업로드 → 200, `odo_status: "확인 필요"`, `ai_km: null`, 해시 일치, 파일 존재. 사진 없이 요청 → 400. 테스트가 만든 업로드 파일은 지운다.
- `npm test` 전체(기존 health 테스트 포함)가 통과해야 한다.

## 제약

- 커밋하지 않는다. 끝나면 코디네이터가 리뷰하고 커밋한다.
- `.env`를 만들거나 읽어서 출력하지 않는다. API 키를 출력하거나 파일에 쓰지 않는다.
- `개발용/`, `차량관리솔루션 개발양식/`, 명세 파일, `.gitignore`는 수정 금지. 개발용 사진은 테스트 픽스처로 복사하지 않는다 (공개 저장소 금지 자료).
- 새 의존성, TypeScript, ORM 금지.
- 사진의 숫자 위치를 코드에 하드코딩하거나 파일명·차종별 분기를 두지 않는다.

## 완료 증거 (작업 끝에 결과를 그대로 보고)

1. `npm test` 통과 출력 (전체)
2. `GEMINI_API_KEY`가 환경에 있으면 `node scripts/ocr-eval.js` 출력 표 전체 (13장). 없으면 "키 없음으로 생략"이라고 적는다
3. 키가 있으면 `gemini-4-hydrogen`과 `GEMINI_MODEL=gemini-4-neon`으로 각각 돌린 성공 수와 평균 ms 비교 (모델 id가 거부되면 그 오류 그대로)
4. 프롬프트 전문과 JSON 스키마 (리뷰용)
5. 만든 파일 목록과 각 한 줄 설명. 진행 중 끊기면 `docs/tasks/T1-progress.md`에 완료·남은 일·다음 단계를 적는다
