import { describe, expect, it } from "vitest";
import { migrateLegacyUrl, readToken, tripPath } from "./link";

describe("tripPath", () => {
  it("토큰을 쿼리가 아니라 프래그먼트에 넣어요", () => {
    expect(tripPath("t-1", "a+b/c")).toBe("/t/t-1#k=a%2Bb%2Fc");
  });
});

describe("readToken", () => {
  it("프래그먼트의 k를 읽어요", () => {
    expect(readToken("", "#k=a%2Bb")).toBe("a+b");
  });
  it("예전 쿼리 k도 읽어요", () => {
    expect(readToken("?k=old", "")).toBe("old");
  });
  it("둘 다 있으면 프래그먼트가 먼저예요", () => {
    expect(readToken("?k=old", "#k=new")).toBe("new");
  });
  it("없으면 빈 문자열이에요", () => {
    expect(readToken("", "")).toBe("");
  });
});

describe("migrateLegacyUrl", () => {
  it("쿼리의 k를 프래그먼트로 옮기고 다른 쿼리는 둬요", () => {
    expect(migrateLegacyUrl("/t/x", "?k=tok&a=1", "")).toBe("/t/x?a=1#k=tok");
    expect(migrateLegacyUrl("/t/x", "?k=tok", "")).toBe("/t/x#k=tok");
  });
  it("쿼리에 k가 없으면 바꾸지 않아요", () => {
    expect(migrateLegacyUrl("/t/x", "", "#k=tok")).toBeNull();
  });
  it("프래그먼트에 이미 k가 있으면 쿼리 k만 지워요", () => {
    expect(migrateLegacyUrl("/t/x", "?k=old", "#k=new")).toBe("/t/x#k=new");
  });
});
