# DB

Supabase(Postgres). 정의는 `supabase/`의 SQL 여섯 개에 있다. 새 프로젝트의 SQL Editor에서 차례로 실행한다.

| 파일 | 내용 |
|---|---|
| [`001_init.sql`](supabase/001_init.sql) | 여섯 테이블, 인덱스, RLS, 확정 함수 두 개 |
| [`002_add_expenses.sql`](supabase/002_add_expenses.sql) | 결제와 참여자를 한 번에 넣는 함수 `add_expenses` |
| [`003_accounts.sql`](supabase/003_accounts.sql) | 계정: `profiles`, `notifications` 테이블, `trips.owner_user_id`, `members.user_id` 열. `if not exists`로 써서 여러 번 실행해도 된다 |
| [`004_member_payout.sql`](supabase/004_member_payout.sql) | 사람별 받을 계좌: `members.payout`, `profiles.payout` 열. 예전 여행의 `trips.payout`을 총무 일행의 `members.payout`으로 옮긴다 |
| [`005_payout_changed.sql`](supabase/005_payout_changed.sql) | 알림 종류에 `payout_changed`를 더한다 |
| [`006_friends.sql`](supabase/006_friends.sql) | `friends` 테이블, 알림 종류에 `friend_added`를 더한다 |

002가 없으면 백엔드는 결제와 참여자를 두 번에 나눠 넣는다. 003이 없으면 계정 기능만 503 `ACCOUNTS_NOT_READY`이고 나머지는 동작한다. 004가 없으면 총무 계좌만 동작하고 사람별·계정 계좌 저장만 503이다. 006이 없으면 친구 기능만 503이다. 004~006도 여러 번 실행해도 결과가 같다.

## 테이블

### `trips` 여행

| 열 | 타입 | 설명 |
|---|---|---|
| `id` | uuid pk | 기본값 `gen_random_uuid()` |
| `name` | text | 여행 이름 |
| `start_date`, `end_date` | date | `end_date >= start_date` 검사 |
| `leader_member_id` | uuid | 총무. `members`와 순환 참조를 피하려고 외래 키를 두지 않았다. 백엔드가 같은 요청에서 만든다 |
| `payout` | jsonb | 총무 계좌(`bank`, `account_number`, `account_holder`). 없어도 된다. 004가 예전 값을 총무 일행의 `members.payout`으로 옮긴다(이 열은 지우지 않는다) |
| `status` | text | `open` 또는 `finalized`. 기본 `open` |
| `admin_token_hash`, `share_token_hash` | text unique | 총무·친구 토큰의 SHA-256 해시. 원문은 저장하지 않는다 |
| `is_demo` | boolean | 예시 여행이면 true. 사진을 올릴 수 없다. 화면에서는 예시 여행을 더 쓰지 않는다 |
| `owner_user_id` | uuid null | 003에서 더함. 로그인한 채 만들었거나 총무 링크로 계정에 저장한 사람(Supabase Auth 사용자 id). 외래 키 없음 |
| `created_at` | timestamptz | |

### `members` 함께한 사람

| 열 | 타입 | 설명 |
|---|---|---|
| `id` | uuid pk | |
| `trip_id` | uuid fk → `trips` | |
| `name` | text | `(trip_id, name)` 유일 |
| `position` | int | 사람 목록의 순서. 백엔드가 이 값으로 정렬한다 |
| `user_id` | uuid null | 003에서 더함. 이 일행이 묶인 계정. `(trip_id, user_id)`는 널이 아닐 때 유일하다(한 여행에서 한 계정은 일행 한 명에만 묶인다) |
| `payout` | jsonb null | 004에서 더함. 이 사람의 받을 계좌(`bank`, `account_number`, `account_holder`, 저장 시각 `updated_at`). `toss_id`는 예전 값이 남아 있을 수 있으나 쓰지 않는다. 계정에 묶인 일행은 본인과 총무만 바꾼다 |

### `expenses` 결제

