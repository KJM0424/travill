# Travill · 링크 하나로 함께 보는 여행 정산

여행 영수증을 AI로 읽고, 일행이 링크 하나로 함께 보는 정산 서비스다. 총무가 영수증을 올리면 친구들이 같은 링크에서 자기 몫을 확인하고, 빠진 결제를 표시한다. 정산이 끝나면 보내는 사람은 버튼 하나로 받는 사람의 계좌와 금액을 복사하고 송금 앱을 연다. 로그인은 선택이다. 로그인하면 여행과 받을 계좌가 계정에 남고, 친구와 알림을 쓴다.

| | |
|---|---|
| 배포 주소 | https://travill.vercel.app |
| 백엔드 주소 | https://travill.onrender.com (`GET /health`). 무료 서버라 한동안 쓰지 않으면 첫 요청이 느리다 |
| 시연 영상 | [`docs/demo/travill-demo.mp4`](docs/demo/travill-demo.mp4). 실제 배포 화면을 자동으로 조작해 녹화하고 설명 글과 내레이션(합성 음성)을 넣었다. 소리 없는 세로 영상은 [`travill-demo-silent.mp4`](docs/demo/travill-demo-silent.mp4). 장면 순서와 내레이션은 [`docs/demo/script.md`](docs/demo/script.md) |
| 발표 자료 | [`docs/presentation/travill-발표.pdf`](docs/presentation/travill-발표.pdf) (HTML은 [`docs/presentation/index.html`](docs/presentation/index.html)) |
| 문서 | 기획 [`PRD.md`](PRD.md) · DB [`db.md`](db.md) · 설계 [`docs/design.md`](docs/design.md), [`docs/design-accounts.md`](docs/design-accounts.md) · 안정성 시연 [`docs/stability.md`](docs/stability.md) · AI 활용 기록 [`docs/ai-log.md`](docs/ai-log.md) · 프롬프트 [`prompts/`](prompts/) · 위임 로그 [`docs/위임로그/김재민.md`](docs/위임로그/김재민.md) · 사용 검토 [`docs/review-first-look.md`](docs/review-first-look.md) |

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
| 쓰는 사람 | 총무 혼자 | 총무 링크와 친구 링크. 로그인은 선택 |
| 계정 | 없음 | 이메일 로그인, 내 여행, 친구, 계정으로 연결, 앱 안 알림 |
| 영수증 인식 | Gemini(배포판) | Claude(`claude-haiku-5-5`) |
| 영수증 올리기 | 파일 고르기 | 파일 고르기, 폰 카메라로 바로 찍기 |
| 받을 계좌 | 총무 계좌 하나 | 사람마다. 로그인한 사람은 계정에 저장해 다음 여행에 자동으로 들어간다 |
| 송금 | 메시지·계좌 복사 | "보내기" 버튼 하나로 계좌·금액 복사와 송금 앱 열기, 돌아오면 "보냈어요" 확인, 재촉하기 |
| 공유 | - | 카카오톡으로 초대 보내기(폰의 공유 시트), 링크 복사 |
| 뺀 것 | - | 회비형 정산, 지도와 여행 돌아보기, 예시 여행, 토스 아이디 송금 링크(2024년 8월 1일에 종료된 서비스라 뺐다) |

정산 계산 코드(`backend/core/`)는 1차에서 그대로 가져왔다.

## 쓰는 흐름

| 결제 내역(총무) | 친구 화면 | 정산(총무) | 보내기 시트 |
|---|---|---|---|
| <img src="docs/screenshots/04-expenses.png" width="200" alt="결제 내역"> | <img src="docs/screenshots/06-friend.png" width="200" alt="친구 화면"> | <img src="docs/screenshots/07-settle.png" width="200" alt="정산"> | <img src="docs/screenshots/08-send-sheet.png" width="200" alt="보내기 시트"> |

첫 화면
- 로그인 전: 그림 한 장(`web/public/hero.webp`, 사용자가 이미지 생성 도구로 만들었다)과 3단계 설명.
- 로그인 뒤: "{이름}님, 어떤 여행을 정산할까요?" 인사, **지금 할 일**(받을 계좌 등록, 보낼 돈이 남은 여행, 아직 확정하지 않은 내 여행), **내 여행**, **지난 여행**, **알림**.

