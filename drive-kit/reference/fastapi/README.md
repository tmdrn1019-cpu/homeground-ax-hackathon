# 이전 작업 코드 · 로컬 비교용

이 디렉터리에서 Python 3.12 가상환경을 활성화합니다. Windows PowerShell 예시입니다.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
$env:DRIVE_DEMO="1"
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

macOS/Linux는 python3 -m venv .venv 후 source .venv/bin/activate, python -m pip install -r requirements.txt, python -m unittest discover -s tests -v, DRIVE_DEMO=1 python -m uvicorn backend.main:app --host 127.0.0.1 순서입니다.
http://127.0.0.1:8000/docs 에서 X-Demo-User 1 또는 2는 직원, 3은 관리자입니다. 이 헤더는 누구나 변경할 수 있어 인증 수단이 아닙니다. 외부 노출·실데이터 사용 금지. OCR은 null 수동 입력입니다. 사진은 로컬 SQLite에 보관됩니다. 실제 템플릿 출력 테스트는 이 폴더의 local/corporate.xlsx, local/personal.xlsx에 각 양식 복사본을 두고 실행합니다. 없으면 통합 테스트는 임시 양식으로 동작하고 실제 다운로드는 503입니다. 개인 양식 x14는 저장 후 복구하며 원본과 목록 규칙을 비교합니다. Excel 실제 인쇄·재계산은 별도 검수합니다. 초과 행·단가 혼합은 409, 필터는 월·일 단위로 제한됩니다.
