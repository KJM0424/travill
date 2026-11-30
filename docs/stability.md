# 안정성 시연

`docs/design.md` 12장의 네 가지를 curl로 보여 준다. 모든 오류 본문은 `{"error_code": "...", "message": "..."}`이고, 모든 응답에 `x-request-id` 헤더가 붙는다.

## 확인 상태

| 시연 | 확인 방법 |
|---|---|
| 1. 너무 큰 파일 413, 읽을 수 없는 파일 415 | 2026-12-01 로컬(`REPO=memory`)에서 아래 명령으로 확인했다 |
| 1. 영수증이 아닌 사진 422 | 실제 Claude 호출로는 확인하지 못했다. 가짜 인식기로 `tests/test_api_receipts.py`, `tests/test_recognition_service.py`가 확인한다 |
| 2. 틀린 토큰 404, 친구 토큰 403 | 로컬에서 확인했다 |
| 3. 키 없이 503, 직접 추가 201 | 로컬에서 확인했다 |
| 4. 익명 키 0행 | 배포한 Supabase가 아직 없어 확인하지 못했다. 기대 응답은 `supabase/001_init.sql`의 설정에서 나온 것이다 |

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

배포 환경에서는 `B`를 Render 주소로 바꾼다. 예시 여행(`/api/demo-trip`)에는 사진을 올릴 수 없으므로(403 `DEMO_READ_ONLY_UPLOAD`) 1번과 3번은 새로 만든 여행으로 한다.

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

`/health`는 키가 없어도 `{"status":"ok","recognizer":"claude","prompt_version":"v2"}`를 돌려준다. Claude 호출이 20초를 넘거나 연결이 끊겨도 같은 503이다(재시도하지 않는다).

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

같은 방법으로 `members`, `expenses`, `expense_participants`, `transfers`, `recognition_logs`도 `[]`이어야 한다. 쓰기(`POST /rest/v1/trips`)와 확정 함수 호출(`POST /rest/v1/rpc/finalize_trip`)은 거절되어야 한다. 정확한 상태 코드와 오류 본문은 배포 뒤 확인해 이 문서에 채운다.

같은 요청을 service role 키로 보내면 행이 보인다. 이것으로 "데이터는 있지만 익명 키로는 안 보인다"를 함께 보여 줄 수 있다.
