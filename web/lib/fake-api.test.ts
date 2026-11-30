import { beforeEach, describe, expect, it } from "vitest";
import type { Api, CreateTripRequest } from "./api";
import { createFakeApi, memoryStore } from "./fake-api";

const body: CreateTripRequest = {
  name: "제주 2박 3일",
  start_date: "2026-11-20",
  end_date: "2026-11-22",
  members: ["지원", "민수", "하늘"],
  leader: "지원",
  payout: { bank: "카카오뱅크", account_number: "3333-01-2345678", account_holder: "김지원" },
};

let api: Api;
beforeEach(() => {
  api = createFakeApi(memoryStore(), { delayMs: 0 });
});

async function fresh() {
  const t = await api.createTrip(body);
  const view = await api.getTrip(t.trip_id, t.admin_token);
  return { ...t, view };
}

describe("fake api: 여행과 권한", () => {
  it("총무 토큰은 admin, 공유 토큰은 member예요", async () => {
    const { trip_id, share_token, view } = await fresh();
    expect(view.role).toBe("admin");
    expect(view.members.map((m) => m.name)).toEqual(["지원", "민수", "하늘"]);
    expect(view.trip.leader_member_id).toBe(view.members[0].id);
    expect((await api.getTrip(trip_id, share_token)).role).toBe("member");
  });

  it("틀린 토큰은 404 TRIP_NOT_FOUND예요", async () => {
    const { trip_id } = await fresh();
    await expect(api.getTrip(trip_id, "nope")).rejects.toMatchObject({ status: 404, errorCode: "TRIP_NOT_FOUND" });
  });

  it("친구 토큰으로 총무 기능은 403 ADMIN_ONLY예요", async () => {
    const { trip_id, share_token, view } = await fresh();
    await expect(
      api.addExpense(trip_id, share_token, { merchant_name: "x", amount: 1, payer_member_id: view.members[0].id }),
    ).rejects.toMatchObject({ status: 403, errorCode: "ADMIN_ONLY" });
  });

  it("총무가 일행에 없거나 이름이 겹치면 422예요", async () => {
    await expect(api.createTrip({ ...body, leader: "누구" })).rejects.toMatchObject({ status: 422 });
    await expect(api.createTrip({ ...body, members: ["지원", "지원"] })).rejects.toMatchObject({
      errorCode: "INVALID_REQUEST",
    });
    await expect(api.createTrip({ ...body, members: ["지원"] })).rejects.toMatchObject({ status: 422 });
  });

  it("예시 여행에는 결제가 있고 사진은 올릴 수 없어요", async () => {
    const t = await api.createDemoTrip();
    const view = await api.getTrip(t.trip_id, t.admin_token);
    expect(view.trip.is_demo).toBe(true);
    expect(view.expenses.length).toBeGreaterThan(3);
    const file = new File([new Uint8Array([1])], "r.jpg", { type: "image/jpeg" });
    await expect(api.uploadReceipt(t.trip_id, t.admin_token, file)).rejects.toMatchObject({
      status: 403,
      errorCode: "DEMO_READ_ONLY_UPLOAD",
    });
  });
});

