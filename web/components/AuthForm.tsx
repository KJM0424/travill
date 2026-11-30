"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError, getApi } from "@/lib/api";
import { takeReturn } from "@/lib/account";
import { BottomBar, Button, Field, inputClass } from "./ui";

type Mode = "login" | "signup";
type Errors = Partial<Record<"name" | "email" | "password", string>>;

/** 로그인과 가입 화면. 칸 두세 개와 아래 고정 버튼. */
export default function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const found: Errors = {};
    if (signup && !name.trim()) found.name = "이름을 적어 주세요.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.email = "이메일 주소를 확인해 주세요.";
    if (password.length < 8) found.password = "비밀번호는 8자 이상이에요.";
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const api = await getApi();
      if (signup) await api.signup({ email: email.trim(), password, display_name: name.trim() });
      else await api.login({ email: email.trim(), password });
      router.replace(takeReturn());
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "잠시 뒤 다시 시도해 주세요.";
      const code = err instanceof ApiError ? err.errorCode : "";
      setErrors(code === "EMAIL_TAKEN" ? { email: message } : { password: message });
      setBusy(false);
    }
  }

  return (
    <main className="px-5 pt-3">
      <Link href="/" className="-ml-2 inline-flex min-h-11 items-center px-2 text-[15px] font-bold text-accent">
        Travill
      </Link>
      <h1 className="mt-6 text-[22px] font-bold">{signup ? "가입하기" : "로그인"}</h1>
      <p className="mt-1 text-[15px] text-ink-2">
        {signup ? "가입하면 여행이 계정에 남고, 링크 없이 다시 열 수 있어요." : "로그인하면 내 여행과 알림을 볼 수 있어요."}
      </p>
      <form id="auth" onSubmit={submit} noValidate className="mt-6 flex flex-col gap-5">
        {signup && (
          <Field label="이름" hint="일행에게 보이는 이름이에요." error={errors.name}>
            <input className={inputClass} value={name} maxLength={20} autoComplete="nickname" aria-invalid={Boolean(errors.name)} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <Field label="이메일" error={errors.email}>
          <input
            className={inputClass}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            aria-invalid={Boolean(errors.email)}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="비밀번호" hint={signup ? "8자 이상" : undefined} error={errors.password}>
          <input
            className={inputClass}
            type="password"
            autoComplete={signup ? "new-password" : "current-password"}
            value={password}
            maxLength={72}
            aria-invalid={Boolean(errors.password)}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      </form>
      <p className="mt-6 text-[15px] text-ink-2">
        {signup ? "이미 가입했나요? " : "처음인가요? "}
        <Link href={signup ? "/login" : "/signup"} replace className="font-semibold text-accent">
          {signup ? "로그인" : "가입하기"}
        </Link>
      </p>
      <BottomBar>
        <Button type="submit" form="auth" className="w-full" busy={busy}>
          {signup ? "가입하기" : "로그인"}
        </Button>
      </BottomBar>
    </main>
  );
}
