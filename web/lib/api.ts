// docs/design.md 7장의 API 계약. 화면은 이 파일의 getApi()만 부른다.
// NEXT_PUBLIC_API_BASE가 비어 있으면 같은 인터페이스의 메모리 가짜 API를 쓴다.

export type Role = "admin" | "member";
export type TripStatus = "open" | "finalized";
export type Category = "food" | "cafe" | "lodging" | "transport" | "shopping" | "activity" | "etc";

export interface Payout {
  bank: string | null;
  account_number: string | null;
  account_holder: string | null;
  /** 예전 서버가 보낼 수 있는 값. 화면은 읽지도 보내지도 않는다. */
  toss_id?: string | null;
}

export interface CreateTripRequest {
  name: string;
  start_date: string;
  end_date: string;
  members: string[];
  leader: string;
  /** 만든 사람의 일행 이름(로그인했을 때). 그 일행을 만든 사람 계정에 묶는다. */
  me?: string;
  /** {"일행 이름": "user_id"}. 친구나 함께 갔던 사람을 만들 때 바로 그 계정에 묶는다. */
  member_users?: Record<string, string>;
  payout?: Payout | null;
}

export interface CreateTripResponse {
  trip_id: string;
  admin_token: string;
  share_token: string;
}

export interface Member {
  id: string;
  name: string;
  /** 계정에 묶였는지(계정 기능, docs/design-accounts.md 3장). */
  linked?: boolean;
  /** 이 사람이 받을 계좌. 없으면 null(백엔드가 아직 주지 않으면 undefined). */
  payout?: Payout | null;
}

/** 송금 한 건을 바로 보내는 데 필요한 것. 받는 사람의 계좌가 없으면 null. */
export interface Pay {
  bank: string | null;
  /** 숫자만 */
  account_number: string | null;
  account_holder: string | null;
  /** 예전 서버가 보낼 수 있는 값. 화면은 읽지 않는다. */
  toss_me?: string | null;
  /** "{은행} {계좌번호} {금액}원" 또는 "{금액}원" */
  copy_text: string;
}

export interface Expense {
  id: string;
  source: "ai" | "manual";
  merchant_name: string;
  merchant_address: string | null;
  paid_at: string | null;
  time_known: boolean;
  amount: number;
  category: Category;
  payer_member_id: string;
  participant_ids: string[];
  excluded: boolean;
  warnings: string[];
}

export interface Balance {
  member_id: string;
  paid: number;
  owed: number;
  diff: number;
}

export interface Transfer {
  id: string | null;
  from_member_id: string;
  to_member_id: string;
  amount: number;
  sent_at: string | null;
  message: string;
  pay_links?: { toss: string | null; toss_me?: string | null };
  pay?: Pay | null;
}

export interface TripView {
  role: Role;
  trip: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
    leader_member_id: string;
    status: TripStatus;
    is_demo: boolean;
    payout: Payout | null;
    owned?: boolean;
  };
  members: Member[];
  expenses: Expense[];
  duplicates: [string, string][];
  balances: Balance[];
  transfers: Transfer[];
  readiness_errors: string[];
  /** Bearer로 왔고 내 계정에 묶인 일행이 있으면 그 id. */
  my_member_id?: string | null;
}

export interface User {
  id: string;
  email: string;
  display_name: string;
  /** 계정의 기본 받을 계좌 */
  payout?: Payout | null;
}

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: User;
}

export interface MyTrip {
  trip_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: TripStatus;
  role: Role;
  member_id: string | null;
  member_name: string | null;
  diff: number;
  pending_transfers: number;
}

export interface Me {
  user: User;
  unread: number;
  trips: MyTrip[];
}

export interface Contact {
  user_id: string;
  display_name: string;
  email_hint: string;
}

export interface Friend {
  user_id: string;
  display_name: string;
  email_hint: string;
  has_payout: boolean;
}

export interface AppNotification {
  id: string;
  // 모르는 종류가 와도 message만 보여 주므로 문자열로 받는다.
  kind: "invited" | "finalized" | "reopened" | "sent" | "reminder" | "friend_added" | "payout_changed" | (string & {});
  trip_id: string | null;
  trip_name: string | null;
  message: string;
  created_at: string;
  read: boolean;
}