| 열 | 타입 | 설명 |
|---|---|---|
| `id` | uuid pk | |
| `trip_id` | uuid fk → `trips` | |
| `source` | text | `ai`(영수증 인식) 또는 `manual`(직접 추가) |
| `merchant_name` | text | 가게 이름 |
| `merchant_address` | text | 없어도 된다 |
| `paid_at` | timestamp | 시간대 없음. 영수증에 적힌 현지 시각 |
| `time_known` | boolean | 시각까지 알았는지 |
| `amount` | int | 원 단위, `>= 0` |
| `category` | text | 기본 `etc` |
| `payer_member_id` | uuid fk → `members` | 결제한 사람 |
| `excluded` | boolean | 정산에서 뺐는지 |
| `image_hash` | text | 올린 사진의 HMAC-SHA256 지문. 사진은 저장하지 않는다 |
| `warnings` | jsonb | 인식 경고 문장 목록 |
| `created_at` | timestamptz | |

### `expense_participants` 결제에 함께한 사람

| 열 | 타입 | 설명 |
|---|---|---|
| `expense_id` | uuid fk → `expenses` | |
| `member_id` | uuid fk → `members` | pk는 `(expense_id, member_id)` |

### `transfers` 확정된 송금

| 열 | 타입 | 설명 |
|---|---|---|
| `id` | uuid pk | |
| `trip_id` | uuid fk → `trips` | |
| `from_member_id`, `to_member_id` | uuid fk → `members` | 보내는 사람, 받는 사람 |
| `amount` | int | `> 0` |
| `sent_at` | timestamptz | "보냈어요"를 누른 시각. 누르지 않았으면 null |

확정 전에는 이 테이블에 행이 없다. 화면의 송금 미리 보기는 백엔드가 그때그때 계산한다.

### `recognition_logs` 인식 기록

| 열 | 타입 | 설명 |
|---|---|---|
| `id` | uuid pk | 요청의 `x-request-id`와 같다 |
| `trip_id` | uuid fk → `trips` | |
| `image_hmac` | text | 정리한 사진 바이트의 HMAC-SHA256(`LOG_HMAC_KEY`) |
| `recognizer`, `model`, `prompt_version` | text | 예: `claude`, `claude-haiku-5-5`, `v2` |
| `outcome` | text | `ok`, `not_receipt`, `unsupported`, `failed`, `rate_limited` |
| `error_code` | text | 실패했을 때의 오류 코드 |
| `latency_ms` | int | |
| `image_bytes` | int | 올린 파일 크기 |
| `created_at` | timestamptz | |

### `profiles` 계정 (003)

| 열 | 타입 | 설명 |
|---|---|---|
| `user_id` | uuid pk | Supabase Auth 사용자 id |
| `email` | text unique | 소문자로 바꿔 저장 |
| `payout` | jsonb null | 004에서 더함. 계정의 기본 받을 계좌. 계정이 일행에 묶일 때 그 일행의 계좌가 비어 있으면 복사한다 |
| `display_name` | text | 화면에 보일 이름 |
| `created_at` | timestamptz | |

비밀번호는 이 테이블에 없다. Supabase Auth만 보관한다.

### `notifications` 알림 (003)

| 열 | 타입 | 설명 |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid | 받는 계정 |
| `trip_id` | uuid fk → `trips` null | |
| `kind` | text | `invited`, `finalized`, `reopened`, `sent`, `reminder`, `payout_changed`(005), `friend_added`(006) |
| `message` | text | 서버가 만든 문장. 화면은 글자로만 표시한다 |
| `created_at` | timestamptz | |
| `read_at` | timestamptz null | 읽은 시각 |

### `friends` 친구 (006)

| 열 | 타입 | 설명 |
|---|---|---|
| `user_id` | uuid | 계정 |
| `friend_user_id` | uuid | 친구 계정. pk는 `(user_id, friend_user_id)` |
| `created_at` | timestamptz | |

요청·수락이 없다. 이메일로 등록하면 서로 친구가 되고, 지울 때도 양쪽에서 지운다(`backend/app/accounts_service.py`).

## 관계

```
trips 1 ─── n members
trips 1 ─── n expenses ─── n expense_participants n ─── 1 members
              expenses.payer_member_id ──▶ members
trips 1 ─── n transfers (from_member_id, to_member_id ──▶ members)
trips 1 ─── n recognition_logs
trips 1 ─── n notifications

profiles.user_id ··· trips.owner_user_id, members.user_id, notifications.user_id, friends.user_id, friends.friend_user_id  (외래 키 없음)
```

