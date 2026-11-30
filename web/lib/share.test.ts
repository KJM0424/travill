import { afterEach, describe, expect, it, vi } from "vitest";
import { messageWithLink, shareOrCopy } from "./share";

afterEach(() => vi.unstubAllGlobals());

describe("shareOrCopy", () => {
  it("공유 시트가 있으면 글에 링크를 넣어 열어요", async () => {
    const share = vi.fn(async () => {});
    vi.stubGlobal("navigator", { share });
    await expect(shareOrCopy(messageWithLink("정산이에요.", "https://x/t/1#k=a"))).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({ text: "정산이에요.\nhttps://x/t/1#k=a" });
  });

  it("공유 시트가 없으면 복사해요", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await expect(shareOrCopy(messageWithLink("글만", null))).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledWith("글만");
  });

  it("공유 시트를 닫으면 cancelled예요", async () => {
    vi.stubGlobal("navigator", { share: vi.fn(async () => Promise.reject(new DOMException("x", "AbortError"))) });
    await expect(shareOrCopy("a")).resolves.toBe("cancelled");
  });
});