총무
1. 여행 이름, 날짜, 함께한 사람, 총무를 넣어 여행을 만든다. 받을 계좌의 은행은 목록에서 고른다(`web/lib/banks.ts`, 은행 22개와 기타). 로그인한 상태면 내 이름이 일행에 미리 들어가고, 친구 중에서 일행을 고를 수 있다. 총무의 받을 계좌(은행, 계좌번호, 예금주)는 선택이다. 계좌번호를 적으면 은행과 예금주도 적어야 한다(화면과 서버 모두 검사, 서버는 422).
2. 영수증 사진을 여러 장 고르거나 폰 카메라로 바로 찍는다. 화면이 3장씩 동시에 올리고, AI가 가게 이름·결제 시각·금액을 읽어 결제를 만든다.
3. 결제 내역을 확인하고 금액, 결제한 사람, 참여자, 제외를 고친다. 영수증이 없는 결제는 직접 더한다. AI가 남긴 메모는 결제 행에 개수만 보이고 편집 시트에 접혀 있다. 개발 용어가 든 메모는 숨긴다. 저장이 거절되면 그 사유가 시트 안 저장 버튼 위에 남는다.
4. 공유 탭에서 `카카오톡으로 초대 보내기`(폰의 공유 시트, 없으면 메시지 복사)나 `링크만 복사`로 친구 링크를 보낸다. 가입한 친구는 `가입한 친구를 계정으로 연결`로 묶는다(메일은 보내지 않는다). 친구 링크가 샜으면 `링크 다시 만들기`로 예전 링크를 막는다.
5. 정산 탭에서 정산을 확정한다. 확정 전에 "정산을 확정할까요?" 확인을 거친다. 확정 취소, 삭제, 링크 다시 만들기의 확인도 브라우저 창이 아니라 화면의 시트다. 확정 뒤에는 송금마다 보냈는지 확인하고, 대신 `보냈어요로 표시`할 수 있다. 안 보낸 사람에게는 `재촉하기`(앱 알림, 계정에 묶인 사람만)나 `메시지로 요청`을 쓴다.

총무 화면의 탭(결제 내역, 정산, 공유)은 주소의 `?tab=`에 남아 새로고침해도 유지된다.

친구
1. 링크를 열고 내 이름을 고른다(브라우저에 기억한다). 로그인한 상태면 그 일행이 내 계정에 묶인다.
2. 내가 낼 돈을 확인하고, 함께하지 않은 결제에 `빠졌어요`를 누른다(확정 전에만).
3. 받을 돈이 있으면 내 받을 계좌를 넣는다. 로그인했으면 계정에 저장돼 다음 여행에 자동으로 들어간다.

송금(이 서비스의 핵심)
1. 확정 뒤 보내는 사람에게 `{받는 사람}님께 {금액}` 줄과 보내기 버튼이 하나씩 뜬다.
2. 버튼을 누르면 받는 사람의 은행, 계좌번호, 금액이 클립보드에 복사되고 시트가 열린다. 시트의 `토스로 보내기` 또는 `카카오페이로 보내기`를 누르면 그 앱의 송금 화면이 계좌번호와 금액이 채워진 채 열린다(아이폰에서 확인). 토스는 토스 앱이 송금 QR에 쓰는 형식(`supertoss://send?amount&bank&accountNo&origin=qr`, 공식 명세 아님), 카카오페이는 카카오페이 공식 "계좌송금 앱링크 가이드"의 형식(`kakaopay://money/to/bank?bank_code&bank_account_number&amount`)이다(`web/lib/apps.ts`).
3. 송금 앱에 갔다 돌아오면 "송금을 마쳤나요?"를 묻는다. 답하면 `보냈어요`로 표시된다. 보내기 버튼 아래에도 `보냈어요`가 늘 있어, 다른 방법으로 보냈거나 새로고침한 뒤에도 표시할 수 있다.
4. 받는 사람이 계좌를 넣지 않았으면 버튼 대신 `계좌 알려 달라고 하기`(메시지)가 뜬다.

로그인한 사람
- `/me` 내 정보 화면에서 받을 계좌, 친구, 로그아웃을 다룬다.
- 친구는 이메일로 등록하면 서로 친구가 된다(요청·수락 없음).
- 알림은 초대, 정산 확정, 확정 취소, 송금 완료, 송금 재촉, 받을 계좌 바뀜, 친구 등록 일곱 가지다. 머리말의 개수는 30초마다 다시 받는다.

여행 화면은 5초마다, 그리고 화면으로 돌아올 때 다시 불러온다. 친구가 누른 `빠졌어요`가 총무 화면에 따로 새로 고치지 않아도 보인다. 무료 서버가 잠들어 요청이 오래 걸리면 화면 위에 "서버를 깨우는 중이에요" 안내가 뜬다.

영수증이 없어도 결제를 직접 추가해 전체 흐름을 볼 수 있다.

## 구조

```
web/ (Next.js, Vercel)  ──HTTPS──▶  backend/ (FastAPI, Render)  ──▶  Supabase(Postgres, Auth)
  화면만. Supabase를 직접                 권한, 정산, 인식, 로그인          service role 키로 REST 호출
  부르지 않는다                              └──▶ Claude API(영수증 인식)
```

