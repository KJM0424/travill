-- 사람마다 받을 계좌 (docs/design-accounts.md 5-1장). 더하기만 한다. 003 뒤에 실행한다.
-- 여러 번 실행해도 결과가 같다.

alter table members add column if not exists payout jsonb;
alter table profiles add column if not exists payout jsonb;

-- 예전 여행의 총무 계좌(trips.payout)를 총무 일행의 payout으로 옮긴다. trips.payout은 그대로 둔다.
update members m
set payout = t.payout
from trips t
where t.id = m.trip_id
  and t.leader_member_id = m.id
  and t.payout is not null
  and m.payout is null;
