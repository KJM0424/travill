import { copyText } from "./format";

/** 시스템 공유 시트를 열 수 있는지(폰 브라우저 대부분). */
export function canShare(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

/** 메시지 한 줄과 링크를 합친 글. 링크가 없으면 글만. */
export function messageWithLink(message: string, url?: string | null): string {
  return url ? `${message}\n${url}` : message;
}

/**
 * 공유 시트로 보내고, 열 수 없으면 복사한다.
 * 링크는 글 안에 넣는다(카카오톡 등 일부 앱이 url 칸을 버리기 때문).
 */
export async function shareOrCopy(text: string): Promise<"shared" | "copied" | "cancelled" | "failed"> {
  if (canShare()) {
    try {
      await navigator.share({ text });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      // 공유가 막힌 환경이면 복사로 넘어간다.
    }
  }
  return (await copyText(text)) ? "copied" : "failed";
}
