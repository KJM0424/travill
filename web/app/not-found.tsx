import Link from "next/link";

/** 없는 주소로 들어왔을 때의 화면. */
export default function NotFound() {
  return (
    <main className="px-5 pt-3">
      <Link href="/" className="-ml-2 inline-flex min-h-11 items-center px-2 text-[15px] font-bold text-accent">
        Travill
      </Link>
      <h1 className="mt-10 text-[22px] font-bold">찾는 화면이 없어요</h1>
      <p className="mt-1 text-[15px] text-ink-2">주소가 바뀌었거나 잘못 입력됐을 수 있어요.</p>
      <Link
        href="/"
        className="mt-8 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-accent px-4 font-semibold text-white active:bg-accent-press"
      >
        처음으로
      </Link>
    </main>
  );
}