- 화면은 백엔드 API만 부른다. 여행 토큰은 주소의 프래그먼트(`#k=`)에서 읽어 `x-trip-token` 헤더로 보낸다. 로그인 세션은 `Authorization: Bearer`로 보낸다.
- 백엔드가 토큰이나 세션으로 역할(총무 `admin`, 친구 `member`)을 정하고 권한을 검사한다. 둘 다 오면 더 높은 권한을 쓴다.
- 로그인은 백엔드가 Supabase Auth를 대신 부른다. 비밀번호는 Supabase Auth만 보관한다.
- DB는 모든 테이블에 RLS를 켜고 정책을 두지 않았다. 익명 키로는 읽기와 쓰기가 모두 막힌다.
- 서버가 뜰 때 사진 처리와 Claude 라이브러리를 미리 불러온다(`backend/app/warmup.py`). 실제 Claude 호출은 하지 않는다.

### 폴더

| 경로 | 내용 |
|---|---|
| `backend/app/main.py` | 앱 생성, `x-request-id` 미들웨어, 처리하지 못한 예외를 고정 500으로 바꾸기, CORS, 시작 준비, 라우터 등록 |
| `backend/app/config.py` | 환경 변수(pydantic-settings) |
| `backend/app/errors.py` | `AppError(status_code, error_code, message)` |
| `backend/app/auth.py` | `x-trip-token` → 역할. 토큰은 SHA-256 해시로만 비교 |
| `backend/app/identity.py` | 로그인. Supabase Auth 호출과 메모리 구현, 가입·로그인 요청 제한 |
| `backend/app/accounts_service.py` | 내 여행, 계정에 저장, 초대, 함께 갔던 사람, 친구, 알림, 재촉 |
| `backend/app/schemas.py` | 요청·응답 모델 |
| `backend/app/service.py` | 저장된 행과 `core.schema.Trip` 사이 변환, 정산 계산, `TripView` 조립, 상태 규칙, 사람별 받을 계좌와 잠금, 송금 정보(`transfers[].pay`) |
| `backend/app/warmup.py` | 서버가 뜰 때 첫 인식에서 하던 준비를 미리 한다 |
| `backend/app/repo/` | 저장소 계약(`base.py`), 메모리 구현(`memory.py`), Supabase REST 구현(`supabase.py`) |
| `backend/app/routers/` | `trips`, `expenses`, `transfers`, `receipts`, `accounts` |
| `backend/app/recognition/` | 사진 한 장 인식(`service.py`), 인식 기록(`audit.py`), 요청 제한(`ratelimit.py`) |
| `backend/core/` | 1차에서 가져온 계산 코드(정산, 송금 짝짓기, 중복 찾기, 송금 메시지, 사진 정리, 인식기). `recognizer/claude.py`만 새로 더했다 |
| `backend/prompts/` | 인식 프롬프트 `v1.md`, `v2.md`(서버가 읽는 파일). 저장소 루트의 [`prompts/`](prompts/)는 사본과 버전 설명이다 |
| `backend/eval/` | 생성 영수증 13장, 사진 영수증 5장, 정답표, 측정 스크립트, 결과 요약, 예시 여행 |
| `backend/tests/` | pytest |
| `web/app/` | 첫 화면(`/`), 여행 만들기(`/new`), 여행 화면(`/t/[tripId]`), 로그인(`/login`), 가입(`/signup`), 내 정보(`/me`), PWA manifest |
| `web/components/` | 총무 화면(`AdminView`), 친구 화면(`MemberView`), 결제 내역 탭(`ExpensesTab`), 내 여행과 알림(`MyHome`), 머리말 계정 표시(`AccountBadge`), 송금 한 건(`SendTransfer`), 받을 계좌 입력(`PayoutForm`), 첫 화면 그림(`HeroImage`), 서버 깨우기 안내(`WakingBanner`) |
| `web/lib/` | API 클라이언트(`api.ts`), 가짜 API(`fake-api.ts`), 토큰 주소(`link.ts`), 로그인 세션(`session.ts`), 브라우저 기억(`local.ts`), 송금 앱 주소(`apps.ts`), 공유 시트(`share.ts`) |
| `supabase/` | `001_init.sql`(테이블, RLS, 확정 함수), `002_add_expenses.sql`(결제 넣기 함수), `003_accounts.sql`(계정, 알림), `004_member_payout.sql`(사람별 받을 계좌), `005_payout_changed.sql`, `006_friends.sql`(친구) |

### API

기본 경로 `/api`. 모든 응답에 `x-request-id` 헤더가 붙는다. 오류 본문은 `{"error_code": "...", "message": "한국어 문장"}`이다. 전체 계약은 [`docs/design.md`](docs/design.md) 7장과 [`docs/design-accounts.md`](docs/design-accounts.md)에 있다. 권한의 "둘 다"는 총무와 친구이고, 토큰 대신 로그인 세션으로도 된다.

