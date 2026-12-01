import { describe, expect, it } from "vitest";
import { hasPayout, payoutErrors, toPayout } from "./payout";

const empty = { bank: "", account_number: "", account_holder: "" };

describe("payoutErrors", () => {
  it("계좌번호를 적으면 은행과 예금주가 필수예요", () => {
    expect(payoutErrors({ ...empty, account_number: "3333-01-2345678" }, { required: true })).toEqual({
      bank: "은행을 적어 주세요.",
      holder: "예금주를 적어 주세요.",
    });
  });
  it("필수인 곳에서 다 비우면 계좌번호를 적어 달라고 해요", () => {
    expect(payoutErrors(empty, { required: true }).account).toBe("계좌번호를 적어 주세요.");
    expect(payoutErrors(empty, { required: false })).toEqual({});
  });
  it("은행이나 예금주만 적고 계좌번호가 없으면 계좌번호를 적어 달라고 해요", () => {
    expect(payoutErrors({ ...empty, bank: "카카오뱅크" }, { required: false }).account).toBe("계좌번호를 적어 주세요.");
  });
  it("계좌번호 모양을 검사해요", () => {
    const e = payoutErrors({ bank: "카카오뱅크", account_number: "12-34", account_holder: "김지원" }, { required: true });
    expect(e).toEqual({ account: "계좌번호는 숫자와 -로 8~16자리를 적어 주세요." });
  });
});

describe("toPayout", () => {
  it("은행, 계좌번호, 예금주만 보내요", () => {
    expect(toPayout({ bank: " 카카오뱅크 ", account_number: "3333-01-2345678", account_holder: "김지원" })).toEqual({
      bank: "카카오뱅크",
      account_number: "3333-01-2345678",
      account_holder: "김지원",
    });
    expect(toPayout(empty)).toBeNull();
  });
});

describe("hasPayout", () => {
  it("은행, 계좌번호, 예금주가 모두 있을 때만 있음이에요", () => {
    expect(hasPayout({ bank: null, account_number: "3333012345678", account_holder: null })).toBe(false);
    expect(hasPayout({ bank: "카카오뱅크", account_number: "3333012345678", account_holder: "김지원" })).toBe(true);
    expect(hasPayout({ bank: null, account_number: null, account_holder: null, toss_id: "jiwon" })).toBe(false);
    expect(hasPayout(null)).toBe(false);
  });
});
