"""배포된 Travill로 시연 영상과 화면 캡처를 만든다.

python3 scripts/record_demo.py            # 녹화 → 소리 없는 세로 영상과 장면 목록(manifest.json)
python3 scripts/record_demo.py --shots    # 발표용 캡처(docs/screenshots)도 다시 찍는다
python3 scripts/compose_demo.py <manifest.json>  # 내레이션과 설명 글을 넣은 1280x720 영상
결과: docs/demo/travill-demo-silent.mp4, 임시 폴더의 manifest.json

계정은 실행할 때마다 지어낸 이메일로 새로 만든다. 비밀번호도 지어낸 값이다.
"""

import asyncio
import json
import shutil
import sys
import subprocess
import tempfile
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path

from playwright.async_api import BrowserContext, Page, async_playwright

ROOT = Path(__file__).resolve().parent.parent
WEB = "https://travill.vercel.app"
API = "https://travill.onrender.com"
RECEIPTS = sorted((ROOT / "docs/demo/receipts").glob("g0*.png"))
NOT_RECEIPT = ROOT / "docs/demo/not-receipt.png"
SHOTS = ROOT / "docs/screenshots"
OUT = ROOT / "docs/demo/travill-demo-silent.mp4"
TAKE_SHOTS = "--shots" in sys.argv
FFMPEG = "/opt/homebrew/bin/ffmpeg"
SIZE = {"width": 430, "height": 932}
PASSWORD = "demo-pass-2026"  # 지어낸 값
STAMP = time.strftime("%H%M%S")
ISSUES: list[str] = []

# 장면 이름표. ffmpeg에 drawtext가 없어 화면 안에 작게 띄운다(캡처할 때는 숨긴다).
LABEL_SCRIPT = """
(() => {
  const show = () => {
    const t = sessionStorage.getItem('demo-label');
    let el = document.getElementById('demo-label');
    if (!t) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'demo-label';
      el.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:99999;' +
        'background:rgba(30,35,41,.85);color:#fff;font:600 13px/1.2 -apple-system,sans-serif;' +
        'padding:6px 12px;border-radius:999px;pointer-events:none;white-space:nowrap';
      document.documentElement.appendChild(el);
    }
    el.textContent = t;
    el.style.display = window.__hideLabel ? 'none' : 'block';
  };
  window.__showLabel = show;
  setInterval(show, 300);
})();
"""


@dataclass
class Segment:
    who: str
    start: float
    end: float
    label: str
    speed: float = 1.0


class Recorder:
    """컨텍스트(사람)마다 녹화 시작 시각을 기억하고, 장면 구간을 모은다."""

    def __init__(self) -> None:
        self.t0: dict[str, float] = {}
        self.segments: list[Segment] = []
        self.open: dict[str, tuple[float, str, float]] = {}

    def start(self, who: str, label: str, speed: float = 1.0) -> None:
        self.stop(who)
        self.open[who] = (time.monotonic() - self.t0[who], label, speed)

    def stop(self, who: str) -> None:
        if who in self.open:
            start, label, speed = self.open.pop(who)
            self.segments.append(Segment(who, start, time.monotonic() - self.t0[who], label, speed))


rec = Recorder()


async def new_person(browser, who: str) -> tuple[BrowserContext, Page]:
    """한 사람의 브라우저(폰 크기, 터치)를 열고 녹화를 시작한다."""
    ctx = await browser.new_context(
        viewport=SIZE,
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        locale="ko-KR",
        record_video_dir=str(TMP / who),
        record_video_size=SIZE,
    )
    await ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=WEB)
    await ctx.add_init_script(LABEL_SCRIPT)
    page = await ctx.new_page()
    # 브라우저 기본 확인 창이 남아 있으면 받아들인다(지금 화면은 확인 시트를 쓴다).
    page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
    # 실제 배포 화면에서 보이는 문제를 모은다(콘솔 오류와 경고, 실패한 요청, 400 이상 응답).
    page.on("console", lambda m: ISSUES.append(f"[{who}] console {m.type}: {m.text[:160]}") if m.type in ("error", "warning") else None)
    page.on("requestfailed", lambda r: ISSUES.append(f"[{who}] 요청 실패 {r.method} {r.url.split('#')[0][:100]} {r.failure}"))
    page.on("response", lambda r: ISSUES.append(f"[{who}] 응답 {r.status} {r.request.method} {r.url.split('#')[0][:100]}") if r.status >= 400 else None)
    rec.t0[who] = time.monotonic()
    return ctx, page


