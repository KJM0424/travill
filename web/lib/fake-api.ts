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
  type AppNotification,
  type Contact,
  type Friend,
  type Me,
  type Member,
  type MyTrip,
  type Payout,
  type Pay,
  type Session,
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
import { getSession, setSession } from "./session";
import { cleanTossId, tossMeUrl } from "./toss";
import { PAYOUT_INCOMPLETE } from "./payout";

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
  members: StoredMember[];
  expenses: Expense[];
  transfers: StoredTransfer[];
  owner_user_id?: string | null;
  created_at?: string;
}

type StoredMember = Member & { user_id?: string | null };

interface StoredUser {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  payout?: Payout | null;
}

interface StoredNotification extends Omit<AppNotification, "read"> {
  user_id: string;
  read_at: string | null;
}

interface Db {
  trips: Record<string, StoredTrip>;
  users?: Record<string, StoredUser>;
  /** 토큰 해시 → user_id */
  access?: Record<string, string>;
  refresh?: Record<string, string>;
  notifications?: StoredNotification[];
  /** [user_id, friend_user_id] 양쪽으로 저장한다. */
  friends?: [string, string][];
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
  const payout = cleanPayout(body.payout);
  return { name, start_date: body.start_date, end_date: body.end_date, members, leader, payout };
}

function inTrip(trip: StoredTrip, paidAt: string | null): boolean {
  if (!paidAt) return true;
  const day = paidAt.slice(0, 10);
  return trip.start_date <= day && day <= trip.end_date;
}

function cleanPayout(input: Payout | null | undefined): Payout | null {
  if (!input || !(input.bank || input.account_number || input.account_holder || input.toss_id)) return null;
  const tossId = input.toss_id ? cleanTossId(input.toss_id) : "";
  if (tossId === null) fail(422, "INVALID_REQUEST", "토스 아이디는 영문, 숫자, 점, 밑줄로 적어 주세요.");
  // 계좌번호를 적었다면 은행과 예금주도 있어야 한다(백엔드와 같은 규칙).
  if (input.account_number?.trim() && (!input.bank?.trim() || !input.account_holder?.trim()))
    fail(422, "INVALID_REQUEST", PAYOUT_INCOMPLETE);
  return {
    bank: input.bank?.trim() || null,
    account_number: input.account_number ? cleanAccountNumber(input.account_number) : null,
    account_holder: input.account_holder?.trim() || null,
    toss_id: tossId || null,
  };
}

/** 일행의 받을 계좌. 예전에 저장된 여행은 총무 일행만 trip.payout에 있다. */
function memberPayout(trip: StoredTrip, memberId: string): Payout | null {
  const m = trip.members.find((x) => x.id === memberId);
  if (m?.payout !== undefined) return m.payout;
  return memberId === trip.leader_member_id ? trip.payout : null;
}

/** 일행의 받을 계좌를 바꾼다. 총무 일행이면 trip.payout도 같이 바꾼다. */
function withMemberPayout(trip: StoredTrip, memberId: string, payout: Payout | null): StoredTrip {
  return {
    ...trip,
    payout: memberId === trip.leader_member_id ? payout : trip.payout,
    members: trip.members.map((m) => (m.id === memberId ? { ...m, payout } : m)),
  };
}

function payFor(amount: number, payout: Payout | null): Pay | null {
  if (!payout || !(payout.account_number || payout.toss_id)) return null;
  const digits = payout.account_number?.replace(/\D/g, "") || null;
  const tossMe = payout.toss_id ? tossMeUrl(payout.toss_id) : null;
  return {
    bank: payout.bank,
    account_number: digits,
    account_holder: payout.account_holder,
    toss_me: tossMe,
    copy_text: digits ? `${payout.bank ? `${payout.bank} ` : ""}${digits} ${amount}원` : `${amount}원`,
  };
}

function tossLink(amount: number, payout: Payout | null): string | null {
  if (!payout?.bank || !payout.account_number) return null;
  const account = payout.account_number.replace(/\D/g, "");
  return `supertoss://send?amount=${amount}&bank=${encodeURIComponent(payout.bank)}&accountNo=${encodeURIComponent(account)}&origin=qr`;
}

