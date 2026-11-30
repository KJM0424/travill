// NEXT_PUBLIC_API_BASE가 빈 환경(로컬, 미리 보기)에서 쓰는 가짜 API.
// 7장 계약과 상태 규칙을 따르고, 상태는 브라우저 localStorage에 둔다.

import {
  ApiError,
  type Api,
  type CreateTripRequest,
  type CreateTripResponse,
  type Expense,
  type ExpenseInput,
  type ExpensePatch,
  type Member,
  type Payout,
  type Role,
  type TripStatus,
  type TripView,
} from "./api";
import {
  buildMessage,
  computeBalances,
  findDuplicates,
  planTransfers,
  readinessErrors,
  sortExpenses,
} from "./settle";

interface StoredTransfer {
  id: string;
  from_member_id: string;
  to_member_id: string;
  amount: number;
  sent_at: string | null;
}

interface StoredTrip {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  leader_member_id: string;
  status: TripStatus;
  is_demo: boolean;
  payout: Payout | null;
  admin_token_hash: string;
  share_token_hash: string;
  members: Member[];
  expenses: Expense[];
  transfers: StoredTransfer[];
}

interface Db {
  trips: Record<string, StoredTrip>;
}

export interface Store {
  load(): Db;
  save(db: Db): void;
}

/** 테스트용 저장소. */
export function memoryStore(): Store {
  let db: Db = { trips: {} };
  return {
    load: () => db,
    save: (next) => {
      db = next;
    },
  };
}

const STORAGE_KEY = "travill.fake-db.v1";

/** 새로고침해도 남도록 localStorage에 두는 저장소. 쓸 수 없으면 메모리로 돈다. */
export function browserStore(): Store {
  const fallback = memoryStore();
  return {
    load() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw) as Db;
      } catch {
        // 저장소를 못 쓰는 브라우저면 메모리로 돈다.
      }
      return fallback.load();
    },
    save(db) {
      fallback.save(db);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      } catch {
        // 위와 같다.
      }
    },
  };
}

const MAX_EXPENSES = 100;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const INVALID = "입력을 확인해 주세요.";

