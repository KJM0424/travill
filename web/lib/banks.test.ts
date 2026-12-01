import { describe, expect, it } from "vitest";
import { BANKS, matchBank } from "./banks";

describe("matchBank", () => {
  it("흔한 다른 표기를 목록의 은행으로 맞춰요", () => {
    for (const name of ["KB", "국민", "국민은행", "kb국민", "KB국민은행", " 국민 은행 "]) expect(matchBank(name)?.name).toBe("KB국민은행");
    expect(matchBank("농협")?.name).toBe("NH농협은행");
    expect(matchBank("카뱅")?.name).toBe("카카오뱅크");
    expect(matchBank("대구은행")?.name).toBe("iM뱅크");
  });
  it("못 맞추면 null이에요", () => {
    expect(matchBank("어딘가저축")).toBeNull();
    expect(matchBank("")).toBeNull();
  });
  it("토스 은행명과 카카오페이 금융기관코드를 가져요", () => {
    const kakao = BANKS.find((b) => b.name === "카카오뱅크")!;
    expect([kakao.toss, kakao.kakaopay]).toEqual(["카카오뱅크", "090"]);
    expect(matchBank("국민")?.toss).toBe("국민");
    expect(matchBank("KDB산업은행")?.toss).toBeNull();
  });
});