| 메서드와 경로 | 권한 | 설명 |
|---|---|---|
| `GET /health` | 없음 | 상태, 인식기, 프롬프트 버전 |
| `POST /api/trips` | 없음(로그인하면 주인으로 기록) | 여행 만들기. 토큰 두 개를 한 번만 돌려준다. 로그인했으면 `me`(내 일행 이름)와 `member_users`(친구에서 고른 일행)를 받는다 |
| `POST /api/demo-trip` | 없음 | 예시 여행을 하나 복사해 만든다(화면에서는 쓰지 않는다) |
| `GET /api/trips/{trip_id}` | 둘 다 | `TripView`(여행, 사람, 결제, 중복 의심, 사람별 차액, 사람별 받을 계좌, 송금과 송금 정보, 확정 준비 사유) |
| `POST /api/trips/{trip_id}/receipts` | 총무 | 사진 한 장(`file`)을 읽어 결제를 만든다 |
| `POST /api/trips/{trip_id}/expenses` | 총무 | 결제 직접 추가 |
| `PATCH /api/trips/{trip_id}/expenses/{expense_id}` | 총무 | 결제 수정 |
| `DELETE /api/trips/{trip_id}/expenses/{expense_id}` | 총무 | 결제 삭제(204) |
| `PUT /api/trips/{trip_id}/expenses/{expense_id}/participants/{member_id}` | 둘 다 | 참여 표시 `{"joined": true}` |
| `POST /api/trips/{trip_id}/finalize` | 총무 | 정산 확정 |
| `POST /api/trips/{trip_id}/reopen` | 총무 | 확정 취소(송금 표시도 지워진다) |
| `POST /api/trips/{trip_id}/transfers/{transfer_id}/sent` | 둘 다 | 송금 완료 표시 `{"sent": true}` |
| `POST /api/trips/{trip_id}/share-token` | 총무 | 친구 링크 다시 만들기. 예전 친구 링크는 바로 404 |
| `PATCH /api/trips/{trip_id}/payout` | 총무 | 총무 일행의 받을 계좌 |
| `PUT /api/trips/{trip_id}/members/{member_id}/payout` | 둘 다 | 그 일행의 받을 계좌. 계정에 묶인 일행은 본인과 총무만(403 `PAYOUT_LOCKED`) |
| `POST /api/auth/signup` | 없음 | 가입. 확인 메일 없이 바로 로그인 |
| `POST /api/auth/login` | 없음 | 로그인 |
| `POST /api/auth/refresh` | 없음 | 세션 갱신 |
| `GET /api/me` | 로그인 | 내 정보, 읽지 않은 알림 수, 내 여행(최대 50개) |
| `PUT /api/me/payout` | 로그인 | 계정의 기본 받을 계좌 |
| `GET /api/me/friends` | 로그인 | 친구 목록 |
| `POST /api/me/friends` | 로그인 | 이메일로 친구 등록(서로 친구, 상대에게 알림) |
| `DELETE /api/me/friends/{user_id}` | 로그인 | 친구 지우기(양쪽에서) |
| `GET /api/me/contacts` | 로그인 | 함께 갔던 사람(이메일은 가려서) |
| `GET /api/me/notifications` | 로그인 | 최근 알림 50개 |
| `POST /api/me/notifications/read` | 로그인 | 모두 읽음 |
| `POST /api/trips/{trip_id}/claim` | 로그인 + 토큰 | 링크로 들어온 여행을 내 계정에 묶는다 |
| `POST /api/trips/{trip_id}/invites` | 총무 | 일행 한 명을 가입한 계정에 묶고 초대 알림을 만든다 |
| `POST /api/trips/{trip_id}/transfers/{transfer_id}/remind` | 총무 | 안 보낸 사람에게 재촉 알림(같은 송금은 10분에 한 번) |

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

키 없이 실행하기. 저장소와 로그인을 메모리로, 인식기를 미리 저장한 결과(`tests/fixtures/receipts/`)로 바꾼다.

```bash
cd backend && REPO=memory RECOGNIZER=mock .venv/bin/uvicorn app.main:app --reload
```

| 환경 변수 | 설명 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API 키. 없으면 서버는 뜨고 사진 인식만 503 |
| `RECOGNIZER` | `claude`(기본), `gemini`, `mock` |
| `RECOGNIZER_MODEL` | 기본 `claude-haiku-5-5` |
| `PROMPT_VERSION` | 기본 `v2` |
| `RECOGNIZER_TIMEOUT_S` | 기본 20. 배포에서는 35로 둔다 |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `REPO=supabase`일 때 필요. 로그인도 이 값으로 Supabase Auth를 부른다 |
| `SUPABASE_TIMEOUT_S` | 기본 10 |
| `LOG_HMAC_KEY` | 인식 기록의 사진 지문 키. `REPO=supabase`일 때 필요 |
| `WEB_ORIGINS` | CORS 허용 출처, 쉼표 구분. 기본 `http://localhost:3000` |
| `REPO` | `supabase`(기본) 또는 `memory` |
| `RECOGNIZE_DAILY_LIMIT` | 서버 전체 하루 인식 장수. 기본 300 |

