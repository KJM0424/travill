# Travill 서비스 설계 (2026-12-01)

> 캠프 2차 프로젝트(개인, 개발 직군). 제출 12/1 09:50. 이 문서가 구현의 기준이다. 문서에 없는 판단이 필요하면 구현을 멈추고 묻는다.

## 1. 왜 만드나

1차 프로젝트 Travill(Streamlit)은 영수증을 AI로 읽어 정산을 계산했다. 하지만 총무 혼자 쓰는 도구였다.

- 새로고침하면 정산이 사라진다(저장소 없음).
- 친구들은 총무가 복사해 준 메시지만 받는다. 자기 내역을 확인하거나 "난 그 카페 안 갔어"라고 고칠 길이 없다.
- 누가 보냈는지 총무가 따로 챙겨야 한다.

2차는 이것을 **일행이 링크 하나로 함께 보는 정산방**으로 바꾼다.

**쓸 사람**: 여행을 다녀온 3~6명의 일행. 총무 1명과 나머지.

## 2. 핵심 흐름 (1개)

```
총무: 여행 만들기 → 영수증 올리기(AI가 읽음) → 결제 내역 확인 → 링크 공유
친구: 링크 열기 → 이름 고르기 → 내가 빠진 결제 표시
총무: 정산 확정
친구: 보낼 돈 확인 → 계좌 복사 → "보냈어요"
총무: 누가 보냈는지 확인
```

## 3. 범위

**만든다**
- 여행 만들기, 영수증 인식, 결제 직접 추가·수정·삭제, 친구의 참여 표시, 정산 확정, 송금 완료 표시
- 예시 여행(영수증 없이 전체 화면을 볼 수 있음)
- 인식 기록(사진은 저장하지 않고 지문과 결과만), 요청 제한
- 프롬프트 v1 대 v2 인식 정확도 측정(1차의 영수증 13장과 정답표)

**이번에 뺀다**
| 뺀 것 | 이유 |
|---|---|
| 회비형 정산 | 선결제형 하나를 끝까지 만든다. `core/`에는 남아 있다 |
| 지도와 여행 돌아보기 | 정산 흐름과 무관 |
| 로그인 | 링크가 곧 권한이다(아래 5장) |
| 여행 정보 수정 | 만들 때 한 번 입력 |
| 사진 속 개인정보 자동 가림 | OCR이 필요해 하루 안에 검증하기 어렵다. 한계에 적는다 |

**하면 안 되는 것**
- 영수증 사진과 원본 바이트를 DB, 디스크, 로그에 남기지 않는다.
- 토큰 원문을 DB와 로그에 남기지 않는다.
- 키를 커밋하지 않는다.

## 4. 구조

```
web/ (Next.js, Vercel)  ──HTTPS──▶  backend/ (FastAPI, Render)  ──▶  Supabase(Postgres)
  화면만. Supabase를 직접                 권한, 정산, 인식                  service key로 REST 호출
  부르지 않는다                              └──▶ Claude API(영수증 인식)
```

- `backend/core/`: 1차의 계산 코드를 그대로 가져왔다(정산, 송금 짝짓기, 중복 찾기, 송금 메시지, 사진 정리, 인식기 계약). **고치지 않는다.** 필요한 것은 `app/`에서 감싼다. 예외: `core/recognizer/claude.py`를 새로 더한다.
- `backend/app/`: HTTP, 권한, 저장소, 인식 기록.
- 화면은 백엔드 API만 부른다. DB는 RLS를 켜고 정책을 두지 않아 익명 키로는 읽기와 쓰기가 모두 막힌다.

