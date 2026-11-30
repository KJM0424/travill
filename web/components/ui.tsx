"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { copyText } from "@/lib/format";

type Variant = "primary" | "secondary" | "plain" | "danger";

const VARIANT: Record<Variant, string> = {
  primary: "bg-accent text-white active:bg-accent-press disabled:bg-[#c9d3e3]",
  secondary: "bg-surface text-ink active:bg-line disabled:text-ink-3",
  plain: "text-accent active:bg-accent-soft disabled:text-ink-3",
  danger: "bg-bad-soft text-bad active:brightness-95 disabled:text-ink-3",
};

/** 48px 높이의 버튼. busy인 동안은 눌리지 않는다. */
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
      aria-busy={busy || undefined}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-[16px] font-semibold transition-colors ${VARIANT[variant]} ${className}`}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <span aria-hidden className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
  );
}

/** 화면 아래에 고정되는 행동 영역. 내용이 가려지지 않게 같은 높이의 빈 칸을 함께 둔다. */
export function BottomBar({ children }: { children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(144);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    // 바의 높이(안내 문구, 안전 영역 포함)만큼 아래 여백을 두어 마지막 내용이 가려지지 않게 한다.
    // 토스트가 바 위에 뜨도록 바의 높이(안전 영역 포함)를 --toast-offset으로 알린다.
    // 바가 없으면 토스트는 아래 가장자리(16px + 안전 영역)에 뜬다.
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      setHeight(el.offsetHeight + 24);
      root.style.setProperty("--toast-offset", `${el.offsetHeight + 12}px`);
      // 키보드로 목록 끝까지 가도 포커스가 바에 가리지 않게 스크롤 여백을 둔다.
      root.style.setProperty("--bottom-bar", `${el.offsetHeight + 16}px`);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--toast-offset");
      root.style.removeProperty("--bottom-bar");
    };
  }, []);
  return (
    <>
      <div aria-hidden style={{ height }} />
      <div ref={bar} className="fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[520px] border-t border-line bg-bg px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] sm:border-x">
        {children}
      </div>
    </>
  );
}

// 열린 시트의 쌓인 순서. 시트 위에 확인 시트가 뜨면 맨 위 시트만 Tab과 Esc를 받는다.
const sheetStack: symbol[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * 아래에서 올라오는 시트. 열려 있는 동안 포커스를 시트 안에 가두고(Tab, Shift+Tab 순환),
 * 열 때 첫 입력(없으면 제목)으로, 닫을 때 연 버튼으로 포커스를 돌려준다. Esc로 닫는다.
 */
export function Sheet({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const me = Symbol("sheet");
    sheetStack.push(me);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const root = panel.current;
    const firstField = root?.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled]), textarea:not([disabled])");
    (firstField ?? heading.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (sheetStack[sheetStack.length - 1] !== me) return;
      if (e.key === "Escape") {
        close.current();
        return;
      }
      if (e.key !== "Tab" || !root) return;
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      sheetStack.splice(sheetStack.indexOf(me), 1);
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <div aria-hidden className="anim-fade absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="anim-sheet relative flex max-h-[92dvh] w-full max-w-[520px] flex-col rounded-t-2xl bg-bg shadow-[0_-8px_32px_rgba(15,23,42,0.16)] outline-none"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          <h2 id={titleId} ref={heading} tabIndex={-1} className="min-w-0 text-[17px] font-bold outline-none">
            {title}
          </h2>
          <button type="button" onClick={onClose} className="-mr-2 min-h-11 shrink-0 px-2 text-[15px] text-ink-2">
            닫기
          </button>
        </div>
        <div className="overflow-y-auto px-5 pb-4">{children}</div>
        {footer && (
          <div className="border-t border-line px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">{footer}</div>
        )}
      </div>
    </div>
  );
}

/** 확인을 받는 작은 시트(브라우저 기본 확인 창 대신). */
export function ConfirmSheet({
  title,
  body,
  confirmLabel,
  cancelLabel = "취소",
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /** 성공하면 true. true면 시트를 닫는다. */
  onConfirm: () => Promise<boolean | void> | boolean | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            className="flex-1"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await onConfirm();
              setBusy(false);
              if (ok !== false) onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="pt-1 pb-2 text-[15px] text-ink-2">{body}</div>
    </Sheet>
  );
}

/** 불러오는 동안 보여 주는 회색 뼈대. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-md bg-surface ${className}`} />;
}