- 외래 키는 모두 `on delete cascade`다. 여행을 지우면 딸린 행이 모두 지워진다.
- 계정 id(`user_id`, `owner_user_id`)는 Supabase Auth의 사용자 id이고, 외래 키로 걸지 않았다.
- 인덱스: `members.trip_id`, `expenses.trip_id`, `expense_participants.member_id`, `transfers.trip_id`, `recognition_logs.trip_id`. 003에서 `members.user_id`, `trips.owner_user_id`(널 제외), `notifications(user_id, created_at desc)`.
- 백엔드는 여행 하나를 읽을 때 PostgREST의 embed로 `trips`와 딸린 `members`, `expenses`(참여자 포함), `transfers`를 한 번의 요청으로 가져온다(`backend/app/repo/supabase.py`의 `TRIP_SELECT`).

## RLS 방침

- 아홉 테이블 모두(001의 여섯, 003의 `profiles`, `notifications`, 006의 `friends`) `enable row level security`를 켰다.
- 정책(policy)은 하나도 만들지 않았다. 그래서 익명(anon) 키와 로그인 사용자(authenticated) 키로는 어떤 행도 읽거나 쓸 수 없다.
- 백엔드만 service role 키(`SUPABASE_SERVICE_ROLE_KEY`)로 부른다. service role은 RLS를 건너뛴다. 이 키는 Render 환경 변수에만 둔다.
- 화면(`web/`)은 Supabase를 직접 부르지 않는다. 로그인도 백엔드가 Supabase Auth를 대신 부른다. 권한 검사(토큰이나 세션 → 역할)는 백엔드 한곳에서 한다.

## 함수

여러 행을 함께 바꾸는 일은 SQL 함수로 만들어 한 트랜잭션에서 실행한다. 백엔드가 `POST /rest/v1/rpc/<함수 이름>`으로 부른다.

| 함수 | 하는 일 |
|---|---|
| `finalize_trip(trip_id uuid, rows jsonb)` | 여행 행을 잠그고(`for update`) `status = 'open'`인지 확인한다. 아니면 `P0002` 오류. 그 여행의 `transfers`를 지우고 `rows`의 송금을 넣은 뒤 `status`를 `finalized`로 바꾼다 |
| `reopen_trip(trip_id uuid)` | 여행 행을 잠그고 `status = 'finalized'`인지 확인한다. 아니면 `P0002` 오류. `transfers`(완료 표시 포함)를 지우고 `status`를 `open`으로 바꾼다 |
| `add_expenses(rows jsonb)` (002) | `rows`의 결제를 `expenses`에 넣고, 각 행의 `participant_ids`를 `expense_participants`에 넣는다. 왕복을 줄이고 결제와 참여자가 함께 들어가게 한다 |

- 세 함수 모두 `set search_path = public`이다.
- 함수는 기본으로 누구나 실행할 수 있어서 `public`, `anon`, `authenticated`의 실행 권한을 빼고 `service_role`에만 줬다.

## 익명 키 검증 방법

익명 키로 읽으면 빈 목록이 나와야 한다. 키는 명령에 직접 적지 않고 환경 변수로 넣는다.

```bash
export SUPABASE_URL=...        # 프로젝트 주소
export SUPABASE_ANON_KEY=...   # Project Settings > API의 anon 키

for t in trips members expenses expense_participants transfers recognition_logs profiles notifications friends; do
  printf '%s ' "$t"
  curl -s "$SUPABASE_URL/rest/v1/$t?select=*&limit=1" \
    -H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY"
  echo
done
```

기대 결과는 테이블마다 `[]`다. 쓰기와 RPC도 시험한다.

```bash
curl -s -X POST "$SUPABASE_URL/rest/v1/rpc/reopen_trip" \
  -H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY" \
  -H 'content-type: application/json' -d '{"trip_id":"00000000-0000-0000-0000-000000000000"}' -w " %{http_code}\n"
```

실행 권한이 없으므로 거절되어야 한다. 배포한 Supabase에서 익명 키로 실제로 시험하지 않아 응답(상태 코드와 본문)은 확인하지 못했다.