```
backend/
  app/
    main.py          앱 생성, 미들웨어(request_id, 고정 500), CORS, 라우터 등록
    config.py        환경 변수 (pydantic-settings)
    errors.py        AppError(status_code, error_code, message)
    schemas.py       요청·응답 모델 (이 문서 7장)
    auth.py          x-trip-token → 역할(admin / member)
    repo/base.py     TripRepo 프로토콜
    repo/memory.py   메모리 구현(테스트, 로컬)
    repo/supabase.py Supabase REST 구현
    service.py       저장된 행 ↔ core.schema.Trip 변환, 정산 계산, TripView 조립
    routers/trips.py, expenses.py, transfers.py, receipts.py
    recognition/service.py  recognize_upload (트랙 B)
    recognition/audit.py    인식 기록
    recognition/ratelimit.py
  core/              1차에서 가져온 계산 코드
  prompts/v1.md, v2.md
  eval/              정답표, 생성 영수증 13장, 측정 스크립트
  tests/
web/                 Next.js (App Router, TypeScript)
supabase/001_init.sql, 002_add_expenses.sql
```

## 5. 권한: 링크가 곧 권한

- 여행을 만들면 토큰 두 개가 나온다. `admin_token`(총무용), `share_token`(친구용). 각각 `secrets.token_urlsafe(24)`.
- DB에는 SHA-256 해시만 저장한다. 원문은 만들 때 한 번만 응답으로 나간다.
- 요청은 헤더 `x-trip-token`으로 토큰을 보낸다. 총무 토큰이면 `admin`, 공유 토큰이면 `member`.
- 여행이 없거나 토큰이 틀리면 둘 다 404 `TRIP_NOT_FOUND`(여행의 존재를 알려 주지 않는다). 비교는 `hmac.compare_digest`.
- 친구는 화면에서 자기 이름을 고른다. 서버는 이 선택을 검증하지 않는다(일행끼리의 신뢰에 맡긴다. 한계에 적는다).
- `member`가 할 수 있는 것: 조회, 자기 참여 표시, 송금 완료 표시. 나머지는 403 `ADMIN_ONLY`.

## 6. 데이터 (`supabase/001_init.sql`)

| 테이블 | 열 |
|---|---|
| `trips` | `id uuid pk`, `name`, `start_date`, `end_date`, `leader_member_id uuid`, `payout jsonb`(bank, account_number, account_holder), `status`('open'/'finalized'), `admin_token_hash`, `share_token_hash`, `is_demo bool`, `created_at` |
| `members` | `id uuid pk`, `trip_id fk`, `name`, `position int`. (trip_id, name) 유일 |
| `expenses` | `id uuid pk`, `trip_id fk`, `source`('ai'/'manual'), `merchant_name`, `merchant_address`, `paid_at timestamp`, `time_known bool`, `amount int >= 0`, `category`, `payer_member_id fk`, `excluded bool`, `image_hash`, `warnings jsonb`, `created_at` |
| `expense_participants` | `expense_id fk`, `member_id fk`, pk(둘 다) |
| `transfers` | `id uuid pk`, `trip_id fk`, `from_member_id`, `to_member_id`, `amount int`, `sent_at timestamptz null` |
| `recognition_logs` | `id uuid pk`(= request_id), `trip_id`, `image_hmac`, `recognizer`, `model`, `prompt_version`, `outcome`('ok'/'not_receipt'/'unsupported'/'failed'/'rate_limited'), `error_code`, `latency_ms`, `image_bytes int`, `created_at` |

- 모든 테이블에 RLS를 켜고 정책을 만들지 않는다. 외래 키는 `on delete cascade`.
- 확정(`finalize`)은 `transfers`를 지우고 새로 넣은 뒤 `status`를 바꾼다. 한 번에 일어나야 하므로 SQL 함수 `finalize_trip(trip_id uuid, rows jsonb)`를 만들어 RPC로 부른다. `reopen_trip(trip_id uuid)`도 같다.
- 결제와 참여자는 SQL 함수 `add_expenses(rows jsonb)`(`supabase/002_add_expenses.sql`)로 한 번에 넣는다. 함수가 없으면 백엔드가 두 번에 나눠 넣는다.

## 7. API 계약

