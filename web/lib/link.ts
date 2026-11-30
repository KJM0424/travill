// 여행 토큰은 주소의 프래그먼트(#k=)에 둔다. 프래그먼트는 서버로 가지 않아 요청 로그에 남지 않는다.

/** 여행 화면 경로. "/t/{id}#k={token}" */
export function tripPath(tripId: string, token: string): string {
  return `/t/${encodeURIComponent(tripId)}#k=${encodeURIComponent(token)}`;
}

/** 주소에서 토큰을 읽는다. 프래그먼트가 먼저이고, 예전 ?k= 링크도 읽는다. */
export function readToken(search: string, hash: string): string {
  const fromHash = new URLSearchParams(hash.replace(/^#/, "")).get("k");
  if (fromHash) return fromHash;
  return new URLSearchParams(search).get("k") ?? "";
}

/** 예전 ?k= 주소를 #k= 주소로 바꾼 값. 바꿀 것이 없으면 null. */
export function migrateLegacyUrl(pathname: string, search: string, hash: string): string | null {
  const query = new URLSearchParams(search);
  if (!query.has("k")) return null;
  const token = readToken(search, hash);
  query.delete("k");
  const rest = query.toString();
  return `${pathname}${rest ? `?${rest}` : ""}#k=${encodeURIComponent(token)}`;
}
