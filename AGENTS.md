# Project Rules

Read by Claude Code (via CLAUDE.md), Antigravity (AGENTS.md), and Orca workers.
Copy this file into the root of each new project. Fill in the Project section.

## Project

- Name: Corporate vehicle logbook automation (법인차량 운행일지 자동화)
- Event: AX Hackathon, 2026-12-19, session 2. Client: Enscape P&C team.
- Purpose: Employees photograph the dashboard at departure and arrival; AI extracts the odometer reading and records the trip. Corporate vehicle reservations in the same service.
- Source of truth for requirements: `차량관리솔루션 개발양식/차량관리_AI_해커톤_과제안내_학생용.md` (official participant guide; wins on conflict) and `gemini-code-1797642830976.md` (feature IDs M/W/O). Read both before any task.
- Deadlines: evaluation data arrives 16:00, submission closes 16:20, demo 16:30. The deployed service must open without login.
- Stack: one Node 24 app. Server: Express + built-in `node:sqlite` (file `data/app.db`) + multer (dashboard photo upload) + exceljs (fill the provided logbook and personal-vehicle expense `.xlsx` templates). Web: React + Vite (JavaScript, no TypeScript), served by Express through Vite middleware in dev. Mobile = the same web app's `/m/*` pages, built for phone browsers (camera via `<input type="file" accept="image/*" capture="environment">`); no native app. Odometer AI: one Gemini API call in `server/ocr.js` through the `@google/genai` SDK. Send the dashboard photo as inline image data and request structured JSON (`responseMimeType: 'application/json'` with a JSON schema) containing the odometer reading (km, integer) and a confidence. Do not confuse the odometer with the trip meter (TRIP A/B). Model: `gemini-4-hydrogen` for speed (confirm the id in Google AI Studio). Key: `GEMINI_API_KEY` in `.env`; `.env` is in `.gitignore` and is never committed or printed; on the deployed host it is set as an environment variable. With no key or on API error, `ocr.js` returns `null` and the user types the fields.
- Install / run / test commands:
  - Install: `npm install`
  - Run (dev, one process, port 3000): `npm run dev` → web `http://localhost:3000`, mobile `http://<PC-LAN-IP>:3000/m`
  - Run (demo build): `npm run build && npm start`
  - Test: `npm test` (`node --test`, server API tests in `test/`)
- Folders that must not be edited by agents: `.git/`, the spec files, `개발용/` (13 departure-only dashboard photos, one per vehicle; no arrival photos), `차량관리솔루션 개발양식/` (logbook `.xlsx` template + PDF sample, personal expense `.xlsx` template + PDF sample, participant guide).
- Provided data must never be pushed to the public repo: add `개발용/`, `차량관리솔루션 개발양식/`, `data/`, uploads and `.env` to `.gitignore`. Not yet received: org-chart API spec (employee name + department), planning PPT, corporate vehicle list, design guide.
- Shared files owned by T0 only (others import, never edit): `package.json`, `package-lock.json`, `server/index.js`, `server/db.js`, `web/src/App.jsx`, `web/src/api.js`, `web/src/styles.css`.
- Workers do not commit. The coordinator reviews and commits.

## Priorities (in order)

1. Every required feature works: mobile `M-01`–`M-05`, web `W-01`–`W-06`. Judges count finished required features.
2. Speed: judges measure time and number of taps to process one trip. Odometer AI, list queries, and Excel generation respond with minimal delay.
3. Error handling (judges test "reservations overlap" and wrong values):
   - Overlapping reservations are blocked on the server, not only in the UI, with a clear message on screen.
   - AI misreads (wrong digits or failed recognition) can be corrected by hand by the user or admin and re-confirmed.
   - Empty values are validated.
4. Optional features `O-01`–`O-03` are in scope and will all be built. They start once the shared data model and the first end-to-end trip work, on files that do not touch the required features. If time runs short, cut them in reverse order (O-03 first). Judges use them only as a tiebreaker.
   - O-01 Fuel receipt (mobile): Gemini reads fuel amount (L), fuel cost, and card type (corporate / personal) from the receipt photo, in `server/ocr.js` with its own schema. The user confirms before saving.
   - O-02 Maintenance alerts (web admin): engine oil and tire replacement history per corporate vehicle; show an alert when cumulative distance since the last replacement reaches the threshold; entering a replacement date resets that item's cumulative distance.
   - O-03 Vehicle operations (web admin): per vehicle, total distance, trip count, users, usage periods, fuel amount, fuel cost, and corporate vs personal card split.