공통
- 기본 경로 `/api`. JSON. 모든 응답에 `x-request-id` 헤더.
- 200대가 아닌 응답 본문: `{"error_code": "...", "message": "사용자에게 보여 줄 한국어 문장"}`. `message`에 입력 내용을 넣지 않는다.
- 형식 오류 422 `INVALID_REQUEST`, 없는 경로 404 `NOT_FOUND`, 내부 오류 500 `INTERNAL_ERROR`.
- 금액은 원 단위 정수. 날짜는 `YYYY-MM-DD`, 일시는 `YYYY-MM-DDTHH:MM:SS`(시간대 없음, 영수증에 적힌 현지 시각).

| 메서드와 경로 | 권한 | 설명 |
|---|---|---|
| `GET /health` | 없음 | `{"status":"ok","recognizer":"claude","prompt_version":"v2"}` |
| `POST /api/trips` | 없음 | 여행 만들기 |
| `POST /api/demo-trip` | 없음 | 예시 여행을 하나 복사해 만든다(`eval/demo_trip.json`). 응답은 `POST /api/trips`와 같다 |
| `GET /api/trips/{trip_id}` | 둘 다 | `TripView` |
| `POST /api/trips/{trip_id}/receipts` | admin | `multipart/form-data`, 필드 `file`. 사진 한 장을 읽어 결제를 만든다 |
| `POST /api/trips/{trip_id}/expenses` | admin | 결제 직접 추가 |
| `PATCH /api/trips/{trip_id}/expenses/{expense_id}` | admin | 결제 수정(준 필드만) |
| `DELETE /api/trips/{trip_id}/expenses/{expense_id}` | admin | 204 |
| `PUT /api/trips/{trip_id}/expenses/{expense_id}/participants/{member_id}` | 둘 다 | `{"joined": true}`. 참여 표시 |
| `POST /api/trips/{trip_id}/finalize` | admin | 정산 확정 |
| `POST /api/trips/{trip_id}/reopen` | admin | 확정 취소(송금 표시도 지워진다) |
| `POST /api/trips/{trip_id}/transfers/{transfer_id}/sent` | 둘 다 | `{"sent": true}` |
| `POST /api/trips/{trip_id}/share-token` | admin | 친구 링크 다시 만들기. 200 `{"share_token": "…"}`. 예전 친구 링크는 바로 404가 된다. 예시 여행에서도 된다 |

상태 규칙
- `status`가 `finalized`이면 결제와 참여를 바꾸는 요청은 409 `TRIP_FINALIZED`.
- `finalize`는 `core.settlement.readiness_errors`가 비어 있을 때만 된다. 아니면 409 `NOT_READY`이고 `message`에 첫 번째 사유를 넣는다.
- `open`에서 `transfers/.../sent`는 409 `NOT_FINALIZED`.
- 결제의 마지막 참여자를 빼는 요청은 409 `LAST_PARTICIPANT`.
- 여행당 결제는 최대 100건(409 `TOO_MANY_EXPENSES`), 사람은 2~12명.

`POST /api/trips` 요청과 응답
```json
{
  "name": "제주 2박 3일",
  "start_date": "2026-11-20",
  "end_date": "2026-11-22",
  "members": ["지원", "민수", "하늘"],
  "leader": "지원",
  "payout": {"bank": "카카오뱅크", "account_number": "3333-01-2345678", "account_holder": "김지원"}
}
```
```json
{"trip_id": "uuid", "admin_token": "…", "share_token": "…"}
```
- 검증은 `core.schema.Trip`의 규칙을 그대로 쓴다(이름 중복, 총무가 일행에 있는지, 날짜 순서). 계좌번호는 `core.payment_message.clean_account_number`. `payout`은 없어도 된다.
- 실패는 422 `INVALID_REQUEST`이고 `message`에 `core`가 낸 한국어 사유를 넣는다(사유 문구는 고정 문장이라 입력이 섞이지 않는 것만 쓴다. 이름이 섞이는 문구는 "입력을 확인해 주세요"로 바꾼다).