`REPO=supabase`인데 `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LOG_HMAC_KEY` 중 하나가 비면 서버가 뜨지 않고 빈 변수의 이름만 남긴다. `003_accounts.sql`을 실행하지 않은 DB에서는 계정 기능만 503 `ACCOUNTS_NOT_READY`이고 링크 기능은 그대로 된다.

### 화면

```bash
cd web
npm install
npm run dev        # http://localhost:3000
```

- `NEXT_PUBLIC_API_BASE`에 백엔드 주소를 넣는다(예: `web/.env.local`에 `NEXT_PUBLIC_API_BASE=http://localhost:8000`).
- 비워 두면 백엔드 없이 브라우저 안의 가짜 API(`web/lib/fake-api.ts`)로 돈다. 계정 기능도 들어 있다. 상태는 브라우저 `localStorage`에 둔다.

### 테스트

```bash
cd backend && .venv/bin/pytest -q          # 키 없이 돈다. 실제 호출 테스트는 기본으로 건너뛴다
cd backend && .venv/bin/pytest -m live     # 실제 Claude API 호출(키 필요)
cd web && npm test                         # vitest
cd web && npm run build
```

2026-12-01 이 저장소에서 백엔드 pytest 348개가 통과했다(`live` 1개는 건너뜀). 화면 vitest는 67개가 통과했다.

### 측정

```bash
cd backend
.venv/bin/python -m eval.run_eval --prompt v1 --recognizer claude --source synthetic
.venv/bin/python -m eval.run_eval --prompt v2 --recognizer claude --source synthetic
.venv/bin/python -m eval.run_eval --prompt v2 --recognizer claude --source photo
```

`ANTHROPIC_API_KEY`, `RECOGNIZER_MODEL`, `RECOGNIZER_TIMEOUT_S`를 환경 변수에서 읽는다. 요약이 `backend/eval/results/`에 `.md`로 남는다.

### 배포

실제로 한 절차다.

