import { describe, expect, it, vi } from "vitest";
import { ApiError, createHttpApi, NETWORK_ERROR_MESSAGE } from "./api";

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
    const err = await api.createDemoTrip().catch((e) => e);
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
