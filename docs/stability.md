# 안정성 시연

`docs/design.md` 12장의 네 가지를 curl로 보여 준다. 모든 오류 본문은 `{"error_code": "...", "message": "..."}`이고, 모든 응답에 `x-request-id` 헤더가 붙는다.

## 확인 상태

| 시연 | 확인 방법 |
|---|---|
| 1. 너무 큰 파일 413, 읽을 수 없는 파일 415 | 2026-12-01 로컬(`REPO=memory`)에서 아래 명령으로 확인했다 |
| 1. 영수증이 아닌 사진 422 | 2026-12-01 배포 서버에서 실제 Claude로 확인했다 |
| 2. 틀린 토큰 404, 친구 토큰 403 | 배포 서버에서 확인했다 |
| 3. 키 없이 503, 직접 추가 201 | 로컬에서 확인했다(배포 서버에서 키를 빼 보지는 않았다) |
| 4. 익명 키 0행 | 확인하지 못했다. 기대 응답은 `supabase/001_init.sql`, `003_accounts.sql`의 설정에서 나온 것이다 |

## 배포 서버에서 확인한 흐름 (2026-12-01)

배포 서버(`https://travill.onrender.com`, Supabase에 붙음)에서 직접 돌려 본 결과다.

| 요청 | 결과 |
|---|---|
| 여행 만들기 | 201 |
| 영수증 올리기 | 인식해 결제를 만들었다 |
| 친구 토큰으로 `빠졌어요`(참여 표시) | 200 |
| 친구 토큰으로 정산 확정 | 403 `ADMIN_ONLY` |
| 총무 토큰으로 확정 → 송금 `보냈어요` | 200 |
| 틀린 토큰으로 조회 | 404 `TRIP_NOT_FOUND` |
| 영수증이 아닌 사진 | 422 `NOT_RECEIPT`(실제 Claude) |
| 인식 기록(`recognition_logs`) | 사진 없이 지문(`image_hmac`), 크기(`image_bytes`), 결과만 남았다 |
| 화면 주소에서 예시 여행 | 열렸다(그 뒤 화면에서 예시 여행을 없앴다) |
| 가입 | 201 |
| 같은 이메일로 다시 가입 | 409 `EMAIL_TAKEN` |
| 틀린 비밀번호로 로그인 | 401 `INVALID_CREDENTIALS` |
| 세션 갱신 | 200 |
| 로그인한 채 여행 만들기 | 201, 내 여행 목록에 나왔다 |
| 만든 사람이 총무가 아닐 때 `me`로 보낸 일행 | 그 일행이 만든 사람의 계정에 묶였다 |
| 내 정보의 받을 계좌 저장(`PUT /api/me/payout`) | 200 |

초대·알림·재촉의 전체 흐름은 실제 Supabase에 붙인 로컬 서버로 확인했다.

| 요청 | 결과 |
|---|---|
| 초대 전 친구 계정으로 그 여행 조회 | 404 `TRIP_NOT_FOUND` |
| 가입하지 않은 이메일로 초대 | 404 `USER_NOT_FOUND` |
| 가입한 이메일로 초대 | 200 |
| 알림 | `invited`, `finalized`, `reminder`, `sent`가 각각 받는 사람에게 생겼다 |
| 친구 계정으로 확정 취소 | 403 `ADMIN_ONLY` |

사람별 받을 계좌와 친구의 흐름은 03:57에 컨트롤러가 배포 서버에서 계정 세 개로 확인했다.

| 요청 | 결과 |
|---|---|
| 친구 등록 | 됐다 |
| 친구로 일행을 골라 여행 만들기 | 됐다. 초대받은 계정의 내 여행과 알림에 나왔다 |
| 확정 | 송금 두 건이 총무가 아닌 사람에게 갔다. `pay`에 그 사람의 계좌, 복사 글 `토스뱅크 100012345678 83000원`이 들어갔다. 당시 응답에는 `toss.me` 주소도 들어 있었으나 이후 뺐다 |
| 남의 받을 계좌 바꾸기 | 403 `PAYOUT_LOCKED` |
| 보냈어요 | 200 |
| 계좌번호만 넣은 여행 만들기(04:41) | 422 `INVALID_REQUEST` |

처음 보는 사람 관점의 검토 작업자가 실제 화면에서 알림 7종, 자동 갱신, 링크 다시 만들기 뒤 예전 토큰 404 등을 확인했다([`docs/review-first-look.md`](review-first-look.md)의 기능 확인 표).

