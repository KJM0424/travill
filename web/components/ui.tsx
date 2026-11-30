"use client";

import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { copyText } from "@/lib/format";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const VARIANT: Record<Variant, string> = {
  primary: "bg-accent text-white active:brightness-95 disabled:bg-neutral-300",
  secondary: "border border-neutral-300 bg-white text-foreground active:bg-neutral-50 disabled:text-neutral-400",
  ghost: "text-accent active:bg-accent-soft disabled:text-neutral-400",
  danger: "border border-red-200 bg-white text-red-700 active:bg-red-50 disabled:text-neutral-400",
};

/** 최소 48px 높이의 버튼. */
export function Button({
  variant = "primary",
  className = "",
  busy = false,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition ${VARIANT[variant]} ${className}`}
    >
      {busy && <Spinner small />}
      {children}
    </button>
  );
}

export function Spinner({ small = false }: { small?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${small ? "h-4 w-4" : "h-6 w-6"}`}
    />
  );
}

export function Loading({ label = "불러오는 중이에요" }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 py-16 text-neutral-500">
      <Spinner />
      <p className="text-sm">{label}</p>
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <p>{message}</p>
      {onRetry && (
        <Button variant="danger" className="mt-3 w-full" onClick={onRetry}>
          다시 시도하기
        </Button>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-neutral-300 px-4 py-10 text-center">
      <p className="font-semibold text-neutral-700">{title}</p>
      {children && <div className="mt-1 text-sm text-neutral-500">{children}</div>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-neutral-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "block min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20";

/** 고르면 강조색으로 채워지는 칩. */
export function Chip({
  selected,
  onClick,
  children,
  disabled,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={`min-h-12 rounded-full border px-4 text-[15px] font-medium transition disabled:opacity-50 ${
        selected ? "border-accent bg-accent text-white" : "border-neutral-300 bg-white text-neutral-700"
      }`}
    >
      {children}
    </button>
  );
}

/** 잠깐 떴다 사라지는 안내. */
export function useToast() {
  const [text, setText] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((t: string) => {
    setText(t);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setText(null), 2200);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const node = text ? (
    <div
      role="status"
      className="fixed inset-x-0 bottom-6 z-50 mx-auto w-fit max-w-[90vw] rounded-full bg-neutral-900 px-5 py-3 text-sm text-white shadow-lg"
    >
      {text}
    </div>
  ) : null;
  return { show, node };
}

/** 누르면 글자를 복사하고 결과를 알려 주는 버튼. */
export function CopyButton({
  text,
  label,
  toast,
  variant = "secondary",
  className = "",
}: {
  text: string;
  label: string;
  toast: (t: string) => void;
  variant?: Variant;
  className?: string;
}) {
  return (
    <Button
      variant={variant}
      className={className}
      onClick={async () => toast((await copyText(text)) ? "복사했어요" : "복사하지 못했어요. 길게 눌러 직접 복사해 주세요.")}
    >
      {label}
    </Button>
  );
}
