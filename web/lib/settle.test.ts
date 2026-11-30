import { describe, expect, it } from "vitest";
import type { Expense } from "./api";
import {
  buildMessage,
  computeBalances,
  findDuplicates,
  planTransfers,
  readinessErrors,
  sortExpenses,
} from "./settle";

const members = [
  { id: "a", name: "지원" },
  { id: "b", name: "민수" },
  { id: "c", name: "하늘" },
];

function exp(over: Partial<Expense>): Expense {
  return {
    id: "e",
    source: "manual",
    merchant_name: "가게",
    merchant_address: null,
    paid_at: "2026-11-20T12:00:00",
    time_known: true,
    amount: 30000,
    category: "food",
    payer_member_id: "a",
    participant_ids: ["a", "b", "c"],
    excluded: false,
    warnings: [],
    ...over,
  };
}

describe("computeBalances", () => {
  it("나머지 1원은 결제자가 부담하고 제외한 결제는 빼요", () => {
    const balances = computeBalances(members, [
      exp({ id: "1", amount: 10000 }),
      exp({ id: "2", amount: 50000, excluded: true }),
    ]);
    expect(balances).toEqual([
      { member_id: "a", paid: 10000, owed: 3334, diff: 6666 },
      { member_id: "b", paid: 0, owed: 3333, diff: -3333 },
      { member_id: "c", paid: 0, owed: 3333, diff: -3333 },
    ]);
  });
});

describe("planTransfers", () => {
  it("큰 금액부터 짝지어요", () => {
    const balances = computeBalances(members, [
      exp({ id: "1", amount: 90000, payer_member_id: "a" }),
      exp({ id: "2", amount: 30000, payer_member_id: "b", participant_ids: ["b", "c"] }),
    ]);
    // a: paid 90000 owed 30000 → +60000, b: paid 30000 owed 45000 → -15000, c: owed 45000 → -45000
    expect(planTransfers(balances, members)).toEqual([
      { from_member_id: "c", to_member_id: "a", amount: 45000 },
      { from_member_id: "b", to_member_id: "a", amount: 15000 },
    ]);
  });
});

describe("readinessErrors", () => {
  it("결제가 없으면 사유를 알려 줘요", () => {
    expect(readinessErrors([])).toEqual(["결제 건이 없어요."]);
    expect(readinessErrors([exp({ excluded: true })])).toEqual(["결제 건이 없어요."]);
  });
  it("0원과 참여자 없음은 사유예요", () => {
    expect(readinessErrors([exp({ merchant_name: "편의점", amount: 0, participant_ids: [] })])).toEqual([
      "'편의점' 금액이 0원이에요.",
      "'편의점' 함께한 사람이 없어요.",
    ]);
  });
});

describe("sortExpenses", () => {
  it("날짜순이고 같은 날에는 날짜만 아는 건이 먼저, 일시를 모르면 맨 뒤예요", () => {
    const sorted = sortExpenses([
      exp({ id: "none", paid_at: null, time_known: false }),
      exp({ id: "late", paid_at: "2026-11-20T19:00:00" }),
      exp({ id: "dateonly", paid_at: "2026-11-20T00:00:00", time_known: false }),
      exp({ id: "prev", paid_at: "2026-11-19T23:00:00" }),
    ]);
    expect(sorted.map((e) => e.id)).toEqual(["prev", "dateonly", "late", "none"]);
  });
});

describe("findDuplicates", () => {
  it("금액이 같고 10분 안이면 의심해요", () => {
    expect(
      findDuplicates([
        exp({ id: "1", paid_at: "2026-11-20T12:00:00" }),
        exp({ id: "2", paid_at: "2026-11-20T12:09:00" }),
        exp({ id: "3", paid_at: "2026-11-20T12:30:00" }),
        exp({ id: "4", paid_at: "2026-11-20T12:05:00", time_known: false }),
      ]),
    ).toEqual([["1", "2"]]);
  });
});

describe("buildMessage", () => {
  it("받는 사람 계좌가 있으면 계좌 줄을 붙여요", () => {
    expect(
      buildMessage("제주", "민수", "지원", 28000, {
        bank: "카카오뱅크",
        account_number: "3333-01-2345678",
        account_holder: "김지원",
      }),
    ).toBe("[제주] 민수님 → 지원님 28,000원\n계좌: 카카오뱅크 3333-01-2345678 (예금주 김지원)");
  });
  it("계좌가 없으면 안내 문구예요", () => {
    expect(buildMessage("제주", "민수", "하늘", 1000, null)).toBe(
      "[제주] 민수님 → 하늘님 1,000원\n받는 분께 계좌를 확인해 주세요.",
    );
  });
});
