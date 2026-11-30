import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHttpApi, type Api, type CreateTripRequest } from "./api";
import { createFakeApi, memoryStore } from "./fake-api";
import { setSession } from "./session";

const body: CreateTripRequest = {
  name: "제주",
  start_date: "2026-11-20",
  end_date: "2026-11-22",
  members: ["지원", "민수", "하늘"],
  leader: "지원",
  payout: { bank: "카카오뱅크", account_number: "3333-01-2345678", account_holder: "김지원", toss_id: "jiwon" },
};

let api: Api;
beforeEach(() => {
  setSession(null);
  api = createFakeApi(memoryStore(), { delayMs: 0 });
});

describe("사람마다 받을 계좌", () => {
  it("http: PUT members/{id}/payout, 빈 값이면 {}를 보내요", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const http = createHttpApi("http://x", fetchMock as unknown as typeof fetch);
    await http.setMemberPayout("t", "k", "m", null);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://x/api/trips/t/members/m/payout");
    expect(init.method).toBe("PUT");
    expect(init.body).toBe("{}");
  });

  it("총무가 아닌 사람이 받는 송금에도 계좌와 복사 글이 붙어요", async () => {
    const t = await api.createTrip(body);
    let v = await api.getTrip(t.trip_id, t.share_token);
    const [jiwon, minsu, haneul] = v.members;
    expect(jiwon.payout?.toss_id).toBe("jiwon");
    expect(minsu.payout).toBeNull();
    // 민수가 다 내고 하늘은 지원에게도 민수에게도 보내야 하는 상황
    await api.addExpense(t.trip_id, t.admin_token, { merchant_name: "숙소", amount: 90000, payer_member_id: minsu.id });
    v = await api.addExpense(t.trip_id, t.admin_token, { merchant_name: "카페", amount: 60000, payer_member_id: jiwon.id, participant_ids: [haneul.id] });
    const toMinsu = v.transfers.find((x) => x.to_member_id === minsu.id)!;
    expect(toMinsu.pay).toBeNull();

    v = await api.setMemberPayout(t.trip_id, t.share_token, minsu.id, {
      bank: "토스뱅크",
      account_number: "1000-1234-5678",
      account_holder: "이민수",
      toss_id: null,
    });
    const paid = v.transfers.find((x) => x.to_member_id === minsu.id)!;
    expect(paid.pay).toEqual({
      bank: "토스뱅크",
      account_number: "100012345678",
      account_holder: "이민수",
      toss_me: null,
      copy_text: `토스뱅크 100012345678 ${paid.amount}원`,
    });
    expect(paid.message).toContain("토스뱅크 1000-1234-5678");
    const toLeader = v.transfers.find((x) => x.to_member_id === jiwon.id)!;
    expect(toLeader.pay?.toss_me).toBe("https://toss.me/jiwon");

    // 총무 일행의 계좌를 바꾸면 trip.payout도 같아요
    v = await api.setMemberPayout(t.trip_id, t.admin_token, jiwon.id, null);
    expect(v.trip.payout).toBeNull();
    expect(v.transfers.find((x) => x.to_member_id === jiwon.id)!.pay).toBeNull();
  });

  it("로그인한 사람이 내 계좌를 넣으면 계정 기본 계좌가 되고, 다음 여행에 묶일 때 복사돼요", async () => {
    await api.signup({ email: "minsu@example.com", password: "password1", display_name: "민수" });
    const t1 = await api.createTrip({ ...body, payout: null, me: "민수", leader: "민수" });
    let v = await api.getTrip(t1.trip_id, "");
    await api.setMemberPayout(t1.trip_id, "", v.my_member_id!, { bank: "토스뱅크", account_number: "1000-1234-5678", account_holder: "이민수" });
    expect((await api.me()).user.payout?.bank).toBe("토스뱅크");

    api.logout();
    const t2 = await api.createTrip(body);
    await api.login({ email: "minsu@example.com", password: "password1" });
    v = await api.getTrip(t2.trip_id, t2.share_token);
    const minsu = v.members.find((m) => m.name === "민수")!;
    v = await api.claim(t2.trip_id, t2.share_token, minsu.id);
    expect(v.members.find((m) => m.id === minsu.id)?.payout?.bank).toBe("토스뱅크");

    const me = await api.setMyPayout(null);
    expect(me.user.payout).toBeNull();
  });
});

describe("받을 계좌 규칙", () => {
  it("계좌번호만 넣으면 422예요(은행과 예금주 필수)", async () => {
    const t = await api.createTrip(body);
    const v = await api.getTrip(t.trip_id, t.share_token);
    await expect(
      api.setMemberPayout(t.trip_id, t.share_token, v.members[1].id, { bank: null, account_number: "1000-1234-5678", account_holder: null }),
    ).rejects.toMatchObject({ status: 422, message: "계좌번호를 적었다면 은행과 예금주도 적어 주세요." });
    // 토스 아이디만은 된다
    const ok = await api.setMemberPayout(t.trip_id, t.share_token, v.members[1].id, { bank: null, account_number: null, account_holder: null, toss_id: "minsu" });
    expect(ok.members[1].payout?.toss_id).toBe("minsu");
  });
});