1. Supabase: SQL Editor에서 `supabase/001_init.sql`부터 `006_friends.sql`까지 여섯 파일을 번호 순서대로 실행한다.
2. Render(백엔드): Root Directory `backend`, Build `pip install -r requirements.txt`, Start `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. 환경 변수 `PYTHON_VERSION=3.14.6`, `ANTHROPIC_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LOG_HMAC_KEY`, `WEB_ORIGINS`(화면 주소), `RECOGNIZER_TIMEOUT_S=35`.
3. Vercel(화면): Root Directory `web`, 환경 변수 `NEXT_PUBLIC_API_BASE`(백엔드 주소).

## 평가 결과

### 생성 영수증 13장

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

### 사진 영수증 5장

`eval/images/photo`의 영수증 사진 5장(가게는 지어낸 것)이다. 원자료는 `backend/eval/results/v1_20261201-0231_claude_summary.md`, `v2_20261201-0231_claude_summary.md`.

| 프롬프트 | 핵심 3필드 | 평균 초 | 오류율 |
|---|---|---|---|
| v1 | 100% (5/5) | 2.30 | 0% |
| v2 | 100% (5/5) | 2.34 | 0% |

두 프롬프트의 차이는 생성 영수증 13장에서만 났다.

### 1차와 비교

| | 1차 | 2차 |
|---|---|---|
| 인식기 | 로컬 `qwen3-vl:8b-instruct`, Gemini | Claude `claude-haiku-5-5` |
| 잰 범위 | 로컬 모델은 13장. Gemini는 무료 한도 때문에 13장 중 8장만 | 생성 13장과 사진 5장 모두. 오류율 0% |
| 생성 13장 v1 → v2 | 76.9% → 92.3%(로컬 모델) | 84.6% → 92.3% |

v2 정확도는 1차의 로컬 모델과 같다(92.3%). 나아진 것은 정확도가 아니라 배포에서 쓰는 인식기로 전체 평가셋을 끝까지 잰 점이다.

### 배포 서버 지연

2026-12-01 배포 서버에서 쟀다.

| 구간 | 고치기 전 | 고친 뒤 | 바꾼 것 |
|---|---|---|---|
| 서버가 뜬 뒤 첫 인식 | 14.7초 | 5.8초 | Claude 라이브러리를 첫 요청이 아니라 서버가 뜰 때 불러온다 |
| 그 뒤 한 장 요청 | 5.9~6.7초 | 4.6~5.5초 | Supabase 왕복 5번 → 2번, 인식 기록을 응답 뒤로 |

인식 자체는 2.0~2.6초다. 남은 2~3초의 원인은 확인하지 못했다.

### 한계

- 장마다 한 번씩만 돌렸다. 13장이라 한 장이 7.7%p다.
- 프롬프트 v2는 생성 영수증 13장을 보고 고쳤다. 새 사진에서 같은 차이가 난다는 근거는 아니다. 사진 5장에서는 두 프롬프트가 같았다.

## 안정성

과제에서 보여 줄 네 가지다. curl 명령과 기대 응답은 [`docs/stability.md`](docs/stability.md)에 있다.

| 시연 | 응답 | 확인 |
|---|---|---|
| 영수증이 아닌 사진, 너무 큰 파일, 읽을 수 없는 파일 | 422 `NOT_RECEIPT`, 413 `IMAGE_TOO_LARGE`, 415 `UNSUPPORTED_IMAGE` | 422는 배포 서버에서 실제 Claude로, 413·415는 로컬에서 확인 |
| 틀린 토큰, 친구 토큰으로 총무 기능 | 404 `TRIP_NOT_FOUND`, 403 `ADMIN_ONLY` | 배포 서버에서 확인 |
| 인식기 키를 뺐을 때 | 사진 인식만 503 `RECOGNIZER_FAILED`. 결제 직접 추가는 그대로 된다 | 로컬에서 확인 |
| Supabase 익명 키로 조회 | RLS 정책이 없어 0행 | 확인하지 못했다 |

배포 서버에서 더 확인한 것(2026-12-01)
- 03:57 계정 세 개로 친구 등록 → 친구로 일행을 골라 여행 만들기 → 초대받은 계정의 내 여행과 알림 → 확정(송금 두 건이 총무가 아닌 사람에게 가고, `pay`에 그 사람의 계좌와 복사 글 `토스뱅크 100012345678 83000원`이 들어감. 당시 응답에는 `toss.me` 주소도 들어 있었으나 이후 뺐다) → 남의 받을 계좌 바꾸기 403 → 보냈어요 200.
- 04:41 계좌번호만 넣은 여행 만들기 422.
- 처음 보는 사람 관점의 검토 작업자가 실제 화면에서 알림 7종, 자동 갱신, 링크 다시 만들기 뒤 예전 토큰 404 등을 확인했다([`docs/review-first-look.md`](docs/review-first-look.md)의 기능 확인 표).

브라우저에서만 나는 문제가 있었다. 로그인한 요청이 실제 브라우저에서 모두 CORS로 막혔다(허용 헤더에 `authorization`이 빠짐). 백엔드 테스트와 curl은 브라우저의 사전 요청(preflight)을 거치지 않아 통과했다. 시연 영상을 녹화하던 작업자가 실제 화면에서 찾았고, 사전 요청 테스트(`backend/tests/test_api_cors.py`)를 더해 고쳤다(`1fc59f7`).

처음 보는 사람의 검토: 프로젝트를 모르는 새 작업자(Claude Opus)가 배포 화면을 문서 없이 먼저 써 보고 24건(막힘 1, 큼 8, 작음 15)을 찾았다. 22건을 고쳤고, 2건(지난 알림 흐리게 하기, 토스 앱 주소)은 그때 남겼고, 토스 앱 주소는 이후 고쳤다. 고친 것에는 받을 계좌 검사, 늘 보이는 `보냈어요`, 시트 안에 남는 오류, 확정 전 확인, 접근성(시트 안 포커스 가두기, 반복 버튼에 대상 이름, 탭의 키보드 조작, 글자 대비), 한국어 404 화면, 같은 행동은 같은 말로("보냈어요로 표시", "메시지로 요청")가 있다.

코드에 있는 오류 코드

| 상태 | 코드 | 언제 |
|---|---|---|
| 401 | `INVALID_CREDENTIALS` | 이메일이나 비밀번호가 틀림 |
| 401 | `SESSION_EXPIRED` | 로그인 세션이 틀리거나 만료 |
| 403 | `ADMIN_ONLY` | 친구 권한으로 총무 기능 |
| 403 | `PAYOUT_LOCKED` | 계정에 묶인 일행의 받을 계좌를 본인·총무가 아닌 사람이 바꾸려 함 |
| 403 | `DEMO_READ_ONLY_UPLOAD` | 예시 여행에 사진 올리기(화면에서는 예시 여행을 쓰지 않는다) |
| 404 | `TRIP_NOT_FOUND` | 여행이 없거나 토큰이 틀림(둘을 구분하지 않는다) |
| 404 | `EXPENSE_NOT_FOUND`, `MEMBER_NOT_FOUND`, `TRANSFER_NOT_FOUND` | 없는 결제·사람·송금 |
| 404 | `USER_NOT_FOUND` | 연결하거나 친구로 등록할 계정이 없음 |
| 404 | `NOT_FOUND` | 없는 경로 |
| 405 | `METHOD_NOT_ALLOWED` | 지원하지 않는 메서드 |
| 409 | `TRIP_FINALIZED` | 확정 뒤 결제·참여 수정 |
| 409 | `NOT_READY` | 확정 조건 미충족(첫 번째 사유를 `message`에) |
| 409 | `NOT_FINALIZED` | 확정 전 송금 완료 표시 |
| 409 | `LAST_PARTICIPANT` | 결제의 마지막 참여자 빼기 |
| 409 | `TOO_MANY_EXPENSES` | 여행당 결제 100건 초과 |
| 409 | `EMAIL_TAKEN` | 이미 가입한 이메일 |
| 409 | `ALREADY_OWNED`, `MEMBER_TAKEN` | 다른 계정이 이미 주인이거나 그 일행에 묶여 있음 |
| 409 | `NOT_LINKED`, `ALREADY_SENT` | 재촉할 사람이 계정에 묶여 있지 않음, 이미 보낸 송금 |
| 409 | `SELF_FRIEND` | 자기 자신을 친구로 등록 |
| 413 | `IMAGE_TOO_LARGE` | 사진 10MB 초과 |
| 415 | `UNSUPPORTED_IMAGE` | JPEG, PNG, WebP, HEIC가 아님 |
| 422 | `INVALID_REQUEST` | 형식 오류 |
| 422 | `NOT_RECEIPT`, `FOREIGN_CURRENCY`, `AMOUNT_NOT_FOUND` | 인식 결과로 결제를 만들 수 없음 |
| 429 | `RATE_LIMITED` | 사진: IP당 분당 10장, 여행당 30장, 서버 하루 300장(기본). 가입·로그인·친구 등록: IP당 분당 10회. 재촉: 같은 송금 10분에 한 번 |
| 500 | `INTERNAL_ERROR` | 처리하지 못한 예외. 로그에는 예외 종류, 위치, `request_id`만 남긴다 |
| 503 | `RECOGNIZER_FAILED` | 인식기 실패, 시간 초과, 키 없음 |
| 503 | `AUTH_UNAVAILABLE`, `ACCOUNTS_NOT_READY` | Supabase Auth 호출 실패, 003·004·006 SQL 미실행(그 기능만) |

외부 호출의 시간제한: Claude 20초(배포 35초, 재시도 0), Supabase 10초, 인식 기록 쓰기 2초. 인식 기록과 알림 쓰기가 실패해도 원래 요청은 성공이다.

## 데이터와 개인정보

- 사진을 저장하지 않는다. 업로드 본문은 메모리에서만 읽는다(Starlette가 큰 파일을 임시 파일로 옮기지 않게 상한을 올렸다). 인식 전에 EXIF를 지우고 줄인다. 기록에는 사진 대신 HMAC-SHA256 지문과 바이트 크기만 남긴다. 배포 서버의 인식 기록에 사진 없이 지문·크기·결과만 남은 것을 확인했다.
- 토큰은 해시만 저장한다. 여행 토큰은 `secrets.token_urlsafe(24)`로 만들고 DB에는 SHA-256 해시만 둔다. 원문은 만들 때 한 번만 응답으로 나간다. 비교는 `hmac.compare_digest`다.
- 토큰은 주소의 프래그먼트(`#k=`)에 둔다. 프래그먼트는 서버로 전송되지 않아 호스팅의 요청 로그에 남지 않는다. `referrer`는 `no-referrer`다.
- 비밀번호는 Supabase Auth만 보관한다. 백엔드는 비밀번호와 세션 토큰을 로그, 예외, DB에 쓰지 않는다. 세션 검증 결과는 토큰의 SHA-256을 키로 60초 동안 메모리에 둔다.
- 함께 갔던 사람 목록의 이메일은 가려서 보여 준다(`ji***@example.com`).
- DB는 RLS를 켜고 정책을 두지 않았다. 백엔드만 service role 키로 부른다. SQL 함수도 service role에만 실행 권한을 줬다. 자세한 내용은 [`db.md`](db.md).
- 사진은 Claude API로 나간다. 카드번호, 승인번호, 전화번호는 프롬프트에서 출력하지 말라고 지시한다. 사진 속 카드번호를 자동으로 가리지는 않는다.
- 오류 `message`에는 입력 내용을 넣지 않는다. 예외 로그에는 종류와 위치만 쓴다.

