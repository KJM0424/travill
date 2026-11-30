# 설계 추가: 계정, 내 여행, 초대, 알림, 송금 링크 (2026-12-01)

> `docs/design.md`에 더하는 문서다. 앞 문서의 계약은 그대로 두고 **더하기만** 한다. 링크 방식은 계속 동작해야 한다(가입하지 않은 친구도 쓸 수 있어야 한다).

## 1. 무엇을 더하나

| 기능 | 내용 |
|---|---|
| 로그인 | 이메일과 비밀번호. 로그인은 선택이다 |
| 내 여행 | 내가 만들었거나 내가 낀 여행 목록 |
| 계정에 저장 | 링크로 들어온 여행을 로그인한 계정에 묶는다 |
| 계정으로 초대 | 총무가 일행 한 명을 가입한 계정(이메일, 또는 함께 갔던 사람)에 묶는다. 링크 없이 그 사람의 "내 여행"과 알림에 뜬다 |
| 알림 | 초대, 정산 확정, 확정 취소, 송금 완료, 송금 재촉. 앱 안의 알림 목록이다(푸시는 이번 범위 밖) |
| 송금 링크 | 친구 화면에서 토스 송금 화면을 여는 버튼 |

**뺀 것과 이유**
- 카카오 로그인, 카카오톡 메시지: 개발자 앱 등록과 심사가 필요하다. 다음 단계.
- 웹 푸시: 서비스 워커와 키가 필요하고 아이폰은 홈 화면에 추가한 사람만 받는다. 다음 단계.
- 친구 요청·수락: "함께 갔던 사람"으로 대신한다.
- 서버가 대신 송금: 개인 개발자가 쓸 수 있는 송금 API가 없다.

## 2. 인증

Supabase Auth를 백엔드가 대신 부른다. 화면은 Supabase를 직접 부르지 않는다.

- 가입: `POST {SUPABASE_URL}/auth/v1/admin/users` (service key, `email_confirm: true`, `user_metadata.display_name`). 확인 메일을 보내지 않는다.
- 로그인: `POST /auth/v1/token?grant_type=password`. 갱신: `grant_type=refresh_token`.
- 검증: `GET /auth/v1/user`에 사용자의 access token을 실어 확인한다. 결과를 토큰의 SHA-256을 키로 60초 동안 메모리에 둔다(키는 최대 1,000개).
- `REPO=memory`일 때는 같은 인터페이스의 메모리 인증 구현을 쓴다(테스트, 로컬).
- 비밀번호와 토큰은 로그, 예외, DB에 쓰지 않는다. 비밀번호는 Supabase Auth만 보관한다.
- 가입과 로그인에 IP당 분당 10회 제한(429 `RATE_LIMITED`).

| 메서드와 경로 | 요청 | 응답 |
|---|---|---|
| `POST /api/auth/signup` | `{"email","password","display_name"}` | 201 `Session` / 409 `EMAIL_TAKEN` / 422 |
| `POST /api/auth/login` | `{"email","password"}` | 200 `Session` / 401 `INVALID_CREDENTIALS` |
| `POST /api/auth/refresh` | `{"refresh_token"}` | 200 `Session` / 401 `SESSION_EXPIRED` |
| `GET /api/me` | Bearer | 200 `Me` |

```json
// Session
{"access_token": "…", "refresh_token": "…", "expires_in": 3600,
 "user": {"id": "uuid", "email": "a@example.com", "display_name": "지원"}}
```
- 비밀번호는 8~72자, `display_name`은 1~20자, 이메일은 소문자로 바꿔 쓴다.
- 로그인한 요청은 헤더 `Authorization: Bearer <access_token>`. 틀리거나 만료면 401 `SESSION_EXPIRED`.

```json
// Me
{"user": {"id": "uuid", "email": "a@example.com", "display_name": "지원"},
 "unread": 2,
 "trips": [{"trip_id": "uuid", "name": "제주 2박 3일", "start_date": "2026-11-21", "end_date": "2026-11-23",
            "status": "open", "role": "admin", "member_id": "uuid", "member_name": "지원",
            "diff": 56000, "pending_transfers": 1}]}
```
- `trips`는 내가 주인이거나 내 계정에 묶인 일행이 있는 여행. 최근 만든 순, 최대 50개.
- `diff`는 내 차액(받을 돈이 양수). `pending_transfers`는 확정된 여행에서 내가 보내야 하는데 아직 안 보낸 건수.

