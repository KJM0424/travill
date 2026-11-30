# CLAUDE.md

Travill: 여행 영수증을 AI로 읽고, 일행이 링크 하나로 함께 보는 정산 서비스. 설계는 `docs/design.md`가 기준이다. 작업 전에 먼저 읽는다.

## 절대 규칙

1. **사진을 남기지 않는다.** 영수증 사진과 그 바이트를 DB, 디스크, 로그, 예외 메시지에 쓰지 않는다. 기록에는 지문(HMAC)과 크기만 쓴다.
2. **토큰과 키를 남기지 않는다.** 여행 토큰 원문은 DB와 로그에 쓰지 않는다(해시만). API 키는 `.env`와 배포 환경 변수에만 둔다. `.env.example`에는 이름만 적는다.
3. **`docs/design.md` 7장의 API 계약을 바꾸지 않는다.** 화면과 백엔드가 이 계약으로 따로 만들어진다. 바꿔야 하면 멈추고 묻는다.
4. **`backend/core/`는 고치지 않는다.** 1차 프로젝트에서 검증한 계산 코드다. 새 인식기 파일을 더하는 것만 예외다.
5. **실제 개인정보를 쓰지 않는다.** 테스트와 예시는 지어낸 이름과 계좌만 쓴다.

## 구성

- `backend/`: Python 3.14, FastAPI, pydantic v2, httpx, Anthropic SDK, Pillow, pytest
- `web/`: Next.js(App Router), TypeScript, Tailwind
- `supabase/`: 테이블과 함수 SQL

## 명령

```bash
cd backend && python3.14 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd backend && .venv/bin/pytest -q
cd backend && REPO=memory RECOGNIZER=mock .venv/bin/uvicorn app.main:app --reload
cd web && npm install && npm run dev
cd web && npm run build
```

## 작업 방식

- 자기 트랙의 폴더만 고친다(`docs/design.md` 11장).
- 테스트를 먼저 쓴다. 키 없이 도는 테스트가 기본이고, 실제 호출에는 `@pytest.mark.live`를 붙인다.
- 외부 호출(Claude, Supabase)에는 반드시 시간제한을 건다.
- HTTP 오류는 `AppError(status_code, error_code, message)`로 낸다. `message`는 사용자에게 보여 줄 한국어 문장이고 입력 내용을 넣지 않는다.
- 예외를 로그에 남길 때는 종류와 위치만 쓴다(`str(exc)`에는 입력이 실릴 수 있다).
- 타입 힌트를 쓰고 공개 함수에는 한 줄 독스트링을 단다.
- 커밋은 작게, 제목은 `feat:`, `fix:`, `test:`, `docs:`로 시작하는 한국어. 끝에 `Co-Authored-By: Claude <noreply@anthropic.com>`. push하지 않는다.
- 화면의 글은 해요체, 이모지는 쓰지 않는다.
- 문서에 없는 판단이 필요하면 추측하지 말고 멈추고 묻는다. 단, 마감(12/1 09:50)이 가까우므로 사소한 선택은 스스로 정하고 보고에 적는다.
