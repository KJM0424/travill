-- 알림 종류에 payout_changed(확정 뒤 받을 계좌가 바뀜)를 더한다. 003 뒤에 실행한다. 여러 번 실행해도 된다.
alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check
  check (kind in ('invited', 'finalized', 'reopened', 'sent', 'reminder', 'payout_changed'));
