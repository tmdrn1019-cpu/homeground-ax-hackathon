# 배포 가이드 (`DEPLOYMENT.md`)

본 서비스는 **A. Oracle Cloud VM 단일 서버 배포(권장)** 와 **B. Vercel 프론트엔드 + 외부 Express API 분리 배포** 두 가지 방식을 모두 지원합니다.

> **주의**: Vercel Serverless Functions의 임시 파일시스템에는 SQLite DB(`data/app.db`)와 업로드 사진(`uploads/`)을 영구 저장하지 마세요. 영속 저장소가 필요한 백엔드는 반드시 VM/컨테이너 서버에서 실행합니다.

---

## A. Oracle Cloud VM 단일 서버 배포 (Docker Compose 권장)

Express 단일 Node 24 프로세스가 `/api/*`와 React 프로덕션 빌드(`dist/`)를 함께 제공합니다.

### 1. 사전 준비
- Oracle Cloud Compute VM (Ubuntu 22.04/24.04, Docker & Docker Compose 설치)
- 방화벽(OCI Security List 및 VM `ufw`/iptables)에서 `3000` (또는 Nginx 리버스 프록시 `80/443`) 오픈

### 2. 환경변수 설정 (`.env`)
```bash
cp .env.example .env
# .env 편집:
# NODE_ENV=production
# PORT=3000
# DB_PATH=/app/data/app.db
# UPLOAD_DIR=/app/uploads
# SEED_DEMO=1
# GEMINI_API_KEY=<운영진 승인된 키>
# GEMINI_MODEL=gemini-2.5-flash
# ALLOWED_ORIGINS=https://your-domain.example
```

### 3. 공식 엑셀 양식 배치 (로컬 전용, Git 미포함)
서버 호스트의 `./templates/` 폴더에 공식 `.xlsx` 양식 2종을 배치하고 `TEMPLATES_DIR=/app/templates`를 설정하면 공식 양식을 복제해 출력합니다.

### 4. 빌드 및 실행
```bash
docker compose up -d --build
docker compose ps
curl http://localhost:3000/health
```

- 영속 볼륨: `./data:/app/data` (SQLite WAL DB), `./uploads:/app/uploads` (업로드 사진)
- 재시작 정책: `restart: unless-stopped`
- Healthcheck: 30초마다 `http://localhost:3000/health` 점검

### 5. Docker 없이 직접 실행 (systemd / pm2)
```bash
npm ci
npm run build
npm start
```

---

## B. Vercel 프론트엔드 분리 배포

프론트엔드 정적 빌드만 Vercel에 배포하고 API는 Oracle Cloud VM의 Express 서버로 연결합니다.

1. 백엔드 VM `.env`의 `ALLOWED_ORIGINS`에 Vercel 도메인 추가:
   ```env
   ALLOWED_ORIGINS=https://your-project.vercel.app
   ```
2. Vercel 프로젝트 설정:
   - Framework Preset: `Vite`
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Environment Variable:
     - `VITE_API_BASE_URL=https://api.your-domain.example/api`
3. 저장소 루트의 `vercel.json`이 SPA 라우팅(`/m/*`, `/employee`, `/admin`)을 `/index.html`로 rewrite합니다.

---

## 보안 및 운영 주의사항
- `.env`, `data/`, `uploads/`, `개발용/`, `차량관리솔루션 개발양식/`은 `.gitignore` 및 `.dockerignore`에 의해 Git 및 이미지에 포함되지 않습니다.
- `GEMINI_API_KEY`는 서버 환경변수에서만 읽으며, 클라이언트 번들에 노출되거나 로그에 출력되지 않습니다.
- 공개 데모 시에는 합성 데이터(`SEED_DEMO=1`)만 사용하고 실제 임직원 개인정보나 사내 원본 자료를 외부에 공개하지 않습니다.
