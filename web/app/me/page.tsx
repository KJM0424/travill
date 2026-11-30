"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, getApi, type Friend, type Payout } from "@/lib/api";
import { useMe } from "@/lib/account";
import PayoutForm from "@/components/PayoutForm";
import { Button, ConfirmSheet, Field, inputClass, Loading, Skeleton, useToast } from "@/components/ui";

/** 내 정보: 계정의 기본 받을 계좌와 친구. */
export default function MePage() {
  const router = useRouter();
  const { session, me, reload } = useMe();
  const { show, node } = useToast();

  if (!session) {
    return (
      <main className="px-5 pt-16">
        <p className="text-[15px] text-ink-2">로그인하면 받을 계좌와 친구를 관리할 수 있어요.</p>
        <Link href="/login" className="mt-3 inline-flex min-h-12 items-center font-semibold text-accent">
          로그인
        </Link>
      </main>
    );
  }

  async function savePayout(payout: Payout) {
    try {
      const api = await getApi();
      await api.setMyPayout(payout);
      await reload();
      show("받을 계좌를 저장했어요");
      return null;
    } catch (e) {
      return e instanceof ApiError ? e.message : "저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
    }
  }

  return (
    <main className="px-5 pt-3 pb-16">
      <Link href="/" className="-ml-2 inline-flex min-h-11 items-center px-2 text-[15px] font-bold text-accent">
        Travill
      </Link>
      <h1 className="mt-4 text-[22px] font-bold">내 정보</h1>
      <p className="mt-0.5 text-[15px] text-ink-3">
        {session.user.display_name}, {session.user.email}
      </p>

      <section className="mt-8" aria-labelledby="payout-title">
        <h2 id="payout-title" className="text-[17px] font-bold">
          받을 계좌
        </h2>
        <p className="mt-0.5 text-[14px] text-ink-3">한 번 넣어 두면 여행마다 다시 넣지 않아요. 같은 여행의 일행에게만 보여요.</p>
        <div className="mt-4">
          {me ? (
            <PayoutForm key={me.user.id} initial={me.user.payout} onSave={savePayout} submitLabel="받을 계좌 저장" />
          ) : (
            <Loading label="불러오는 중이에요" />
          )}
        </div>
      </section>

      <Friends toast={show} />

      <section className="mt-12 border-t border-line pt-4">
        <button
          type="button"
          onClick={async () => {
            (await getApi()).logout();
            router.replace("/");
          }}
          className="-ml-1 min-h-11 px-1 text-[15px] font-semibold text-accent"
        >
          로그아웃
        </button>
      </section>
      {node}
    </main>
  );
}

/** 친구 목록과 이메일로 등록. 서버가 친구 기능을 아직 못 쓰면(503, 404) 구역을 숨긴다. */
function Friends({ toast }: { toast: (t: string) => void }) {
  const [friends, setFriends] = useState<Friend[] | null | "off">(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Friend | null>(null);

  useEffect(() => {
    let live = true;
    getApi()
      .then((api) => api.friends())
      .then(
        (list) => live && setFriends(list),
        (e) => {
          if (!live) return;
          setFriends(e instanceof ApiError && (e.status === 503 || e.status === 404) ? "off" : []);
        },
      );
    return () => {
      live = false;
    };
  }, []);

  if (friends === "off") return null;

  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("이메일 주소를 확인해 주세요.");
    setBusy("add");
    setError(null);
    try {
      const api = await getApi();
      const before = Array.isArray(friends) ? friends.length : 0;
      const next = await api.addFriend(email.trim());
      setFriends(next);
      setEmail("");
      // 이미 친구면 서버는 목록만 돌려준다(개수가 그대로).
      toast(next.length > before ? "친구로 등록했어요" : "이미 친구예요");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "등록하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(f: Friend) {
    if (busy) return;
    setBusy(f.user_id);
    try {
      const api = await getApi();
      setFriends(await api.removeFriend(f.user_id));
      toast("친구에서 뺐어요");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "빼지 못했어요. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-12" aria-labelledby="friends-title">
      <h2 id="friends-title" className="text-[17px] font-bold">
        친구
      </h2>
      <p className="mt-0.5 text-[14px] text-ink-3">등록한 친구는 여행을 만들 때 바로 고를 수 있어요. 상대에게도 내가 친구로 보여요.</p>
      <form onSubmit={add} noValidate className="mt-4">
        <Field label="이메일로 친구 등록" error={error}>
          <div className="flex gap-2">
            <input
              className={inputClass}
              type="email"
              inputMode="email"
              value={email}
              aria-invalid={Boolean(error)}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="friend@example.com"
            />
            <Button type="submit" variant="secondary" className="shrink-0" busy={busy === "add"}>
              등록
            </Button>
          </div>
        </Field>
      </form>
      {friends === null ? (
        <Skeleton className="mt-4 h-12 w-full" />
      ) : friends.length === 0 ? (
        <p className="mt-4 text-[15px] text-ink-2">아직 등록한 친구가 없어요.</p>
      ) : (
        <ul className="mt-4 border-t border-line">
          {friends.map((f) => (
            <li key={f.user_id} className="flex min-h-14 items-center justify-between gap-3 border-b border-line py-2">
              <div className="min-w-0">
                <p className="font-medium">{f.display_name}</p>
                <p className="truncate text-[13px] text-ink-3">
                  {f.email_hint}, {f.has_payout ? "계좌 등록함" : "계좌 없음"}
                </p>
              </div>
              <button
                type="button"
                disabled={busy === f.user_id}
                onClick={() => setRemoving(f)}
                aria-label={`${f.display_name}님을 친구에서 빼기`}
                className="-mr-2 min-h-11 min-w-11 shrink-0 px-2 text-[14px] text-ink-2 disabled:opacity-50"
              >
                빼기
              </button>
            </li>
          ))}
        </ul>
      )}
      {removing && (
        <ConfirmSheet
          title="친구에서 뺄까요?"
          body={`${removing.display_name}님과 서로의 친구 목록에서 빠져요.`}
          confirmLabel="빼기"
          danger
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </section>
  );
}