## 한계

- 친구가 고른 이름을 서버가 확인하지 않는다. 공유 링크를 아는 사람은 누구의 참여 표시든 바꿀 수 있다. 링크가 샜으면 총무가 친구 링크를 다시 만들어 막는다.
- 총무 링크를 잃어버리면 복구할 수 없다. 로그인한 채 만들었거나 계정에 저장한 여행은 내 여행에서 다시 연다.
- 로그인하지 않으면 공유 링크와 총무 링크는 여행을 만든 브라우저에서만 다시 볼 수 있다(`localStorage`에 기억한다).
- 앱이 대신 송금하지 않는다. 실제로 보냈는지 서버가 확인할 수 없고, 보내는 사람의 "보냈어요"에 기댄다.
- 송금 앱이 열리고 계좌·금액이 채워지는 것은 사용자가 아이폰에서 확인했다(2026-12-01 14:10). 안드로이드에서는 확인하지 못했다(안드로이드용 intent 형식은 그 아이폰에서 열리지 않았고, 안드로이드 폰으로는 시험하지 않았다). 토스 주소는 공식 명세가 아니라 바뀔 수 있다. 계좌와 금액을 먼저 복사해 두므로 앱이 안 열리면 붙여 넣어 보낸다.
- 송금 주소 후보 8개를 폰에서 눌러 보는 확인용 화면 `/pay-test`가 있다.
- 계정에 묶이지 않은 일행의 받을 계좌는 공유 링크를 아는 사람이 바꿀 수 있다. 확정 뒤 바뀌면 계정에 묶인 보낼 사람과 주인에게만 `payout_changed` 알림이 간다.
- 알림은 앱 안 목록뿐이다. 푸시는 없다. 재촉 알림은 계정에 묶인 사람에게만 가고, 나머지는 `메시지로 요청`으로 직접 보낸다.
- 상태가 지난 알림(보낸 뒤의 재촉 알림 등)도 그대로 남는다. 흐리게 하는 처리는 하지 않았다(검토 18번).
- 사진은 Claude API로 나간다. 사진 속 카드번호를 자동으로 가리지 않는다(추출하지 않을 뿐이다).
- 요청 제한과 세션 검증 캐시는 서버 메모리에 있어 재시작하면 초기화된다.
- 실제 폰의 카메라로 찍기와 공유 시트, 안드로이드에서 송금 앱 열기, 서버가 잠든 상태의 안내, 브라우저 200% 확대, 실제 화면 낭독기는 확인하지 못했다.
- 평가셋은 생성 영수증 13장과 사진 5장이고, 프롬프트를 생성 영수증을 보고 고쳤다.
- 배포 서버에서 한 장 요청은 4.6~5.5초이고, 인식 외의 2~3초는 원인을 확인하지 못했다.

