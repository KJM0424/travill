import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHttpApi, type Api, type CreateTripRequest } from "./api";
import { createFakeApi, memoryStore } from "./fake-api";
import { getSession, setSession } from "./session";

const body: CreateTripRequest = {
  name: "제주 2박 3일",
  start_date: "2026-11-20",
  end_date: "2026-11-22",
  members: ["지원", "민수", "하늘"],
  leader: "지원",
  payout: { bank: "카카오뱅크", account_number: "3333-01-2345678", account_holder: "김지원" },
};

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

const session = (a: string) => ({
  access_token: a,
  refresh_token: `r-${a}`,
  expires_in: 3600,
  user: { id: "u", email: "a@example.com", display_name: "지원" },
});

beforeEach(() => setSession(null));

describe("http: 세션", () => {
  it("로그인하면 세션을 저장하고 다음 요청에 Bearer를 실어요", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.endsWith("/login") ? json(200, session("A")) : json(200, {})));
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await api.login({ email: "a@example.com", password: "password1" });
    expect(getSession()?.access_token).toBe("A");
    await api.me();
    const init = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer A");
    api.logout();
    expect(getSession()).toBeNull();
  });

  it("만료되면 한 번 갱신하고 다시 보내요", async () => {
    setSession(session("OLD"));
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/api/auth/refresh")) return json(200, session("NEW"));
      const auth = (init.headers as Record<string, string>).authorization;
      return auth === "Bearer NEW" ? json(200, { ok: 1 }) : json(401, { error_code: "SESSION_EXPIRED", message: "만료" });
    });
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await expect(api.me()).resolves.toEqual({ ok: 1 });
    expect(getSession()?.access_token).toBe("NEW");
  });

  it("갱신도 실패하면 로그아웃하고 토큰만으로 다시 보내요", async () => {
    setSession(session("OLD"));
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/api/auth/refresh")) return json(401, { error_code: "SESSION_EXPIRED", message: "만료" });
      const auth = (init.headers as Record<string, string>).authorization;
      return auth ? json(401, { error_code: "SESSION_EXPIRED", message: "만료" }) : json(200, { role: "member" });
    });
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await expect(api.getTrip("t", "k")).resolves.toEqual({ role: "member" });
    expect(getSession()).toBeNull();
  });
});