`TripView`
```json
{
  "role": "admin",
  "trip": {
    "id": "uuid", "name": "제주 2박 3일", "start_date": "2026-11-20", "end_date": "2026-11-22",
    "leader_member_id": "uuid", "status": "open", "is_demo": false,
    "payout": {"bank": "카카오뱅크", "account_number": "3333-01-2345678", "account_holder": "김지원"}
  },
  "members": [{"id": "uuid", "name": "지원"}],
  "expenses": [{
    "id": "uuid", "source": "ai", "merchant_name": "제주흑돼지", "merchant_address": null,
    "paid_at": "2026-11-20T19:12:00", "time_known": true, "amount": 84000, "category": "food",
    "payer_member_id": "uuid", "participant_ids": ["uuid"], "excluded": false, "warnings": []
  }],
  "duplicates": [["expense_id", "expense_id"]],
  "balances": [{"member_id": "uuid", "paid": 84000, "owed": 28000, "diff": 56000}],
  "transfers": [{
    "id": null, "from_member_id": "uuid", "to_member_id": "uuid", "amount": 28000,
    "sent_at": null, "message": "송금 안내 문장"
  }],
  "readiness_errors": []
}
```
- `expenses`는 `core.expense_builder.sort_expenses` 순서.
- `open`일 때 `transfers`는 지금 내역으로 계산한 미리 보기이고 `id`가 `null`이다. `finalized`일 때는 저장된 행이고 `id`가 있다.
- `message`는 `core.payment_message.build_message`의 결과다.
- 결제를 바꾸는 요청(`receipts`, `expenses`, `participants`, `finalize`, `reopen`, `sent`)의 성공 응답은 모두 갱신된 `TripView`다. 화면은 응답으로 상태를 통째로 바꾼다. `receipts`와 `expenses` 생성만 201, 나머지는 200. `DELETE`는 204.

`POST .../expenses` 요청
```json
{"merchant_name": "편의점", "amount": 12000, "paid_at": "2026-11-21T09:30:00", "time_known": true,
 "category": "etc", "payer_member_id": "uuid", "participant_ids": ["uuid", "uuid"]}
```
- `paid_at`은 없어도 된다. `participant_ids`를 생략하면 전원.
- `PATCH`는 위 필드와 `excluded`를 받는다.

`POST .../receipts`
- 사진은 최대 10MB(413 `IMAGE_TOO_LARGE`). 형식은 JPEG, PNG, WebP, HEIC. 읽을 수 없으면 415 `UNSUPPORTED_IMAGE`.
- 영수증이 아니면 422 `NOT_RECEIPT`. 외화면 422 `FOREIGN_CURRENCY`. 금액을 못 읽으면 422 `AMOUNT_NOT_FOUND`.
- 인식기 실패·시간 초과는 503 `RECOGNIZER_FAILED`. 키가 없어도 같다.
- 요청 제한에 걸리면 429 `RATE_LIMITED`.
- 성공하면 결제를 만든다. 결제한 사람은 총무, 참여는 전원, `source="ai"`. 날짜가 여행 기간 밖이면 `warnings`에 문장을 넣는다(`core.expense_builder`의 규칙).
- 예시 여행(`is_demo`)에는 사진을 올릴 수 없다(403 `DEMO_READ_ONLY_UPLOAD`). 인식 비용을 막기 위해서다. 그 밖의 수정은 된다.

## 8. 영수증 인식 (트랙 B)

`app/recognition/service.py`가 내놓는 함수 하나를 라우터가 부른다.

```python
def recognize_upload(raw: bytes, *, trip_id: str, request_id: str, client_ip: str,
                     background: BackgroundTasks | None = None) -> Receipt:
    """사진 한 장을 읽어 core.schema.Receipt를 돌려준다. 실패는 AppError로 낸다."""
```

순서: 크기 검사 → 요청 제한 → `core.image_utils.normalize_image`(EXIF 제거, 축소) → 인식기 호출 → 결과 검사(`not_receipt`, 통화, 금액) → 인식 기록(라우터가 `background`를 주면 응답 뒤 작업으로 쓴다. 그 작업에는 지문과 숫자만 넘긴다. 실패해도 결과는 돌려준다).

