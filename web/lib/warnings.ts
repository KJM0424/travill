// 결제의 warnings에는 서버가 만든 고정 문장과 인식기(AI)가 남긴 메모가 섞여 있다.
// 서버 문장만 경고로 보이고, 나머지는 "AI 메모"로 접어 둔다. 모르는 문장은 AI 메모로 떨어진다.
// 문장은 backend/core/expense_builder.py의 _to_expense, _check_trip_dates와 같아야 한다.

/** 결제 날짜가 여행 기간 밖일 때. 결제 행에는 "여행 기간 밖" 표시로 줄여 보인다. */
export const OUTSIDE_TRIP_WARNING = "결제 날짜가 여행 기간 밖이에요.";

const SERVER_WARNINGS = new Set([
  OUTSIDE_TRIP_WARNING,
  "금액을 읽지 못했어요. 직접 적어 주세요.",
  "가게 이름을 읽지 못했어요.",
]);

const SERVER_PATTERNS = [/^결제 날짜를 읽지 못했어요\(.*\)\. 직접 고쳐 주세요\.$/, /^연도를 \d{4}년에서 \d{4}년으로 고쳤어요\.$/];

function isServerWarning(text: string): boolean {
  return SERVER_WARNINGS.has(text) || SERVER_PATTERNS.some((p) => p.test(text));
}

/** 서버 경고와 AI 메모로 나눈다. 순서는 그대로 둔다. */
export function splitWarnings(warnings: string[]): { server: string[]; notes: string[] } {
  const server: string[] = [];
  const notes: string[] = [];
  for (const w of warnings) (isServerWarning(w) ? server : notes).push(w);
  return { server, notes };
}