function fail(status: number, code: string, message: string): never {
  throw new ApiError(status, code, message);
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function cleanAccountNumber(text: string): string {
  const number = text.replace(/\s+/g, "");
  const digits = number.replace(/-/g, "");
  if (!/^\d{8,16}$/.test(digits)) fail(422, "INVALID_REQUEST", "계좌번호는 숫자와 -로 8~16자리를 적어 주세요.");
  return number;
}

function validateTrip(body: CreateTripRequest): CreateTripRequest {
  const name = body.name?.trim();
  if (!name) fail(422, "INVALID_REQUEST", "여행 이름을 적어 주세요.");
  if (!isDate(body.start_date) || !isDate(body.end_date)) fail(422, "INVALID_REQUEST", INVALID);
  const members = (body.members ?? []).map((m) => m.trim());
  if (members.some((m) => !m)) fail(422, "INVALID_REQUEST", "이름이 비어 있는 사람이 있어요.");
  if (new Set(members).size !== members.length) fail(422, "INVALID_REQUEST", INVALID);
  if (members.length < 2 || members.length > 12) fail(422, "INVALID_REQUEST", INVALID);
  const leader = body.leader?.trim();
  if (!members.includes(leader)) fail(422, "INVALID_REQUEST", INVALID);
  if (body.end_date < body.start_date) fail(422, "INVALID_REQUEST", "오는 날이 가는 날보다 빨라요.");
  let payout: Payout | null = null;
  if (body.payout && (body.payout.bank || body.payout.account_number || body.payout.account_holder)) {
    payout = {
      bank: body.payout.bank?.trim() || null,
      account_number: body.payout.account_number ? cleanAccountNumber(body.payout.account_number) : null,
      account_holder: body.payout.account_holder?.trim() || null,
    };
  }
  return { name, start_date: body.start_date, end_date: body.end_date, members, leader, payout };
}

function inTrip(trip: StoredTrip, paidAt: string | null): boolean {
  if (!paidAt) return true;
  const day = paidAt.slice(0, 10);
  return trip.start_date <= day && day <= trip.end_date;
}

function view(trip: StoredTrip, role: Role): TripView {
  const name = new Map(trip.members.map((m) => [m.id, m.name]));
  const expenses = sortExpenses(trip.expenses);
  const balances = computeBalances(trip.members, trip.expenses);
  const rows: StoredTransfer[] | Omit<StoredTransfer, "id">[] =
    trip.status === "finalized"
      ? trip.transfers
      : planTransfers(balances, trip.members).map((t) => ({ ...t, sent_at: null }));
  return {
    role,
    trip: {
      id: trip.id,
      name: trip.name,
      start_date: trip.start_date,
      end_date: trip.end_date,
      leader_member_id: trip.leader_member_id,
      status: trip.status,
      is_demo: trip.is_demo,
      payout: trip.payout,
    },
    members: trip.members,
    expenses,
    duplicates: findDuplicates(expenses),
    balances,
    transfers: rows.map((t) => ({
      id: "id" in t ? t.id : null,
      from_member_id: t.from_member_id,
      to_member_id: t.to_member_id,
      amount: t.amount,
      sent_at: t.sent_at,
      message: buildMessage(
        trip.name,
        name.get(t.from_member_id) ?? "",
        name.get(t.to_member_id) ?? "",
        t.amount,
        t.to_member_id === trip.leader_member_id ? trip.payout : null,
      ),
    })),
    readiness_errors: readinessErrors(trip.expenses),
  };
}

const DEMO_EXPENSES: [string, string, boolean, number, Expense["category"], number, number[]][] = [
  ["바다뷰 펜션", "2026-11-20T00:00:00", false, 180000, "lodging", 0, [0, 1, 2]],
  ["공항 렌터카", "2026-11-20T10:05:00", true, 120000, "transport", 0, [0, 1, 2]],
  ["고기국수집", "2026-11-20T12:31:00", true, 40500, "food", 1, [0, 1, 2]],
  ["해안 카페", "2026-11-20T15:42:00", true, 18500, "cafe", 1, [0, 1]],
  ["하나로마트", "2026-11-20T18:05:00", true, 24480, "shopping", 2, [0, 1, 2]],
  ["생선구이 식당", "2026-11-21T19:20:00", true, 96000, "food", 2, [0, 1, 2]],
  ["편의점", "2026-11-21T22:47:00", true, 8700, "shopping", 1, [0, 1, 2]],
  ["우도 배표", "2026-11-22T13:00:00", true, 16500, "transport", 0, [0, 1, 2]],
  ["주유소", "2026-11-22T17:40:00", true, 52000, "transport", 0, [0, 1, 2]],
];

interface Options {
  /** 네트워크처럼 보이게 기다리는 시간. 테스트에서는 0. */
  delayMs?: number;
}

/** 7장 계약을 따르는 메모리 가짜 API. */
export function createFakeApi(store: Store, { delayMs = 250 }: Options = {}): Api {
  const wait = (ms = delayMs) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

  async function open(tripId: string, token: string): Promise<{ db: Db; trip: StoredTrip; role: Role }> {
    await wait();
    const hash = await sha256(token);
    // 기다림이 끝난 뒤 읽어야 동시에 들어온 요청끼리 서로의 변경을 덮지 않는다.
    const db = store.load();
    const trip = db.trips[tripId];
    if (!trip || !token) fail(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.");
    const role: Role | null =
      hash === trip.admin_token_hash ? "admin" : hash === trip.share_token_hash ? "member" : null;
    if (!role) fail(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.");
    return { db, trip, role };
  }

  async function admin(tripId: string, token: string) {
    const ctx = await open(tripId, token);
    if (ctx.role !== "admin") fail(403, "ADMIN_ONLY", "총무만 할 수 있어요.");
    return ctx;
  }

  function requireOpen(trip: StoredTrip) {
    if (trip.status === "finalized") fail(409, "TRIP_FINALIZED", "정산을 확정해서 바꿀 수 없어요. 확정을 취소해 주세요.");
  }

  function findExpense(trip: StoredTrip, expenseId: string): Expense {
    const e = trip.expenses.find((x) => x.id === expenseId);
    if (!e) fail(404, "EXPENSE_NOT_FOUND", "결제를 찾을 수 없어요.");
    return e;
  }

  function checkMembers(trip: StoredTrip, ids: string[]) {
    const known = new Set(trip.members.map((m) => m.id));
    if (ids.some((id) => !known.has(id))) fail(422, "INVALID_REQUEST", INVALID);
  }

  async function insertTrip(body: CreateTripRequest, isDemo: boolean): Promise<{ res: CreateTripResponse; trip: StoredTrip }> {
    const clean = validateTrip(body);
    const members = clean.members.map((name) => ({ id: crypto.randomUUID(), name }));
    const res: CreateTripResponse = {
      trip_id: crypto.randomUUID(),
      admin_token: randomToken(),
      share_token: randomToken(),
    };
    const trip: StoredTrip = {
      id: res.trip_id,
      name: clean.name,
      start_date: clean.start_date,
      end_date: clean.end_date,
      leader_member_id: members[clean.members.indexOf(clean.leader)].id,
      status: "open",
      is_demo: isDemo,
      payout: clean.payout ?? null,
      admin_token_hash: await sha256(res.admin_token),
      share_token_hash: await sha256(res.share_token),
      members,
      expenses: [],
      transfers: [],
    };
    return { res, trip };
  }

  function save(db: Db, trip: StoredTrip) {
    store.save({ trips: { ...db.trips, [trip.id]: trip } });
  }

  return {
    async createTrip(body) {
      await wait();
      const { res, trip } = await insertTrip(body, false);
      save(store.load(), trip);
      return res;
    },

    async createDemoTrip() {
      await wait();
      const { res, trip } = await insertTrip(
        {
          name: "제주 2박 3일 (예시)",
          start_date: "2026-11-20",
          end_date: "2026-11-22",
          members: ["지원", "민수", "하늘"],
          leader: "지원",
          payout: { bank: "카카오뱅크", account_number: "3333-01-2345678", account_holder: "김지원" },
        },
        true,
      );
      trip.expenses = DEMO_EXPENSES.map(([merchant, paidAt, timeKnown, amount, category, payer, who]) => ({
        id: crypto.randomUUID(),
        source: "ai",
        merchant_name: merchant,
        merchant_address: null,
        paid_at: paidAt,
        time_known: timeKnown,
        amount,
        category,
        payer_member_id: trip.members[payer].id,
        participant_ids: who.map((i) => trip.members[i].id),
        excluded: false,
        warnings: [],
      }));
      save(store.load(), trip);
      return res;
    },

    async getTrip(tripId, token) {
      const { trip, role } = await open(tripId, token);
      return view(trip, role);
    },

    async uploadReceipt(tripId, token, file) {
      const { trip: before } = await admin(tripId, token);
      if (before.is_demo) fail(403, "DEMO_READ_ONLY_UPLOAD", "예시 여행에는 사진을 올릴 수 없어요. 직접 추가해 주세요.");
      requireOpen(before);
      if (file.size > MAX_IMAGE_BYTES) fail(413, "IMAGE_TOO_LARGE", "사진이 너무 커요. 10MB 이하로 올려 주세요.");
      if (!IMAGE_TYPES.includes(file.type)) fail(415, "UNSUPPORTED_IMAGE", "읽을 수 없는 사진이에요. JPEG, PNG, WebP, HEIC를 올려 주세요.");
      // 인식에 걸리는 시간. 그동안 바뀌었을 수 있으니 다시 읽는다.
      await wait(delayMs * 4);
      const { db, trip, role } = await admin(tripId, token);
      requireOpen(trip);
      if (trip.expenses.length >= MAX_EXPENSES) fail(409, "TOO_MANY_EXPENSES", "결제는 여행당 100건까지 넣을 수 있어요.");
      const paidAt = `${trip.start_date}T12:00:00`;
      const n = trip.expenses.filter((e) => e.source === "ai").length + 1;
      const expense: Expense = {
        id: crypto.randomUUID(),
        source: "ai",
        merchant_name: `가짜 인식 가게 ${n}`,
        merchant_address: null,
        paid_at: paidAt,
        time_known: true,
        amount: 10000 + ((file.size * 37) % 90) * 1000,
        category: "food",
        payer_member_id: trip.leader_member_id,
        participant_ids: trip.members.map((m) => m.id),
        excluded: false,
        warnings: ["가짜 API가 만든 결제예요. 금액을 확인해 주세요."],
      };
      const next = { ...trip, expenses: [...trip.expenses, expense] };
      save(db, next);
      return view(next, role);
    },

    async addExpense(tripId, token, body: ExpenseInput) {
      const { db, trip, role } = await admin(tripId, token);
      requireOpen(trip);
      if (trip.expenses.length >= MAX_EXPENSES) fail(409, "TOO_MANY_EXPENSES", "결제는 여행당 100건까지 넣을 수 있어요.");
      const merchant = body.merchant_name?.trim();
      if (!merchant || !Number.isInteger(body.amount) || body.amount < 0) fail(422, "INVALID_REQUEST", INVALID);
      const participants = body.participant_ids ?? trip.members.map((m) => m.id);
      checkMembers(trip, [body.payer_member_id, ...participants]);
      const paidAt = body.paid_at ?? null;
      const expense: Expense = {
        id: crypto.randomUUID(),
        source: "manual",
        merchant_name: merchant.slice(0, 80),
        merchant_address: null,
        paid_at: paidAt,
        time_known: paidAt ? (body.time_known ?? true) : false,
        amount: body.amount,
        category: body.category ?? "etc",
        payer_member_id: body.payer_member_id,
        participant_ids: participants,
        excluded: false,
        warnings: inTrip(trip, paidAt) ? [] : ["결제 날짜가 여행 기간 밖이에요."],
      };
      const next = { ...trip, expenses: [...trip.expenses, expense] };
      save(db, next);
      return view(next, role);
    },

    async updateExpense(tripId, token, expenseId, patch: ExpensePatch) {
      const { db, trip, role } = await admin(tripId, token);
      requireOpen(trip);
      const old = findExpense(trip, expenseId);
      const updated: Expense = { ...old };
      if (patch.merchant_name !== undefined) {
        const m = patch.merchant_name.trim();
        if (!m) fail(422, "INVALID_REQUEST", INVALID);
        updated.merchant_name = m.slice(0, 80);
      }
      if (patch.amount !== undefined) {
        if (!Number.isInteger(patch.amount) || patch.amount < 0) fail(422, "INVALID_REQUEST", INVALID);
        updated.amount = patch.amount;
      }
      if (patch.paid_at !== undefined) updated.paid_at = patch.paid_at;
      if (patch.time_known !== undefined) updated.time_known = patch.time_known;
      if (patch.category !== undefined) updated.category = patch.category;
      if (patch.payer_member_id !== undefined) {
        checkMembers(trip, [patch.payer_member_id]);
        updated.payer_member_id = patch.payer_member_id;
      }
      if (patch.participant_ids !== undefined) {
        checkMembers(trip, patch.participant_ids);
        if (patch.participant_ids.length === 0) fail(409, "LAST_PARTICIPANT", "함께한 사람이 한 명은 있어야 해요.");
        updated.participant_ids = patch.participant_ids;
      }
      if (patch.excluded !== undefined) updated.excluded = patch.excluded;
      const next = { ...trip, expenses: trip.expenses.map((e) => (e.id === expenseId ? updated : e)) };
      save(db, next);
      return view(next, role);
    },

    async deleteExpense(tripId, token, expenseId) {
      const { db, trip } = await admin(tripId, token);
      requireOpen(trip);
      findExpense(trip, expenseId);
      save(db, { ...trip, expenses: trip.expenses.filter((e) => e.id !== expenseId) });
    },

    async setParticipation(tripId, token, expenseId, memberId, joined) {
      const { db, trip, role } = await open(tripId, token);
      requireOpen(trip);
      const old = findExpense(trip, expenseId);
      checkMembers(trip, [memberId]);
      const without = old.participant_ids.filter((id) => id !== memberId);
      if (!joined && without.length === 0) fail(409, "LAST_PARTICIPANT", "함께한 사람이 한 명은 있어야 해요.");
      const ids = joined
        ? trip.members.map((m) => m.id).filter((id) => id === memberId || old.participant_ids.includes(id))
        : without;
      const next = {
        ...trip,
        expenses: trip.expenses.map((e) => (e.id === expenseId ? { ...e, participant_ids: ids } : e)),
      };
      save(db, next);
      return view(next, role);
    },

    async finalize(tripId, token) {
      const { db, trip, role } = await admin(tripId, token);
      requireOpen(trip);
      const errors = readinessErrors(trip.expenses);
      if (errors.length) fail(409, "NOT_READY", errors[0]);
      const planned = planTransfers(computeBalances(trip.members, trip.expenses), trip.members);
      const next: StoredTrip = {
        ...trip,
        status: "finalized",
        transfers: planned.map((t) => ({ ...t, id: crypto.randomUUID(), sent_at: null })),
      };
      save(db, next);
      return view(next, role);
    },

    async reopen(tripId, token) {
      const { db, trip, role } = await admin(tripId, token);
      const next: StoredTrip = { ...trip, status: "open", transfers: [] };
      save(db, next);
      return view(next, role);
    },

    async rotateShareToken(tripId, token) {
      const { db, trip } = await admin(tripId, token);
      const share_token = randomToken();
      save(db, { ...trip, share_token_hash: await sha256(share_token) });
      return { share_token };
    },

    async wake() {},

    async markSent(tripId, token, transferId, sent) {
      const { db, trip, role } = await open(tripId, token);
      if (trip.status !== "finalized") fail(409, "NOT_FINALIZED", "정산을 확정한 뒤에 표시할 수 있어요.");
      if (!trip.transfers.some((t) => t.id === transferId)) fail(404, "TRANSFER_NOT_FOUND", "송금을 찾을 수 없어요.");
      const now = new Date().toISOString().slice(0, 19);
      const next: StoredTrip = {
        ...trip,
        transfers: trip.transfers.map((t) => (t.id === transferId ? { ...t, sent_at: sent ? now : null } : t)),
      };
      save(db, next);
      return view(next, role);
    },
  };
}
