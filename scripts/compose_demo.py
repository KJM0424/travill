"""녹화한 폰 화면(record_demo.py의 manifest.json)으로 내레이션과 설명 글이 들어간 시연 영상을 만든다.

python3 scripts/compose_demo.py <manifest.json> [--tts edge|say] [--voice 이름]
결과: docs/demo/travill-demo.mp4(1280x720, H.264 + AAC), docs/demo/script.md

- 왼쪽에 폰 화면, 오른쪽에 장면마다 바뀌는 설명 글(PIL로 그린 1280x720 PNG 위에 폰 영상을 overlay).
  이 ffmpeg에는 drawtext가 없어 글자는 PIL로 그린다.
- 내레이션 기본은 edge-tts(마이크로소프트 엣지의 읽어 주기 음성을 쓰는 비공식 파이썬 클라이언트)의
  ko-KR-SunHiNeural이다. 내레이션 문장만 전송된다. 프로젝트 의존성이 아니므로 따로 설치한다:
  python3 -m venv /tmp/ttsenv && /tmp/ttsenv/bin/pip install edge-tts
  --tts say면 macOS say의 한국어 음성(기본 Yuna)을 쓴다(네트워크 없이 된다).
- 장면마다 음성 길이를 재서, 그 장면의 화면이 음성 길이 + 여유보다 짧으면 마지막 화면을 멈춰 둔다.
  음성은 다음 장면으로 넘어가지 않는다.
"""

import argparse
import shutil

import json
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs/demo/travill-demo.mp4"
SCRIPT_MD = ROOT / "docs/demo/script.md"
FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"
FONT = "/System/Library/Fonts/AppleSDGothicNeo.ttc"
REGULAR, SEMIBOLD, BOLD = 0, 4, 6
SAY_VOICE = "Yuna"
SAY_RATE = "185"  # 기본보다 조금 빠르게
EDGE_VOICE = "ko-KR-SunHiNeural"
EDGE_BIN_FALLBACK = "/tmp/ttsenv/bin/edge-tts"

W, H = 1280, 720
BG = "#f3f4f6"
INK = "#1f2937"
SUB = "#4b5563"
ACCENT = "#2860c8"
PHONE_W, PHONE_H = 314, 680  # 430x932를 세로 680으로 줄인 크기
PHONE_X, PHONE_Y = 110, 20
TEXT_X, TEXT_W = 510, 680
TITLE_SIZE, BODY_SIZE = 44, 26
TITLE_LINE, BODY_LINE = 58, 40

# 구간 앞부분을 잘라 낼 초. 12번 장면은 앞 장면에서 넘어오며 "확정을 취소할까요?" 시트가 보이므로
# 사진을 올리는 부분부터 보이게 한다.
TRIM_START = {"방어: 영수증이 아닌 사진": 2.5}

VOICE_DELAY = 0.2  # 장면이 시작하고 음성이 나오기까지
VOICE_TAIL = 1.2  # 음성이 끝나고 화면이 더 머무는 시간(0.6초 이상)
END_HOLD = 1.2  # 장면의 마지막 화면을 읽을 수 있게 잠깐 멈춰 두는 시간
BREATH = 0.3  # 장면 사이 숨


@dataclass
class Scene:
    who: str
    title: str
    body: str
    voice: str
    labels: tuple[str, ...]


