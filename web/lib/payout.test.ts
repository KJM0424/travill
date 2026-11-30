import { describe, expect, it } from "vitest";
import { hasPayout, payoutErrors } from "./payout";

const empty = { bank: "", account_number: "", account_holder: "", toss_id: "" };

describe("payoutErrors", () => {
  it("계좌번호를 적으면 은행과 예금주가 필수예요", () => {
    expect(payoutErrors({ ...empty, account_number: "3333-01-2345678" }, { required: true })).toEqual({
      bank: "은행을 적어 주세요.",
      holder: "예금주를 적어 주세요.",
    });
  });
  it("토스 아이디만 넣는 것은 돼요", () => {
    expect(payoutErrors({ ...empty, toss_id: "@jiwon" }, { required: true })).toEqual({});
  });
  it("필수인 곳에서 다 비우면 하나는 적어 달라고 해요", () => {
    expect(payoutErrors(empty, { required: true }).account).toBe("계좌번호나 토스 아이디 중 하나는 적어 주세요.");
    expect(payoutErrors(empty, { required: false })).toEqual({});
  });
  it("계좌번호 모양과 토스 아이디를 검사해요", () => {
    const e = payoutErrors({ bank: "카카오뱅크", account_number: "12-34", account_holder: "김지원", toss_id: "아이디 공백" }, { required: true });
    expect(e.account).toBe("계좌번호는 숫자와 -로 8~16자리를 적어 주세요.");
    expect(e.toss).toBe("토스 아이디는 영문, 숫자, 점, 밑줄로 적어 주세요.");
  });
});

describe("hasPayout", () => {
  it("은행과 계좌번호가 모두 있거나 토스 아이디가 있을 때만 있음이에요", () => {
    expect(hasPayout({ bank: null, account_number: "3333012345678", account_holder: null })).toBe(false);
    expect(hasPayout({ bank: "카카오뱅크", account_number: "3333012345678", account_holder: "김지원" })).toBe(true);
    expect(hasPayout({ bank: null, account_number: null, account_holder: null, toss_id: "jiwon" })).toBe(true);
    expect(hasPayout(null)).toBe(false);
  });
});
