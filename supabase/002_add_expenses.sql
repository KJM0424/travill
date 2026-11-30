-- 결제와 참여자를 한 번의 RPC로 넣는다(왕복을 줄이고 둘이 함께 들어가게 한다).
-- rows: [{"id", "trip_id", "source", ..., "warnings": [], "participant_ids": ["uuid", ...]}]
-- 이 함수가 없으면 백엔드는 예전처럼 두 번에 나눠 넣는다.
create or replace function add_expenses(rows jsonb)
returns void
language plpgsql
set search_path = public
as $$
begin
  insert into expenses (
    id, trip_id, source, merchant_name, merchant_address, paid_at, time_known,
    amount, category, payer_member_id, excluded, image_hash, warnings
  )
  select (r ->> 'id')::uuid,
         (r ->> 'trip_id')::uuid,
         r ->> 'source',
         r ->> 'merchant_name',
         r ->> 'merchant_address',
         (r ->> 'paid_at')::timestamp,
         (r ->> 'time_known')::boolean,
         (r ->> 'amount')::int,
         r ->> 'category',
         (r ->> 'payer_member_id')::uuid,
         (r ->> 'excluded')::boolean,
         r ->> 'image_hash',
         coalesce(r -> 'warnings', '[]'::jsonb)
  from jsonb_array_elements(add_expenses.rows) as r;

  insert into expense_participants (expense_id, member_id)
  select (r ->> 'id')::uuid, p.member_id::uuid
  from jsonb_array_elements(add_expenses.rows) as r,
       jsonb_array_elements_text(r -> 'participant_ids') as p(member_id);
end;
$$;

revoke execute on function add_expenses(jsonb) from public, anon, authenticated;
grant execute on function add_expenses(jsonb) to service_role;