SCENES = [
    Scene("소개", "Travill", "여행 영수증은 AI가 읽고, 정산은 일행이 링크 하나로 함께 봐요",
          "트래빌은 여행 영수증을 에이아이가 읽고, 일행이 링크 하나로 함께 보는 정산 서비스입니다.", ("첫 화면",)),
    Scene("총무 지원", "가입하고 받을 계좌 등록", "계좌는 한 번만 넣으면 다음 여행에도 자동으로 들어가요",
          "먼저 가입하고, 내 정보에 받을 계좌를 한 번 등록합니다. 다음 여행부터는 다시 넣지 않습니다.",
          ("가입(지원)", "내 정보에서 받을 계좌 등록")),
    Scene("총무 지원", "여행 만들기", "이름, 날짜, 함께한 사람, 총무를 정해요",
          "여행 이름과 날짜, 함께한 사람을 넣어 여행을 만듭니다. 등록해 둔 계좌가 자동으로 채워집니다.", ("새 여행 만들기",)),
    Scene("총무 지원", "영수증 7장을 한 번에", "AI가 가게 이름, 결제 시각, 금액을 읽어요 (실제 Claude 인식)",
          "영수증 일곱 장을 한 번에 올리면, 에이아이가 가게 이름과 결제 시각, 금액을 읽습니다.",
          ("영수증 7장 올리기", "영수증 인식 기다리는 중(빠르게)")),
    Scene("총무 지원", "결제 내역 확인과 수정", "펜션은 민수가 결제했으니 결제한 사람을 바꿔요",
          "읽은 결제는 날짜별로 정리됩니다. 펜션은 민수가 결제했으니, 결제한 사람을 민수로 바꿉니다.",
          ("날짜별 결제 목록", "편집 시트: 솔향펜션 결제한 사람을 민수로")),
    Scene("총무 지원", "링크로 초대", "친구는 가입 없이 링크만으로 들어와요",
          "공유 탭에서 친구 링크를 복사해 단톡방에 보냅니다.", ("공유 탭: 친구 링크 복사",)),
    Scene("친구 민수", "친구: 이름 고르고 받을 계좌 입력", "받을 돈이 있는 사람에게 계좌를 물어봐요",
          "친구는 가입 없이 링크로 들어와 이름을 고릅니다. 민수는 받을 돈이 있어서, 받을 계좌를 넣습니다.",
          ("친구 민수: 링크로 들어와 이름 고르기", "받을 돈 안내와 받을 계좌 입력")),
    Scene("친구 민수", "빠진 결제 표시", "먹지 않은 치킨은 '빠졌어요'",
          "함께하지 않은 결제는, 빠졌어요를 누릅니다.", ("솔밭치킨에 빠졌어요",)),
    Scene("총무 지원", "저절로 바뀌는 총무 화면, 정산 확정", "새로고침 없이 반영돼요. 확정하면 송금 금액이 정해져요",
          "총무 화면은 새로고침 없이 바뀝니다. 내역이 맞으면 정산을 확정합니다.",
          ("총무 화면이 저절로 바뀜(자동 갱신)", "정산 탭에서 정산 확정하기")),
    Scene("친구 하늘", "보내기 버튼 하나", "계좌와 금액이 채워진 토스·카카오페이 송금 화면이 열려요",
          "하늘의 화면에는 보낼 돈이 나옵니다. 보내기를 누르면, 받는 사람의 계좌와 금액이 채워진 토스나 카카오페이 송금 화면이 열립니다.",
          ("친구 하늘: 내가 보낼 돈", "보내기: 계좌와 금액 복사")),
    Scene("친구 하늘 → 총무 지원", "돌아오면 묻고, 총무에게 바로 표시", "'송금을 마쳤나요?' → 보냈어요 → 총무 화면에 완료",
          "송금하고 돌아오면 마쳤는지 묻습니다. 보냈어요를 누르면, 총무 화면에 완료가 바로 표시됩니다.",
          ("앱에 갔다 돌아오면 송금을 마쳤나요?", "총무 화면: 송금 완료가 저절로 반영")),
    Scene("방어 장면", "영수증이 아닌 사진은 거절", "실패 사유를 알려 주고 직접 입력으로 이어져요",
          "영수증이 아닌 사진을 올리면 거절하고, 직접 입력으로 안내합니다.", ("방어: 영수증이 아닌 사진",)),
    Scene("방어 장면", "틀린 링크는 열리지 않음", "여행이 있는지조차 알려 주지 않아요",
          "틀린 링크로 들어오면, 여행이 있는지조차 알려 주지 않습니다.", ("방어: 틀린 링크",)),
]


def run(args: list[str]) -> None:
    subprocess.run(args, check=True)


def duration(path: Path) -> float:
    out = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def font(size: int, index: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT, size, index=index)


def wrap(draw: ImageDraw.ImageDraw, text: str, f: ImageFont.FreeTypeFont, width: int) -> list[str]:
    """한국어는 어절 단위로 줄을 바꾼다(넘치면 글자 단위)."""
    lines, line = [], ""
    for word in text.split(" "):
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=f) <= width:
            line = trial
            continue
        if line:
            lines.append(line)
        line = word
        while draw.textlength(line, font=f) > width:  # 한 어절이 너무 길면 자른다
            cut = len(line)
            while draw.textlength(line[:cut], font=f) > width:
                cut -= 1
            lines.append(line[:cut])
            line = line[cut:]
    if line:
        lines.append(line)
    return lines