## 고른 메뉴

| 메뉴 | 어디에 썼나 | 맡은 사람 |
|---|---|---|
| Supabase DB | 여행·결제·송금 저장, 로그인(Supabase Auth), RLS로 익명 키 차단, 확정 함수([`db.md`](db.md)) | 김재민 |
| Next.js | 화면(첫 화면, 여행 만들기, 총무·친구 화면) | 김재민 |
| PWA | `web/app/manifest.ts`와 아이콘으로 홈 화면에 추가. 서비스 워커는 두지 않았다 | 김재민 |
| 서브에이전트·스킬 | Orca 워크트리의 작업자 다섯(API, 인식, 화면, 문서, 처음 보는 사람 관점의 검토)을 병렬로. 계획과 합치기는 메인 세션. 시연 영상은 Playwright로 배포 화면을 자동 조작해 녹화했다(`scripts/record_demo.py`). Playwright는 자동 테스트가 아니라 녹화와 키보드 조작 확인에 썼다 | 김재민 |

## AI 사용 지도

| 부분 | 만든 도구 | 쓴 프롬프트·스킬 | 사람이 결정한 것 |
|---|---|---|---|
| 설계 문서 | Claude Fable 메인 세션 | brainstorming 스킬 | Streamlit을 버리고 배포 가능한 서비스로, 백엔드를 포트폴리오로 쓸 수 있게, 오늘 제출을 Travill로 |
| 백엔드 API | Claude Opus 5.5 작업자 | `docs/design.md` | - |
| 영수증 인식 | Claude Opus 5.5 작업자. 인식 자체는 Claude Haiku 5.5 | `backend/prompts/v2.md` | - |
| 화면 | Claude Opus 5.5 작업자 | `docs/design.md` 9장 | - |
| 계정 기능 | Claude Opus 5.5 작업자, 설계는 Claude Fable | `docs/design-accounts.md` | 결제가 아니라 송금, 로그인과 알림을 넣기 |
| 송금, 받을 계좌, 친구 | Claude Opus 5.5 작업자, 설계는 Claude Fable | `docs/design-accounts.md` 5-1, 5-2장 | 송금이 핵심(버튼 하나로 최대한 바로), 계좌·친구를 내 정보에, 카카오톡 메시지로 초대 |
| 첫 화면 그림 | 사용자가 이미지 생성 도구로 만듦 | - | 그림을 넣기 |
| 정산 계산 core | 1차 프로젝트에서 가져옴 | - | - |

AI가 틀린 점과 고친 과정은 [`docs/ai-log.md`](docs/ai-log.md)에 있다.
