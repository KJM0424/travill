// docs/design.md 7장의 API 계약. 화면은 이 파일의 getApi()만 부른다.
// NEXT_PUBLIC_API_BASE가 비어 있으면 같은 인터페이스의 메모리 가짜 API를 쓴다.

export type Role = "admin" | "member";
export type TripStatus = "open" | "finalized";
export type Category = "food" | "cafe" | "lodging" | "transport" | "shopping" | "activity" | "etc";

export interface Payout {
  bank: string | null;
  account_number: string | null;
  account_holder: string | null;
}

export interface CreateTripRequest {
  name: string;
  start_date: string;
  end_date: string;
  members: string[];
  leader: string;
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
  };
  members: Member[];
  expenses: Expense[];
  duplicates: [string, string][];
  balances: Balance[];
  transfers: Transfer[];
  readiness_errors: string[];
}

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

export const NETWORK_ERROR_MESSAGE = "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
const UNKNOWN_ERROR_MESSAGE = "문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.";

export interface Api {
  createTrip(body: CreateTripRequest): Promise<CreateTripResponse>;
  createDemoTrip(): Promise<CreateTripResponse>;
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
  /** 잠든 서버를 미리 깨운다(GET /health). 결과는 쓰지 않는다. */
  wake(): Promise<void>;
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
    opts: { token?: string; json?: unknown; form?: FormData; timeoutMs?: number; wakes?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (opts.token) headers["x-trip-token"] = opts.token;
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
      throw new ApiError(
        res.status,
        typeof err.error_code === "string" ? err.error_code : "UNKNOWN_ERROR",
        typeof err.message === "string" && err.message ? err.message : UNKNOWN_ERROR_MESSAGE,
      );
    }
    return data as T;
  }

  const trip = (id: string) => `/api/trips/${encodeURIComponent(id)}`;
  const expense = (id: string, expenseId: string) =>
    `${trip(id)}/expenses/${encodeURIComponent(expenseId)}`;

  return {
    createTrip: (body) => request("POST", "/api/trips", { json: body, wakes: true }),
    createDemoTrip: () => request("POST", "/api/demo-trip", { wakes: true }),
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
    cached = createFakeApi(browserStore());
  }
  return cached;
}

export const isFakeApi = !process.env.NEXT_PUBLIC_API_BASE;