export type InviteTarget = { member_id: string; email: string } | { member_id: string; user_id: string };

export interface ExpenseInput {
  merchant_name: string;
  amount: number;
  paid_at?: string | null;
  time_known?: boolean;
  category?: Category;
  payer_member_id: string;
  participant_ids?: string[];
}

export type ExpensePatch = Partial<ExpenseInput> & { excluded?: boolean };

/** 서버가 준 오류. message는 그대로 화면에 보여 줄 수 있는 한국어 문장이다. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

import { getSession, setSession } from "./session";

export const NETWORK_ERROR_MESSAGE = "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
const UNKNOWN_ERROR_MESSAGE = "문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.";

export interface Api {
  createTrip(body: CreateTripRequest): Promise<CreateTripResponse>;
  getTrip(tripId: string, token: string): Promise<TripView>;
  uploadReceipt(tripId: string, token: string, file: File): Promise<TripView>;
  addExpense(tripId: string, token: string, body: ExpenseInput): Promise<TripView>;
  updateExpense(tripId: string, token: string, expenseId: string, patch: ExpensePatch): Promise<TripView>;
  deleteExpense(tripId: string, token: string, expenseId: string): Promise<void>;
  setParticipation(
    tripId: string,
    token: string,
    expenseId: string,
    memberId: string,
    joined: boolean,
  ): Promise<TripView>;
  finalize(tripId: string, token: string): Promise<TripView>;
  reopen(tripId: string, token: string): Promise<TripView>;
  markSent(tripId: string, token: string, transferId: string, sent: boolean): Promise<TripView>;
  /** 친구 토큰을 새로 만든다. 예전 친구 링크는 막힌다. */
  rotateShareToken(tripId: string, token: string): Promise<{ share_token: string }>;
  /** 받을 계좌(은행, 계좌번호, 예금주)를 통째로 바꾼다. */
  updatePayout(tripId: string, token: string, payout: Payout): Promise<TripView>;
  /** 일행 한 명의 받을 계좌를 바꾼다(null이면 지운다). 총무와 일행 모두 할 수 있다. */
  setMemberPayout(tripId: string, token: string, memberId: string, payout: Payout | null): Promise<TripView>;
  /** 계정의 기본 받을 계좌 */
  setMyPayout(payout: Payout | null): Promise<Me>;
  /** 잠든 서버를 미리 깨운다(GET /health). 결과는 쓰지 않는다. */
  wake(): Promise<void>;

  // 계정(docs/design-accounts.md). 세션은 lib/session.ts에 저장하고 요청마다 Bearer로 싣는다.
  signup(body: { email: string; password: string; display_name: string }): Promise<Session>;
  login(body: { email: string; password: string }): Promise<Session>;
  logout(): void;
  me(): Promise<Me>;
  /** 링크로 들어온 여행을 내 계정에 묶는다. 친구 토큰이면 memberId가 필요하다. */
  claim(tripId: string, token: string, memberId?: string): Promise<TripView>;
  invite(tripId: string, token: string, target: InviteTarget): Promise<TripView>;
  contacts(): Promise<Contact[]>;
  friends(): Promise<Friend[]>;
  addFriend(email: string): Promise<Friend[]>;
  removeFriend(userId: string): Promise<Friend[]>;
  notifications(): Promise<AppNotification[]>;
  readNotifications(): Promise<void>;
  remind(tripId: string, token: string, transferId: string): Promise<void>;
}

// 무료 서버는 한동안 쓰지 않으면 잠들어 첫 요청이 1분 가까이 걸린다.
// 조회와 만들기가 이 시간을 넘기면 "깨우는 중"으로 알리고 WAKE_TIMEOUT_MS까지 기다린다.
// 끊고 다시 보내지 않는다(만들기가 두 번 실행되지 않게).
export const SLOW_AFTER_MS = 8_000;
const WAKE_TIMEOUT_MS = 90_000;

