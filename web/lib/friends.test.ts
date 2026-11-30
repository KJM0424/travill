import { beforeEach, describe, expect, it } from "vitest";
import type { Api, CreateTripRequest } from "./api";
import { createFakeApi, memoryStore } from "./fake-api";
import { setSession } from "./session";

const body: CreateTripRequest = {
  name: "제주",
  start_date: "2026-11-20",
  end_date: "2026-11-22",
  members: ["지원", "민수", "하늘"],
  leader: "지원",
};

let api: Api;
beforeEach(() => {
  setSession(null);
  api = createFakeApi(memoryStore(), { delayMs: 0 });
});

async function signup(name: string, email: string) {
  api.logout();
  return api.signup({ email, password: "password1", display_name: name });
}

describe("친구", () => {
  it("이메일로 등록하면 서로 친구가 되고 상대에게 알림이 가요", async () => {
    const minsu = await signup("민수", "minsu@example.com");
    await api.setMyPayout({ bank: "토스뱅크", account_number: "1000-1234-5678", account_holder: "이민수" });
    await signup("지원", "jiwon@example.com");
    await expect(api.addFriend("nobody@example.com")).rejects.toMatchObject({ status: 404, errorCode: "USER_NOT_FOUND" });
    await expect(api.addFriend("jiwon@example.com")).rejects.toMatchObject({ status: 409, errorCode: "SELF_FRIEND" });
    const list = await api.addFriend("MINSU@example.com");
    expect(list).toEqual([{ user_id: minsu.user.id, display_name: "민수", email_hint: "mi***@example.com", has_payout: true }]);
    expect(await api.addFriend("minsu@example.com")).toHaveLength(1);

    await api.login({ email: "minsu@example.com", password: "password1" });
    expect((await api.friends()).map((f) => f.display_name)).toEqual(["지원"]);
    expect((await api.notifications())[0]).toMatchObject({ kind: "friend_added", trip_id: null, message: "지원님이 친구로 등록했어요" });
    expect(await api.removeFriend((await api.friends())[0].user_id)).toEqual([]);
  });

  it("member_users로 고른 친구는 만들 때 묶이고 기본 계좌가 복사돼요", async () => {
    const minsu = await signup("민수", "minsu@example.com");
    await api.setMyPayout({ bank: "토스뱅크", account_number: "1000-1234-5678", account_holder: "이민수" });
    const haneul = await signup("하늘", "haneul@example.com");
    await signup("지원", "jiwon@example.com");
    await api.addFriend("minsu@example.com");
    await expect(api.createTrip({ ...body, member_users: { 하늘: haneul.user.id } })).rejects.toMatchObject({ status: 422 });
    await expect(api.createTrip({ ...body, member_users: { 없는사람: minsu.user.id } })).rejects.toMatchObject({ status: 422 });

    const t = await api.createTrip({ ...body, member_users: { 민수: minsu.user.id } });
    const v = await api.getTrip(t.trip_id, "");
    const m = v.members.find((x) => x.name === "민수")!;
    expect(m.linked).toBe(true);
    expect(m.payout?.bank).toBe("토스뱅크");

    await api.login({ email: "minsu@example.com", password: "password1" });
    expect((await api.notifications()).map((n) => n.kind)).toContain("invited");
    expect((await api.me()).trips[0].member_name).toBe("민수");
  });
});