async def label(page: Page, text: str) -> None:
    """예전에는 폰 화면 위에 이름표를 띄웠다. 지금은 설명 글 면(compose_demo.py)에 넣으므로 띄우지 않는다."""
    return None


async def shot(page: Page, name: str) -> None:
    """라벨을 숨기고 430x932로 찍는다(주소창은 없다). --shots일 때만 찍는다."""
    if not TAKE_SHOTS:
        return
    await page.evaluate("() => { window.__hideLabel = true; window.__showLabel && window.__showLabel(); }")
    await page.screenshot(path=str(SHOTS / name), scale="css")
    await page.evaluate("() => { window.__hideLabel = false; window.__showLabel && window.__showLabel(); }")


async def pause(s: float) -> None:
    await asyncio.sleep(s)


CURRENT: Page | None = None


async def run() -> None:
    SHOTS.mkdir(parents=True, exist_ok=True)
    print("health:", urllib.request.urlopen(f"{API}/health", timeout=90).read().decode())
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        try:

            # 1. 총무 지원: 첫 화면, 가입, 받을 계좌
            admin_ctx, admin = await new_person(browser, "admin")
            global CURRENT
            CURRENT = admin
            await admin.goto(WEB)
            await label(admin, "총무 지원")
            await admin.get_by_text("영수증 올리기").filter(visible=True).first.wait_for()
            rec.start("admin", "첫 화면")
            await pause(2.5)
            await shot(admin, "01-home.png")
            rec.start("admin", "가입(지원)")
            await admin.get_by_role("link", name="로그인").filter(visible=True).click()
            await admin.get_by_role("link", name="가입하기").filter(visible=True).click()
            await admin.wait_for_url("**/signup")
            await admin.get_by_role("heading", name="가입하기").filter(visible=True).wait_for()
            await pause(0.8)
            await admin.get_by_label("이름").filter(visible=True).fill("지원")
            await admin.get_by_label("이메일").filter(visible=True).fill(f"demo-{STAMP}-a@example.com")
            await admin.get_by_label("비밀번호").filter(visible=True).fill(PASSWORD)
            await pause(0.8)
            await admin.get_by_role("button", name="가입하기").filter(visible=True).click()
            await admin.get_by_text("어떤 여행을 정산할까요").filter(visible=True).wait_for(timeout=60000)
            await pause(1.5)
            rec.start("admin", "내 정보에서 받을 계좌 등록")
            await admin.get_by_role("link", name="지원").filter(visible=True).first.click()
            await admin.wait_for_url("**/me")
            await admin.get_by_role("heading", name="내 정보").filter(visible=True).wait_for()
            await pause(0.8)
            await admin.get_by_label("은행").filter(visible=True).first.select_option("카카오뱅크")
            await admin.get_by_label("계좌번호").filter(visible=True).fill("3333-01-2345678")
            await admin.get_by_label("예금주").filter(visible=True).fill("김지원")
            await pause(0.8)
            await admin.get_by_role("button", name="받을 계좌 저장").filter(visible=True).click()
            await admin.get_by_text("받을 계좌를 저장했어요").filter(visible=True).wait_for(timeout=30000)
            await pause(1)
            await shot(admin, "09-me.png")

            # 2. 새 여행
            rec.start("admin", "새 여행 만들기")
            await admin.goto(WEB)
            await admin.get_by_role("link", name="첫 여행 만들기").filter(visible=True).click()
            await admin.wait_for_url("**/new")
            await admin.get_by_role("heading", name="어떤 여행인가요?").filter(visible=True).wait_for()
            await pause(0.8)
            await admin.get_by_label("여행 이름").filter(visible=True).fill("강릉·속초 2박 3일")
            await admin.get_by_label("가는 날").filter(visible=True).fill("2026-10-09")
            await admin.get_by_label("오는 날").filter(visible=True).fill("2026-10-11")
            await pause(0.8)
            await admin.get_by_role("button", name="다음").filter(visible=True).click()
            name_box = admin.locator("input[enterkeyhint]").filter(visible=True)
            for n in ["민수", "하늘"]:
                await name_box.fill(n)
                await name_box.press("Enter")
                await pause(0.5)
            await pause(1)
            await shot(admin, "02-new-members.png")
            await admin.get_by_role("button", name="다음").filter(visible=True).click()
            await pause(1.2)
            await admin.get_by_role("button", name="여행 만들기").filter(visible=True).click()
            await admin.get_by_role("tab", name="결제 내역").filter(visible=True).wait_for(timeout=60000)
            await pause(1)

            # 3. 영수증 7장
            rec.start("admin", "영수증 7장 올리기")
            await admin.locator("input[type=file][multiple]").set_input_files([str(f) for f in RECEIPTS])
            await admin.get_by_text("읽는 중").filter(visible=True).first.wait_for()
            await pause(3)
            await shot(admin, "03-upload.png")
            rec.start("admin", "영수증 인식 기다리는 중(빠르게)", speed=4)
            await admin.get_by_text("모두 읽었어요").filter(visible=True).or_(admin.get_by_text("장을 읽었어요").filter(visible=True)).first.wait_for(timeout=180000)
            rec.start("admin", "날짜별 결제 목록")
            await pause(2)
            await admin.get_by_role("button", name="닫기").filter(visible=True).first.click()
            await admin.evaluate("window.scrollTo(0, 0)")
            await pause(1.5)
            await shot(admin, "04-expenses.png")
            await admin.mouse.wheel(0, 600)
            await pause(2)

            # 4. 솔향펜션 결제한 사람을 민수로
            rec.start("admin", "편집 시트: 솔향펜션 결제한 사람을 민수로")
            await admin.get_by_role("button", name="솔향펜션").filter(visible=True).first.click()
            sheet = admin.get_by_role("dialog")
            await sheet.wait_for()
            await pause(1)
            # AI 메모는 결제 행에서는 개수만, 시트에서는 접혀 있다. 한 번 펼쳐 보인다.
            memo = sheet.locator("details summary")
            if await memo.count():
                await memo.first.scroll_into_view_if_needed()
                await memo.first.click()
                await pause(2.5)
                await sheet.locator("fieldset", has_text="결제한 사람").first.scroll_into_view_if_needed()
                await pause(0.5)
            await sheet.locator("fieldset", has_text="결제한 사람").get_by_role("button", name="민수").filter(visible=True).click()
            await pause(1)
            await sheet.get_by_role("button", name="저장").filter(visible=True).click()
            await admin.get_by_text("저장했어요").filter(visible=True).wait_for(timeout=30000)
            await pause(1.5)

            # 5. 공유 탭
            rec.start("admin", "공유 탭: 친구 링크 복사")
            await admin.evaluate("window.scrollTo(0, 0)")
            await admin.get_by_role("tab", name="공유").filter(visible=True).click()
            await pause(1.5)
            await admin.get_by_role("button", name="링크만 복사").filter(visible=True).click()
            await pause(1.5)
            await shot(admin, "05-share.png")
            friend_url = await admin.evaluate(
                "() => { const t = JSON.parse(localStorage.getItem('travill.admin-trips'))[0]; "
                "return location.origin + '/t/' + t.trip_id + '#k=' + t.share_token; }"
            )
            trip_id = friend_url.split("/t/")[1].split("#")[0]
            await admin.get_by_role("tab", name="결제 내역").filter(visible=True).click()
            rec.stop("admin")

            # 6. 친구 민수
            m_ctx, minsu = await new_person(browser, "minsu")
            await minsu.goto(friend_url)
            await label(minsu, "친구 민수")
            await minsu.get_by_text("누구신가요").filter(visible=True).wait_for(timeout=60000)
            rec.start("minsu", "친구 민수: 링크로 들어와 이름 고르기")
            await pause(1.5)
            await minsu.get_by_role("button", name="민수").filter(visible=True).first.click()
            await minsu.get_by_text("받을 계좌를 알려 주세요").filter(visible=True).wait_for(timeout=30000)
            await pause(1.5)
            rec.start("minsu", "받을 돈 안내와 받을 계좌 입력")
            form = minsu.locator("section", has_text="받을 계좌를 알려 주세요").filter(visible=True)
            await form.get_by_label("은행").filter(visible=True).first.select_option("토스뱅크")
            await form.get_by_label("계좌번호").filter(visible=True).fill("1000-1234-5678")
            await form.get_by_label("예금주").filter(visible=True).fill("박민수")
            await pause(0.8)
            await form.get_by_role("button", name="받을 계좌 저장").filter(visible=True).click()
            await minsu.get_by_text("받을 계좌를 저장했어요").filter(visible=True).wait_for(timeout=30000)
            await pause(1.5)
            rec.start("minsu", "솔밭치킨에 빠졌어요")
            row = minsu.locator("li", has_text="솔밭치킨").filter(visible=True)
            await row.scroll_into_view_if_needed()
            await pause(1)
            await row.get_by_role("button", name="빠졌어요").filter(visible=True).click()
            await minsu.get_by_text("되돌리기").filter(visible=True).wait_for(timeout=30000)
            await pause(1)
            await shot(minsu, "06-friend.png")
            await pause(1.5)
            rec.stop("minsu")

            # 7. 총무: 자동 갱신 → 확정
            rec.start("admin", "총무 화면이 저절로 바뀜(자동 갱신)")
            await admin.bring_to_front()
            row = admin.locator("li", has_text="솔밭치킨").filter(visible=True)
            await row.scroll_into_view_if_needed()
            await admin.locator("li", has_text="솔밭치킨").filter(visible=True).get_by_text("2명").filter(visible=True).wait_for(timeout=30000)
            await pause(2.5)
            rec.start("admin", "정산 탭에서 정산 확정하기")
            await admin.evaluate("window.scrollTo(0, 0)")
            await admin.get_by_role("tab", name="정산").filter(visible=True).click()
            await pause(2)
            await admin.get_by_role("button", name="정산 확정하기").filter(visible=True).click()
            confirm = admin.get_by_role("dialog").filter(visible=True)
            await confirm.wait_for()
            await pause(2)
            await confirm.get_by_role("button", name="확정하기").click()
            await admin.get_by_text("건 중 0건 완료").filter(visible=True).wait_for(timeout=30000)
            await pause(1.5)
            await shot(admin, "07-settle.png")
            rec.stop("admin")

            # 8. 친구 하늘: 보내기
            h_ctx, haneul = await new_person(browser, "haneul")
            await haneul.goto(friend_url)
            await label(haneul, "친구 하늘")
            await haneul.get_by_text("누구신가요").filter(visible=True).wait_for(timeout=60000)
            rec.start("haneul", "친구 하늘: 내가 보낼 돈")
            await pause(1)
            await haneul.get_by_role("button", name="하늘").filter(visible=True).first.click()
            send = haneul.get_by_role("button", name="원 보내기").filter(visible=True).first
            await send.wait_for(timeout=30000)
            await send.scroll_into_view_if_needed()
            await pause(2)
            rec.start("haneul", "보내기: 계좌와 금액 복사")
            await send.click()
            await haneul.get_by_text("계좌와 금액을 복사했어요").filter(visible=True).wait_for()
            # 토스·카카오페이 버튼이 보이는 상태로 잠시 머문다(누르지는 않는다).
            await haneul.get_by_role("link", name="토스로 보내기").filter(visible=True).wait_for()
            await haneul.get_by_role("link", name="카카오페이로 보내기").filter(visible=True).wait_for()
            await pause(2.5)
            await shot(haneul, "08-send-sheet.png")
            rec.start("haneul", "앱에 갔다 돌아오면 송금을 마쳤나요?")
            await haneul.evaluate(
                "() => { Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'});"
                " document.dispatchEvent(new Event('visibilitychange')); }"
            )
            await pause(1)
            await haneul.evaluate(
                "() => { Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'visible'});"
                " document.dispatchEvent(new Event('visibilitychange')); }"
            )
            await haneul.get_by_text("송금을 마쳤나요?").filter(visible=True).wait_for()
            await pause(1.5)
            await haneul.get_by_role("dialog").get_by_role("button", name="보냈어요").filter(visible=True).click()
            await haneul.get_by_text("보냈다고 표시했어요").filter(visible=True).wait_for(timeout=30000)
            await pause(1.5)
            rec.stop("haneul")

            # 9. 총무: N건 중 1건 완료
            rec.start("admin", "총무 화면: 송금 완료가 저절로 반영")
            await admin.bring_to_front()
            await admin.get_by_text("건 중 1건 완료").filter(visible=True).wait_for(timeout=30000)
            await pause(3)
            rec.stop("admin")

            # 10. 방어
            # 사진을 올리려면 확정을 취소해야 한다. 이 구간은 영상에서 잘라 낸다.
            await label(admin, "방어: 영수증이 아닌 사진")
            await admin.get_by_role("button", name="확정 취소").filter(visible=True).click()
            await admin.get_by_role("dialog").filter(visible=True).get_by_role("button", name="확정 취소").click()
            await admin.get_by_text("확정을 취소했어요").filter(visible=True).wait_for(timeout=30000)
            await admin.get_by_role("tab", name="결제 내역").filter(visible=True).click()
            await pause(2.5)
            rec.start("admin", "방어: 영수증이 아닌 사진")
            await pause(1)
            await admin.locator("input[type=file][multiple]").set_input_files(str(NOT_RECEIPT))
            await admin.get_by_text("읽지 못했어요").filter(visible=True).wait_for(timeout=60000)
            await pause(2.5)
            await admin.evaluate("window.scrollTo(0, 0)")
            await shot(admin, "10-defense-not-receipt.png")
            await pause(1)
            rec.stop("admin")

            d_ctx, wrong = await new_person(browser, "wrong")
            await wrong.goto(f"{WEB}/t/{trip_id}#k=wrong-token")
            await label(wrong, "방어: 틀린 링크")
            rec.start("wrong", "방어: 틀린 링크")
            await wrong.get_by_text("여행을 찾을 수 없어요").filter(visible=True).wait_for(timeout=60000)
            await wrong.get_by_role("link", name="처음으로").filter(visible=True).wait_for()
            await pause(3)
            await shot(wrong, "11-defense-wrong-link.png")
            rec.stop("wrong")

            videos = {}
            for who, ctx, page in [("admin", admin_ctx, admin), ("minsu", m_ctx, minsu), ("haneul", h_ctx, haneul), ("wrong", d_ctx, wrong)]:
                await ctx.close()
                videos[who] = await page.video.path()
            await browser.close()
        except Exception:
            if CURRENT:
                await CURRENT.screenshot(path=str(TMP / "fail.png"))
            raise
    stitch(videos)
    print("본 문제:")
    for line in dict.fromkeys(ISSUES):
        print(" ", line)


