import { describe, expect, it } from "vitest";
import { kakaoPaySendUrl, payTestCandidates, tossSendUrl } from "./apps";

describe("송금 앱 주소", () => {
  it("토스: 토스 은행명과 숫자만의 계좌번호", () => {
    expect(tossSendUrl("국민은행", "123-45-678901", 28000)).toBe(
      `supertoss://send?amount=28000&bank=${encodeURIComponent("국민")}&accountNo=12345678901&origin=qr`,
    );
    expect(tossSendUrl("KDB산업은행", "1234567890", 1000)).toBeNull();
    expect(tossSendUrl("모르는은행", "1234567890", 1000)).toBeNull();
  });
  it("카카오페이: 금융기관코드", () => {
    expect(kakaoPaySendUrl("카카오뱅크", "3333-01-2345678", 30000)).toBe(
      "kakaopay://money/to/bank?bank_code=090&bank_account_number=3333012345678&amount=30000",
    );
    expect(kakaoPaySendUrl("모르는은행", "1234567890", 1000)).toBeNull();
  });
  it("확인 화면 후보는 8개예요", () => {
    const c = payTestCandidates("토스뱅크", "1000-1234-5678", 5000);
    expect(c).toHaveLength(8);
    expect(c[2].url).toContain("#Intent;scheme=supertoss;package=viva.republica.toss;end");
    expect(c[5].url).toContain("#Intent;scheme=kakaopay;package=com.kakaopay.app;end");
  });
});