let slowCount = 0;
const wakeListeners = new Set<() => void>();

function setSlow(delta: number) {
  slowCount += delta;
  wakeListeners.forEach((fn) => fn());
}

/** 지금 서버를 깨우는 중인지(느린 요청이 하나라도 있는지). */
export function isServerWaking(): boolean {
  return slowCount > 0;
}

/** useSyncExternalStore용 구독. */
export function subscribeServerWaking(onChange: () => void): () => void {
  wakeListeners.add(onChange);
  return () => wakeListeners.delete(onChange);
}

const TIMEOUT_MS = 15_000;
// 영수증 인식은 서버에서 최대 20초가 걸릴 수 있다.
const UPLOAD_TIMEOUT_MS = 40_000;

type Fetch = typeof fetch;

/** 백엔드를 HTTP로 부르는 클라이언트. */
export function createHttpApi(base: string, fetchImpl: Fetch = fetch): Api {
  const root = base.replace(/\/+$/, "");

  async function request<T>(
    method: string,
    path: string,
    opts: { token?: string; json?: unknown; form?: FormData; timeoutMs?: number; wakes?: boolean; anonymous?: boolean } = {},
    retried = false,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (opts.token) headers["x-trip-token"] = opts.token;
    const session = opts.anonymous ? null : getSession();
    if (session) headers["authorization"] = `Bearer ${session.access_token}`;
    let body: BodyInit | undefined;
    if (opts.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.json);
    } else if (opts.form) {
      body = opts.form;
    }

    let res: Response;
    let slow = false;
    const slowTimer = opts.wakes
      ? setTimeout(() => {
          slow = true;
          setSlow(1);
        }, SLOW_AFTER_MS)
      : null;
    try {
      res = await fetchImpl(`${root}${path}`, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? (opts.wakes ? WAKE_TIMEOUT_MS : TIMEOUT_MS)),
        referrerPolicy: "no-referrer",
      });
    } catch {
      throw new ApiError(0, "NETWORK_ERROR", NETWORK_ERROR_MESSAGE);
    } finally {
      if (slowTimer) clearTimeout(slowTimer);
      if (slow) setSlow(-1);
    }

    if (res.status === 204) return undefined as T;
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const err = (data ?? {}) as { error_code?: unknown; message?: unknown };
      if (res.status === 401 && err.error_code === "SESSION_EXPIRED" && session && !retried) {
        // 한 번 갱신을 시도하고, 실패하면 로그아웃 상태로 돌린 뒤 토큰만으로 다시 보낸다.
        // 401은 서버가 요청을 실행하지 않았다는 뜻이라 다시 보내도 두 번 실행되지 않는다.
        if (!(await refreshSession())) setSession(null);
        return request<T>(method, path, opts, true);
      }
      throw new ApiError(
        res.status,
        typeof err.error_code === "string" ? err.error_code : "UNKNOWN_ERROR",
        typeof err.message === "string" && err.message ? err.message : UNKNOWN_ERROR_MESSAGE,
      );
    }
    return data as T;
  }

  let refreshing: Promise<boolean> | null = null;
  /** refresh token으로 새 세션을 받는다. 동시에 여러 요청이 401을 받아도 한 번만 보낸다. */
  function refreshSession(): Promise<boolean> {
    const current = getSession();
    if (!current) return Promise.resolve(false);
    refreshing ??= request<Session>("POST", "/api/auth/refresh", {
      json: { refresh_token: current.refresh_token },
      anonymous: true,
    })
      .then((next) => {
        setSession(next);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  const trip = (id: string) => `/api/trips/${encodeURIComponent(id)}`;
  const expense = (id: string, expenseId: string) =>
    `${trip(id)}/expenses/${encodeURIComponent(expenseId)}`;

  return {
    createTrip: (body) => request("POST", "/api/trips", { json: body, wakes: true }),
    getTrip: (id, token) => request("GET", trip(id), { token, wakes: true }),
    uploadReceipt: (id, token, file) => {
      const form = new FormData();
      form.append("file", file);
      return request("POST", `${trip(id)}/receipts`, { token, form, timeoutMs: UPLOAD_TIMEOUT_MS });
    },
    addExpense: (id, token, body) => request("POST", `${trip(id)}/expenses`, { token, json: body }),
    updateExpense: (id, token, expenseId, patch) =>
      request("PATCH", expense(id, expenseId), { token, json: patch }),
    deleteExpense: (id, token, expenseId) => request("DELETE", expense(id, expenseId), { token }),
    setParticipation: (id, token, expenseId, memberId, joined) =>
      request("PUT", `${expense(id, expenseId)}/participants/${encodeURIComponent(memberId)}`, {
        token,
        json: { joined },
      }),
    finalize: (id, token) => request("POST", `${trip(id)}/finalize`, { token }),
    reopen: (id, token) => request("POST", `${trip(id)}/reopen`, { token }),
    markSent: (id, token, transferId, sent) =>
      request("POST", `${trip(id)}/transfers/${encodeURIComponent(transferId)}/sent`, {
        token,
        json: { sent },
      }),
    rotateShareToken: (id, token) => request("POST", `${trip(id)}/share-token`, { token }),
    updatePayout: (id, token, payout) => request("PATCH", `${trip(id)}/payout`, { token, json: payout }),
    setMemberPayout: (id, token, memberId, payout) =>
      request("PUT", `${trip(id)}/members/${encodeURIComponent(memberId)}/payout`, { token, json: payout ?? {} }),
    setMyPayout: (payout) => request("PUT", "/api/me/payout", { json: payout ?? {} }),
    signup: async (body) => {
      const session = await request<Session>("POST", "/api/auth/signup", { json: body, anonymous: true, wakes: true });
      setSession(session);
      return session;
    },
    login: async (body) => {
      const session = await request<Session>("POST", "/api/auth/login", { json: body, anonymous: true, wakes: true });
      setSession(session);
      return session;
    },
    logout: () => setSession(null),
    me: () => request("GET", "/api/me", { wakes: true }),
    claim: (id, token, memberId) =>
      request("POST", `${trip(id)}/claim`, { token, json: memberId ? { member_id: memberId } : {} }),
    invite: (id, token, target) => request("POST", `${trip(id)}/invites`, { token, json: target }),
    contacts: () => request("GET", "/api/me/contacts"),
    friends: () => request("GET", "/api/me/friends"),
    addFriend: (email) => request("POST", "/api/me/friends", { json: { email } }),
    removeFriend: (userId) => request("DELETE", `/api/me/friends/${encodeURIComponent(userId)}`),
    notifications: () => request("GET", "/api/me/notifications"),
    readNotifications: async () => {
      await request("POST", "/api/me/notifications/read", { json: {} });
    },
    remind: async (id, token, transferId) => {
      await request("POST", `${trip(id)}/transfers/${encodeURIComponent(transferId)}/remind`, { token, json: {} });
    },
    wake: async () => {
      try {
        await request("GET", "/health", { wakes: true });
      } catch {
        // 깨우기만 하면 되므로 결과는 버린다.
      }
    },
  };
}

let cached: Api | null = null;

/** 화면에서 쓰는 API. 주소가 없으면 브라우저 안의 가짜 API다. */
export async function getApi(): Promise<Api> {
  if (cached) return cached;
  const base = process.env.NEXT_PUBLIC_API_BASE ?? "";
  if (base) {
    cached = createHttpApi(base);
  } else {
    const { createFakeApi, browserStore } = await import("./fake-api");
    // 느린 응답을 확인할 때 localStorage의 travill.fake-delay-ms로 지연을 바꿀 수 있다(가짜 API에서만).
    let delayMs: number | undefined;
    try {
      const v = Number(window.localStorage.getItem("travill.fake-delay-ms"));
      if (v > 0) delayMs = v;
    } catch {
      // 기본 지연을 쓴다.
    }
    cached = createFakeApi(browserStore(), delayMs ? { delayMs } : {});
  }
  return cached;
}

export const isFakeApi = !process.env.NEXT_PUBLIC_API_BASE;
