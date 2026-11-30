# Travill · 링크 하나로 함께 보는 여행 정산

여행 영수증을 AI로 읽고, 일행이 링크 하나로 함께 보는 정산 서비스다. 총무가 영수증을 올리면 친구들이 같은 링크에서 자기 몫을 확인하고, 빠진 결제를 표시하고, 송금 완료를 남긴다.

| | |
|---|---|
| 배포 주소 | https://travill.vercel.app · **예시 여행으로 둘러보기**로 영수증 없이 모든 화면을 볼 수 있다 |
| 백엔드 주소 | https://travill.onrender.com (`GET /health`). 무료 서버라 한동안 쓰지 않으면 첫 요청이 느리다 |
| 시연 영상 | 배포 뒤 추가 |
| 발표 자료 | 배포 뒤 추가 |
| 문서 | 기획 [`PRD.md`](PRD.md) · DB [`db.md`](db.md) · 설계 [`docs/design.md`](docs/design.md) · 안정성 시연 [`docs/stability.md`](docs/stability.md) · AI 활용 기록 [`docs/ai-log.md`](docs/ai-log.md) |

## 왜 만들었나

1차 프로젝트 Travill(Streamlit, [github.com/KJM0424/travel-bill-wanted1](https://github.com/KJM0424/travel-bill-wanted1))은 영수증을 AI로 읽어 정산을 계산했다. 하지만 총무 혼자 쓰는 도구였다.

- 서버 저장소가 없다. 새로고침하면 정산이 사라져 정산 파일을 내려받아 두고 다시 불러와야 했다.
- 친구들은 총무가 복사해 준 메시지만 받는다. 자기 내역을 확인하거나 "난 그 카페 안 갔어"라고 고칠 길이 없다.
- 누가 돈을 보냈는지 총무가 따로 챙겨야 한다.

2차는 이것을 일행이 링크 하나로 함께 보는 정산방으로 바꿨다.

## 1차 대비 달라진 점

| 항목 | 1차 | 2차 |
|---|---|---|
| 화면 | Streamlit | Next.js(App Router, TypeScript, Tailwind) |
| 저장 | 없음(정산 파일 내려받기) | Supabase(Postgres) |
| 쓰는 사람 | 총무 혼자 | 총무 링크와 친구 링크 |
| 영수증 인식 | Gemini(배포판) | Claude(`claude-haiku-5-5`) |
| 송금 완료 표시 | 없음 | 송금마다 "보냈어요" 표시 |
| 뺀 것 | - | 회비형 정산, 지도와 여행 돌아보기 |

정산 계산 코드(`backend/core/`)는 1차에서 그대로 가져왔다.

## 쓰는 흐름

총무
1. 여행 이름, 날짜, 함께한 사람, 총무, 총무 계좌를 넣어 여행을 만든다.
2. 영수증 사진을 여러 장 고른다. 화면이 3장씩 동시에 올리고, AI가 가게 이름·결제 시각·금액을 읽어 결제를 만든다.
3. 결제 내역을 확인하고 금액, 결제한 사람, 참여자, 제외를 고친다. 영수증이 없는 결제는 직접 더한다.
4. 공유 탭에서 친구용 링크를 복사해 보낸다.
5. 정산 탭에서 정산을 확정한다. 확정 뒤에는 누가 보냈는지 송금마다 확인한다.

친구
1. 링크를 열고 내 이름을 고른다(브라우저에 기억한다).
2. 내가 낼 돈을 확인하고, 함께하지 않은 결제에 `빠졌어요`를 누른다(확정 전에만).
3. 확정 뒤 보낼 돈을 확인하고 `계좌 복사` 또는 `메시지 복사`를 한 뒤 송금하고 `보냈어요`를 누른다.

영수증 없이 전체 화면을 보려면 첫 화면의 `예시 여행으로 둘러보기`를 누른다. 예시 여행에는 사진을 올릴 수 없고, 그 밖의 수정은 된다.

## 구조

```
web/ (Next.js, Vercel)  ──HTTPS──▶  backend/ (FastAPI, Render)  ──▶  Supabase(Postgres)
  화면만. Supabase를 직접                 권한, 정산, 인식                  service role 키로 REST 호출
  부르지 않는다                              └──▶ Claude API(영수증 인식)
```

- 화면은 백엔드 API만 부른다. 여행 토큰은 주소의 프래그먼트(`#k=`)에서 읽어 `x-trip-token` 헤더로 보낸다.
- 백엔드가 토큰으로 역할(총무 `admin`, 친구 `member`)을 정하고 권한을 검사한다.
- DB는 모든 테이블에 RLS를 켜고 정책을 두지 않았다. 익명 키로는 읽기와 쓰기가 모두 막힌다.

### 폴더

| 경로 | 내용 |
|---|---|
| `backend/app/main.py` | 앱 생성, `x-request-id` 미들웨어, 처리하지 못한 예외를 고정 500으로 바꾸기, CORS, 라우터 등록 |
| `backend/app/config.py` | 환경 변수(pydantic-settings) |
| `backend/app/errors.py` | `AppError(status_code, error_code, message)` |
| `backend/app/auth.py` | `x-trip-token` → 역할. 토큰은 SHA-256 해시로만 비교 |
| `backend/app/schemas.py` | 요청·응답 모델 |
| `backend/app/service.py` | 저장된 행과 `core.schema.Trip` 사이 변환, 정산 계산, `TripView` 조립, 상태 규칙 |
| `backend/app/repo/` | 저장소 계약(`base.py`), 메모리 구현(`memory.py`), Supabase REST 구현(`supabase.py`) |
| `backend/app/routers/` | `trips`, `expenses`, `transfers`, `receipts` |
| `backend/app/recognition/` | 사진 한 장 인식(`service.py`), 인식 기록(`audit.py`), 요청 제한(`ratelimit.py`) |
| `backend/core/` | 1차에서 가져온 계산 코드(정산, 송금 짝짓기, 중복 찾기, 송금 메시지, 사진 정리, 인식기). `recognizer/claude.py`만 새로 더했다 |
| `backend/prompts/` | 인식 프롬프트 `v1.md`, `v2.md` |
| `backend/eval/` | 생성 영수증 13장, 정답표, 측정 스크립트, 결과 요약, 예시 여행 |
| `backend/tests/` | pytest |
| `web/app/` | 첫 화면(`/`), 여행 만들기(`/new`), 여행 화면(`/t/[tripId]`), PWA manifest |
| `web/components/` | 총무 화면(`AdminView`), 친구 화면(`MemberView`), 결제 내역 탭(`ExpensesTab`) |
| `web/lib/` | API 클라이언트(`api.ts`), 가짜 API(`fake-api.ts`), 토큰 주소(`link.ts`), 브라우저 기억(`local.ts`) |
| `supabase/001_init.sql` | 테이블, RLS, 확정 함수 |

### API

기본 경로 `/api`. 모든 응답에 `x-request-id` 헤더가 붙는다. 오류 본문은 `{"error_code": "...", "message": "한국어 문장"}`이다. 전체 계약은 [`docs/design.md`](docs/design.md) 7장에 있다.

| 메서드와 경로 | 권한 | 설명 |
|---|---|---|
| `GET /health` | 없음 | 상태, 인식기, 프롬프트 버전 |
| `POST /api/trips` | 없음 | 여행 만들기. 토큰 두 개를 한 번만 돌려준다 |
| `POST /api/demo-trip` | 없음 | 예시 여행을 하나 복사해 만든다 |
| `GET /api/trips/{trip_id}` | 둘 다 | `TripView`(여행, 사람, 결제, 중복 의심, 사람별 차액, 송금, 확정 준비 사유) |
| `POST /api/trips/{trip_id}/receipts` | 총무 | 사진 한 장(`file`)을 읽어 결제를 만든다 |
| `POST /api/trips/{trip_id}/expenses` | 총무 | 결제 직접 추가 |
| `PATCH /api/trips/{trip_id}/expenses/{expense_id}` | 총무 | 결제 수정 |
| `DELETE /api/trips/{trip_id}/expenses/{expense_id}` | 총무 | 결제 삭제(204) |
| `PUT /api/trips/{trip_id}/expenses/{expense_id}/participants/{member_id}` | 둘 다 | 참여 표시 `{"joined": true}` |
| `POST /api/trips/{trip_id}/finalize` | 총무 | 정산 확정 |
| `POST /api/trips/{trip_id}/reopen` | 총무 | 확정 취소(송금 표시도 지워진다) |
| `POST /api/trips/{trip_id}/transfers/{transfer_id}/sent` | 둘 다 | 송금 완료 표시 `{"sent": true}` |

## 실행 방법

### 백엔드

Python 3.14가 필요하다.

```bash
cd backend
python3.14 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env   # 값을 채운다. .env는 커밋하지 않는다
.venv/bin/uvicorn app.main:app --reload
```

키 없이 실행하기. 저장소를 메모리로, 인식기를 미리 저장한 결과(`tests/fixtures/receipts/`)로 바꾼다.

```bash
cd backend && REPO=memory RECOGNIZER=mock .venv/bin/uvicorn app.main:app --reload
```

| 환경 변수 | 설명 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API 키. 없으면 서버는 뜨고 사진 인식만 503 |
| `RECOGNIZER` | `claude`(기본), `gemini`, `mock` |
| `RECOGNIZER_MODEL` | 기본 `claude-haiku-5-5` |
| `PROMPT_VERSION` | 기본 `v2` |
| `RECOGNIZER_TIMEOUT_S` | 기본 20 |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `REPO=supabase`일 때 필요 |
| `SUPABASE_TIMEOUT_S` | 기본 10 |
| `LOG_HMAC_KEY` | 인식 기록의 사진 지문 키. `REPO=supabase`일 때 필요 |
| `WEB_ORIGINS` | CORS 허용 출처, 쉼표 구분. 기본 `http://localhost:3000` |
| `REPO` | `supabase`(기본) 또는 `memory` |
| `RECOGNIZE_DAILY_LIMIT` | 서버 전체 하루 인식 장수. 기본 300 |

`REPO=supabase`인데 `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LOG_HMAC_KEY` 중 하나가 비면 서버가 뜨지 않고 빈 변수의 이름만 남긴다.

### 화면

```bash
cd web
npm install
npm run dev        # http://localhost:3000
```

- `NEXT_PUBLIC_API_BASE`에 백엔드 주소를 넣는다(예: `web/.env.local`에 `NEXT_PUBLIC_API_BASE=http://localhost:8000`).
- 비워 두면 백엔드 없이 브라우저 안의 가짜 API(`web/lib/fake-api.ts`)로 돈다. 상태는 브라우저 `localStorage`에 둔다.

### 테스트

```bash
cd backend && .venv/bin/pytest -q          # 키 없이 돈다. 실제 호출 테스트는 기본으로 건너뛴다
cd backend && .venv/bin/pytest -m live     # 실제 Claude API 호출(키 필요)
cd web && npm test                         # vitest
cd web && npm run build
```

2026-12-01 이 저장소에서 백엔드 pytest 224개가 통과했다(`live` 1개는 건너뜀). 화면 vitest는 4개 파일 33개가 통과했다. `npm run build`는 이 문서를 쓰면서 돌려 보지 않았다.

### 측정

```bash
cd backend
.venv/bin/python -m eval.run_eval --prompt v1 --recognizer claude --source synthetic
.venv/bin/python -m eval.run_eval --prompt v2 --recognizer claude --source synthetic
```

`ANTHROPIC_API_KEY`, `RECOGNIZER_MODEL`, `RECOGNIZER_TIMEOUT_S`를 환경 변수에서 읽는다. 요약이 `backend/eval/results/`에 `.md`로 남는다.

### 배포

1. Supabase: 새 프로젝트의 SQL Editor에서 `supabase/001_init.sql`을 실행한다.
2. Render(백엔드): 루트 디렉터리 `backend/`, 시작 명령 `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, Python 3.14. 위 환경 변수를 넣고 `WEB_ORIGINS`에 Vercel 주소를 넣는다.
3. Vercel(화면): 루트 디렉터리 `web/`, 환경 변수 `NEXT_PUBLIC_API_BASE`에 Render 주소를 넣는다.

배포는 아직 하지 않았다. 위 절차는 `docs/design.md` 10장 기준이고 실제 배포로 확인하지 못했다.

## 평가 결과

`backend/eval/results/README.md`를 그대로 옮긴다.

- 인식기: `claude-haiku-5-5`, thinking 끔, 재시도 0, 시간제한 20초
- 평가셋: `eval/images/synthetic` 생성 영수증 13장, 정답표 `eval/ground_truth.json`
- 명령: `python -m eval.run_eval --prompt v1|v2 --recognizer claude --source synthetic`
- 핵심 3필드: 가게 이름, 결제 시각, 결제 금액이 모두 정답인 비율

| 프롬프트 | 핵심 3필드 | 가게 이름 | 결제 시각 | 결제 금액 | 문서 종류 | 평균 초 | 오류율 |
|---|---|---|---|---|---|---|---|
| v1 | 84.6% (11/13) | 92.3% | 100% | 92.3% | 100% | 2.17 | 0% |
| v2 | 92.3% (12/13) | 92.3% | 100% | 100% | 100% | 2.07 | 0% |

틀린 건
- v1 `s07.png` 결제 금액: 정답 96000, 인식 87273(공급가액을 읽음). v2의 "공급가액은 결제 금액이 아니다" 규칙으로 고쳐졌다.
- v1·v2 `s08.png` 가게 이름: 정답 "인디고인디드", 인식 "인디고인디디"(한 글자).

v2에서 더한 규칙(`backend/prompts/v2.md`의 "결제 금액과 결제 일시" 절)
- `결제금액`, `받을금액`, `승인금액`처럼 실제로 낸 금액 줄을 고른다. `과세물품가액`, `공급가액`, `부가세`는 결제 금액이 아니다.
- 예약 캡처의 체크인·대여 시각은 결제 시각이 아니다. 날짜만 있으면 시각을 지어내지 않는다.
- 기운 사진은 글자 방향을 바로잡아 읽는다.

한계
- 장마다 한 번씩만 돌렸다. 13장이라 한 장이 7.7%p다.
- 프롬프트 v2는 이 13장을 보고 고쳤다. 새 사진에서 같은 차이가 난다는 근거는 아니다.
- 1차(로컬 모델)는 76.9% → 92.3%였다.

## 안정성

과제에서 보여 줄 네 가지다. curl 명령과 기대 응답은 [`docs/stability.md`](docs/stability.md)에 있다.

| 시연 | 응답 |
|---|---|
| 영수증이 아닌 사진, 너무 큰 파일, 읽을 수 없는 파일 | 422 `NOT_RECEIPT`, 413 `IMAGE_TOO_LARGE`, 415 `UNSUPPORTED_IMAGE` |
| 틀린 토큰, 친구 토큰으로 총무 기능 | 404 `TRIP_NOT_FOUND`, 403 `ADMIN_ONLY` |
| 인식기 키를 뺐을 때 | 사진 인식만 503 `RECOGNIZER_FAILED`. 결제 직접 추가는 그대로 된다 |
| Supabase 익명 키로 조회 | RLS 정책이 없어 0행 |

코드에 있는 오류 코드

| 상태 | 코드 | 언제 |
|---|---|---|
| 403 | `ADMIN_ONLY` | 친구 토큰으로 총무 기능 |
| 403 | `DEMO_READ_ONLY_UPLOAD` | 예시 여행에 사진 올리기 |
| 404 | `TRIP_NOT_FOUND` | 여행이 없거나 토큰이 틀림(둘을 구분하지 않는다) |
| 404 | `EXPENSE_NOT_FOUND`, `MEMBER_NOT_FOUND`, `TRANSFER_NOT_FOUND` | 없는 결제·사람·송금 |
| 404 | `NOT_FOUND` | 없는 경로 |
| 405 | `METHOD_NOT_ALLOWED` | 지원하지 않는 메서드 |
| 409 | `TRIP_FINALIZED` | 확정 뒤 결제·참여 수정 |
| 409 | `NOT_READY` | 확정 조건 미충족(첫 번째 사유를 `message`에) |
| 409 | `NOT_FINALIZED` | 확정 전 송금 완료 표시 |
| 409 | `LAST_PARTICIPANT` | 결제의 마지막 참여자 빼기 |
| 409 | `TOO_MANY_EXPENSES` | 여행당 결제 100건 초과 |
| 413 | `IMAGE_TOO_LARGE` | 사진 10MB 초과 |
| 415 | `UNSUPPORTED_IMAGE` | JPEG, PNG, WebP, HEIC가 아님 |
| 422 | `INVALID_REQUEST` | 형식 오류 |
| 422 | `NOT_RECEIPT`, `FOREIGN_CURRENCY`, `AMOUNT_NOT_FOUND` | 인식 결과로 결제를 만들 수 없음 |
| 429 | `RATE_LIMITED` | IP당 분당 10장, 여행당 30장, 서버 하루 300장(기본) 초과 |
| 500 | `INTERNAL_ERROR` | 처리하지 못한 예외. 로그에는 예외 종류, 위치, `request_id`만 남긴다 |
| 503 | `RECOGNIZER_FAILED` | 인식기 실패, 시간 초과, 키 없음 |

외부 호출의 시간제한: Claude 20초(재시도 0), Supabase 10초, 인식 기록 쓰기 2초. 인식 기록 쓰기가 실패해도 인식 결과는 돌려준다.

## 데이터와 개인정보

- 사진을 저장하지 않는다. 업로드 본문은 메모리에서만 읽는다(Starlette가 큰 파일을 임시 파일로 옮기지 않게 상한을 올렸다). 인식 전에 EXIF를 지우고 줄인다. 기록에는 사진 대신 HMAC-SHA256 지문과 바이트 크기만 남긴다.
- 토큰은 해시만 저장한다. 여행 토큰은 `secrets.token_urlsafe(24)`로 만들고 DB에는 SHA-256 해시만 둔다. 원문은 만들 때 한 번만 응답으로 나간다. 비교는 `hmac.compare_digest`다.
- 토큰은 주소의 프래그먼트(`#k=`)에 둔다. 프래그먼트는 서버로 전송되지 않아 호스팅의 요청 로그에 남지 않는다. `referrer`는 `no-referrer`다.
- DB는 RLS를 켜고 정책을 두지 않았다. 백엔드만 service role 키로 부른다. 확정 함수도 service role에만 실행 권한을 줬다. 자세한 내용은 [`db.md`](db.md).
- 사진은 Claude API로 나간다. 카드번호, 승인번호, 전화번호는 프롬프트에서 출력하지 말라고 지시한다. 사진 속 카드번호를 자동으로 가리지는 않는다.
- 오류 `message`에는 입력 내용을 넣지 않는다. 예외 로그에는 종류와 위치만 쓴다.

## 한계

- 친구가 고른 이름을 서버가 확인하지 않는다. 공유 링크를 아는 사람은 누구의 참여 표시든 바꿀 수 있다.
- 총무 링크를 잃어버리면 복구할 수 없다.
- 공유 링크와 총무 링크는 여행을 만든 브라우저에서만 다시 볼 수 있다(`localStorage`에 기억한다). 다른 기기에서는 받은 링크로만 들어간다.
- 사진은 Claude API로 나간다. 사진 속 카드번호를 자동으로 가리지 않는다(추출하지 않을 뿐이다).
- 요청 제한은 서버 메모리에 있어 재시작하면 초기화된다.
- 평가셋은 생성 영수증 13장이고 프롬프트를 그 이미지를 보고 고쳤다.

## 고른 메뉴

| 메뉴 | 어디에 썼나 | 맡은 사람 |
|---|---|---|
| Supabase DB | 여행·결제·송금 저장, RLS로 익명 키 차단, 확정 함수([`db.md`](db.md)) | 김재민 |
| Next.js | 화면(첫 화면, 여행 만들기, 총무·친구 화면) | 김재민 |
| PWA | `web/app/manifest.ts`와 아이콘으로 홈 화면에 추가. 서비스 워커는 두지 않았다 | 김재민 |
| 서브에이전트·스킬 | Orca 워크트리의 작업자 4개(API, 인식, 화면, 문서)를 병렬로. 계획과 검토는 메인 세션 | 김재민 |

## AI 사용 지도

| 부분 | 만든 도구 | 쓴 프롬프트·스킬 | 사람이 결정한 것 |
|---|---|---|---|
| 설계 문서 | Claude Fable 메인 세션 | brainstorming 스킬 | Streamlit을 버리고 배포 가능한 서비스로, 백엔드를 포트폴리오로 쓸 수 있게, 오늘 제출을 Travill로 |
| 백엔드 API | Claude Opus 5.5 작업자 | `docs/design.md` | - |
| 영수증 인식 | Claude Opus 5.5 작업자. 인식 자체는 Claude Haiku 5.5 | `backend/prompts/v2.md` | - |
| 화면 | Claude Opus 5.5 작업자 | `docs/design.md` 9장 | - |
| 정산 계산 core | 1차 프로젝트에서 가져옴 | - | - |

AI가 틀린 점과 고친 과정은 [`docs/ai-log.md`](docs/ai-log.md)에 있다.
