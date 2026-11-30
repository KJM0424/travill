-- 친구(요청·수락 없이 이메일로 등록하면 서로 친구). 003 뒤에 실행한다. 여러 번 실행해도 같다.
create table if not exists friends (
  user_id uuid not null,
  friend_user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_user_id)
);

alter table friends enable row level security;

-- 알림 종류에 friend_added를 더한다(005와 같은 방식).
alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('invited', 'finalized', 'reopened', 'sent', 'reminder', 'payout_changed', 'friend_added'));