describe("fake: 계정", () => {
  let api: Api;
  beforeEach(() => {
    api = createFakeApi(memoryStore(), { delayMs: 0 });
  });

  async function signup(name: string, email: string) {
    api.logout();
    return api.signup({ email, password: "password1", display_name: name });
  }

  it("로그인해서 만든 여행은 내 여행에 뜨고 토큰 없이 열려요", async () => {
    await signup("지원", "Jiwon@Example.com");
    const t = await api.createTrip(body);
    const me = await api.me();
    expect(me.user.email).toBe("jiwon@example.com");
    expect(me.trips.map((x) => [x.trip_id, x.role, x.member_name])).toEqual([[t.trip_id, "admin", "지원"]]);
    const v = await api.getTrip(t.trip_id, "");
    expect(v.role).toBe("admin");
    expect(v.trip.owned).toBe(true);
    expect(v.members.find((m) => m.name === "지원")?.linked).toBe(true);
    expect(v.my_member_id).toBe(v.trip.leader_member_id);
  });

  it("me를 보내면 그 일행을 내 계정에 묶어요(총무가 아니어도)", async () => {
    await signup("민수", "minsu@example.com");
    const t = await api.createTrip({ ...body, me: "민수" });
    const v = await api.getTrip(t.trip_id, "");
    expect(v.role).toBe("admin");
    expect(v.members.find((m) => m.id === v.my_member_id)?.name).toBe("민수");
    expect(v.members.filter((m) => m.linked).map((m) => m.name)).toEqual(["민수"]);
    expect((await api.me()).trips[0].member_name).toBe("민수");
  });

  it("같은 이메일은 다시 가입할 수 없고 틀린 비밀번호는 401이에요", async () => {
    await signup("지원", "a@example.com");
    await expect(signup("지원", "a@example.com")).rejects.toMatchObject({ errorCode: "EMAIL_TAKEN" });
    await expect(api.login({ email: "a@example.com", password: "wrongpass" })).rejects.toMatchObject({ status: 401 });
  });

  it("이메일로 초대하면 알림이 가고 그 사람의 내 여행에 떠요", async () => {
    await signup("민수", "minsu@example.com");
    await signup("지원", "jiwon@example.com");
    const t = await api.createTrip(body);
    const v = await api.getTrip(t.trip_id, t.admin_token);
    const minsu = v.members.find((m) => m.name === "민수")!;
    await expect(api.invite(t.trip_id, t.admin_token, { member_id: minsu.id, email: "nobody@example.com" })).rejects.toMatchObject({
      errorCode: "USER_NOT_FOUND",
    });
    const after = await api.invite(t.trip_id, t.admin_token, { member_id: minsu.id, email: "MINSU@example.com" });
    expect(after.members.find((m) => m.id === minsu.id)?.linked).toBe(true);
    expect((await api.contacts()).map((c) => [c.display_name, c.email_hint])).toEqual([["민수", "mi***@example.com"]]);

    await api.login({ email: "minsu@example.com", password: "password1" });
    const me = await api.me();
    expect(me.unread).toBe(1);
    expect(me.trips[0]).toMatchObject({ trip_id: t.trip_id, role: "member", member_name: "민수" });
    const list = await api.notifications();
    expect(list[0]).toMatchObject({ kind: "invited", message: "지원님이 '제주 2박 3일' 정산에 초대했어요", read: false });
    await api.readNotifications();
    expect((await api.me()).unread).toBe(0);
    const mv = await api.getTrip(t.trip_id, "");
    expect(mv.role).toBe("member");
    expect(mv.my_member_id).toBe(minsu.id);
  });

  it("링크로 들어와 claim하면 묶이고, 확정·재촉·보냈어요가 알림을 만들어요", async () => {
    const t = await api.createTrip(body); // 로그인하지 않고 만든 여행
    await signup("하늘", "haneul@example.com");
    let v = await api.getTrip(t.trip_id, t.share_token);
    const haneul = v.members.find((m) => m.name === "하늘")!;
    v = await api.claim(t.trip_id, t.share_token, haneul.id);
    expect(v.my_member_id).toBe(haneul.id);

    await signup("지원", "jiwon@example.com");
    v = await api.claim(t.trip_id, t.admin_token);
    expect(v.trip.owned).toBe(true);
    await api.addExpense(t.trip_id, t.admin_token, { merchant_name: "숙소", amount: 90000, payer_member_id: v.trip.leader_member_id });
    v = await api.finalize(t.trip_id, t.admin_token);
    const toLeader = v.transfers.find((x) => x.from_member_id === haneul.id)!;
    expect(toLeader.pay_links?.toss).toBe(
      "supertoss://send?amount=30000&bank=%EC%B9%B4%EC%B9%B4%EC%98%A4%EB%B1%85%ED%81%AC&accountNo=3333012345678&origin=qr",
    );
    const minsuT = v.transfers.find((x) => x.from_member_id !== haneul.id)!;
    await expect(api.remind(t.trip_id, t.admin_token, minsuT.id!)).rejects.toMatchObject({ errorCode: "NOT_LINKED" });
    await api.remind(t.trip_id, t.admin_token, toLeader.id!);
    await expect(api.remind(t.trip_id, t.admin_token, toLeader.id!)).rejects.toMatchObject({ errorCode: "RATE_LIMITED" });

    await api.login({ email: "haneul@example.com", password: "password1" });
    expect((await api.notifications()).map((n) => n.kind)).toEqual(["reminder", "finalized"]);
    await api.markSent(t.trip_id, "", toLeader.id!, true);

    await api.login({ email: "jiwon@example.com", password: "password1" });
    expect((await api.notifications())[0]).toMatchObject({ kind: "sent", message: "하늘님이 30,000원을 보냈다고 표시했어요" });
    // 링크 방식은 그대로 된다.
    api.logout();
    expect((await api.getTrip(t.trip_id, t.share_token)).role).toBe("member");
    await expect(api.getTrip(t.trip_id, "")).rejects.toMatchObject({ status: 404 });
  });
});

describe("받을 계좌와 토스 아이디", () => {
  it("http: PATCH payout으로 보내요", async () => {
    const fetchMock = vi.fn(async () => json(200, {}));
    const api = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    const payout = { bank: "카카오뱅크", account_number: "3333-01-2345678", account_holder: "김지원", toss_id: "jiwon" };
    await api.updatePayout("t", "k", payout);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://x/api/trips/t/payout");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual(payout);
  });

  it("fake: 토스 아이디가 있으면 송금에 toss_me가 붙고 고칠 수 있어요", async () => {
    const api = createFakeApi(memoryStore(), { delayMs: 0 });
    const t = await api.createTrip({ ...body, payout: { ...body.payout!, toss_id: "@jiwon" } });
    let v = await api.getTrip(t.trip_id, t.admin_token);
    expect(v.trip.payout?.toss_id).toBe("jiwon");
    v = await api.addExpense(t.trip_id, t.admin_token, { merchant_name: "숙소", amount: 90000, payer_member_id: v.trip.leader_member_id });
    expect(v.transfers.every((x) => x.pay_links?.toss_me === "https://toss.me/jiwon")).toBe(true);

    v = await api.updatePayout(t.trip_id, t.admin_token, { bank: "토스뱅크", account_number: "1000-1234-5678", account_holder: "김지원", toss_id: null });
    expect(v.trip.payout).toMatchObject({ bank: "토스뱅크", toss_id: null });
    expect(v.transfers[0].pay_links?.toss_me).toBeNull();
    await expect(api.updatePayout(t.trip_id, t.share_token, v.trip.payout!)).rejects.toMatchObject({ status: 403 });
    await expect(
      api.updatePayout(t.trip_id, t.admin_token, { ...v.trip.payout!, toss_id: "아이디 공백" }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