5. Final demo uses unseen photos: arrival photos for the known dashboards, and a departure+arrival pair from a dashboard type never shown. Recognition must work with no code change and no user-marked digit position. Accuracy is judged on the first AI value before any user correction.

## Internal LLM (bonus points)

- From 15:00 the organizers hand out a key for the company LLM. Swapping the service's AI to it and showing the result in the final demo earns bonus points. Keep developing on Gemini until then; the server handles one request at a time, so do not use it for development or batch evaluation.
- Details in `사내_LLM_API_학생_안내.md` (provided, not committed): OpenAI-compatible `http://192.168.51.238/llm/v1/chat/completions`, model `qwen3.5:27b` only, text + image input, ~32k tokens, `reasoning_effort: "none"` (thinking on is ~10x slower), `response_format: {type: "json_schema", ...}` supported. Reachable only on the venue Wi-Fi `enscape24`, plain HTTP.
- Code: `server/ocr.js` picks the provider from `AI_PROVIDER` (`gemini` default | `local`). Local uses built-in `fetch` (no new dependency) with `LLM_BASE_URL`, `LLM_KEY`, `LLM_MODEL=qwen3.5:27b`, a 60 s timeout, no automatic retry loop. Same prompt, same `{ km, confidence } | null` contract. Resize photos to a 1600 px long edge in the browser before upload (helps both providers).
- Consequence for hosting: a cloud host cannot reach this server. For the demo, run the app on a laptop connected to `enscape24` and expose it with a tunnel for the public URL.
- Never commit or print `LLM_KEY`. Do not send personal data to it (unencrypted HTTP).

## Participant guide requirements (must have)

- Camera capture and existing-file upload both supported. Departure/arrival date-time auto-recorded but editable.
- Read only the odometer (ODO, km). Not speed, range, TRIP A/B, average fuel economy.
- Store three things separately: original photo, first AI value, user-confirmed final value.
- Unreadable → status `확인 필요`, offer retake or manual entry. Never save failed recognition as 0 km.
- Trip info: destination; if refueled, fuel L, amount, card (법인/개인), receipt attachment (manual entry is required; receipt auto-read is an extension).
- Personal vehicle evidence: departure, waypoint (optional), destination, work document number, photo capture time from EXIF. No EXIF time → `미확인`, kept distinct from upload time. Corporate vehicles need no capture time.
- Admin: filter by vehicle / user / period, edit records; detail shows both photos, first AI value, final value.
- Admin warnings: AI value ≠ final value (show both); arrival ODO < departure ODO; arrival time before departure; duplicate trip or the same photo used twice (hash) → duplicate / 0 km notice.
- Excel: keep both templates' formatting and column order; reopen the output to verify computed values and totals. Logbook sheet title is per vehicle (`업무용 차량 운행기록부 (번호 / 차종)`), data rows 5–31, columns A–L. Expense sheet: header A3–C4, rate in R6 (default 190 원/km, admin-editable), data from row 10, J = R6×I, P = SUM(J:O); dropdown lists on sheet `목록`. Work document number has no column; show it in trip detail.
- Mismatch between a vehicle's previous arrival ODO and next departure ODO: show both for comparison (rule undecided by client). State any demo assumptions (rate, approval flow) in the presentation.
- Excluded: live GPS tracking. Demo order: trip registration → Excel first, then explain reservation / maintenance / stats.
- External AI: use only within the scope the organizers approved; confirm Gemini use with staff.

## UX goal: photo in, almost everything done

- Departure: open → vehicle and project prefilled → take dashboard photo → confirm → "출발". Arrival: open the active trip → destination → take photo → confirm → "도착". About 3 taps each when nothing needs fixing.
- AI analysis starts the moment the photo is taken. While it runs, the user sees the other prefilled fields, not a blank spinner.
- Prefilled defaults the user can change in one tap:
  - Vehicle: today's reserved corporate vehicle, else the last used vehicle.
  - Project: the last used project.
  - Departure place: the last trip's destination, else the office.
- Computed, never typed: distance = arrival reading − departure reading.
- Highlight only what needs a look: low AI confidence, arrival reading lower than departure, or an unusually large jump.
- The user confirms the reading before saving. One confirm tap per photo.