describe("fake api: 결제", () => {
  it("직접 추가하면 참여자 생략 시 전원이고 정산 미리 보기가 나와요", async () => {
    const { trip_id, admin_token, view } = await fresh();
    const [a] = view.members;
    const next = await api.addExpense(trip_id, admin_token, {
      merchant_name: "편의점",
      amount: 30000,
      payer_member_id: a.id,
    });
    expect(next.expenses).toHaveLength(1);
    expect(next.expenses[0].participant_ids).toHaveLength(3);
    expect(next.expenses[0].source).toBe("manual");
    expect(next.transfers.every((t) => t.id === null)).toBe(true);
    expect(next.transfers.map((t) => t.amount)).toEqual([10000, 10000]);
    expect(next.readiness_errors).toEqual([]);
  });

  it("수정, 삭제, 마지막 참여자 빼기 막기", async () => {
    const { trip_id, admin_token, share_token, view } = await fresh();
    const [a, b] = view.members;
    let v = await api.addExpense(trip_id, admin_token, {
      merchant_name: "카페",
      amount: 10000,
      payer_member_id: a.id,
      participant_ids: [b.id],
    });
    const id = v.expenses[0].id;
    v = await api.updateExpense(trip_id, admin_token, id, { amount: 12000, excluded: true });
    expect(v.expenses[0]).toMatchObject({ amount: 12000, excluded: true });
    await expect(api.setParticipation(trip_id, share_token, id, b.id, false)).rejects.toMatchObject({
      status: 409,
      errorCode: "LAST_PARTICIPANT",
    });
    await api.deleteExpense(trip_id, admin_token, id);
    expect((await api.getTrip(trip_id, admin_token)).expenses).toHaveLength(0);
  });

  it("친구는 참여를 바꿀 수 있어요", async () => {
    const { trip_id, admin_token, share_token, view } = await fresh();
    const [a, b] = view.members;
    const v = await api.addExpense(trip_id, admin_token, { merchant_name: "카페", amount: 9000, payer_member_id: a.id });
    const out = await api.setParticipation(trip_id, share_token, v.expenses[0].id, b.id, false);
    expect(out.role).toBe("member");
    expect(out.expenses[0].participant_ids).not.toContain(b.id);
  });

  it("영수증을 올리면 ai 결제가 생기고 결제한 사람은 총무예요", async () => {
    const { trip_id, admin_token, view } = await fresh();
    const file = new File([new Uint8Array([1, 2])], "r.jpg", { type: "image/jpeg" });
    const v = await api.uploadReceipt(trip_id, admin_token, file);
    expect(v.expenses[0]).toMatchObject({ source: "ai", payer_member_id: view.trip.leader_member_id });
  });

  it("동시에 여러 장을 올려도 결제가 모두 남아요", async () => {
    const slow = createFakeApi(memoryStore(), { delayMs: 5 });
    const t = await slow.createTrip(body);
    const file = () => new File([new Uint8Array([1])], "r.jpg", { type: "image/jpeg" });
    await Promise.all([1, 2, 3].map(() => slow.uploadReceipt(t.trip_id, t.admin_token, file())));
    expect((await slow.getTrip(t.trip_id, t.admin_token)).expenses).toHaveLength(3);
  });

  it("사진이 아니면 415예요", async () => {
    const { trip_id, admin_token } = await fresh();
    const file = new File(["hi"], "a.txt", { type: "text/plain" });
    await expect(api.uploadReceipt(trip_id, admin_token, file)).rejects.toMatchObject({
      status: 415,
      errorCode: "UNSUPPORTED_IMAGE",
    });
  });
});

describe("fake api: 확정과 송금", () => {
  it("결제가 없으면 NOT_READY, 확정하면 송금에 id가 생기고 보냈어요 표시가 돼요", async () => {
    const { trip_id, admin_token, share_token, view } = await fresh();
    await expect(api.finalize(trip_id, admin_token)).rejects.toMatchObject({
      status: 409,
      errorCode: "NOT_READY",
      message: "결제 건이 없어요.",
    });
    await api.addExpense(trip_id, admin_token, { merchant_name: "숙소", amount: 90000, payer_member_id: view.members[0].id });
    const done = await api.finalize(trip_id, admin_token);
    expect(done.trip.status).toBe("finalized");
    const tr = done.transfers[0];
    expect(tr.id).toBeTruthy();
    expect(tr.message).toContain("카카오뱅크 3333-01-2345678");

    await expect(
      api.addExpense(trip_id, admin_token, { merchant_name: "x", amount: 1, payer_member_id: view.members[0].id }),
    ).rejects.toMatchObject({ errorCode: "TRIP_FINALIZED" });

    const sent = await api.markSent(trip_id, share_token, tr.id!, true);
    expect(sent.transfers[0].sent_at).toBeTruthy();

    const reopened = await api.reopen(trip_id, admin_token);
    expect(reopened.trip.status).toBe("open");
    expect(reopened.transfers[0].id).toBeNull();
    await expect(api.markSent(trip_id, share_token, tr.id!, true)).rejects.toMatchObject({
      errorCode: "NOT_FINALIZED",
    });
  });
});

describe("fake api: 친구 링크 다시 만들기", () => {
  it("새 친구 토큰이 나오고 예전 친구 링크는 막혀요", async () => {
    const { trip_id, admin_token, share_token } = await fresh();
    const { share_token: next } = await api.rotateShareToken(trip_id, admin_token);
    expect(next).not.toBe(share_token);
    expect((await api.getTrip(trip_id, next)).role).toBe("member");
    await expect(api.getTrip(trip_id, share_token)).rejects.toMatchObject({ status: 404 });
    await expect(api.rotateShareToken(trip_id, next)).rejects.toMatchObject({ status: 403 });
  });
});