## 브라우저에서만 나는 문제

로그인한 요청이 실제 브라우저에서 모두 CORS로 막혔다. 허용 헤더에 `authorization`이 빠져 있었다. 백엔드 테스트와 위의 curl 확인은 브라우저의 사전 요청(preflight)을 거치지 않아 통과했다. 시연 영상을 녹화하던 작업자가 실제 화면에서 찾았다. 사전 요청 테스트(`backend/tests/test_api_cors.py`)를 더하고 고쳤다(`1fc59f7`). 사전 요청은 아래처럼 볼 수 있다.

```bash
curl -s -i -X OPTIONS $B/api/me \
  -H "Origin: https://travill.vercel.app" \
  -H "Access-Control-Request-Method: GET" \
  -H "Access-Control-Request-Headers: authorization" | grep -i "access-control-allow-headers"
```

응답의 허용 헤더에 `authorization`이 있어야 한다. 2026-12-01 05시 무렵 배포 서버에서 돌려 보니 200이고 `access-control-allow-headers: Accept, Accept-Language, Content-Language, Content-Type, authorization, content-type, x-trip-token`이었다.

## 아직 확인하지 못한 것

- 실제 폰: 카메라로 찍기, 공유 시트
- 안드로이드에서 송금 앱 열기. 아이폰에서는 2026-12-01 14:10 사용자가 `토스로 보내기`와 `카카오페이로 보내기`를 눌러 계좌번호와 금액이 채워진 송금 화면이 열리는 것을 확인했다(확인용 화면 `/pay-test`와 보내기 화면). 안드로이드용 intent 형식은 그 아이폰에서 열리지 않았다
- 서버가 잠든 상태의 "서버를 깨우는 중이에요" 안내
- Supabase 익명 키 0행
- 브라우저 200% 확대와 실제 화면 낭독기

## 준비

```bash
cd backend
# 3번(키 없음)을 함께 보려면 ANTHROPIC_API_KEY를 비운다
REPO=memory RECOGNIZER=claude ANTHROPIC_API_KEY= .venv/bin/uvicorn app.main:app --port 8000
```

다른 터미널에서 여행을 하나 만들고 토큰을 변수에 담는다. 이름은 지어낸 것이다.

```bash
B=http://localhost:8000
R=$(curl -s -X POST $B/api/trips -H 'content-type: application/json' \
  -d '{"name":"테스트 여행","start_date":"2026-11-20","end_date":"2026-11-22","members":["가람","나래","다온"],"leader":"가람"}')
TID=$(echo "$R" | python3 -c "import sys,json;print(json.load(sys.stdin)['trip_id'])")
AT=$(echo "$R"  | python3 -c "import sys,json;print(json.load(sys.stdin)['admin_token'])")
ST=$(echo "$R"  | python3 -c "import sys,json;print(json.load(sys.stdin)['share_token'])")
```

배포 환경에서는 `B=https://travill.onrender.com`으로 바꾼다. 무료 서버라 잠들어 있으면 첫 요청이 최대 1분쯤 걸린다. 1번과 3번은 위처럼 새로 만든 여행으로 한다(백엔드에 남은 예시 여행 `/api/demo-trip`에는 사진을 올릴 수 없다, 403 `DEMO_READ_ONLY_UPLOAD`).

## 1. 영수증이 아닌 사진과 너무 큰 파일 거절

너무 큰 파일(10MB 초과). 본문을 끝까지 읽기 전에 `content-length`로 먼저 거른다.

```bash
python3 -c "open('big.jpg','wb').write(b'\0'*11*1024*1024)"
curl -s -X POST $B/api/trips/$TID/receipts -H "x-trip-token: $AT" -F "file=@big.jpg" -w " %{http_code}\n"
```
```
{"error_code":"IMAGE_TOO_LARGE","message":"사진은 10MB까지 올릴 수 있어요."} 413
```

사진이 아닌 파일. Pillow로 열어 형식을 본 뒤 거른다. 인식기를 부르기 전이라 키가 없어도 같다.

```bash
echo hello > note.txt
curl -s -X POST $B/api/trips/$TID/receipts -H "x-trip-token: $AT" -F "file=@note.txt" -w " %{http_code}\n"
```
```
{"error_code":"UNSUPPORTED_IMAGE","message":"JPEG, PNG, WebP, HEIC 사진만 읽을 수 있어요."} 415
```

