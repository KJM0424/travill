"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError, getApi } from "@/lib/api";
import { tripPath } from "@/lib/link";
import { saveTrip } from "@/lib/local";
import { BANKS } from "@/lib/banks";
import { Button, Chip, ErrorBox, Field, inputClass } from "@/components/ui";

export default function NewTrip() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [leader, setLeader] = useState("");
  const [bank, setBank] = useState("");
  const [account, setAccount] = useState("");
  const [holder, setHolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addMember() {
    const n = draft.trim();
    if (!n) return;
    if (members.includes(n)) {
      setError("같은 이름이 이미 있어요.");
      return;
    }
    if (members.length >= 12) {
      setError("함께한 사람은 12명까지예요.");
      return;
    }
    setError(null);
    setMembers([...members, n]);
    if (!leader) setLeader(n);
    setDraft("");
  }

  function removeMember(n: string) {
    setMembers(members.filter((m) => m !== n));
    if (leader === n) setLeader("");
  }

  function check(): string | null {
    if (!name.trim()) return "여행 이름을 적어 주세요.";
    if (!start || !end) return "가는 날과 오는 날을 골라 주세요.";
    if (end < start) return "오는 날이 가는 날보다 빨라요.";
    if (members.length < 2) return "함께한 사람을 2명 이상 넣어 주세요.";
    if (!leader) return "총무를 골라 주세요.";
    return null;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = check();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const api = await getApi();
      const hasPayout = bank.trim() || account.trim() || holder.trim();
      const res = await api.createTrip({
        name: name.trim(),
        start_date: start,
        end_date: end,
        members,
        leader,
        payout: hasPayout
          ? { bank: bank.trim() || null, account_number: account.trim() || null, account_holder: holder.trim() || null }
          : null,
      });
      saveTrip({ ...res, name: name.trim() });
      router.push(tripPath(res.trip_id, res.admin_token));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "여행을 만들지 못했어요.");
      setBusy(false);
    }
  }

  return (
    <main className="pt-6">
      <button type="button" onClick={() => router.push("/")} className="-ml-2 min-h-12 px-2 text-sm text-neutral-500">
        처음으로
      </button>
      <h1 className="mt-2 text-2xl font-bold">새 여행 만들기</h1>
      <form onSubmit={submit} className="mt-6 flex flex-col gap-5" noValidate>
        <Field label="여행 이름">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="제주 2박 3일" maxLength={60} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="가는 날">
            <input type="date" className={inputClass} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="오는 날">
            <input type="date" className={inputClass} value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>

        <div>
          <Field label="함께한 사람" hint="2~12명. 이름을 적고 추가를 눌러 주세요.">
            <div className="flex gap-2">
              <input
                className={inputClass}
                value={draft}
                maxLength={20}
                placeholder="이름"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    addMember();
                  }
                }}
              />
              <Button variant="secondary" className="shrink-0" onClick={addMember}>
                추가
              </Button>
            </div>
          </Field>
          {members.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {members.map((m) => (
                <li key={m}>
                  <button
                    type="button"
                    onClick={() => removeMember(m)}
                    aria-label={`${m} 빼기`}
                    className="inline-flex min-h-12 items-center gap-2 rounded-full border border-neutral-300 px-4 text-[15px]"
                  >
                    {m}
                    <span aria-hidden className="text-neutral-400">
                      ×
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {members.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold text-neutral-700">총무</legend>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => (
                <Chip key={m} selected={leader === m} onClick={() => setLeader(m)}>
                  {m}
                </Chip>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className="flex flex-col gap-3 rounded-xl border border-neutral-200 p-4">
          <legend className="px-1 text-sm font-semibold text-neutral-700">총무 계좌 (선택)</legend>
          <p className="text-xs text-neutral-500">친구들이 보낼 돈과 함께 이 계좌를 보게 돼요.</p>
          <Field label="은행">
            <input className={inputClass} list="banks" value={bank} onChange={(e) => setBank(e.target.value)} placeholder="카카오뱅크" />
            <datalist id="banks">
              {BANKS.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </Field>
          <Field label="계좌번호">
            <input className={inputClass} inputMode="numeric" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="숫자와 -" />
          </Field>
          <Field label="예금주">
            <input className={inputClass} value={holder} onChange={(e) => setHolder(e.target.value)} />
          </Field>
        </fieldset>

        {error && <ErrorBox message={error} />}
        <Button type="submit" busy={busy} className="w-full">
          만들기
        </Button>
      </form>
    </main>
  );
}
