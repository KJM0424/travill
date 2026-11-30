"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { ApiError, getApi } from "@/lib/api";
import { BANKS } from "@/lib/banks";
import { tripPath } from "@/lib/link";
import { saveTrip } from "@/lib/local";
import { useMe, useSession } from "@/lib/account";
import { payoutErrors, toPayout } from "@/lib/payout";
import { BottomBar, Button, Chip, ErrorBox, Field, inputClass } from "@/components/ui";

const STEP_TITLES = ["어떤 여행인가요?", "누구와 함께했나요?", "누가 돈을 받나요?"] as const;

function isoDate(d: Date): string {
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return isoDate(d);
}

const noSubscribe = () => () => {};
// 오늘 날짜는 브라우저에서만 읽는다(빌드 때 미리 그리는 화면에는 넣지 않는다).
const todaySnapshot = () => daysAgo(0);

type Errors = Partial<Record<"name" | "start" | "end" | "member" | "leader" | "account" | "toss" | "bank" | "holder", string>>;

export default function NewTrip() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  // 여행을 다녀와서 정산하는 경우가 많아 이틀 전부터 오늘까지를 기본으로 둔다.
  const today = useSyncExternalStore(noSubscribe, todaySnapshot, () => "");
  const [startInput, setStart] = useState<string | null>(null);
  const [endInput, setEnd] = useState<string | null>(null);
  const start = startInput ?? (today ? daysAgo(2) : "");
  const end = endInput ?? today;
  const [members, setMembers] = useState<string[]>([]);
  // 로그인했으면 내 이름을 일행 맨 앞에 미리 넣고 '나'로 표시한다(빼면 표시도 없어진다).
  const session = useSession();
  const [meName, setMeName] = useState<string | null>(null);
  const [mePrefilled, setMePrefilled] = useState(false);
  const [draft, setDraft] = useState("");
  const [leader, setLeader] = useState("");
  const [bank, setBank] = useState("");
  const [account, setAccount] = useState("");
  const [tossId, setTossId] = useState("");
  const [holder, setHolder] = useState("");
  // 총무가 나면 내 정보의 받을 계좌를 미리 채운다. 총무를 다른 사람으로 바꾸면 비운다.
  const { me } = useMe();
  const [prefilled, setPrefilled] = useState(false);

  function payoutInput() {
    return { bank, account_number: account, account_holder: holder, toss_id: tossId };
  }

  function fillLeaderPayout(next: string) {
    const mine = me?.user.payout;
    const empty = !bank.trim() && !account.trim() && !holder.trim() && !tossId.trim();
    if (next === meName && mine && empty) {
      setBank(mine.bank ?? "");
      setAccount(mine.account_number ?? "");
      setHolder(mine.account_holder ?? "");
      setTossId(mine.toss_id ?? "");
      setPrefilled(true);
    } else if (next !== meName && prefilled) {
      setBank("");
      setAccount("");
      setHolder("");
      setTossId("");
      setPrefilled(false);
    }
  }

  function chooseLeader(next: string) {
    setLeader(next);
    fillLeaderPayout(next);
  }
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  function addMember() {
    const n = draft.trim();
    if (!n) return;
    if (members.includes(n)) return setErrors({ member: "같은 이름이 이미 있어요. 성이나 별명을 붙여 주세요." });
    if (members.length >= 12) return setErrors({ member: "함께한 사람은 12명까지예요." });
    setErrors({});
    setMembers([...members, n]);
    if (!leader) setLeader(n);
    setDraft("");
  }

  function removeMember(n: string) {
    setMembers(members.filter((m) => m !== n));
    if (leader === n) setLeader("");
    if (meName === n) setMeName(null);
    if (picked[n]) {
      const next = { ...picked };
      delete next[n];
      setPicked(next);
    }
  }

  // 친구와 함께 갔던 사람(로그인했을 때). 고르면 그 이름으로 일행에 들어가고 만들 때 그 계정에 묶인다.
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const sessionId = session?.user.id ?? "";
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    (async () => {
      const api = await getApi();
      const [friends, contacts] = await Promise.all([api.friends().catch(() => []), api.contacts().catch(() => [])]);
      const seen = new Set<string>();
      const list: Candidate[] = [];
      for (const c of [...friends, ...contacts]) {
        if (seen.has(c.user_id)) continue;
        seen.add(c.user_id);
        list.push({ user_id: c.user_id, display_name: c.display_name, email_hint: c.email_hint });
      }
      if (live) setCandidates(list);
    })();
    return () => {
      live = false;
    };
  }, [sessionId]);

  function togglePick(c: Candidate) {
    const current = Object.entries(picked).find(([, id]) => id === c.user_id)?.[0];
    if (current) return removeMember(current);
    if (members.length >= 12) return setErrors({ member: "함께한 사람은 12명까지예요." });
    let n = c.display_name.trim();
    // 이름이 겹치면 이메일 앞부분을 붙여 구분한다.
    if (members.includes(n)) n = `${n}(${c.email_hint.split("@")[0].replace(/\*+$/, "")})`;
    if (members.includes(n)) return setErrors({ member: "같은 이름이 이미 있어요. 성이나 별명을 붙여 주세요." });
    setErrors({});
    setMembers([...members, n]);
    setPicked({ ...picked, [n]: c.user_id });
    if (!leader) setLeader(n);
  }

  function prefillMe() {
    if (mePrefilled || !session) return;
    setMePrefilled(true);
    const mine = session.user.display_name.trim();
    if (!mine) return;
    setMeName(mine);
    if (!members.includes(mine)) setMembers([mine, ...members]);
    if (!leader) setLeader(mine);
  }

  function check(s: number): Errors {
    if (s === 0) {
      const e: Errors = {};
      if (!name.trim()) e.name = "여행 이름을 적어 주세요.";
      if (!start) e.start = "가는 날을 골라 주세요.";
      if (!end) e.end = "오는 날을 골라 주세요.";
      else if (start && end < start) e.end = "오는 날이 가는 날보다 빨라요.";
      return e;
    }
    if (s === 1) {
      if (draft.trim() && !members.includes(draft.trim())) return { member: "적은 이름을 추가하려면 엔터를 눌러 주세요." };
      return members.length < 2 ? { member: "함께한 사람을 2명 이상 넣어 주세요." } : {};
    }
    // 총무 계좌는 선택이지만, 계좌번호를 적었다면 은행과 예금주도 필요하다.
    const e: Errors = { ...payoutErrors(payoutInput(), { required: false }) };
    if (!leader) e.leader = "총무를 골라 주세요.";
    return e;
  }

  async function next(e: FormEvent) {
    e.preventDefault();
    const found = check(step);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (step === 0) prefillMe();
    if (step === 1 && leader) fillLeaderPayout(leader);
    if (step < 2) return setStep(step + 1);

    setBusy(true);
    setServerError(null);
    try {
      const api = await getApi();
      const res = await api.createTrip({
        name: name.trim(),
        start_date: start,
        end_date: end,
        members,
        leader,
        ...(meName && members.includes(meName) ? { me: meName } : {}),
        ...(session && Object.keys(picked).some((n) => members.includes(n))
          ? { member_users: Object.fromEntries(Object.entries(picked).filter(([n]) => members.includes(n))) }
          : {}),
        payout: toPayout(payoutInput()),
      });
      saveTrip({ ...res, name: name.trim() });
      // 뒤로 가기로 빈 만들기 화면이 나와 같은 여행을 또 만들지 않게 기록을 바꾼다.
      router.replace(tripPath(res.trip_id, res.admin_token));
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : "여행을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.");
      setBusy(false);
    }
  }

  function back() {
    setErrors({});
    if (step === 0) router.push("/");
    else setStep(step - 1);
  }

  return (
    <main className="px-5 pt-3">
      <div className="flex items-center justify-between">
        <button type="button" onClick={back} className="-ml-2 min-h-11 px-2 text-[15px] text-ink-2">
          {step === 0 ? "처음으로" : "이전"}
        </button>
        <span className="text-[14px] tabular-nums text-ink-3">{step + 1} / 3</span>
      </div>
      <div className="mt-1 flex gap-1" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span key={i} className={`h-[3px] flex-1 rounded-full ${i <= step ? "bg-accent" : "bg-line"}`} />
        ))}
      </div>

      <h1 className="mt-8 text-[22px] font-bold">{STEP_TITLES[step]}</h1>

      <form id="new-trip" onSubmit={next} noValidate className="mt-6 flex flex-col gap-5">
        {step === 0 && (
          <>
            <Field label="여행 이름" error={errors.name}>
              <input
                className={inputClass}
                value={name}
                autoFocus
                maxLength={60}
                aria-invalid={Boolean(errors.name)}
                placeholder="제주 2박 3일"
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="가는 날" error={errors.start}>
                <input type="date" className={inputClass} value={start} aria-invalid={Boolean(errors.start)} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field label="오는 날" error={errors.end}>
                <input
                  type="date"
                  className={inputClass}
                  value={end}
                  min={start || undefined}
                  aria-invalid={Boolean(errors.end)}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </Field>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            {session && (
              <section aria-labelledby="pick-friends">
                <h2 id="pick-friends" className="mb-1.5 text-[14px] font-semibold text-ink-2">
                  친구에서 고르기
                </h2>
                {candidates === null ? null : candidates.length === 0 ? (
                  <p className="text-[14px] text-ink-3">
                    친구를 등록하면 여기서 바로 고를 수 있어요.{" "}
                    <Link href="/me" className="inline-flex min-h-11 items-center font-semibold text-accent">
                      친구 등록하기
                    </Link>
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {candidates.map((c) => (
                      <Chip key={c.user_id} selected={Object.values(picked).includes(c.user_id)} onClick={() => togglePick(c)}>
                        {c.display_name}
                      </Chip>
                    ))}
                  </div>
                )}
              </section>
            )}
            <Field
              label="이름"
              hint={
                session
                  ? "이름을 적고 엔터를 누르면 추가돼요. 2~12명이에요."
                  : "본인 이름도 함께 넣어 주세요. 이름을 적고 엔터를 누르면 추가돼요. 2~12명이에요."
              }
              error={errors.member}
            >
              <div className="flex gap-2">
                <input
                  className={inputClass}
                  value={draft}
                  autoFocus
                  maxLength={20}
                  enterKeyHint="done"
                  aria-invalid={Boolean(errors.member)}
                  placeholder={!session && members.length === 0 ? "내 이름부터 적어 주세요" : "예: 지원"}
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
              <ul className="border-t border-line">
                {members.map((m) => (
                  <li key={m} className="flex min-h-13 items-center justify-between border-b border-line">
                    <span className="font-medium">
                      {m}
                      {m === meName && <MeTag />}
                      {picked[m] && <FriendTag />}
                    </span>
                    <button type="button" onClick={() => removeMember(m)} aria-label={`${m} 빼기`} className="-mr-2 min-h-11 px-2 text-[15px] text-ink-3">
                      빼기
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <fieldset>
              <legend className="mb-1.5 text-[14px] font-semibold text-ink-2">총무</legend>
              <div className="flex flex-wrap gap-2">
                {members.map((m) => (
                  <Chip key={m} selected={leader === m} onClick={() => chooseLeader(m)}>
                    {m}
                    {m === meName && <MeTag />}
                  </Chip>
                ))}
              </div>
              {errors.leader && <p role="alert" className="mt-1.5 text-[14px] text-bad">{errors.leader}</p>}
            </fieldset>
            <div className="border-t border-line pt-5">
              <p className="font-semibold">총무 계좌 <span className="font-normal text-ink-3">(선택)</span></p>
              <p className="mt-0.5 text-[15px] text-ink-2">친구들이 보낼 돈과 함께 이 계좌를 보게 돼요.</p>
            </div>
            {prefilled && <p className="text-[14px] text-ink-2">내 정보의 받을 계좌를 채웠어요. 고쳐도 돼요.</p>}
            <Field label="은행" error={errors.bank}>
              <input
                className={inputClass}
                list="banks"
                value={bank}
                aria-invalid={Boolean(errors.bank)}
                onChange={(e) => setBank(e.target.value)}
                placeholder="예: 카카오뱅크"
              />
              <datalist id="banks">
                {BANKS.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </Field>
            <Field label="계좌번호" error={errors.account}>
              <input
                className={inputClass}
                inputMode="numeric"
                value={account}
                aria-invalid={Boolean(errors.account)}
                onChange={(e) => setAccount(e.target.value)}
                placeholder="숫자와 -"
              />
            </Field>
            <Field label="예금주" error={errors.holder}>
              <input className={inputClass} value={holder} aria-invalid={Boolean(errors.holder)} onChange={(e) => setHolder(e.target.value)} />
            </Field>
            <Field
              label="토스 아이디 (선택)"
              hint="토스 앱의 내 토스아이디예요. 넣어 두면 친구가 메시지에서 눌러 바로 토스로 보낼 수 있어요."
              error={errors.toss}
            >
              <input
                className={inputClass}
                value={tossId}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={Boolean(errors.toss)}
                onChange={(e) => setTossId(e.target.value)}
                placeholder="@아이디 또는 toss.me/아이디"
              />
            </Field>
          </>
        )}
      </form>

      <BottomBar>
        {serverError && (
          <div className="mb-3">
            <ErrorBox message={serverError} />
          </div>
        )}
        <Button type="submit" form="new-trip" busy={busy} className="w-full">
          {step < 2 ? "다음" : "여행 만들기"}
        </Button>
      </BottomBar>
    </main>
  );
}

function MeTag() {
  // 화면 낭독기가 "지원, 나"로 읽게 쉼표를 숨겨 둔다.
  return (
    <>
      <span className="sr-only">, </span>
      <MeBadge />
    </>
  );
}

function MeBadge() {
  return <span className="ml-1.5 rounded bg-accent-soft px-1.5 py-px text-[12px] font-semibold text-accent">나</span>;
}

interface Candidate {
  user_id: string;
  display_name: string;
  email_hint: string;
}

function FriendTag() {
  return (
    <>
      <span className="sr-only">, </span>
      <FriendBadge />
    </>
  );
}

function FriendBadge() {
  return <span className="ml-1.5 rounded bg-ok-soft px-1.5 py-px text-[12px] font-semibold text-ok">친구</span>;
}