영수증이 아닌 사진(풍경 사진 등). `ANTHROPIC_API_KEY`를 넣고 띄운 서버에서 한다. 인식기가 `doc_type`을 `not_receipt`로 돌려주면 결제를 만들지 않는다.

```bash
curl -s -X POST $B/api/trips/$TID/receipts -H "x-trip-token: $AT" -F "file=@landscape.jpg" -w " %{http_code}\n"
```
```
{"error_code":"NOT_RECEIPT","message":"영수증 사진이 아닌 것 같아요. 다른 사진을 올리거나 직접 입력해 주세요."} 422
```

같은 경로에서 원화가 아니면 422 `FOREIGN_CURRENCY`, 금액을 못 읽으면 422 `AMOUNT_NOT_FOUND`다.

## 2. 틀린 토큰은 404, 친구 토큰으로 총무 기능은 403

틀린 토큰. 여행이 없을 때와 같은 응답이라 여행의 존재를 알려 주지 않는다.

```bash
curl -s -i $B/api/trips/$TID -H 'x-trip-token: wrong'
```
```
HTTP/1.1 404 Not Found
x-request-id: <uuid>
{"error_code":"TRIP_NOT_FOUND","message":"여행을 찾을 수 없어요. 주소를 다시 확인해 주세요."}
```

친구 토큰으로 정산 확정.

```bash
curl -s -X POST $B/api/trips/$TID/finalize -H "x-trip-token: $ST" -w " %{http_code}\n"
```
```
{"error_code":"ADMIN_ONLY","message":"총무만 할 수 있어요."} 403
```

## 3. 인식기 키를 빼면 503이고 직접 입력으로 계속 쓸 수 있다

`ANTHROPIC_API_KEY`를 비우고 띄운 서버에서 진짜 영수증을 올린다.

```bash
curl -s -X POST $B/api/trips/$TID/receipts -H "x-trip-token: $AT" \
  -F "file=@eval/images/synthetic/s01.png" -w " %{http_code}\n"
```
```
{"error_code":"RECOGNIZER_FAILED","message":"지금은 영수증을 읽을 수 없어요. 잠시 뒤에 다시 올리거나 직접 입력해 주세요."} 503
```

같은 여행에 결제를 직접 더한다.

```bash
MID=$(curl -s $B/api/trips/$TID -H "x-trip-token: $AT" | python3 -c "import sys,json;print(json.load(sys.stdin)['members'][0]['id'])")
curl -s -X POST $B/api/trips/$TID/expenses -H "x-trip-token: $AT" -H 'content-type: application/json' \
  -d "{\"merchant_name\":\"편의점\",\"amount\":12000,\"category\":\"etc\",\"payer_member_id\":\"$MID\"}" \
  -o /dev/null -w "%{http_code}\n"
```
```
201
```

`/health`는 키가 없어도 `{"status":"ok","recognizer":"claude","prompt_version":"v2"}`를 돌려준다. Claude 호출이 시간제한(기본 20초, 배포 35초)을 넘거나 연결이 끊겨도 같은 503이다(재시도하지 않는다).

## 4. Supabase 익명 키로는 0행

모든 테이블에 RLS를 켜고 정책을 만들지 않았다. 익명(anon) 키로 PostgREST를 부르면 읽기는 빈 목록, 쓰기는 거절이 나와야 한다. 키는 명령에 직접 적지 않고 환경 변수로 넣는다.

```bash
export SUPABASE_URL=...        # 프로젝트 주소
export SUPABASE_ANON_KEY=...   # Project Settings > API의 anon 키

curl -s "$SUPABASE_URL/rest/v1/trips?select=id" \
  -H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY" -w " %{http_code}\n"
```

기대 응답(확인하지 못했다)

```
[] 200
```

같은 방법으로 `members`, `expenses`, `expense_participants`, `transfers`, `recognition_logs`, `profiles`, `notifications`, `friends`도 `[]`이어야 한다. 쓰기(`POST /rest/v1/trips`)와 확정 함수 호출(`POST /rest/v1/rpc/finalize_trip`)은 거절되어야 한다. 정확한 상태 코드와 오류 본문은 아직 확인하지 않았다.

같은 요청을 service role 키로 보내면 행이 보인다. 이것으로 "데이터는 있지만 익명 키로는 안 보인다"를 함께 보여 줄 수 있다.