- 인식기: `core/recognizer/claude.py`를 새로 만든다. `Recognizer` 프로토콜을 따른다. Anthropic SDK의 `messages.parse`에 사진과 프롬프트를 주고 `Receipt` 스키마로 받는다. 모델 `claude-haiku-5-5`(환경 변수로 바꿀 수 있음), thinking 끔, 재시도 0, 시간제한 20초. `RECOGNIZER=claude|gemini|mock`, 기본 `claude`. 구현 전에 `claude-api` 스킬을 읽는다.
- 프롬프트는 `prompts/v1.md`, `v2.md`를 그대로 쓴다. 기본 `v2`.
- 인식 기록: 사진 대신 `HMAC-SHA256(LOG_HMAC_KEY, 정리한 사진 바이트)`와 결과만 남긴다.
- 요청 제한(메모리): IP당 분당 10장, 여행당 30장, 서버 전체 하루 `RECOGNIZE_DAILY_LIMIT`(기본 300)장.
- 인식기가 준 `merchant_name`과 `warnings`는 화면에 글자로만 표시한다(HTML로 해석하지 않는다). 가게 이름은 80자로 자른다.
- 측정: `python -m eval.run_eval --prompt v1|v2 --recognizer claude --source synthetic`가 돌게 한다. 결과 요약을 `eval/results/`에 `.md`로 남긴다.

## 9. 화면 (트랙 C)

Next.js App Router, TypeScript, Tailwind. 폰 화면이 기준이다(360px에서 깨지지 않게). API 주소는 `NEXT_PUBLIC_API_BASE`.

| 경로 | 화면 |
|---|---|
| `/` | 소개 한 줄, 그림, 세 단계 안내, `새 여행 만들기`, 이 기기에서 만든 여행(이어서 하기). 로그인하면 내 여행과 알림이 소개 대신 온다 |
| `/new` | 여행 이름, 날짜, 함께한 사람(칩으로 추가), 총무, 총무 계좌. 만들면 `/t/{trip_id}#k={admin_token}`으로 이동 |
| `/t/[tripId]#k=토큰` | 역할에 따라 아래 둘 중 하나 |

총무 화면(탭 세 개)
1. **결제 내역**: 영수증 올리기(여러 장 선택, 3장씩 동시에 올리고 장마다 진행·실패 표시), 날짜별 목록, 결제를 누르면 펼쳐서 금액·결제한 사람·참여자·제외 수정, 직접 추가, 삭제, 중복 의심 표시
2. **정산**: 준비가 안 됐으면 사유 표시. 사람별 낸 돈·부담할 돈·차액, 보낼 돈 미리 보기, `정산 확정하기`. 확정 뒤에는 송금별 완료 표시와 `확정 취소`
3. **공유**: 친구용 링크(`/t/{id}#k={share_token}`) 복사 버튼, 총무용 링크는 "이 주소를 잃어버리면 다시 들어올 수 없어요" 안내와 함께 복사

친구 화면
1. 이름 고르기(브라우저에 기억)
2. 내가 낼 돈 요약 → 결제 목록에서 내가 포함된 결제에 `빠졌어요` / `함께했어요` 전환(확정 전에만)
3. 확정 뒤: 내가 보낼 돈, `계좌 복사`, `메시지 복사`, `보냈어요`

- 토큰은 주소의 프래그먼트(`#k=`)에서 읽어 헤더로 보낸다. 프래그먼트는 서버로 전송되지 않아 호스팅의 요청 기록에 남지 않는다. 총무 토큰은 만든 직후 `localStorage`에도 넣어 첫 화면에서 "이어서 하기"로 돌아올 수 있게 한다.
- 오류는 서버의 `message`를 그대로 보여 준다. 빈 상태, 로딩, 실패 상태를 모든 목록에 둔다.
- `<meta name="referrer" content="no-referrer">`. 서버가 준 글자는 React의 기본 이스케이프로만 표시한다(`dangerouslySetInnerHTML` 금지).
- PWA: `manifest.webmanifest`와 아이콘(홈 화면에 추가). 서비스 워커는 두지 않는다.
- 카피는 해요체. 이모지는 쓰지 않는다.

