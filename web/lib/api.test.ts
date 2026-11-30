import { describe, expect, it, vi } from "vitest";
import { ApiError, createHttpApi, isServerWaking, NETWORK_ERROR_MESSAGE } from "./api";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("createHttpApi", () => {
  it("토큰을 x-trip-token 헤더로 보내요", async () => {
    const fetchMock = vi.fn(async () => json(200, { role: "admin" }));
    const api = createHttpApi("https://api.example.test/", fetchMock as unknown as typeof fetch);
    await api.getTrip("t1", "tok");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.test/api/trips/t1");
    expect((init.headers as Record<string, string>)["x-trip-token"]).toBe("tok");
  });

  it("오류 본문의 error_code와 message를 그대로 옮겨요", async () => {
    const fetchMock = vi.fn(async () => json(409, { error_code: "NOT_READY", message: "결제 건이 없어요." }));
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await expect(api.finalize("t", "k")).rejects.toMatchObject({
      status: 409,
      errorCode: "NOT_READY",
      message: "결제 건이 없어요.",
    });
  });

  it("연결 실패는 NETWORK_ERROR예요", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fail");
    });
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    const err = await api.getTrip("t", "k").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe(NETWORK_ERROR_MESSAGE);
  });

  it("DELETE의 204는 값 없이 끝나요", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await expect(api.deleteExpense("t", "k", "e")).resolves.toBeUndefined();
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe("DELETE");
  });

  it("영수증은 file 필드의 multipart로 보내요", async () => {
    const fetchMock = vi.fn(async () => json(201, {}));
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await api.uploadReceipt("t", "k", new File([new Uint8Array([1])], "r.jpg", { type: "image/jpeg" }));
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get("file")).toBeInstanceOf(File);
  });
});

describe("서버가 깨는 동안", () => {
  it("조회가 8초를 넘기면 깨우는 중 상태가 되고 끝나면 풀려요", async () => {
    vi.useFakeTimers();
    try {
      let resolve!: (r: Response) => void;
      const fetchMock = vi.fn(() => new Promise<Response>((r) => (resolve = r)));
      const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
      const pending = api.getTrip("t", "k");
      await vi.advanceTimersByTimeAsync(7_000);
      expect(isServerWaking()).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(isServerWaking()).toBe(true);
      resolve(json(200, { role: "member" }));
      await pending;
      expect(isServerWaking()).toBe(false);
      // 같은 요청을 다시 보내지 않는다.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("조회와 만들기는 90초까지 기다려요", async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      signals.push(init.signal!);
      return json(200, {});
    });
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    const spy = vi.spyOn(AbortSignal, "timeout");
    await api.createTrip({ name: "a", start_date: "2026-11-20", end_date: "2026-11-20", members: ["a", "b"], leader: "a" });
    await api.getTrip("t", "k");
    await api.finalize("t", "k");
    expect(spy.mock.calls.map((c) => c[0])).toEqual([90_000, 90_000, 15_000]);
    spy.mockRestore();
  });

  it("wake는 /health를 불러요", async () => {
    const fetchMock = vi.fn(async () => json(200, { status: "ok" }));
    const api = createHttpApi("http://x/", fetchMock as unknown as typeof fetch);
    await api.wake();
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("http://x/health");
  });

  it("친구 링크 다시 만들기는 share-token에 POST해요", async () => {
    const fetchMock = vi.fn(async () => json(200, { share_token: "new" }));
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await expect(api.rotateShareToken("t", "k")).resolves.toEqual({ share_token: "new" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://x/api/trips/t/share-token");
    expect(init.method).toBe("POST");
  });
});