## 3. 여행과 계정

- 여행 접근은 `x-trip-token` **또는** Bearer. Bearer면 주인은 `admin`, 묶인 일행은 `member`, 아니면 404 `TRIP_NOT_FOUND`. 둘 다 오면 더 높은 권한을 쓴다.
- `POST /api/trips`에 Bearer가 있으면 주인(`owner_user_id`)으로 기록하고 총무 일행을 그 계정에 묶는다. 응답은 지금과 같다(토큰 두 개도 그대로 준다).
- `POST /api/trips`의 선택 필드 `me`(만든 사람의 일행 이름): Bearer가 있고 `me`가 `members` 안에 있으면 총무 일행 대신 그 일행을 만든 계정에 묶는다(주인 기록은 그대로). `members`에 없으면 422 `INVALID_REQUEST`. Bearer가 없으면 무시한다.
- `TripView`에 더한다(기존 필드는 그대로): `members[].linked`(계정에 묶였는지), `my_member_id`(Bearer로 왔고 묶인 일행이 있으면 그 id, 아니면 `null`), `trip.owned`(주인이 있는 여행인지), `transfers[].pay_links`.

| 메서드와 경로 | 권한 | 설명 |
|---|---|---|
| `POST /api/trips/{id}/claim` | Bearer + `x-trip-token` | 링크로 들어온 여행을 내 계정에 묶는다. 총무 토큰이면 주인이 된다(이미 다른 주인이 있으면 409 `ALREADY_OWNED`). 친구 토큰이면 본문 `{"member_id"}`의 일행을 내 계정에 묶는다(다른 계정에 묶여 있으면 409 `MEMBER_TAKEN`, 내가 이미 다른 일행에 묶여 있으면 옮긴다). 응답 `TripView` |
| `POST /api/trips/{id}/invites` | admin | `{"member_id", "email"}` 또는 `{"member_id", "user_id"}`. 그 일행을 그 계정에 묶고 초대 알림을 만든다. 계정이 없으면 404 `USER_NOT_FOUND`("가입한 계정이 없어요. 링크를 보내 주세요"). `user_id`는 `GET /api/me/contacts`에 있는 사람만 받는다. 응답 `TripView` |
| `GET /api/me/contacts` | Bearer | 내가 낀 여행에 함께 있었던, 계정에 묶인 사람들. `[{"user_id","display_name","email_hint"}]`. `email_hint`는 `ji***@example.com`처럼 가린다 |
| `GET /api/me/notifications` | Bearer | 최근 50개. `[{"id","kind","trip_id","trip_name","message","created_at","read"}]` |
| `POST /api/me/notifications/read` | Bearer | 모두 읽음으로. 200 `{}` |
| `POST /api/trips/{id}/transfers/{tid}/remind` | admin | 아직 안 보낸 송금의 보내는 사람에게 재촉 알림. 그 사람이 계정에 묶여 있지 않으면 409 `NOT_LINKED`("계정이 연결되지 않은 친구예요. 링크를 보내 주세요"). 같은 송금은 10분에 한 번(429 `RATE_LIMITED`). 200 `{}` |

알림이 생기는 때(자기 자신에게는 만들지 않는다)
| kind | 받는 사람 | message 예 |
|---|---|---|
| `invited` | 초대된 계정 | 지원님이 '제주 2박 3일' 정산에 초대했어요 |
| `finalized` | 묶인 일행 전원 | '제주 2박 3일' 정산이 확정됐어요. 보낼 돈을 확인해 주세요 |
| `reopened` | 묶인 일행 전원 | '제주 2박 3일' 정산이 다시 열렸어요 |
| `sent` | 받는 사람과 주인 | 민호님이 28,000원을 보냈다고 표시했어요 |
| `reminder` | 보내는 사람 | '제주 2박 3일' 정산에서 28,000원을 아직 보내지 않았어요 |

- 알림의 `message`는 서버가 만든다. 화면은 글자로만 표시한다.
- 알림 만들기는 응답 뒤 작업으로 하고, 실패해도 원래 요청은 성공이다.
- 토큰만으로 한 행동(로그인하지 않은 친구의 "보냈어요")도 알림을 만든다. 이때 이름은 송금의 보내는 사람 이름을 쓴다.

## 4. 송금 링크