## 10. 설정

백엔드 환경 변수: `ANTHROPIC_API_KEY`, `RECOGNIZER`(기본 claude), `RECOGNIZER_MODEL`(기본 claude-haiku-5-5), `PROMPT_VERSION`(기본 v2), `RECOGNIZER_TIMEOUT_S`(기본 20), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LOG_HMAC_KEY`, `WEB_ORIGINS`(CORS 허용 출처, 쉼표 구분), `REPO`(`supabase` 또는 `memory`, 기본 `supabase`), `RECOGNIZE_DAILY_LIMIT`.

- 시작할 때 `REPO=supabase`인데 Supabase 값이나 `LOG_HMAC_KEY`가 비면 서버를 띄우지 않는다(이름표만 남긴다). `ANTHROPIC_API_KEY`가 없으면 서버는 뜨고 사진 인식만 503이다.
- 배포: 백엔드는 Render(`backend/`, `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, Python 3.14), 화면은 Vercel(`web/`).

## 11. 작업 나누기

| 트랙 | 브랜치 | 고치는 곳 | 내용 |
|---|---|---|---|
| A 데이터와 API | `feat/api` | `backend/app/`(단 `recognition/` 제외), `backend/tests/test_api_*`, `supabase/`, `backend/requirements.txt` | 앱 뼈대, 권한, 저장소 두 가지, 모든 라우터, `receipts` 라우터는 `recognize_upload`를 불러 결제를 만든다 |
| B 인식 | `feat/recognition` | `backend/app/recognition/`, `backend/core/recognizer/claude.py`, `backend/eval/`, `backend/tests/test_recognition_*` | 8장 전체와 측정 |
| C 화면 | `feat/web` | `web/` | 9장 전체. 백엔드가 없어도 볼 수 있게 `NEXT_PUBLIC_API_BASE`가 비면 메모리 가짜 API로 동작 |

- A와 B가 만나는 곳은 `recognize_upload`의 시그니처(8장)와 `app/errors.py`의 `AppError(status_code, error_code, message)`뿐이다. B는 `app/errors.py`와 `app/config.py`를 A가 만든다고 보고, 자기 브랜치에서는 같은 이름의 최소 파일을 두되 합칠 때 A의 것을 쓴다(B가 필요한 설정 이름은 10장에 있다).
- 테스트는 키 없이 돈다. 인식기는 가짜로, 저장소는 메모리 구현으로 테스트한다. 실제 호출 테스트에는 `@pytest.mark.live`를 붙인다.

## 12. 수치와 안정성 (과제 요건)

- **수치**: 프롬프트 v1 대 v2의 핵심 3필드 정확도(가게 이름, 결제 시각, 결제 금액이 모두 정답인 비율). 1차는 로컬 모델로 76.9% → 92.3%였다. 이번에는 배포에서 실제로 쓰는 인식기(Claude)로 다시 잰다.
- **안정성 시연**: (1) 영수증이 아닌 사진과 너무 큰 파일 거절 (2) 틀린 토큰은 404, 친구 토큰으로 총무 기능은 403 (3) 인식기 키를 빼면 503이고 직접 입력으로 계속 쓸 수 있음 (4) Supabase 익명 키로는 0행.

## 13. 한계

- 친구가 고른 이름을 서버가 확인하지 않는다. 공유 링크를 아는 사람은 누구의 참여 표시든 바꿀 수 있다.
- 총무 링크를 잃어버리면 복구할 수 없다.
- 사진은 Claude API로 나간다. 사진 속 카드번호를 자동으로 가리지 않는다(추출하지 않을 뿐이다).
- 요청 제한은 서버 메모리에 있어 재시작하면 초기화된다.
- 평가셋은 생성 영수증 13장이고 프롬프트를 그 이미지를 보고 고쳤다.
