// 받을 계좌 입력 규칙. 은행, 계좌번호, 예금주 셋을 모두 적어야 한다.
// 백엔드도 계좌번호가 있으면 은행과 예금주가 없을 때 422를 낸다("계좌번호를 적었다면 은행과 예금주도 적어 주세요.").

import type { Payout } from "./api";

export const PAYOUT_INCOMPLETE = "계좌번호를 적었다면 은행과 예금주도 적어 주세요.";

export interface PayoutInput {
  bank: string;
  account_number: string;
  account_holder: string;
}

export type PayoutErrors = Partial<Record<"bank" | "account" | "holder", string>>;

/** 칸마다의 오류. required면 계좌번호가 있어야 한다. 계좌번호를 적으면 은행과 예금주도 필수다. */
export function payoutErrors(input: PayoutInput, { required }: { required: boolean }): PayoutErrors {
  const e: PayoutErrors = {};
  const account = input.account_number.trim();
  if (account) {
    if (!/^\d{8,16}$/.test(account.replace(/[\s-]/g, ""))) e.account = "계좌번호는 숫자와 -로 8~16자리를 적어 주세요.";
    if (!input.bank.trim()) e.bank = "은행을 적어 주세요.";
    if (!input.account_holder.trim()) e.holder = "예금주를 적어 주세요.";
  } else if (required || input.bank.trim() || input.account_holder.trim()) {
    e.account = "계좌번호를 적어 주세요.";
  }
  return e;
}

/** 검사를 통과한 입력을 보낼 모양으로. 다 비었으면 null. 예전에 저장된 다른 값은 보내지 않는다. */
export function toPayout(input: PayoutInput): Payout | null {
  const p: Payout = {
    bank: input.bank.trim() || null,
    account_number: input.account_number.trim() || null,
    account_holder: input.account_holder.trim() || null,
  };
  return p.bank || p.account_number || p.account_holder ? p : null;
}

/** 실제로 보낼 수 있는 계좌인지: 은행, 계좌번호, 예금주가 모두 있다. */
export function hasPayout(p: Payout | null | undefined): boolean {
  return Boolean(p && p.bank && p.account_number && p.account_holder);
}
