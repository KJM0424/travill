"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, getApi, type Category, type Expense } from "@/lib/api";
import { CATEGORY_LABEL, dayLabel, timeLabel, won } from "@/lib/format";
import type { TripCtx } from "./TripScreen";
import { useIsTouch } from "@/lib/device";
import { OUTSIDE_TRIP_WARNING, splitWarnings } from "@/lib/warnings";
import { BottomBar, Button, Chip, ConfirmSheet, Empty, Field, inputClass, Notice, Sheet, Spinner, Tag } from "./ui";

const UPLOAD_CONCURRENCY = 3;
// 서버와 같은 상한(1억 원).
const MAX_AMOUNT = 100_000_000;

interface UploadItem {
  key: number;
  name: string;
  status: "waiting" | "reading" | "done" | "failed";
  message?: string;
}

type Editing = { mode: "add" } | { mode: "edit"; id: string } | null;

export default function ExpensesTab({ ctx }: { ctx: TripCtx }) {
  const { view, tripId, token, reload, apply } = ctx;
  const [editing, setEditing] = useState<Editing>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  // 카메라로 찍기는 터치 기기에서만 보인다(데스크톱에서는 파일 선택과 같아서).
  const touch = useIsTouch();
  const seq = useRef(0);
  const finalized = view.trip.status === "finalized";
  const { pause } = ctx;
  useEffect(() => {
    if (!editing && !uploading) return;
    return pause();
  }, [editing, uploading, pause]);
  const duplicateIds = new Set(view.duplicates.flat());

  const groups = new Map<string, Expense[]>();
  for (const e of view.expenses) {
    const day = e.paid_at ? e.paid_at.slice(0, 10) : "";
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  const total = view.expenses.filter((e) => !e.excluded).reduce((s, e) => s + e.amount, 0);
  const editingExpense = editing?.mode === "edit" ? view.expenses.find((e) => e.id === editing.id) : undefined;

  async function upload(files: File[]) {
    const queue = files.map((file) => ({ key: ++seq.current, file }));
    setUploads(queue.map(({ key, file }) => ({ key, name: file.name || "사진", status: "waiting" })));
    setUploading(true);
    const set = (key: number, patch: Partial<UploadItem>) =>
      setUploads((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
    const api = await getApi();
    let next = 0;
    async function worker() {
      while (next < queue.length) {
        const { key, file } = queue[next++];
        set(key, { status: "reading" });
        try {
          // 한 장을 다 읽으면 바로 목록에 보이게 한다.
          apply(await api.uploadReceipt(tripId, token, file));
          set(key, { status: "done" });
        } catch (e) {
          set(key, { status: "failed", message: e instanceof ApiError ? e.message : "사진을 읽지 못했어요." });
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, worker));
    await reload();
    setUploading(false);
  }

  const left = uploads.filter((u) => u.status === "waiting" || u.status === "reading").length;
  const failed = uploads.filter((u) => u.status === "failed").length;
  const read = uploads.filter((u) => u.status === "done").length;

  return (
    <div className="pt-4">
      <input
        ref={fileInput}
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
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // 값을 비워 같은 버튼으로 이어서 또 찍을 수 있게 한다.
          e.target.value = "";
          if (files.length) upload(files);
        }}
      />

      {uploads.length > 0 && (
        <section aria-live="polite" className="mx-5 mb-4 rounded-xl bg-surface px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <p className="font-semibold">
              {uploading
                ? left > 0
                  ? `영수증을 읽고 있어요. ${left}장 남았어요`
                  : "거의 다 됐어요"
                : failed
                  ? `${uploads.length}장 중 ${read}장을 읽었어요`
                  : `${read}장을 모두 읽었어요`}
            </p>
            {!uploading && (
              <button type="button" onClick={() => setUploads([])} className="-mr-2 min-h-11 shrink-0 px-2 text-[15px] text-ink-2">
                닫기
              </button>
            )}
          </div>
          {uploading && <p className="text-[14px] text-ink-2">한 장에 10~20초쯤 걸려요. 다 읽은 결제는 아래 목록에 바로 나타나요.</p>}
          <ul className="mt-2">
            {uploads.map((u) => (
              <li key={u.key} className="flex flex-wrap items-start justify-between gap-x-3 border-t border-line py-2.5 text-[15px] first:border-t-0">
                <span className="min-w-0 flex-1 truncate text-ink-2">{u.name}</span>
                <span className="flex shrink-0 items-center gap-1.5 text-right">
                  {u.status === "waiting" && <span className="text-ink-2">기다리는 중</span>}
                  {u.status === "reading" && (
                    <span className="flex items-center gap-1.5 text-accent">
                      <Spinner />
                      읽는 중
                    </span>
                  )}
                  {u.status === "done" && <span className="text-ok">다 읽었어요</span>}
                  {u.status === "failed" && <span className="text-bad">읽지 못했어요</span>}
                </span>
                {u.status === "failed" && (
                  <div className="mt-1 w-full rounded-lg bg-bad-soft px-3 py-2 text-[14px] text-bad">
                    <p>{u.message}</p>
                    <button
                      type="button"
                      onClick={() => setEditing({ mode: "add" })}
                      className="-ml-1 min-h-11 px-1 font-semibold underline underline-offset-2"
                    >
                      직접 입력하기
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {finalized && (
        <Notice className="mx-5 mb-4">정산을 확정해서 결제를 바꿀 수 없어요. 바꾸려면 정산 탭에서 확정을 취소해 주세요.</Notice>
      )}

      {view.expenses.length === 0 ? (
        // 첫 사진을 읽는 동안에는 위의 진행 표시만 보이게 한다(빈 상태와 겹쳐 보이지 않게).
        uploading ? null : (
        <div className="px-5">
          <Empty
            title="아직 결제가 없어요"
            action={
              !finalized && !uploading ? (
                <div className="flex justify-center gap-2">
                  {touch && (
                    <Button variant="secondary" onClick={() => cameraInput.current?.click()}>
                      카메라로 찍기
                    </Button>
                  )}
                  <Button variant="secondary" onClick={() => fileInput.current?.click()}>
                    사진 고르기
                  </Button>
                </div>
              ) : undefined
            }
          >
            영수증 사진을 올리면 AI가 읽어서 여기에 채워요.
          </Empty>
        </div>
        )
      ) : (
        <>
          <div className="flex items-baseline justify-between px-5 pb-2">
            <h2 className="text-[17px] font-bold">결제 {view.expenses.length}건</h2>
            <p className="text-[15px] tabular-nums text-ink-2">합계 {won(total)}</p>
          </div>
          {view.duplicates.length > 0 && (
            <Notice tone="warn" className="mx-5 mb-3">
              같은 금액이 10분 안에 두 번 있어요. 같은 결제라면 하나를 정산에서 빼 주세요.
            </Notice>
          )}
          {[...groups.entries()].map(([day, items]) => (
            <section key={day || "none"} aria-label={day ? dayLabel(day) : "날짜 모름"}>
              <h3 className="flex justify-between bg-surface px-5 py-1.5 text-[14px] font-semibold text-ink-2">
                <span>{day ? dayLabel(day) : "날짜 모름"}</span>
                <span className="font-normal tabular-nums text-ink-2">
                  {won(items.filter((e) => !e.excluded).reduce((s, e) => s + e.amount, 0))}
                </span>
              </h3>
              <ul>
                {items.map((e) => (
                  <li key={e.id} className="border-b border-line last:border-b-0">
                    <ExpenseRow
                      ctx={ctx}
                      expense={e}
                      duplicate={duplicateIds.has(e.id)}
                      onOpen={finalized ? undefined : () => setEditing({ mode: "edit", id: e.id })}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      {!finalized && (
        <BottomBar>
          {uploading ? (
            <Button className="w-full" busy>
              {left > 0 ? `읽는 중, ${left}장 남음` : "정리하는 중"}
            </Button>
          ) : (
            // 좁은 화면(320px)에서는 넘치는 버튼이 다음 줄로 내려가 잘리지 않는다.
            <div className="flex flex-wrap gap-2">
              {touch && (
                <Button className="flex-auto whitespace-nowrap px-3 text-[15px]" onClick={() => cameraInput.current?.click()}>
                  카메라로 찍기
                </Button>
              )}
              <Button
                variant={touch ? "secondary" : "primary"}
                className={touch ? "flex-auto whitespace-nowrap px-3 text-[15px]" : "flex-[2_1_auto]"}
                onClick={() => fileInput.current?.click()}
              >
                {touch ? "사진 고르기" : "영수증 올리기"}
              </Button>
              <Button variant="secondary" className="flex-auto whitespace-nowrap px-3 text-[15px]" onClick={() => setEditing({ mode: "add" })}>
                직접 추가
              </Button>
            </div>
          )}
        </BottomBar>
      )}

      {editing && (editing.mode === "add" || editingExpense) && (
        <ExpenseSheet ctx={ctx} expense={editingExpense} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function ExpenseRow({
  ctx,
  expense: e,
  duplicate,
  onOpen,
}: {
  ctx: TripCtx;
  expense: Expense;
  duplicate: boolean;
  onOpen?: () => void;
}) {
  const { view } = ctx;
  const payer = view.members.find((m) => m.id === e.payer_member_id)?.name ?? "";
  const everyone = e.participant_ids.length === view.members.length;
  // 서버가 만든 경고만 행에 보이고, AI 메모는 개수만 작게 보인다(내용은 편집 시트에서).
  const { server, notes } = splitWarnings(e.warnings);
  const outside = server.includes(OUTSIDE_TRIP_WARNING);
  const otherWarnings = server.filter((w) => w !== OUTSIDE_TRIP_WARNING);
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <p className={`truncate font-medium ${e.excluded ? "text-ink-3 line-through" : ""}`}>{e.merchant_name}</p>
        <p className="mt-0.5 text-[14px] text-ink-3">
          {payer} 결제, {everyone ? "모두" : `${e.participant_ids.length}명`}
          {timeLabel(e.paid_at, e.time_known) && <span className="tabular-nums">, {timeLabel(e.paid_at, e.time_known)}</span>}
        </p>
        {(e.excluded || duplicate || outside || otherWarnings.length > 0 || notes.length > 0) && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {e.excluded && <Tag>정산에서 뺌</Tag>}
            {duplicate && <Tag tone="warn">중복 의심</Tag>}
            {outside && <Tag tone="warn">여행 기간 밖</Tag>}
            {otherWarnings.map((w, i) => (
              <span key={i} className="text-[13px] text-warn">
                {w}
              </span>
            ))}
            {notes.length > 0 && <span className="text-[13px] text-ink-3">AI 메모 {notes.length}</span>}
          </div>
        )}
      </div>
      <p className={`shrink-0 font-semibold tabular-nums ${e.excluded ? "text-ink-3" : ""}`}>{won(e.amount)}</p>
    </>
  );
  if (!onOpen) return <div className="flex min-h-16 items-start gap-3 px-5 py-3">{body}</div>;
  return (
    <button type="button" onClick={onOpen} className="flex min-h-16 w-full items-start gap-3 px-5 py-3 text-left active:bg-surface">
      {body}
    </button>
  );
}

/** 결제를 직접 추가하거나(expense 없음) 고치는 시트. */
function ExpenseSheet({ ctx, expense, onClose }: { ctx: TripCtx; expense?: Expense; onClose: () => void }) {
  const { view, tripId, token, runForSheet, toast } = ctx;
  const [merchant, setMerchant] = useState(expense?.merchant_name ?? "");
  const [amount, setAmount] = useState(expense ? String(expense.amount) : "");
  const [date, setDate] = useState(expense?.paid_at?.slice(0, 10) ?? view.trip.start_date);
  const [time, setTime] = useState(expense?.time_known ? (expense.paid_at?.slice(11, 16) ?? "") : "");
  const [category, setCategory] = useState<Category>(expense?.category ?? "food");
  const [payer, setPayer] = useState(expense?.payer_member_id ?? view.trip.leader_member_id);
  const [who, setWho] = useState<string[]>(expense?.participant_ids ?? view.members.map((m) => m.id));
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ merchant?: string; amount?: string; who?: string }>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 서버가 거절한 이유는 입력을 그대로 둔 동안만 저장 버튼 위에 남는다(고치면 사라진다).
  const fieldsKey = JSON.stringify([merchant, amount, date, time, category, payer, who]);
  const [serverError, setServerError] = useState<{ text: string; key: string } | null>(null);

  function toggle(id: string) {
    setWho(who.includes(id) ? who.filter((x) => x !== id) : view.members.map((m) => m.id).filter((x) => x === id || who.includes(x)));
  }

  async function act(key: string, fn: Parameters<TripCtx["run"]>[0], done: string) {
    if (busy) return false;
    setBusy(key);
    const failed = await runForSheet(fn);
    setBusy(null);
    if (failed) {
      setServerError({ text: failed, key: fieldsKey });
      return false;
    }
    toast(done);
    onClose();
    return true;
  }

  function save() {
    const value = Number(amount.replace(/[,\s원]/g, ""));
    const found: typeof errors = {};
    if (!merchant.trim()) found.merchant = "어디서 썼는지 적어 주세요.";
    if (!amount.trim() || !Number.isInteger(value)) found.amount = "금액을 숫자로 적어 주세요.";
    else if (value < 1) found.amount = "0원보다 큰 금액을 적어 주세요.";
    else if (value > MAX_AMOUNT) found.amount = "금액은 1억 원 이하로 적어 주세요.";
    if (who.length === 0) found.who = "함께한 사람을 한 명 이상 골라 주세요.";
    setErrors(found);
    if (Object.keys(found).length) return;
    const body = {
      merchant_name: merchant.trim(),
      amount: value,
      paid_at: date ? `${date}T${time || "00:00"}:00` : null,
      time_known: Boolean(date && time),
      category,
      payer_member_id: payer,
      participant_ids: who,
    };
    act(
      "save",
      (api) => (expense ? api.updateExpense(tripId, token, expense.id, body) : api.addExpense(tripId, token, body)),
      expense ? "저장했어요" : "결제를 추가했어요",
    );
  }

  return (
    <>
    <Sheet
      title={expense ? "결제 고치기" : "결제 직접 추가"}
      onClose={onClose}
      footer={
        <>
          {serverError && serverError.key === fieldsKey && (
            <p role="alert" className="mb-3 rounded-xl bg-bad-soft px-4 py-3 text-[15px] text-bad">
              {serverError.text}
            </p>
          )}
          <Button className="w-full" busy={busy === "save"} onClick={save}>
            {expense ? "저장" : "추가"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 pt-2">
        <Field label="어디서" error={errors.merchant}>
          <input
            className={inputClass}
            value={merchant}
            maxLength={80}
            aria-invalid={Boolean(errors.merchant)}
            onChange={(e) => setMerchant(e.target.value)}
            placeholder="편의점"
          />
        </Field>
        <Field label="금액" error={errors.amount}>
          <div className="relative">
            <input
              className={`${inputClass} pr-10 text-right tabular-nums`}
              inputMode="numeric"
              value={amount}
              aria-invalid={Boolean(errors.amount)}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
            <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-3">원</span>
          </div>
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-[14px] font-semibold text-ink-2">결제한 사람</legend>
          <div className="flex flex-wrap gap-2">
            {view.members.map((m) => (
              <Chip key={m.id} selected={payer === m.id} onClick={() => setPayer(m.id)}>
                {m.name}
              </Chip>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-[14px] font-semibold text-ink-2">
            함께한 사람 <span className="font-normal text-ink-3">{who.length}명</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {view.members.map((m) => (
              <Chip key={m.id} selected={who.includes(m.id)} onClick={() => toggle(m.id)}>
                {m.name}
              </Chip>
            ))}
          </div>
          {errors.who && <p role="alert" className="mt-1.5 text-[14px] text-bad">{errors.who}</p>}
        </fieldset>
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
        {expense && <WarningsInSheet warnings={expense.warnings} />}
        {expense && (
          <div className="flex gap-2 border-t border-line pt-4">
            <Button
              variant="secondary"
              className="flex-1"
              busy={busy === "exclude"}
              onClick={() =>
                act(
                  "exclude",
                  (api) => api.updateExpense(tripId, token, expense.id, { excluded: !expense.excluded }),
                  expense.excluded ? "정산에 다시 넣었어요" : "정산에서 뺐어요",
                )
              }
            >
              {expense.excluded ? "정산에 다시 넣기" : "정산에서 빼기"}
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              busy={busy === "delete"}
              onClick={() => setConfirmDelete(true)}
            >
              삭제
            </Button>
          </div>
        )}
      </div>
    </Sheet>
      {confirmDelete && expense && (
        <ConfirmSheet
          title="이 결제를 지울까요?"
          body={`${expense.merchant_name} ${won(expense.amount)}을 지워요. 되돌릴 수 없어요.`}
          confirmLabel="삭제"
          danger
          onConfirm={() => act("delete", (api) => api.deleteExpense(tripId, token, expense.id), "결제를 지웠어요")}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </>
  );
}

/** 편집 시트의 경고: 서버 경고는 경고색으로, AI 메모는 접힌 회색 목록으로. */
function WarningsInSheet({ warnings }: { warnings: string[] }) {
  const { server, notes } = splitWarnings(warnings);
  return (
    <>
      {server.length > 0 && (
        <Notice tone="warn">
          {server.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </Notice>
      )}
      {notes.length > 0 && (
        <details className="group rounded-xl bg-surface px-4">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-[15px] text-ink-2">
            AI가 남긴 메모 {notes.length}개
            <span className="text-[14px] text-accent group-open:hidden">펼치기</span>
            <span className="hidden text-[14px] text-accent group-open:inline">접기</span>
          </summary>
          <ul className="list-disc pb-3 pl-5 text-[14px] text-ink-2">
            {notes.map((w, i) => (
              <li key={i} className="mt-1">
                {w}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