## Automation everywhere

Rule: the system fills, computes, checks, and links; people only confirm or fix what is flagged. Never skip a confirmation the spec requires.

- Reservation → trip: project and destination are entered once at reservation time. When the reserved slot starts, the mobile home screen shows that reservation as "운행 시작" with vehicle, project, and destination already set.
- Trip times: departure and arrival times come from the moment each photo is taken (photo EXIF time if present, else upload time). Not typed.
- Odometer continuity (corporate vehicles): the expected departure reading is the vehicle's last arrival reading. If the AI reading differs, flag it ("기록 누락 가능") instead of silently accepting it.
- AI checks run on save: low confidence, arrival < departure, distance far above the vehicle's usual trip, reading ≠ expected continuity. Each failed check becomes a visible flag with a reason.
- Admin trip review: records with no flags are grouped as "검토 완료 가능" and confirmed in bulk with one click. Flagged records are listed first with the reason and the photo next to the reading for quick correction. Admin confirmation stays a human action.
- Reservations: when the requested slot overlaps, the server rejects it and the screen offers the nearest free time for that vehicle and other free vehicles for that time, each selectable in one tap.
- Excel: one click exports exactly what the current filter shows, in the provided logbook template. The personal-vehicle expense sheet fills itself from the recorded trips and expenses.
- Fuel receipt (O-01): after reading, it is linked automatically to the current or most recent trip's vehicle and date; card type comes from the receipt.
- Maintenance (O-02): cumulative distance per item updates from recorded trips without input; alerts appear on the admin home when a threshold is reached.
- Operations stats (O-03): computed from trips and fuel records. No manual input.

## Scoring

- Practical fit (40): matches the P&C team's real work flow and the provided data templates.
- Usability (40): usable at work immediately.
- Presentation (20): 5-minute talk + 2-minute Q&A. Show the live screen, not slides.

## Domain rules

- Excel exports follow the provided templates exactly (column order, headers, format). Do not invent a layout.
- Odometer readings from AI start as `미확인` (unconfirmed); unreadable ones are `확인 필요`. Only an admin sets `확인` (confirmed). Distance = arrival reading − departure reading; reject negative values.
- Personal vehicles add fuel and toll expenses; corporate vehicles do not.
- Reservations: show availability per vehicle; create, change, cancel; check the reserver; block overlapping time ranges for the same vehicle. Admins can cancel any reservation.
- Projects come from the provided API. Corporate vehicles come from the provided list. Do not hard-code them.

## Design tokens

- Primary `#003B90`: only for main buttons, selected states, and emphasized text.
- Background `#EDF1F6`, solid. No gradients.
- Panels: translucent glass (glassmorphism), `border-radius: 18px`.
- Buttons: rounded rectangle, `border-radius: 12px`. Height 38px on web, 52px on mobile.
- Status badges: pill shape, with success / info / warning / danger colors.
- Font: `Pretendard`, fallback `Noto Sans KR`.
- Do not use: gradient backgrounds, opaque white cards, pill-shaped buttons, underline tabs or menus, emoji icons, dark mode.
- Exact color, type size, and spacing values are in `enscape_design_guide.md` (provided, not committed). It wins over the tokens above.

## Role split

- Implementer and reviewer must be different models. The same model must not approve code it wrote.
- Claude designs, writes task specs, and makes the final call.
- Default implementer: Gemini 4 Neon, high effort. Use it for repo-level edits, debugging, refactoring, and everyday features.
- Complex architecture, security review, and cross-module investigation: Gemini 4 Neon, Xhigh effort.
- Fast iteration on a clear task, adding tests, and conversion scripts: Gemini 4 Hydrogen.
- Security, auth, payment, and data-deletion changes: Claude Opus 5.5 at high effort implements, and a human approves.
- Free-model output is not merged until verified by tests or by a review from another model.
- Only one worker may hold write access to a given set of files at a time.
- Every task spec states: goal, files that may be edited, constraints, completion evidence, and the assigned model with the reason.
- Gemini 4 Argon has been removed. Do not assign it.

## When quota runs out

- If a worker stops because of quota or an interruption, retry the same task with another model using `--retry-of`.
- Every worker writes a progress file in the workspace (done, remaining, next step). A replacement worker reads that file first.
- Do not repeat the same retry for the same cause. After 3 failed attempts, report to the user.
