import { describe, expect, it } from "vitest";
import { cleanTossId, tossMeUrl } from "./toss";

describe("cleanTossId", () => {
  it("앞의 @, toss.me/, 주소를 떼고 받아요", () => {
    expect(cleanTossId(" @jiwon ")).toBe("jiwon");
    expect(cleanTossId("toss.me/jiwon")).toBe("jiwon");
    expect(cleanTossId("https://toss.me/jiwon/")).toBe("jiwon");
    expect(cleanTossId("")).toBe("");
  });
  it("쓸 수 없는 글자가 있으면 null이에요", () => {
    expect(cleanTossId("지원 아이디")).toBeNull();
  });
  it("주소를 만들어요", () => {
    expect(tossMeUrl("jiwon")).toBe("https://toss.me/jiwon");
  });
});
