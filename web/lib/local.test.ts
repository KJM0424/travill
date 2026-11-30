import { beforeEach, describe, expect, it } from "vitest";
import { savedTrips, saveTrip } from "./local";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    }),
  });
});

describe("saveTrip", () => {
  it("예시 여행은 가장 최근 하나만 기억해요", () => {
    saveTrip({ trip_id: "a", name: "부산", admin_token: "x", share_token: "y" });
    saveTrip({ trip_id: "d1", name: "예시 여행", admin_token: "x", share_token: "y", demo: true });
    saveTrip({ trip_id: "d2", name: "예시 여행", admin_token: "x", share_token: "y", demo: true });
    expect(savedTrips().map((t) => t.trip_id)).toEqual(["d2", "a"]);
  });

  it("같은 여행을 다시 저장하면 친구 토큰을 바꿔요", () => {
    saveTrip({ trip_id: "a", name: "부산", admin_token: "x", share_token: "old" });
    saveTrip({ trip_id: "a", name: "부산", admin_token: "x", share_token: "new" });
    expect(savedTrips()).toHaveLength(1);
    expect(savedTrips()[0].share_token).toBe("new");
  });
});
