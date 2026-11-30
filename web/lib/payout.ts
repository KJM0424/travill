// 받을 계좌 입력 규칙. 계좌번호를 적으면 은행과 예금주가 필수이고, 토스 아이디만 넣는 것은 된다.
// 백엔드도 같은 규칙으로 422를 낸다("계좌번호를 적었다면 은행과 예금주도 적어 주세요.").

import type { Payout } from "./api";
import { cleanTossId } from "./toss";

export const PAYOUT_INCOMPLETE = "계좌번호를 적었다면 은행과 예금주도 적어 주세요.";

export interface PayoutInput {
  bank: string;
  account_number: string;
  account_holder: string;
  toss_id: string;
}

export type PayoutErrors = Partial<Record<"bank" | "account" | "holder" | "toss", string>>;

/** 칸마다의 오류. required면 계좌번호나 토스 아이디 중 하나는 있어야 한다. */
export function payoutErrors(input: PayoutInput, { required }: { required: boolean }): PayoutErrors {
  const e: PayoutErrors = {};
  const account = input.account_number.trim();
  const toss = cleanTossId(input.toss_id);
  if (account) {
    if (!/^\d{8,16}$/.test(account.replace(/[\s-]/g, ""))) e.account = "계좌번호는 숫자와 -로 8~16자리를 적어 주세요.";
    if (!input.bank.trim()) e.bank = "은행을 적어 주세요.";
    if (!input.account_holder.trim()) e.holder = "예금주를 적어 주세요.";
  }
  if (toss === null) e.toss = "토스 아이디는 영문, 숫자, 점, 밑줄로 적어 주세요.";
  if (required && !account && !toss && !e.toss) e.account = "계좌번호나 토스 아이디 중 하나는 적어 주세요.";
  return e;
}

/** 검사를 통과한 입력을 보낼 모양으로. 다 비었으면 null. */
export function toPayout(input: PayoutInput): Payout | null {
  const toss = cleanTossId(input.toss_id) || null;
  const p: Payout = {
    bank: input.bank.trim() || null,
    account_number: input.account_number.trim() || null,
    account_holder: input.account_holder.trim() || null,
    toss_id: toss,
  };
  return p.bank || p.account_number || p.account_holder || p.toss_id ? p : null;
}

/** 실제로 보낼 수 있는 계좌인지: 은행과 계좌번호가 모두 있거나 토스 아이디가 있다. */
export function hasPayout(p: Payout | null | undefined): boolean {
  return Boolean(p && ((p.bank && p.account_number) || p.toss_id));
}
