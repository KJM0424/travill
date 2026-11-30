// 브라우저에 기억하는 값. 저장소를 못 쓰는 브라우저에서도 화면은 돈다.

export interface SavedTrip {
  trip_id: string;
  name: string;
  admin_token: string;
  share_token: string;
  saved_at: string;
  /** 예시 여행은 가장 최근 하나만 기억한다. */
  demo?: boolean;
}

const TRIPS_KEY = "travill.admin-trips";
const meKey = (tripId: string) => `travill.me.${tripId}`;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

const CHANGE_EVENT = "travill-local";
// 저장소를 못 쓸 때도 이번 화면에서는 고른 값이 유지되게 한다.
const memory = new Map<string, string | null>();

function write(key: string, value: string | null): void {
  memory.set(key, value);
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // 기억하지 못해도 이번 화면은 그대로 쓸 수 있다.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** useSyncExternalStore용 구독. */
export function subscribeLocal(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** 기억한 여행 목록의 원문. 값이 같으면 같은 문자열이라 스냅숏으로 쓸 수 있다. */
export function savedTripsRaw(): string {
  return read(TRIPS_KEY) ?? "[]";
}

/** 이 브라우저에서 만든 여행(총무 토큰 포함). 최근 것이 먼저다. */
export function savedTrips(raw: string = savedTripsRaw()): SavedTrip[] {
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? (list as SavedTrip[]) : [];
  } catch {
    return [];
  }
}

/** 만든 여행을 기억한다. */
export function saveTrip(trip: Omit<SavedTrip, "saved_at">): void {
  // 예전에 이름으로만 저장된 예시 여행도 함께 정리한다.
  const isDemo = (t: Pick<SavedTrip, "demo" | "name">) => t.demo || t.name === "예시 여행";
  const rest = savedTrips().filter((t) => t.trip_id !== trip.trip_id && !(isDemo(trip) && isDemo(t)));
  write(TRIPS_KEY, JSON.stringify([{ ...trip, saved_at: new Date().toISOString() }, ...rest].slice(0, 20)));
}

/** 기억한 여행 하나. */
export function findSavedTrip(tripId: string): SavedTrip | undefined {
  return savedTrips().find((t) => t.trip_id === tripId);
}

/** 친구 화면에서 고른 내 이름(member_id). */
export function loadMe(tripId: string): string | null {
  return read(meKey(tripId));
}

/** 내 이름을 기억하거나(null이면) 지운다. */
export function saveMe(tripId: string, memberId: string | null): void {
  write(meKey(tripId), memberId);
}
