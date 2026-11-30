"use client";

import { useRef, useState } from "react";
import { ApiError, getApi, type Category, type Expense } from "@/lib/api";
import { CATEGORY_LABEL, dayLabel, timeLabel, won } from "@/lib/format";
import type { TripCtx } from "./TripScreen";
import { Button, Chip, Empty, ErrorBox, Field, inputClass } from "./ui";

const UPLOAD_CONCURRENCY = 3;

interface UploadItem {
  key: number;
  name: string;
  status: "waiting" | "uploading" | "done" | "failed";
  message?: string;
}

export default function ExpensesTab({ ctx }: { ctx: TripCtx }) {
  const { view } = ctx;
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const finalized = view.trip.status === "finalized";
  const duplicateIds = new Set(view.duplicates.flat());

  const groups = new Map<string, Expense[]>();
  for (const e of view.expenses) {
    const day = e.paid_at ? e.paid_at.slice(0, 10) : "";
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  const total = view.expenses.filter((e) => !e.excluded).reduce((s, e) => s + e.amount, 0);

  return (
    <div className="flex flex-col gap-5">
      {finalized ? (
        <p className="rounded-xl bg-neutral-50 p-4 text-sm text-neutral-600">
          정산을 확정해서 결제를 바꿀 수 없어요. 바꾸려면 정산 탭에서 확정을 취소해 주세요.
        </p>
      ) : (
        <>
          <Uploader ctx={ctx} />
          {adding ? (
            <ExpenseEditor ctx={ctx} onDone={() => setAdding(false)} />
          ) : (
            <Button variant="secondary" onClick={() => setAdding(true)}>
              직접 추가하기
            </Button>
          )}
        </>
      )}

      {view.duplicates.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          같은 금액이 10분 안에 두 번 있어요. 중복이면 하나를 제외해 주세요.
        </p>
      )}

      <section>
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-bold">결제 {view.expenses.length}건</h2>
          <p className="text-sm text-neutral-500">합계 {won(total)}</p>
        </div>
        {view.expenses.length === 0 ? (
          <div className="mt-2">
            <Empty title="아직 결제가 없어요">영수증을 올리거나 직접 추가해 주세요.</Empty>
          </div>
        ) : (
          [...groups.entries()].map(([day, items]) => (
            <div key={day || "none"} className="mt-4">
              <h3 className="mb-2 text-sm font-semibold text-neutral-500">{day ? dayLabel(day) : "날짜 모름"}</h3>
              <ul className="flex flex-col gap-2">
                {items.map((e) => (
                  <li key={e.id}>
                    <ExpenseRow
                      ctx={ctx}
                      expense={e}
                      duplicate={duplicateIds.has(e.id)}
                      open={openId === e.id}
                      onToggle={() => setOpenId(openId === e.id ? null : e.id)}
                      editable={!finalized}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function Uploader({ ctx }: { ctx: TripCtx }) {
  const { view, tripId, token, reload } = ctx;
  const [items, setItems] = useState<UploadItem[]>([]);
  const [running, setRunning] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  async function upload(files: File[]) {
    const queue = files.map((f) => ({ key: ++seq.current, file: f }));
    setItems(queue.map(({ key, file }) => ({ key, name: file.name || "사진", status: "waiting" })));
    setRunning(true);
    const set = (key: number, patch: Partial<UploadItem>) =>
      setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
    const api = await getApi();
    let next = 0;
    async function worker() {
      while (next < queue.length) {
        const { key, file } = queue[next++];
        set(key, { status: "uploading" });
        try {
          await api.uploadReceipt(tripId, token, file);
          set(key, { status: "done" });
        } catch (e) {
          set(key, {
            status: "failed",
            message: e instanceof ApiError ? e.message : "올리지 못했어요.",
          });
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, worker));
    // 동시에 받은 응답의 순서가 섞일 수 있어 마지막에 한 번 새로 받는다.
    await reload();
    setRunning(false);
  }

  const done = items.filter((i) => i.status === "done").length;
  return (
    <section className="rounded-xl border border-neutral-200 p-4">
      <h2 className="text-lg font-bold">영수증 올리기</h2>
      <p className="mt-1 text-sm text-neutral-600">여러 장을 한 번에 골라도 돼요. AI가 읽어서 결제를 만들어요.</p>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) upload(files);
        }}
      />
      <Button
        className="mt-4 w-full"
        busy={running}
        disabled={view.trip.is_demo}
        onClick={() => input.current?.click()}
      >
        {running ? `읽는 중 (${done}/${items.length})` : "사진 고르기"}
      </Button>
      {view.trip.is_demo && <p className="mt-2 text-xs text-neutral-500">예시 여행에서는 사진을 올릴 수 없어요.</p>}
      {items.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5 text-sm">
          {items.map((it) => (
            <li key={it.key} className="flex items-start justify-between gap-3">
              <span className="min-w-0 truncate text-neutral-600">{it.name}</span>
              <span
                className={`shrink-0 text-right ${
                  it.status === "failed" ? "text-red-700" : it.status === "done" ? "text-accent" : "text-neutral-500"
                }`}
              >
                {it.status === "waiting" && "기다리는 중"}
                {it.status === "uploading" && "읽는 중"}
                {it.status === "done" && "완료"}
                {it.status === "failed" && it.message}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ExpenseRow({
  ctx,
  expense: e,
  duplicate,
  open,
  onToggle,
  editable,
}: {
  ctx: TripCtx;
  expense: Expense;
  duplicate: boolean;
  open: boolean;
  onToggle: () => void;
  editable: boolean;
}) {
  const name = new Map(ctx.view.members.map((m) => [m.id, m.name]));
  const everyone = e.participant_ids.length === ctx.view.members.length;
  return (
    <div className={`rounded-xl border ${open ? "border-accent" : "border-neutral-200"} ${e.excluded ? "bg-neutral-50" : ""}`}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-14 w-full items-start gap-3 p-4 text-left">
        <div className="min-w-0 flex-1">
          <p className={`truncate font-semibold ${e.excluded ? "text-neutral-400 line-through" : ""}`}>{e.merchant_name}</p>
          <p className="mt-0.5 text-xs text-neutral-500">
            {[timeLabel(e.paid_at, e.time_known), CATEGORY_LABEL[e.category], `${name.get(e.payer_member_id)} 결제`, everyone ? "전원" : `${e.participant_ids.length}명`]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {e.source === "ai" && <Badge>AI 인식</Badge>}
            {e.excluded && <Badge>제외</Badge>}
            {duplicate && <Badge tone="warn">중복 의심</Badge>}
          </div>
          {e.warnings.map((w, i) => (
            <p key={i} className="mt-1 text-xs text-amber-800">
              {w}
            </p>
          ))}
        </div>
        <p className={`shrink-0 font-bold tabular-nums ${e.excluded ? "text-neutral-400" : ""}`}>{won(e.amount)}</p>
      </button>
      {open && editable && (
        <div className="border-t border-neutral-200 p-4">
          <ExpenseEditor ctx={ctx} expense={e} onDone={onToggle} />
        </div>
      )}
    </div>
  );
}

function Badge({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "warn" }) {
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
        tone === "warn" ? "bg-amber-100 text-amber-900" : "bg-neutral-100 text-neutral-600"
      }`}
    >
      {children}
    </span>
  );
}

/** 결제를 직접 추가하거나(expense 없음) 고치는 양식. */
function ExpenseEditor({ ctx, expense, onDone }: { ctx: TripCtx; expense?: Expense; onDone: () => void }) {
  const { view, tripId, token, run } = ctx;
  const [merchant, setMerchant] = useState(expense?.merchant_name ?? "");
  const [amount, setAmount] = useState(expense ? String(expense.amount) : "");
  const [date, setDate] = useState(expense?.paid_at?.slice(0, 10) ?? view.trip.start_date);
  const [time, setTime] = useState(expense?.time_known ? (expense.paid_at?.slice(11, 16) ?? "") : "");
  const [category, setCategory] = useState<Category>(expense?.category ?? "food");
  const [payer, setPayer] = useState(expense?.payer_member_id ?? view.trip.leader_member_id);
  const [who, setWho] = useState<string[]>(expense?.participant_ids ?? view.members.map((m) => m.id));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string) {
    setWho(who.includes(id) ? who.filter((x) => x !== id) : view.members.map((m) => m.id).filter((x) => x === id || who.includes(x)));
  }

  async function save() {
    const value = Number(amount.replace(/[,\s원]/g, ""));
    if (!merchant.trim()) return setError("어디서 썼는지 적어 주세요.");
    if (!Number.isInteger(value) || value < 0) return setError("금액은 0 이상의 숫자로 적어 주세요.");
    if (who.length === 0) return setError("함께한 사람을 한 명 이상 골라 주세요.");
    setError(null);
    setBusy("save");
    const body = {
      merchant_name: merchant.trim(),
      amount: value,
      paid_at: date ? `${date}T${time || "00:00"}:00` : null,
      time_known: Boolean(date && time),
      category,
      payer_member_id: payer,
      participant_ids: who,
    };
    const ok = await run((api) => (expense ? api.updateExpense(tripId, token, expense.id, body) : api.addExpense(tripId, token, body)));
    setBusy(null);
    if (ok) onDone();
  }

  async function act(key: string, fn: Parameters<TripCtx["run"]>[0], close = false) {
    setBusy(key);
    const ok = await run(fn);
    setBusy(null);
    if (ok && close) onDone();
  }

  return (
    <div className={`flex flex-col gap-4 ${expense ? "" : "rounded-xl border border-accent p-4"}`}>
      {!expense && <h2 className="text-lg font-bold">직접 추가</h2>}
      <Field label="어디서">
        <input className={inputClass} value={merchant} maxLength={80} onChange={(e) => setMerchant(e.target.value)} placeholder="편의점" />
      </Field>
      <Field label="금액 (원)">
        <input className={inputClass} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="12000" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="날짜">
          <input type="date" className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="시각 (선택)">
          <input type="time" className={inputClass} value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
      </div>
      <Field label="종류">
        <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-neutral-700">결제한 사람</legend>
        <div className="flex flex-wrap gap-2">
          {view.members.map((m) => (
            <Chip key={m.id} selected={payer === m.id} onClick={() => setPayer(m.id)}>
              {m.name}
            </Chip>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold text-neutral-700">함께한 사람</legend>
        <div className="flex flex-wrap gap-2">
          {view.members.map((m) => (
            <Chip key={m.id} selected={who.includes(m.id)} onClick={() => toggle(m.id)}>
              {m.name}
            </Chip>
          ))}
        </div>
      </fieldset>
      {error && <ErrorBox message={error} />}
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={onDone}>
          닫기
        </Button>
        <Button className="flex-1" busy={busy === "save"} onClick={save}>
          {expense ? "저장" : "추가"}
        </Button>
      </div>
      {expense && (
        <div className="flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            busy={busy === "exclude"}
            onClick={() => act("exclude", (api) => api.updateExpense(tripId, token, expense.id, { excluded: !expense.excluded }))}
          >
            {expense.excluded ? "정산에 다시 넣기" : "정산에서 제외"}
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            busy={busy === "delete"}
            onClick={() => {
              if (window.confirm("이 결제를 지울까요?")) act("delete", (api) => api.deleteExpense(tripId, token, expense.id), true);
            }}
          >
            삭제
          </Button>
        </div>
      )}
    </div>
  );
}