export function Loading({ label = "불러오는 중이에요" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="px-5 pt-8">
      <Skeleton className="h-4 w-20" />
      <Skeleton className="mt-3 h-7 w-48" />
      <Skeleton className="mt-8 h-12 w-full" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center justify-between border-b border-line py-4">
          <div>
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-2 h-3 w-20" />
          </div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

type Tone = "info" | "ok" | "warn" | "bad";
const TONE: Record<Tone, string> = {
  info: "bg-surface text-ink-2",
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
};

/** 옅은 배경과 짙은 글자의 안내 상자. */
export function Notice({ tone = "info", children, className = "" }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <div role={tone === "bad" ? "alert" : undefined} className={`rounded-xl px-4 py-3 text-[15px] ${TONE[tone]} ${className}`}>
      {children}
    </div>
  );
}

/** 행 안에 붙는 작은 표시. */
export function Tag({ tone = "info", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded px-1.5 py-px text-[12px] font-semibold ${TONE[tone]}`}>{children}</span>;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Notice tone="bad">
      <p>{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-1 -ml-1 min-h-11 px-1 font-semibold underline underline-offset-2">
          다시 시도하기
        </button>
      )}
    </Notice>
  );
}

/** 빈 목록. 다음에 할 일을 함께 보여 준다. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="py-12 text-center">
      <p className="font-semibold text-ink">{title}</p>
      {children && <div className="mt-1 text-[15px] text-ink-3">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** 이름표와 오류를 가진 입력 칸. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[14px] font-semibold text-ink-2">{label}</span>
      {children}
      {error ? (
        <span role="alert" className="mt-1.5 block text-[14px] text-bad">
          {error}
        </span>
      ) : (
        hint && <span className="mt-1.5 block text-[14px] text-ink-3">{hint}</span>
      )}
    </label>
  );
}

export const inputClass =
  "block min-h-12 w-full rounded-xl border border-line bg-bg px-3.5 text-[16px] text-ink outline-none placeholder:text-ink-3 focus:border-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/20 aria-[invalid=true]:border-bad";

/** 눌러서 켜고 끄는 이름 칩. */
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
      className={`min-h-11 rounded-full border px-4 text-[15px] font-medium transition-colors disabled:opacity-50 ${
        selected ? "border-accent bg-accent-soft text-accent" : "border-line bg-bg text-ink-2"
      }`}
    >
      {children}
    </button>
  );
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

/** 잠깐 떴다 사라지는 안내. 되돌리기 같은 행동을 하나 붙일 수 있다. */
export function useToast() {
  const [toast, setToast] = useState<{ text: string; action?: ToastAction; key: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 되돌리기가 있거나 오류면 읽을 시간을 넉넉히(5초) 둔다.
  const show = useCallback((text: string, action?: ToastAction, opts?: { error?: boolean }) => {
    setToast({ text, action, key: Date.now() });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), action || opts?.error ? 5000 : 2200);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const node = toast ? (
    <div className="pointer-events-none fixed inset-x-0 bottom-[var(--toast-offset,calc(16px+env(safe-area-inset-bottom)))] z-50 flex justify-center px-4">
      <div
        key={toast.key}
        role="status"
        className="anim-sheet pointer-events-auto flex min-h-12 w-full max-w-[488px] items-center justify-between gap-3 rounded-xl bg-[#262b33] pl-4 pr-2 text-[15px] text-white shadow-[0_8px_24px_rgba(15,23,42,0.24)]"
      >
        <span className="min-w-0 py-3">{toast.text}</span>
        {toast.action && (
          <button
            type="button"
            className="min-h-11 shrink-0 px-3 font-semibold text-[#9cc0ff]"
            onClick={() => {
              toast.action?.onClick();
              setToast(null);
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  ) : null;
  return { show, node };
}

/** 누르면 글자를 복사하고 결과를 알려 주는 버튼. */
export function CopyButton({
  text,
  label,
  done = "복사했어요",
  toast,
  variant = "secondary",
  className = "",
}: {
  text: string;
  label: string;
  done?: string;
  toast: (t: string) => void;
  variant?: Variant;
  className?: string;
}) {
  return (
    <Button
      variant={variant}
      className={className}
      onClick={async () => toast((await copyText(text)) ? done : "복사하지 못했어요. 길게 눌러 직접 복사해 주세요.")}
    >
      {label}
    </Button>
  );
}