def stitch(videos: dict[str, str]) -> None:
    """장면 구간을 잘라(기다리는 구간은 빠르게) 소리 없는 세로 영상으로 잇고, 구간 목록을 manifest.json에 남긴다."""
    order = sorted(rec.segments, key=lambda s: s.start + rec.t0[s.who])
    parts = []
    for i, seg in enumerate(order):
        part = TMP / f"part{i:02d}.mp4"
        vf = f"setpts=PTS/{seg.speed},fps=30,scale=430:932" if seg.speed != 1 else "fps=30,scale=430:932"
        subprocess.run(
            [FFMPEG, "-y", "-loglevel", "error", "-ss", f"{seg.start:.2f}", "-to", f"{seg.end:.2f}", "-i", videos[seg.who],
             "-vf", vf, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", str(part)],
            check=True,
        )
        parts.append({"file": str(part), "label": seg.label, "who": seg.who, "speed": seg.speed})
    listing = TMP / "list.txt"
    listing.write_text("".join(f"file '{p['file']}'\n" for p in parts))
    subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy",
                    "-movflags", "+faststart", str(OUT)], check=True)
    manifest = TMP / "manifest.json"
    manifest.write_text(json.dumps({"parts": parts}, ensure_ascii=False, indent=1))
    # 녹화 임시 폴더가 지워져도 다시 합칠 수 있게 재료를 저장소 밖에 복사해 둔다.
    keep = Path("/tmp/travill-demo-latest")
    if keep.exists():
        shutil.rmtree(keep)
    keep.mkdir(parents=True)
    kept = []
    for p in parts:
        dst = keep / Path(p["file"]).name
        shutil.copy2(p["file"], dst)
        kept.append({**p, "file": str(dst)})
    (keep / "manifest.json").write_text(json.dumps({"parts": kept}, ensure_ascii=False, indent=1))
    print(f"재료 복사 → {keep / 'manifest.json'}")
    print(f"소리 없는 영상 → {OUT}")
    print(f"장면 목록 → {manifest}")


if __name__ == "__main__":
    TMP = Path(tempfile.mkdtemp(prefix="travill-demo-"))
    try:
        asyncio.run(run())
    except Exception:
        print("실패 화면:", TMP / "fail.png")
        raise
    finally:
        print("임시 폴더:", TMP)
