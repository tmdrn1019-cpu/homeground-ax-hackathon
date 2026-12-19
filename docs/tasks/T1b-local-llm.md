# T1b 사내 LLM 전환 (AI_PROVIDER)

담당 모델: Antigravity Gemini 4 Hydrogen. 이유: 기존 `readOdometer`에 두 번째 경로를 붙이고 가짜 fetch 테스트를 쓰는, 범위가 분명한 빠른 작업 (AGENTS.md Role split). 리뷰는 Claude (구현 모델과 다름).

## 목표

`server/ocr.js`가 환경 변수 `AI_PROVIDER`(`gemini` 기본 | `local`)로 AI를 고른다. 15:00에 사내 LLM 키를 받으면 코드 수정 없이 `.env`만 바꿔 시연한다 (가산점). 호출하는 쪽(`server/routes/ocr.js`)은 바뀌지 않는다.

시작 전에 `AGENTS.md`의 "Internal LLM (bonus points)", `docs/tasks/T1-odometer-ai.md`, `server/ocr.js`, `test/ocr.test.js`를 읽는다. `사내_LLM_API_학생_안내.md`(제공 자료, 커밋 안 됨)가 있으면 요청 형식을 확인한다.

## 수정 가능한 파일 (이 목록 밖은 건드리지 않음)

- `server/ocr.js`
- `.env.example` (변수 이름만 추가, 값은 `LLM_MODEL=qwen3.5:27b`와 `AI_PROVIDER=gemini`만 채움)
- `test/ocr-provider.test.js` (새 파일)
- `docs/tasks/T1b-progress.md` (끊길 때만)

브라우저 사진 축소(긴 변 1600px)는 이 작업이 아니다. 모바일 화면을 맡은 T2가 `web/src/pages/mobile/`에서 하고, 서버는 T1에서 이미 원본 `photo` + 축소본 `ai_image`를 받는다. 웹 파일과 `server/routes/ocr.js`는 건드리지 않는다.

## 만들 것 (`server/ocr.js`)

- `readOdometer(buffer, mimeType)`의 시그니처와 반환 `{ km, confidence } | null`은 그대로. 예외를 밖으로 던지지 않는다.
- `AI_PROVIDER`: 없거나 `gemini`면 지금의 Gemini 경로, `local`이면 사내 LLM 경로. 그 밖의 값은 호출 없이 `null`과 `getLastOcrError()`에 이유.
- 프롬프트는 `ODOMETER_PROMPT` 하나를 두 경로가 같이 쓴다. 응답 해석도 `parseOdometerResponse` 하나를 같이 쓴다.
- local 경로:
  - 내장 `fetch`로 `POST ${LLM_BASE_URL}/chat/completions` (끝의 `/` 중복 처리). 헤더 `Authorization: Bearer ${LLM_KEY}`, `Content-Type: application/json`.
  - 본문:
    ```json
    {
      "model": "<LLM_MODEL, 기본 qwen3.5:27b>",
      "messages": [{ "role": "user", "content": [
        { "type": "text", "text": "<ODOMETER_PROMPT>" },
        { "type": "image_url", "image_url": { "url": "data:<mimeType>;base64,<...>" } }
      ]}],
      "temperature": 0,
      "reasoning_effort": "none",
      "response_format": { "type": "json_schema", "json_schema": {
        "name": "odometer", "strict": true,
        "schema": { "type": "object",
          "properties": { "odometer_km": { "type": ["integer", "null"] }, "confidence": { "type": "number" } },
          "required": ["odometer_km", "confidence"], "additionalProperties": false }
      }}
    }
    ```
  - 응답의 `choices[0].message.content`를 `parseOdometerResponse`로 해석.
  - 타임아웃 60초 (`AbortController`). 자동 재시도 없음: 실패하면 한 번에 `null`.
  - `LLM_BASE_URL`이나 `LLM_KEY`가 없으면 호출 없이 `null`.
  - HTTP 오류, JSON 아님, 형식 오류 모두 `null`. `getLastOcrError()`에는 상태 코드와 짧은 이유만, 키는 지운다 (기존 `sanitizeErrorMessage` 재사용).
- 새 의존성 금지.

## 테스트 (`test/ocr-provider.test.js`)

사내 LLM 서버는 한 번에 1건만 처리한다. **개발·테스트 중 실제 사내 LLM이나 Gemini를 호출하지 않는다.** `globalThis.fetch`를 가짜로 바꿔 호출을 기록하고, 테스트가 끝나면 원래대로 돌린다. 환경 변수도 테스트마다 설정하고 되돌린다.
- `AI_PROVIDER` 미설정 + 가짜 `GEMINI_API_KEY`: 가짜 fetch가 받은 URL이 Google 쪽이고 `LLM_BASE_URL`이 아님 (Gemini 경로). SDK가 전역 fetch를 쓰지 않아 이 방법이 안 되면, 그 사실과 대신 쓴 방법을 보고한다.
- `AI_PROVIDER=gemini`: 같은 결과.
- `AI_PROVIDER=local`: fetch 1회, URL `${LLM_BASE_URL}/chat/completions`, `Authorization` 헤더, 본문의 `model`, `reasoning_effort: "none"`, `response_format.type: "json_schema"`, `data:image/...;base64,` 이미지 확인. 가짜 응답 `{"odometer_km":25086,"confidence":0.9}` → `{ km: 25086, confidence: 0.9 }`.
- local 실패: HTTP 500, 내용이 JSON 아님, `odometer_km: null`, fetch가 AbortError로 거부 → 각각 `null`이고 fetch는 정확히 1회 (재시도 없음). 오류 메시지에 키 문자열이 없음.
- local 설정 누락(`LLM_BASE_URL` 또는 `LLM_KEY` 없음): fetch 0회, `null`.
- 알 수 없는 `AI_PROVIDER`: fetch 0회, `null`.
- `npm test` 전체 통과.

## 제약

- 커밋하지 않는다. 끝나면 코디네이터가 리뷰하고 커밋한다.
- `.env`를 만들거나 읽어서 출력하지 않는다. `LLM_KEY`, `GEMINI_API_KEY`를 출력하거나 파일에 쓰지 않는다.
- `AGENTS.md`, `.gitignore`, 제공 문서, `개발용/`, `차량관리솔루션 개발양식/`, 명세 파일 수정 금지.
- 다른 워커(T2)가 같은 작업 트리에서 `server/routes/`, `web/src/pages/mobile/`, `test/trips.test.js`를 고치는 중이다. 그 파일들은 건드리지 않는다. `npm test`가 T2의 미완성 테스트 때문에 실패하면 `node --test test/ocr.test.js test/ocr-provider.test.js test/health.test.js` 결과를 함께 보고한다.

## 완료 증거 (작업 끝에 결과를 그대로 보고)

1. `npm test` 통과 출력 (위 예외 시 대체 명령 출력도)
2. `AI_PROVIDER` 값(미설정, `gemini`, `local`, 알 수 없는 값)마다 어느 경로를 탔는지 보여 주는 테스트 이름과 결과
3. local 요청 본문 예시 (가짜 fetch가 받은 것, 이미지 base64는 앞 30자만)
4. 바꾼 파일 목록과 각 한 줄 설명