def panel(i: int, scene: Scene, path: Path) -> None:
    """설명 글 면: 바탕, 폰 자리(흰 카드), 단계 표시, 제목, 설명, 맨 아래 출처."""
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    pad = 6
    d.rounded_rectangle(
        (PHONE_X - pad, PHONE_Y - pad, PHONE_X + PHONE_W + pad - 1, PHONE_Y + PHONE_H + pad - 1),
        radius=20, fill="#ffffff", outline="#d1d5db", width=1,
    )
    step_f, title_f, body_f, foot_f = font(22, SEMIBOLD), font(TITLE_SIZE, BOLD), font(BODY_SIZE, REGULAR), font(16, REGULAR)
    title_lines = wrap(d, scene.title, title_f, TEXT_W)
    body_lines = wrap(d, scene.body, body_f, TEXT_W)
    block = 30 + 24 + len(title_lines) * TITLE_LINE + 22 + len(body_lines) * BODY_LINE
    # 글 묶음을 화면 세로 가운데에 둔다(조금 위로).
    y = max(60, (H - block) // 2 - 16)
    d.text((TEXT_X, y), f"{i} / {len(SCENES)}   {scene.who}", font=step_f, fill=ACCENT)
    y += 30 + 24
    for line in title_lines:
        d.text((TEXT_X, y), line, font=title_f, fill=INK)
        y += TITLE_LINE
    y += 22
    for line in body_lines:
        d.text((TEXT_X, y), line, font=body_f, fill=SUB)
        y += BODY_LINE
    d.text((TEXT_X, H - 64), "실제 배포 화면 · travill.vercel.app", font=foot_f, fill="#6b7280")
    img.save(path)


def edge_bin() -> str:
    """edge-tts 실행 파일. PATH에 없으면 /tmp/ttsenv의 것을 쓴다."""
    found = shutil.which("edge-tts") or (EDGE_BIN_FALLBACK if Path(EDGE_BIN_FALLBACK).exists() else None)
    if not found:
        raise SystemExit("edge-tts가 없어요. python3 -m venv /tmp/ttsenv && /tmp/ttsenv/bin/pip install edge-tts "
                         "로 설치하거나 --tts say로 돌리세요.")
    return found


def speak(tts: str, voice_name: str, text: str, out_base: Path) -> Path:
    """내레이션 한 문장을 음성 파일로 만든다."""
    if tts == "say":
        out = out_base.with_suffix(".aiff")
        run(["say", "-v", voice_name, "-r", SAY_RATE, "-o", str(out), text])
        return out
    out = out_base.with_suffix(".mp3")
    run([edge_bin(), "--voice", voice_name, "--text", text, "--write-media", str(out)])
    return out


def phone_parts(parts: list[dict], labels: tuple[str, ...], work: Path) -> list[str]:
    """장면의 구간 파일들. TRIM_START에 있는 구간은 앞을 잘라 새 파일로 만든다."""
    files = []
    for p in parts:
        if p["label"] not in labels:
            continue
        skip = TRIM_START.get(p["label"])
        if skip:
            cut = work / f"trim-{Path(p['file']).stem}.mp4"
            run([FFMPEG, "-y", "-loglevel", "error", "-ss", f"{skip:.2f}", "-i", p["file"], "-an",
                 "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-r", "30", str(cut)])
            files.append(str(cut))
        else:
            files.append(p["file"])
    return files


def main(manifest_path: str, tts: str, voice_name: str) -> None:
    manifest = json.loads(Path(manifest_path).read_text())
    work = Path(tempfile.mkdtemp(prefix="travill-compose-"))
    parts = manifest["parts"]
    known = {label for s in SCENES for label in s.labels}
    missing = [p["label"] for p in parts if p["label"] not in known]
    if missing:
        raise SystemExit(f"장면에 넣지 못한 구간: {missing}")

    clips, rows, at = [], [], 0.0
    for i, scene in enumerate(SCENES, start=1):
        files = phone_parts(parts, scene.labels, work)
        if not files:
            raise SystemExit(f"{i}번 장면의 화면이 없어요")
        # 장면의 폰 화면(여러 구간이면 이어 붙인다)
        listing = work / f"s{i:02d}.txt"
        listing.write_text("".join(f"file '{f}'\n" for f in files))
        phone = work / f"s{i:02d}-phone.mp4"
        run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", str(phone)])
        video_len = duration(phone)
        # 내레이션
        voice = speak(tts, voice_name, scene.voice, work / f"s{i:02d}")
        voice_len = duration(voice)
        # 장면 길이: 화면과 음성(+앞뒤 여유) 중 긴 쪽, 그리고 숨
        total = max(video_len + END_HOLD, VOICE_DELAY + voice_len + VOICE_TAIL) + BREATH
        hold = total - video_len
        png = work / f"s{i:02d}.png"
        panel(i, scene, png)
        clip = work / f"s{i:02d}.mp4"
        delay_ms = int(VOICE_DELAY * 1000)
        run([
            FFMPEG, "-y", "-loglevel", "error",
            "-loop", "1", "-framerate", "30", "-i", str(png),
            "-i", str(phone),
            "-i", str(voice),
            "-filter_complex",
            f"[1:v]scale={PHONE_W}:{PHONE_H}:flags=lanczos,setsar=1,fps=30,"
            f"tpad=stop_mode=clone:stop_duration={hold:.3f}[ph];"
            f"[0:v][ph]overlay={PHONE_X}:{PHONE_Y}:eof_action=repeat,format=yuv420p,trim=duration={total:.3f}[v];"
            f"[2:a]aresample=44100,aformat=channel_layouts=stereo,adelay={delay_ms}|{delay_ms},apad,"
            f"atrim=duration={total:.3f}[a]",
            "-map", "[v]", "-map", "[a]", "-t", f"{total:.3f}",
            "-c:v", "libx264", "-preset", "medium", "-crf", "22", "-r", "30",
            "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
            str(clip),
        ])
        clips.append(clip)
        rows.append((i, at, voice_len, video_len, total, scene))
        at += total
        print(f"{i:2d}. {at - total:6.1f}s  음성 {voice_len:4.1f}s  화면 {video_len:5.1f}s  장면 {total:5.1f}s  {scene.title}")

    listing = work / "all.txt"
    listing.write_text("".join(f"file '{c}'\n" for c in clips))
    run([FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy",
         "-movflags", "+faststart", str(OUT)])
    write_script(rows, at, tts, voice_name)
    print(f"영상 {at:.1f}초 → {OUT}")
    print("작업 폴더:", work)


def voice_note(tts: str, voice_name: str) -> str:
    """script.md에 적을 목소리와 도구."""
    if tts == "say":
        tool = f"macOS `say`의 한국어 합성 음성({voice_name})"
    else:
        tool = (f"edge-tts(마이크로소프트 엣지의 읽어 주기 음성을 쓰는 비공식 파이썬 클라이언트)의 `{voice_name}` "
                "음성이다. 내레이션 문장만 전송했다")
    return (f"내레이션은 사람 목소리가 아니라 {tool}{'이다' if tts == 'say' else ''}. 발음이 흔들리지 않게 "
            "\"AI\"는 \"에이아이\", \"Travill\"은 \"트래빌\"로 적어 읽혔다.")


def stamp(t: float) -> str:
    return f"{int(t // 60)}:{int(t % 60):02d}"


def write_script(rows, total: float, tts: str, voice_name: str) -> None:
    lines = [
        "# 시연 영상 장면 순서",
        "",
        "`docs/demo/travill-demo.mp4`: 1280x720, 소리 있음. 왼쪽은 실제 배포 화면(https://travill.vercel.app)을 "
        "폰 크기(430x932)로 자동 조작해 녹화한 것이고, 오른쪽은 장면 설명이다. 영수증은 실제 Claude가 읽었다.",
        "",
        voice_note(tts, voice_name),
        "",
        "| 장면 | 시작 | 화면 | 제목 | 내레이션 | 음성 길이 |",
        "|---|---|---|---|---|---|",
    ]
    for i, at, voice_len, _video_len, _total, scene in rows:
        lines.append(f"| {i} | {stamp(at)} | {scene.who} | {scene.title} | {scene.voice} | {voice_len:.1f}초 |")
    lines += [
        "",
        f"전체 길이 {int(total // 60)}분 {int(total % 60)}초. 계정과 가게, 계좌는 모두 지어낸 값이다. "
        "영수증 인식을 기다리는 구간은 4배로 빠르게 돌렸고, 화면이 내레이션보다 짧은 장면은 마지막 화면을 멈춰 두었다.",
        "",
        "소리 없는 세로 영상은 `docs/demo/travill-demo-silent.mp4`에 있다.",
        "",
    ]
    SCRIPT_MD.write_text("\n".join(lines))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="시연 영상 만들기")
    parser.add_argument("manifest", help="record_demo.py가 남긴 manifest.json")
    parser.add_argument("--tts", choices=["edge", "say"], default="edge", help="내레이션 도구(기본 edge)")
    parser.add_argument("--voice", help=f"목소리 이름(기본 edge: {EDGE_VOICE}, say: {SAY_VOICE})")
    args = parser.parse_args()
    main(args.manifest, args.tts, args.voice or (EDGE_VOICE if args.tts == "edge" else SAY_VOICE))
