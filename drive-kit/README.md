# 세션 2 공동개발 시작점

**디자인 기준은 [HANDOFF.html](HANDOFF.html) 하나입니다.** 기존 간이 레이아웃을 폐기하고 최종 Drive_Review 원본을 그대로 넣었습니다. 파일을 내려받아 브라우저에서 열면 33개 시나리오, 57개 시안과 높이별 스크롤을 볼 수 있습니다. 이미지 내부 버튼은 정적입니다.

**기능과 API는 [SPECS.html](SPECS.html)** 에서 S번호로 검색합니다. 이 문서의 레이아웃은 제품 화면에 적용하지 않습니다. 저장소 루트에서 `node drive-kit/tools/extract.mjs`를 실행하면 57장을 해시 검증한 후 `drive-kit/.design/S01.png`부터 S57까지 추출합니다. 담당 화면을 이미지로 열어 확인하고 React 구현 캡처와 대조하세요. .design은 커밋하지 않습니다.

## 이미 작업 중인 팀원

원본 교체 전 체크아웃에는 이전 간이 시안이 남아 있을 수 있습니다. 기존 기능 브랜치에서 저장소 루트를 열고 다음 명령으로 시안과 명세를 열 별도 worktree를 만듭니다.

```sh
git fetch origin chore/drive-team-kit
git worktree add --detach ../ax-design FETCH_HEAD
node ../ax-design/drive-kit/tools/extract.mjs
```

`../ax-design/drive-kit/HANDOFF.html`을 브라우저에서 열거나 `../ax-design/drive-kit/.design/Sxx.png`에서 담당 화면을 확인합니다. 이미 시안 확인용 worktree가 있다면 그곳의 작업 트리가 깨끗한지 확인하세요. `git -C ../ax-design fetch origin chore/drive-team-kit` 후 `git -C ../ax-design switch --detach FETCH_HEAD`를 실행하고 다시 추출합니다.

실행 중인 에이전트에는 아래 지시를 전달하고, 수정은 기존 기능 브랜치에서 이어갑니다.

> 현재 작업 파일은 보존해. PR #1의 최신 `chore/drive-team-kit`을 별도 worktree로 열고 `extract.mjs`로 꺼낸 담당 S번호 PNG를 디자인 기준으로 써. 기능·화면 전환·API는 `SPECS.html`과 `contracts/`를 보고, 기존 구현에서 원본과 다른 부분만 수정해.

## 역할 하나 선택 → 해당 프롬프트 복사

|작업|소유 범위|작업 지시서|
|---|---|---|
|T0 통합|공통 파일, DB, 라우팅, 계약, 병합|[T0](prompts/T0.md)|
|T1 모바일|직원, 예약, 계기판, 개인 경비|[T1](prompts/T1.md)|
|T2 웹|사원 및 관리자, 검토, 내보내기 UI|[T2](prompts/T2.md)|
|T3 서버|차량·예약·운행·검증 API|[T3](prompts/T3.md)|
|T4 AI·확장|사진·Gemini·선택 기능|[T4](prompts/T4.md)|
|T5 정산|경비·주유·단가·ExcelJS|[T5](prompts/T5.md)|

인원 수와 무관하게 작업 단위로 배정합니다. 4명이면 T0+T3, T1, T2+T5, T4를 추천합니다. [구조](ARCHITECTURE.md) · [API 계약](contracts/openapi.json) · [화면 원본 데이터](contracts/screens.json) · [PR 양식](PR.md).

## Git 작업

이 팩이 main에 합쳐지기 전에는 아래처럼 개발팩 브랜치를 공통 출발점으로 씁니다. **이미 clone했다면 첫 두 줄은 생략**합니다. 변경 중인 작업은 그대로 두고 별도 worktree에서 작업합니다.

```sh
git clone https://github.com/tmdrn1019-cpu/homeground-ax-hackathon.git
cd homeground-ax-hackathon
git fetch origin
git worktree add ../ax-t1 -b feat/t1-mobile origin/chore/drive-team-kit
cd ../ax-t1
node drive-kit/tools/board.mjs
node --test drive-kit/starter/rules.test.mjs
```

각자 t1-mobile을 t0-core, t2-web, t3-api, t4-vision, t5-export 등으로 교체합니다. 팩 병합 후에는 origin/main에서 시작합니다. T0가 앱 뼈대를 먼저 통합한 뒤 각 브랜치에 반영합니다. 병합 전 PR base는 chore/drive-team-kit, 병합 후 main입니다. 작업자가 동일 파일을 동시에 편집하지 않습니다.

작업 에이전트는 커밋하지 않습니다. 담당 코디네이터가 변경을 검토한 뒤 아래 예시처럼 파일을 지정해 커밋합니다. 실제 존재하는 경로만 추가하세요.

```sh
git status --short
git add web/src/mobile drive-kit/progress/T1.md
git diff --cached --check
git diff --cached --stat
git commit -m "feat(M-02): connect S12-S17 trip flow"
git push -u origin HEAD
```

GitHub에서 Compare & pull request → [PR 양식](PR.md) 복사 → 다른 검토자 배정 → 테스트 후 코디네이터가 병합. force push 금지. GitHub 쓰기 권한은 소유자가 부여합니다. 별도 계정이나 토큰을 공유하지 않습니다.

## 무엇이 실행되는가

- Node 24만으로 위 두 명령 실행 가능. starter는 순수 도메인 함수·SQLite 초기 스키마·fetch 모듈입니다. Express 서비스 자체는 T0~T5 통합 대상입니다.
- 이전 Python 코드는 [reference/fastapi](reference/fastapi)에 격리했습니다. 동작 비교 전용입니다. 팀 앱에 Python을 추가하거나 같은 DB를 공유하지 마세요.
- 공식 양식 없는 CI는 임시 데이터만 씁니다. 테스트 예시는 [tools/ci-example.yml](tools/ci-example.yml)입니다. 자동 실행은 T0가 기존 파이프라인과 통합할 때 활성화합니다.
- 계약을 바꾸면 T0가 screens.json과 openapi.json을 동시 수정하고 node drive-kit/tools/board.mjs --write 후 HTML도 함께 커밋합니다. FastAPI 계약 비교는 최초 기준선에서만 일치합니다.