`transfers[].pay_links`: `{"toss": "supertoss://send?amount=28000&bank=카카오뱅크&accountNo=3333012345678&origin=qr"}` 또는 `{"toss": null}`.

- 받는 사람의 계좌(지금은 총무의 `payout`)가 있을 때만 만든다. 은행 이름과 계좌번호(숫자만)를 URL 인코딩한다.
- `payout`에 선택 필드 `toss_id`(토스 아이디)를 둔다. 여행 만들기 요청과 `TripView.trip.payout` 양쪽에 있다. 앞뒤 공백과 맨 앞의 `@`, `toss.me/`, `https://toss.me/`를 떼고 소문자로 바꾼 뒤 `^[a-z0-9._-]{2,30}$`여야 한다. 아니면 422 `INVALID_REQUEST`("토스 아이디를 확인해 주세요."). `trips.payout` jsonb 안에 들어가므로 SQL 변경은 없다.
- `pay_links`는 `{"toss": …, "toss_me": …}`이다. `toss_me`는 받는 사람(지금은 총무)의 `toss_id`가 있으면 `https://toss.me/{id}`, 없으면 `null`. 카카오톡 메시지 안에서는 https 주소만 눌리므로 메시지와 공유에는 `toss_me`를 쓴다. `toss`(supertoss://)는 그대로 둔다.
- `transfers[].message`에도 `toss_id`가 있으면 마지막 줄에 `토스: https://toss.me/{id}`가 붙는다(계좌 줄 다음).
- `PATCH /api/trips/{trip_id}/payout` (admin): 본문은 payout 전체 `{"bank","account_number","account_holder","toss_id"}`(모두 선택, 빠진 칸은 지워진다). 확정된 여행에서도 바꿀 수 있다(계좌는 금액에 영향이 없다). 응답 `TripView`. 이미 만든 여행에 토스 아이디를 나중에 넣는 데 쓴다.
- **supertoss 주소 형식은 공식 문서로 확인하지 못했다.** 화면에서는 폰에서만 버튼을 보이고, "토스가 열리지 않으면 계좌를 복사해 주세요"를 함께 둔다. 계좌 복사와 메시지 복사는 그대로 둔다.

## 5. 데이터 (`supabase/003_accounts.sql`, 더하기만)

- `profiles(user_id uuid pk, email text unique, display_name text, created_at)`
- `trips.owner_user_id uuid null`, `members.user_id uuid null`, (trip_id, user_id) 유일(널 제외)
- `notifications(id uuid pk, user_id uuid, trip_id uuid null → trips on delete cascade, kind text, message text, created_at, read_at null)`, (user_id, created_at desc) 색인
- 새 테이블도 RLS를 켜고 정책을 두지 않는다. 이미 실행한 001, 002를 다시 실행하지 않아도 되게 `alter table … add column if not exists`로 쓴다.
- 003을 실행하지 않은 DB에서는 계정 기능만 503 `ACCOUNTS_NOT_READY`이고 나머지는 지금처럼 동작해야 한다(열이 없다는 오류를 받으면 예전 조회로 물러난다).

## 5-1. 사람마다 받을 계좌 (`supabase/004_member_payout.sql`)

송금은 총무에게만 가지 않는다. 받는 사람의 계좌로 버튼 한 번에 바로 보내게 한다.

- `TripView.members[].payout`: `{"bank","account_number","account_holder","toss_id"}` 또는 `null`. 여행에 들어올 수 있는 사람은 모두 본다.
- `PUT /api/trips/{trip_id}/members/{member_id}/payout`: admin 또는 member(토큰이든 Bearer든). 본문은 payout 전체(모두 선택, 검사 규칙은 trip.payout과 같다). 빈 본문이면 지운다. 확정 뒤에도 된다. 응답 `TripView`. 없는 일행은 404 `MEMBER_NOT_FOUND`.
- `trip.payout`은 남기되 늘 "총무 일행의 payout"과 같다. 여행 만들기의 `payout`과 `PATCH /api/trips/{id}/payout`은 총무 일행의 payout을 바꾸는 것과 같다.
- 계정의 기본 받을 계좌: `GET /api/me`의 `user.payout`, `PUT /api/me/payout`(Bearer, 본문 payout, 응답 `Me`). 계정이 일행에 묶일 때(여행 만들기, claim, invites) 그 일행의 payout이 비어 있고 기본 계좌가 있으면 복사한다. 로그인한 사람이 자기 일행의 payout을 저장하면 기본 계좌가 비어 있을 때 거기에도 저장한다.
- `transfers[].pay`: 받는 사람의 payout이 있으면 `{"bank","account_number","account_holder","toss_me","copy_text"}`, 없으면 `null`. `account_number`는 숫자만. `toss_me`는 받는 사람의 `toss_id`가 있으면 `https://toss.me/{id}`. `copy_text`는 `"{은행} {계좌번호 숫자만} {금액}원"`(예: `카카오뱅크 3333012345678 28000원`), 계좌 없이 토스 아이디만 있으면 `"{금액}원"`. `pay_links`는 그대로 두되 값도 받는 사람의 계좌로 만든다.
- `transfers[].message`도 받는 사람의 payout으로 만든다.
- **잠금**: 계정에 묶인 일행의 payout은 그 계정 본인(Bearer)과 admin만 바꿀 수 있다. 그 밖의 member 권한 요청은 403 `PAYOUT_LOCKED`("본인만 바꿀 수 있어요."). 묶이지 않은 일행은 member도 바꿀 수 있다(공유 링크를 아는 사람이 남의 계좌를 바꿔 돈이 엉뚱한 곳으로 가지 않게).
- **바뀜 알림**: 확정된 여행에서 member 권한(토큰이든 Bearer든, 본인 포함)으로 payout을 바꾸면, 그 사람에게 아직 보내지 않은 송금의 보내는 사람들과 주인에게 알림 `payout_changed`("{이름}님의 받을 계좌가 바뀌었어요. 보내기 전에 확인해 주세요")를 만든다. 계정에 묶인 사람에게만, 자기 자신은 빼고, 응답 뒤 작업으로. `supabase/005_payout_changed.sql`로 알림 종류를 더한다.
- **계좌번호만 있는 계좌 막기**: `account_number`가 있으면 `bank`와 `account_holder`도 있어야 한다. 없으면 422 `INVALID_REQUEST`("계좌번호를 적었다면 은행과 예금주도 적어 주세요."). 여행 만들기의 `payout`, `PATCH /api/trips/{id}/payout`, `PUT .../members/{id}/payout`, `PUT /api/me/payout` 모두 같다. `toss_id`만 있는 것과 완전히 비운 것(지우기)은 된다.
- 검사 전에 저장된 불완전한 계좌도 내보낼 때 막는다. `transfers[].pay.copy_text`는 계좌번호가 있으면 은행이 없어도 넣는다(`"{계좌번호} {금액}원"`). "받을 계좌가 있다"(`GET /api/me/friends`의 `has_payout`, 계정의 기본 계좌를 일행에 복사할지, 여행 안의 저장을 기본 계좌에도 넣을지)는 **은행과 계좌번호가 모두 있거나 `toss_id`가 있을 때**다.
- **`payout_changed`는 바뀐 경우만**: 확정된 여행에서 계좌를 처음 넣은 경우(이전 값이 비어 있음)는 알리지 않는다. 이전 값이 있고 은행이나 계좌번호가 달라졌을 때만 만든다(예금주나 토스 아이디만 바뀐 것은 알리지 않는다).
- **updated_at**: payout을 저장할 때 jsonb 안에 `updated_at`(UTC ISO)을 넣는다. `members[].payout.updated_at`과 `transfers[].pay.updated_at`으로 그대로 내보낸다(예전 값에 없으면 `null`). 화면이 "계좌가 바뀜"을 보여 주는 데 쓴다.
- DB: `members.payout jsonb null`, `profiles.payout jsonb null`. 기존 `trips.payout`은 총무 일행의 payout으로 옮긴다(여러 번 실행해도 같다). 004를 실행하지 않은 DB에서는 지금처럼 총무 계좌만 동작하고, 사람별 계좌 저장과 기본 계좌 저장만 503 `ACCOUNTS_NOT_READY`다(조회는 열이 없다는 오류를 받으면 한 단계 앞의 조회로 물러난다).

## 5-2. 친구와 여행 만들기의 계정 묶기 (`supabase/006_friends.sql`)

- 친구는 요청·수락 없이, 이메일로 찾아 등록하면 서로 친구가 된다. 함께 갔던 사람(`GET /api/me/contacts`)은 그대로 따로 둔다.
- `GET /api/me/friends` (Bearer) → `[{"user_id","display_name","email_hint","has_payout"}]` 이름순.
- `POST /api/me/friends` `{"email"}` → 201 위 목록. 없는 계정 404 `USER_NOT_FOUND`("가입한 계정이 없어요. 가입한 이메일인지 확인해 주세요"), 자기 자신 409 `SELF_FRIEND`, 이미 친구면 200으로 목록만(알림 없음). 화면은 201과 200으로 "친구로 등록했어요"와 "이미 친구예요"를 구분한다. 상대에게 알림 `friend_added`("{이름}님이 친구로 등록했어요", `trip_id` 없음). IP당 분당 10회(429 `RATE_LIMITED`).
- `DELETE /api/me/friends/{user_id}` → 200 목록(양쪽에서 지운다).
- `POST /api/trips`의 선택 필드 `member_users`: `{"일행 이름": "user_id"}`. Bearer가 있을 때만 쓴다. user_id는 내 친구이거나 함께 갔던 사람이어야 하고, 이름이 `members`에 없거나, 같은 user_id가 두 번이거나, 만든 사람 자신이거나 만든 사람의 일행(`me`, 없으면 총무) 이름이면 422 `INVALID_REQUEST`("입력을 확인해 주세요."). 만들 때 그 일행을 그 계정에 묶고, 일행의 계좌가 비어 있으면 계정의 기본 받을 계좌를 복사하고, `invited` 알림을 만든다. `me`와 함께 쓸 수 있다.
- `GET /api/me`의 `user.payout`(5-1장)을 그대로 쓴다.
- DB: `friends(user_id uuid, friend_user_id uuid, created_at, pk(둘 다))`, RLS 켜고 정책 없음, 알림 kind 제약에 `friend_added` 추가(여러 번 실행해도 같다). 006을 실행하지 않은 DB에서는 친구 기능만 503 `ACCOUNTS_NOT_READY`이고, `member_users`는 함께 갔던 사람만으로 검사한다.

## 6. 화면

- 머리말 오른쪽: 로그인 전 `로그인`, 후에는 이름과 알림 개수.
- `/login`, `/signup`: 한 화면에 칸 두세 개. 오류는 칸 아래.
- `/`(첫 화면): 로그인했으면 **내 여행** 목록(여행 이름, 날짜, 내 차액 또는 "보낼 돈 1건 남음", 상태)과 **알림** 목록이 소개 문구보다 위에 온다. 로그인 전에는 지금과 같고 "로그인하면 여행이 계정에 남아요" 한 줄.
- `/t/[id]`: 토큰(`#k=`)이 없어도 로그인 상태면 Bearer로 연다. 토큰으로 들어왔고 로그인 상태면 자동으로 `claim`한다(친구는 이름을 고른 뒤). 로그인하지 않은 채 링크로 들어온 사람에게는 화면 아래 작은 한 줄 "로그인하면 다음에 링크 없이 볼 수 있어요".
- 총무의 공유 탭: 일행 목록에 `연결됨` 표시. 연결되지 않은 일행마다 `계정으로 초대`(이메일 입력, 또는 함께 갔던 사람 고르기). 링크 공유는 그대로 둔다.
- 총무의 정산 탭(확정 뒤): 안 보낸 송금마다 `재촉하기`. 연결되지 않은 사람이면 버튼 대신 "링크로 알려 주세요".
- 친구 화면(확정 뒤): `토스로 보내기`(폰에서만), 계좌 복사, 메시지 복사, 보냈어요.
- 알림: 첫 화면과 머리말에서 30초마다 `GET /api/me`로 개수를 다시 받는다. 알림을 누르면 그 여행으로 간다. 목록을 열면 읽음으로 바꾼다.
- 세션: access token과 refresh token을 `localStorage`에 둔다. 401 `SESSION_EXPIRED`면 한 번 갱신을 시도하고, 실패하면 로그아웃 상태로 돌린다. 로그아웃 버튼.
- 가짜 API에도 같은 기능을 넣는다.

## 7. 작업 나누기

| 트랙 | 브랜치 | 고치는 곳 |
|---|---|---|
| 계정 API | `feat/accounts-api` | `backend/`(core 제외), `supabase/003_accounts.sql` |
| 계정 화면 | `feat/accounts-web` | `web/` |

두 트랙은 이 문서의 계약으로만 만난다. 계약을 바꿔야 하면 멈추고 묻는다.