function view(trip: StoredTrip, role: Role, uid: string | null = null): TripView {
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
      payout: memberPayout(trip, trip.leader_member_id),
      owned: Boolean(trip.owner_user_id),
    },
    members: trip.members.map((m) => ({ id: m.id, name: m.name, linked: Boolean(m.user_id), payout: memberPayout(trip, m.id) })),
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
        memberPayout(trip, t.to_member_id),
      ),
      pay_links: {
        toss: tossLink(t.amount, memberPayout(trip, t.to_member_id)),
        toss_me: memberPayout(trip, t.to_member_id)?.toss_id ? tossMeUrl(memberPayout(trip, t.to_member_id)!.toss_id!) : null,
      },
      pay: payFor(t.amount, memberPayout(trip, t.to_member_id)),
    })),
    readiness_errors: readinessErrors(trip.expenses),
    my_member_id: uid ? (trip.members.find((m) => m.user_id === uid)?.id ?? null) : null,
  };
}

interface Options {
  /** 네트워크처럼 보이게 기다리는 시간. 테스트에서는 0. */
  delayMs?: number;
}

/** 7장 계약을 따르는 메모리 가짜 API. */
export function createFakeApi(store: Store, { delayMs = 250 }: Options = {}): Api {
  const wait = (ms = delayMs) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

  /** Bearer의 사용자 id. 세션이 없으면 null, 틀리면 401 SESSION_EXPIRED. */
  async function currentUser(): Promise<string | null> {
    const session = getSession();
    if (!session) return null;
    const uid = store.load().access?.[await sha256(session.access_token)];
    if (!uid) fail(401, "SESSION_EXPIRED", "로그인이 끝났어요. 다시 로그인해 주세요.");
    return uid;
  }

  async function requireUser(): Promise<string> {
    await wait();
    const uid = await currentUser();
    if (!uid) fail(401, "SESSION_EXPIRED", "로그인해 주세요.");
    return uid;
  }

  async function open(tripId: string, token: string): Promise<{ db: Db; trip: StoredTrip; role: Role; uid: string | null }> {
    await wait();
    const hash = await sha256(token);
    const uid = await currentUser();
    // 기다림이 끝난 뒤 읽어야 동시에 들어온 요청끼리 서로의 변경을 덮지 않는다.
    const db = store.load();
    const trip = db.trips[tripId];
    if (!trip) fail(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.");
    const byToken: Role | null = !token
      ? null
      : hash === trip.admin_token_hash
        ? "admin"
        : hash === trip.share_token_hash
          ? "member"
          : null;
    const byUser: Role | null = !uid
      ? null
      : trip.owner_user_id === uid
        ? "admin"
        : trip.members.some((m) => m.user_id === uid)
          ? "member"
          : null;
    // 둘 다 있으면 더 높은 권한을 쓴다.
    const role = byToken === "admin" || byUser === "admin" ? "admin" : byToken ?? byUser;
    if (!role) fail(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.");
    return { db, trip, role, uid };
  }

  function notify(trip: StoredTrip, userIds: (string | null | undefined)[], kind: AppNotification["kind"], message: string, actor: string | null) {
    const targets = [...new Set(userIds.filter((u): u is string => Boolean(u) && u !== actor))];
    if (!targets.length) return;
    const db = store.load();
    const now = new Date().toISOString().slice(0, 19);
    const rows: StoredNotification[] = targets.map((user_id) => ({
      id: crypto.randomUUID(),
      user_id,
      kind,
      trip_id: trip.id,
      trip_name: trip.name,
      message,
      created_at: now,
      read_at: null,
    }));
    store.save({ ...db, notifications: [...rows, ...(db.notifications ?? [])].slice(0, 500) });
  }

  async function startSession(user: StoredUser): Promise<Session> {
    const session: Session = {
      access_token: randomToken(),
      refresh_token: randomToken(),
      expires_in: 3600,
      user: { id: user.id, email: user.email, display_name: user.display_name },
    };
    const db = store.load();
    store.save({
      ...db,
      access: { ...db.access, [await sha256(session.access_token)]: user.id },
      refresh: { ...db.refresh, [await sha256(session.refresh_token)]: user.id },
    });
    setSession(session);
    return session;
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

  async function insertTrip(body: CreateTripRequest): Promise<{ res: CreateTripResponse; trip: StoredTrip }> {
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
      is_demo: false,
      payout: clean.payout ?? null,
      admin_token_hash: await sha256(res.admin_token),
      share_token_hash: await sha256(res.share_token),
      created_at: new Date().toISOString(),
      members,
      expenses: [],
      transfers: [],
    };
    return { res, trip };
  }

  const reminded = new Map<string, number>();

  function friendIds(uid: string): string[] {
    return (store.load().friends ?? []).filter(([a]) => a === uid).map(([, b]) => b);
  }

  function friendList(uid: string): Friend[] {
    const db = store.load();
    return friendIds(uid)
      .map((id) => db.users?.[id])
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => {
        const [local, domain] = u.email.split("@");
        return { user_id: u.id, display_name: u.display_name, email_hint: `${local.slice(0, 2)}***@${domain}`, has_payout: Boolean(u.payout) };
      })
      .sort((a, b) => a.display_name.localeCompare(b.display_name, "ko"));
  }

  /** 계정이 일행에 묶일 때, 그 일행의 계좌가 비어 있으면 계정의 기본 계좌를 복사한다. */
  function withDefaultPayout(trip: StoredTrip, memberId: string, uid: string): StoredTrip {
    const fallback = store.load().users?.[uid]?.payout;
    if (!fallback || memberPayout(trip, memberId)) return trip;
    return withMemberPayout(trip, memberId, fallback);
  }

  function saveUserPayout(uid: string, payout: Payout | null) {
    const db = store.load();
    const user = db.users?.[uid];
    if (!user) return;
    store.save({ ...db, users: { ...db.users, [uid]: { ...user, payout } } });
  }

  async function contactsOf(uid: string): Promise<Contact[]> {
    const db = store.load();
    const mine = Object.values(db.trips).filter((t) => t.owner_user_id === uid || t.members.some((m) => m.user_id === uid));
    const ids = new Set<string>();
    for (const t of mine) {
      for (const m of t.members) if (m.user_id && m.user_id !== uid) ids.add(m.user_id);
      if (t.owner_user_id && t.owner_user_id !== uid) ids.add(t.owner_user_id);
    }
    return [...ids]
      .map((id) => db.users?.[id])
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => {
        const [local, domain] = u.email.split("@");
        return { user_id: u.id, display_name: u.display_name, email_hint: `${local.slice(0, 2)}***@${domain}` };
      });
  }

  function save(_db: Db, trip: StoredTrip) {
    // 사용자, 알림 같은 다른 표는 지금 저장된 것을 그대로 둔다.
    const current = store.load();
    store.save({ ...current, trips: { ...current.trips, [trip.id]: trip } });
  }

  return {
    async createTrip(body) {
      await wait();
      const uid = await currentUser();
      const { res, trip } = await insertTrip(body);
      trip.members = trip.members.map((m) => (m.id === trip.leader_member_id ? { ...m, payout: trip.payout } : m));
      if (uid) {
        trip.owner_user_id = uid;
        // me가 일행에 있으면 그 일행을, 없으면 총무 일행을 내 계정에 묶는다.
        const mine = trip.members.find((m) => m.name === body.me?.trim())?.id ?? trip.leader_member_id;
        trip.members = trip.members.map((m) => (m.id === mine ? { ...m, user_id: uid } : m));
        Object.assign(trip, withDefaultPayout(trip, mine, uid));
        // 친구나 함께 갔던 사람으로 고른 일행은 만들 때 그 계정에 묶는다.
        const picked = Object.entries(body.member_users ?? {});
        if (picked.length) {
          const allowed = new Set([...(await contactsOf(uid)).map((c) => c.user_id), ...friendIds(uid)]);
          const ids = picked.map(([, id]) => id);
          if (new Set(ids).size !== ids.length) fail(422, "INVALID_REQUEST", INVALID);
          for (const [memberName, userId] of picked) {
            const member = trip.members.find((m) => m.name === memberName.trim());
            if (!member || !allowed.has(userId) || member.user_id) fail(422, "INVALID_REQUEST", INVALID);
            trip.members = trip.members.map((m) => (m.id === member.id ? { ...m, user_id: userId } : m));
            Object.assign(trip, withDefaultPayout(trip, member.id, userId));
          }
        }
      }
      save(store.load(), trip);
      if (uid && body.member_users) {
        const inviter = trip.members.find((m) => m.user_id === uid)?.name ?? "총무";
        notify(trip, Object.values(body.member_users), "invited", `${inviter}님이 '${trip.name}' 정산에 초대했어요`, uid);
      }
      return res;
    },

    async getTrip(tripId, token) {
      const { trip, role, uid } = await open(tripId, token);
      return view(trip, role, uid);
    },

    async uploadReceipt(tripId, token, file) {
      const { trip: before } = await admin(tripId, token);
      requireOpen(before);
      if (file.size > MAX_IMAGE_BYTES) fail(413, "IMAGE_TOO_LARGE", "사진이 너무 커요. 10MB 이하로 올려 주세요.");
      if (!IMAGE_TYPES.includes(file.type)) fail(415, "UNSUPPORTED_IMAGE", "읽을 수 없는 사진이에요. JPEG, PNG, WebP, HEIC를 올려 주세요.");
      // 인식에 걸리는 시간. 그동안 바뀌었을 수 있으니 다시 읽는다.
      await wait(delayMs * 4);
      const { db, trip, role, uid } = await admin(tripId, token);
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
      return view(next, role, uid);
    },

    async addExpense(tripId, token, body: ExpenseInput) {
      const { db, trip, role, uid } = await admin(tripId, token);
      requireOpen(trip);
      if (trip.expenses.length >= MAX_EXPENSES) fail(409, "TOO_MANY_EXPENSES", "결제는 여행당 100건까지 넣을 수 있어요.");
      const merchant = body.merchant_name?.trim();
      if (!merchant || !Number.isInteger(body.amount) || body.amount < 0 || body.amount > 100_000_000)
        fail(422, "INVALID_REQUEST", "금액은 0원에서 1억 원 사이로 적어 주세요.");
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
      return view(next, role, uid);
    },

    async updateExpense(tripId, token, expenseId, patch: ExpensePatch) {
      const { db, trip, role, uid } = await admin(tripId, token);
      requireOpen(trip);
      const old = findExpense(trip, expenseId);
      const updated: Expense = { ...old };
      if (patch.merchant_name !== undefined) {
        const m = patch.merchant_name.trim();
        if (!m) fail(422, "INVALID_REQUEST", INVALID);
        updated.merchant_name = m.slice(0, 80);
      }
      if (patch.amount !== undefined) {
        if (!Number.isInteger(patch.amount) || patch.amount < 0 || patch.amount > 100_000_000)
          fail(422, "INVALID_REQUEST", "금액은 0원에서 1억 원 사이로 적어 주세요.");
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
      return view(next, role, uid);
    },

    async deleteExpense(tripId, token, expenseId) {
      const { db, trip } = await admin(tripId, token);
      requireOpen(trip);
      findExpense(trip, expenseId);
      save(db, { ...trip, expenses: trip.expenses.filter((e) => e.id !== expenseId) });
    },

    async setParticipation(tripId, token, expenseId, memberId, joined) {
      const { db, trip, role, uid } = await open(tripId, token);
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
      return view(next, role, uid);
    },

    async finalize(tripId, token) {
      const { db, trip, role, uid } = await admin(tripId, token);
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
      notify(next, next.members.map((m) => m.user_id), "finalized", `'${next.name}' 정산이 확정됐어요. 보낼 돈을 확인해 주세요`, uid);
      return view(next, role, uid);
    },

    async reopen(tripId, token) {
      const { db, trip, role, uid } = await admin(tripId, token);
      const next: StoredTrip = { ...trip, status: "open", transfers: [] };
      save(db, next);
      if (trip.status === "finalized")
        notify(next, next.members.map((m) => m.user_id), "reopened", `'${next.name}' 정산이 다시 열렸어요`, uid);
      return view(next, role, uid);
    },

    async rotateShareToken(tripId, token) {
      const { db, trip } = await admin(tripId, token);
      const share_token = randomToken();
      save(db, { ...trip, share_token_hash: await sha256(share_token) });
      return { share_token };
    },

    async wake() {},

    async setMemberPayout(tripId, token, memberId, payout) {
      const { db, trip, role, uid } = await open(tripId, token);
      const member = trip.members.find((m) => m.id === memberId);
      if (!member) fail(404, "MEMBER_NOT_FOUND", "일행을 찾을 수 없어요.");
      const clean = cleanPayout(payout);
      const next = withMemberPayout(trip, memberId, clean);
      save(db, next);
      // 내 계좌를 넣었고 계정의 기본 계좌가 비어 있으면 거기에도 저장한다.
      if (uid && member.user_id === uid && clean && !store.load().users?.[uid]?.payout) saveUserPayout(uid, clean);
      return view(next, role, uid);
    },

    async setMyPayout(payout) {
      const uid = await requireUser();
      saveUserPayout(uid, cleanPayout(payout));
      return this.me();
    },

    async updatePayout(tripId, token, payout) {
      const { db, trip, role, uid } = await admin(tripId, token);
      const next = withMemberPayout(trip, trip.leader_member_id, cleanPayout(payout));
      save(db, next);
      return view(next, role, uid);
    },

    async signup({ email, password, display_name }) {
      await wait();
      const mail = email.trim().toLowerCase();
      const name = display_name.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) fail(422, "INVALID_REQUEST", "이메일 주소를 확인해 주세요.");
      if (password.length < 8 || password.length > 72) fail(422, "INVALID_REQUEST", "비밀번호는 8자 이상으로 적어 주세요.");
      if (!name || name.length > 20) fail(422, "INVALID_REQUEST", "이름은 1~20자로 적어 주세요.");
      const db = store.load();
      if (Object.values(db.users ?? {}).some((u) => u.email === mail)) fail(409, "EMAIL_TAKEN", "이미 가입한 이메일이에요. 로그인해 주세요.");
      const user: StoredUser = { id: crypto.randomUUID(), email: mail, display_name: name, password_hash: await sha256(password) };
      store.save({ ...db, users: { ...db.users, [user.id]: user } });
      return startSession(user);
    },

    async login({ email, password }) {
      await wait();
      const mail = email.trim().toLowerCase();
      const hash = await sha256(password);
      const user = Object.values(store.load().users ?? {}).find((u) => u.email === mail && u.password_hash === hash);
      if (!user) fail(401, "INVALID_CREDENTIALS", "이메일이나 비밀번호가 맞지 않아요.");
      return startSession(user);
    },

    logout() {
      setSession(null);
    },

    async me(): Promise<Me> {
      const uid = await requireUser();
      const db = store.load();
      const user = db.users?.[uid];
      if (!user) fail(401, "SESSION_EXPIRED", "로그인이 끝났어요. 다시 로그인해 주세요.");
      const trips: MyTrip[] = Object.values(db.trips)
        .filter((t) => t.owner_user_id === uid || t.members.some((m) => m.user_id === uid))
        .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))
        .slice(0, 50)
        .map((t) => {
          const mine = t.members.find((m) => m.user_id === uid) ?? null;
          const v = view(t, t.owner_user_id === uid ? "admin" : "member", uid);
          return {
            trip_id: t.id,
            name: t.name,
            start_date: t.start_date,
            end_date: t.end_date,
            status: t.status,
            role: t.owner_user_id === uid ? "admin" : "member",
            member_id: mine?.id ?? null,
            member_name: mine?.name ?? null,
            diff: mine ? (v.balances.find((b) => b.member_id === mine.id)?.diff ?? 0) : 0,
            pending_transfers:
              mine && t.status === "finalized" ? t.transfers.filter((x) => x.from_member_id === mine.id && !x.sent_at).length : 0,
          };
        });
      const unread = (db.notifications ?? []).filter((n) => n.user_id === uid && !n.read_at).length;
      return { user: { id: user.id, email: user.email, display_name: user.display_name, payout: user.payout ?? null }, unread, trips };
    },

    async claim(tripId, token, memberId) {
      const uid = await requireUser();
      const { db, trip } = await open(tripId, token);
      const hash = await sha256(token);
      let next: StoredTrip;
      if (hash === trip.admin_token_hash) {
        if (trip.owner_user_id && trip.owner_user_id !== uid) fail(409, "ALREADY_OWNED", "이미 다른 계정에 저장된 여행이에요.");
        // 주인이 되면 총무 일행도 내 계정에 묶는다(다른 일행에 묶여 있었다면 옮긴다).
        const leaderFree = !trip.members.find((m) => m.id === trip.leader_member_id)?.user_id;
        next = {
          ...trip,
          owner_user_id: uid,
          members: leaderFree
            ? trip.members.map((m) =>
                m.id === trip.leader_member_id ? { ...m, user_id: uid } : m.user_id === uid ? { ...m, user_id: null } : m,
              )
            : trip.members,
        };
      } else if (hash === trip.share_token_hash) {
        const target = trip.members.find((m) => m.id === memberId);
        if (!target) fail(422, "INVALID_REQUEST", INVALID);
        if (target.user_id && target.user_id !== uid) fail(409, "MEMBER_TAKEN", "이미 다른 계정에 연결된 이름이에요.");
        next = {
          ...trip,
          members: trip.members.map((m) => (m.id === target.id ? { ...m, user_id: uid } : m.user_id === uid ? { ...m, user_id: null } : m)),
        };
      } else {
        fail(404, "TRIP_NOT_FOUND", "여행을 찾을 수 없어요. 주소를 다시 확인해 주세요.");
      }
      const mineId = next.members.find((m) => m.user_id === uid)?.id;
      if (mineId) next = withDefaultPayout(next, mineId, uid);
      save(db, next);
      return view(next, hash === trip.admin_token_hash ? "admin" : "member", uid);
    },

    async invite(tripId, token, target) {
      const { db, trip, role, uid } = await admin(tripId, token);
      const member = trip.members.find((m) => m.id === target.member_id);
      if (!member) fail(422, "INVALID_REQUEST", INVALID);
      const users = Object.values(db.users ?? {});
      let user: StoredUser | undefined;
      if ("email" in target) {
        user = users.find((u) => u.email === target.email.trim().toLowerCase());
      } else {
        if (!uid) fail(401, "SESSION_EXPIRED", "로그인해 주세요.");
        const contacts = await contactsOf(uid);
        if (contacts.some((c) => c.user_id === target.user_id)) user = db.users?.[target.user_id];
      }
      if (!user) fail(404, "USER_NOT_FOUND", "가입한 계정이 없어요. 링크를 보내 주세요");
      if (trip.members.some((m) => m.user_id === user!.id && m.id !== member.id))
        fail(409, "MEMBER_TAKEN", "이 계정은 이미 다른 이름으로 연결돼 있어요.");
      const next = withDefaultPayout(
        { ...trip, members: trip.members.map((m) => (m.id === member.id ? { ...m, user_id: user!.id } : m)) },
        member.id,
        user.id,
      );
      save(db, next);
      const inviter = trip.members.find((m) => m.id === trip.leader_member_id)?.name ?? "총무";
      notify(next, [user.id], "invited", `${inviter}님이 '${trip.name}' 정산에 초대했어요`, uid);
      return view(next, role, uid);
    },

    async friends() {
      return friendList(await requireUser());
    },

    async addFriend(email) {
      const uid = await requireUser();
      const db = store.load();
      const target = Object.values(db.users ?? {}).find((u) => u.email === email.trim().toLowerCase());
      if (!target) fail(404, "USER_NOT_FOUND", "가입한 계정이 없어요. 가입한 이메일인지 확인해 주세요");
      if (target.id === uid) fail(409, "SELF_FRIEND", "내 이메일이에요. 친구의 이메일을 적어 주세요.");
      if (friendIds(uid).includes(target.id)) return friendList(uid);
      store.save({ ...db, friends: [...(db.friends ?? []), [uid, target.id], [target.id, uid]] });
      const now = new Date().toISOString().slice(0, 19);
      const after = store.load();
      store.save({
        ...after,
        notifications: [
          {
            id: crypto.randomUUID(),
            user_id: target.id,
            kind: "friend_added",
            trip_id: null,
            trip_name: null,
            message: `${db.users?.[uid]?.display_name ?? ""}님이 친구로 등록했어요`,
            created_at: now,
            read_at: null,
          },
          ...(after.notifications ?? []),
        ],
      });
      return friendList(uid);
    },

    async removeFriend(userId) {
      const uid = await requireUser();
      const db = store.load();
      store.save({
        ...db,
        friends: (db.friends ?? []).filter(([a, b]) => !((a === uid && b === userId) || (a === userId && b === uid))),
      });
      return friendList(uid);
    },

    async contacts() {
      return contactsOf(await requireUser());
    },

    async notifications() {
      const uid = await requireUser();
      return (store.load().notifications ?? [])
        .filter((n) => n.user_id === uid)
        .slice(0, 50)
        .map((n) => ({
          id: n.id,
          kind: n.kind,
          trip_id: n.trip_id,
          trip_name: n.trip_name,
          message: n.message,
          created_at: n.created_at,
          read: Boolean(n.read_at),
        }));
    },

    async readNotifications() {
      const uid = await requireUser();
      const db = store.load();
      const now = new Date().toISOString().slice(0, 19);
      store.save({
        ...db,
        notifications: (db.notifications ?? []).map((n) => (n.user_id === uid && !n.read_at ? { ...n, read_at: now } : n)),
      });
    },

    async remind(tripId, token, transferId) {
      const { trip, uid } = await admin(tripId, token);
      if (trip.status !== "finalized") fail(409, "NOT_FINALIZED", "정산을 확정한 뒤에 할 수 있어요.");
      const t = trip.transfers.find((x) => x.id === transferId);
      if (!t) fail(404, "TRANSFER_NOT_FOUND", "송금을 찾을 수 없어요.");
      const sender = trip.members.find((m) => m.id === t.from_member_id);
      if (!sender?.user_id) fail(409, "NOT_LINKED", "계정이 연결되지 않은 친구예요. 링크를 보내 주세요");
      const key = `${trip.id}:${t.id}`;
      const last = reminded.get(key) ?? 0;
      if (Date.now() - last < 10 * 60 * 1000) fail(429, "RATE_LIMITED", "재촉은 10분에 한 번만 할 수 있어요.");
      reminded.set(key, Date.now());
      notify(trip, [sender.user_id], "reminder", `'${trip.name}' 정산에서 ${t.amount.toLocaleString("ko-KR")}원을 아직 보내지 않았어요`, uid);
    },

    async markSent(tripId, token, transferId, sent) {
      const { db, trip, role, uid } = await open(tripId, token);
      if (trip.status !== "finalized") fail(409, "NOT_FINALIZED", "정산을 확정한 뒤에 표시할 수 있어요.");
      if (!trip.transfers.some((t) => t.id === transferId)) fail(404, "TRANSFER_NOT_FOUND", "송금을 찾을 수 없어요.");
      const now = new Date().toISOString().slice(0, 19);
      const next: StoredTrip = {
        ...trip,
        transfers: trip.transfers.map((t) => (t.id === transferId ? { ...t, sent_at: sent ? now : null } : t)),
      };
      save(db, next);
      const moved = trip.transfers.find((t) => t.id === transferId)!;
      if (sent) {
        const sender = trip.members.find((m) => m.id === moved.from_member_id)?.name ?? "";
        const receiver = trip.members.find((m) => m.id === moved.to_member_id)?.user_id;
        notify(next, [receiver, trip.owner_user_id], "sent", `${sender}님이 ${moved.amount.toLocaleString("ko-KR")}원을 보냈다고 표시했어요`, uid);
      }
      return view(next, role, uid);
    },
  };
}
