// 가짜 API가 쓰는 정산 계산. backend/core/settlement.py, expense_builder.py,
// payment_message.py의 규칙을 그대로 옮겼다. 실제 서버를 쓸 때는 쓰이지 않는다.

import type { Balance, Expense, Member, Payout } from "./api";

const NO_PAYOUT_NOTICE = "받는 분께 계좌를 확인해 주세요.";
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

export interface PlannedTransfer {
  from_member_id: string;
  to_member_id: string;
  amount: number;
}

/** 정산을 막는 사유 목록. 비어 있으면 확정할 수 있다. */
export function readinessErrors(expenses: Expense[]): string[] {
  const active = expenses.filter((e) => !e.excluded);
  if (active.length === 0) return ["결제 건이 없어요."];
  const errors: string[] = [];
  for (const e of active) {
    if (e.amount <= 0) errors.push(`'${e.merchant_name}' 금액이 0원이에요.`);
    if (e.participant_ids.length === 0) errors.push(`'${e.merchant_name}' 함께한 사람이 없어요.`);
  }
  return errors;
}

/** 사람별 낸 돈과 부담액. 1원 단위 나머지는 결제자가 부담한다. */
export function computeBalances(members: Member[], expenses: Expense[]): Balance[] {
  const paid = new Map(members.map((m) => [m.id, 0]));
  const owed = new Map(members.map((m) => [m.id, 0]));
  for (const e of expenses) {
    if (e.excluded || e.participant_ids.length === 0) continue;
    const count = e.participant_ids.length;
    const share = Math.floor(e.amount / count);
    for (const p of e.participant_ids) owed.set(p, (owed.get(p) ?? 0) + share);
    owed.set(e.payer_member_id, (owed.get(e.payer_member_id) ?? 0) + e.amount - share * count);
    paid.set(e.payer_member_id, (paid.get(e.payer_member_id) ?? 0) + e.amount);
  }
  return members.map((m) => {
    const p = paid.get(m.id) ?? 0;
    const o = owed.get(m.id) ?? 0;
    return { member_id: m.id, paid: p, owed: o, diff: p - o };
  });
}

/** 보낼 사람과 받을 사람을 금액이 큰 순서로 짝지어 송금 횟수를 줄인다. */
export function planTransfers(balances: Balance[], members: Member[]): PlannedTransfer[] {
  const name = new Map(members.map((m) => [m.id, m.name]));
  const byAmount = (x: [string, number], y: [string, number]) =>
    y[1] - x[1] || (name.get(x[0]) ?? "").localeCompare(name.get(y[0]) ?? "");
  const debtors = balances.filter((b) => b.diff < 0).map((b): [string, number] => [b.member_id, -b.diff]).sort(byAmount);
  const creditors = balances.filter((b) => b.diff > 0).map((b): [string, number] => [b.member_id, b.diff]).sort(byAmount);
  const out: PlannedTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i][1], creditors[j][1]);
    out.push({ from_member_id: debtors[i][0], to_member_id: creditors[j][0], amount });
    debtors[i][1] -= amount;
    creditors[j][1] -= amount;
    if (debtors[i][1] === 0) i++;
    if (creditors[j][1] === 0) j++;
  }
  return out;
}

/** 날짜순. 같은 날에는 날짜만 아는 건이 먼저, 일시를 모르는 건은 맨 뒤. */
export function sortExpenses(expenses: Expense[]): Expense[] {
  const key = (e: Expense) =>
    e.paid_at === null ? "2" : `0${e.paid_at.slice(0, 10)}${e.time_known ? "1" : "0"}${e.paid_at.slice(11)}`;
  return [...expenses].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

/** 금액이 같고 시각 차이가 10분 이내인 쌍. 시간을 아는 건끼리만 비교한다. */
export function findDuplicates(expenses: Expense[]): [string, string][] {
  const timed = expenses
    .filter((e) => e.time_known && e.paid_at !== null)
    .map((e) => ({ e, t: Date.parse(`${e.paid_at}Z`) }))
    .sort((a, b) => a.t - b.t);
  const pairs: [string, string][] = [];
  timed.forEach((first, i) => {
    for (const second of timed.slice(i + 1)) {
      if (second.t - first.t > DUPLICATE_WINDOW_MS) break;
      if (first.e.amount === second.e.amount) pairs.push([first.e.id, second.e.id]);
    }
  });
  return pairs;
}

/** 원 단위 금액을 "28,000원"으로. */
export function formatWon(amount: number): string {
  return `${amount.toLocaleString("ko-KR")}원`;
}

/** 송금 한 건의 안내 문장. payout은 받는 사람의 계좌다(없으면 null). */
export function buildMessage(
  tripName: string,
  sender: string,
  receiver: string,
  amount: number,
  payout: Payout | null,
): string {
  const first = `[${tripName}] ${sender}님 → ${receiver}님 ${formatWon(amount)}`;
  let line = NO_PAYOUT_NOTICE;
  if (payout?.bank && payout.account_number) {
    line = `계좌: ${payout.bank} ${payout.account_number}`;
    if (payout.account_holder) line += ` (예금주 ${payout.account_holder})`;
  }
  return `${first}\n${line}`;
}
