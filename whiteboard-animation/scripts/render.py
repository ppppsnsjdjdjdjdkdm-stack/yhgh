"""Render an editable whiteboard project with local Python, Pillow and FFmpeg.

Preserves the original whiteboard-animation engine and extends it with:
- Optional --ffmpeg, --ffprobe, and --font overrides for local/manual tool paths.
- UTF-8 console & subprocess safety on Windows (Arabic paths and spaces).
- Optional --scale on `frame` for fast low-resolution previews from this engine.
- Optional --progress-json on `render` for real frame-by-frame progress reporting.
- `measure` subcommand to measure real Arabic text bounding boxes with the active font.
- `image` event type for gradual PNG/JPG reveal while preserving alpha transparency.
- Clean cancellation handling on SIGINT/SIGTERM without leaving partial MP4 files.
"""

import argparse
from bisect import bisect_right
from dataclasses import dataclass
from decimal import Decimal, ROUND_CEILING
import json
import math
from pathlib import Path
import signal
import subprocess
import sys
import tempfile

# Force UTF-8 streams on Windows so Arabic paths and error messages never fail under cp1252.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

try:
    from PIL import Image, ImageColor, ImageDraw, ImageFont, features
except ImportError:
    raise SystemExit("The renderer needs Pillow in the Python environment you are using.") from None


PALETTE = {
    "ink": "#293848",
    "blue": "#1b6c96",
    "accent": "#b94e22",
    "wash": "#e0eef3",
    "warm": "#f6e6d5",
}
SUPERSAMPLE = 2
ARABIC_RANGES = (
    (0x0600, 0x06FF),
    (0x0750, 0x077F),
    (0x08A0, 0x08FF),
    (0xFB50, 0xFDFF),
    (0xFE70, 0xFEFF),
)
FALLBACK_FONTS = (
    Path("/home/.fonts/Tajawal-Bold.ttf"),
    Path("/home/.fonts/Cairo.ttf"),
    Path("/home/.fonts/NotoKufiArabic-Bold.ttf"),
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
)

_CANCELLED = False


def _handle_cancel(_signum, _frame):
    global _CANCELLED
    _CANCELLED = True


for _sig in (signal.SIGINT, signal.SIGTERM):
    try:
        signal.signal(_sig, _handle_cancel)
    except Exception:
        pass


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def number(value):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"Expected a finite number, got {value!r}")
    return value


def points(raw, minimum):
    if len(raw) < minimum:
        raise ValueError(f"Expected at least {minimum} points")
    return [(number(x), number(y)) for x, y in raw]


def mix(a, b, u):
    return a + (b - a) * u


def ease(u):
    return u * u * (3 - 2 * u)


def color(value):
    return ImageColor.getcolor(PALETTE.get(value, value), "RGB")


def contains_arabic(text):
    return any(any(lo <= ord(ch) <= hi for lo, hi in ARABIC_RANGES) for ch in text)


def resolve_font(custom_font=None):
    candidates = []
    if custom_font:
        p = Path(custom_font)
        candidates.extend([p, Path(__file__).parent / "fonts" / custom_font])
    candidates.append(Path(__file__).parent / "fonts" / "Tajawal-Bold.ttf")
    candidates.extend(FALLBACK_FONTS)
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    if custom_font:
        raise ValueError(f"Font file not found: {custom_font}")
    raise ValueError(
        "لم يتم العثور على خط عربي مناسب. ضع ملف Tajawal-Bold.ttf في "
        "whiteboard-animation/scripts/fonts/Tajawal-Bold.ttf"
    )


def shape_line(line, direction):
    if features.check("raqm"):
        return line, ({"direction": "rtl", "language": "ar"} if direction == "rtl" else {"direction": "ltr"})
    if direction == "rtl":
        try:
            import arabic_reshaper
            from bidi.algorithm import get_display
        except ImportError:
            raise ValueError(
                "عرض النص العربي يتطلب Pillow مع libraqm، أو تثبيت الحزمتين arabic-reshaper وpython-bidi."
            ) from None
        return get_display(arabic_reshaper.reshape(line)), {}
    return line, {}


def render_text_layout(text, font_path, font_size, direction, align):
    font = ImageFont.truetype(str(font_path), font_size)
    raw_lines = text.split("\n")
    line_step = max(1, round(font_size * 1.35))
    rendered = []
    max_w = 0
    for raw_line in raw_lines:
        if not raw_line.strip():
            rendered.append((None, 0, font_size, []))
            continue
        shaped, kwargs = shape_line(raw_line, direction)
        left, top, right, bottom = font.getbbox(shaped, **kwargs)
        pad = max(2, font_size // 20)
        w = max(1, right - left + pad * 2)
        h = max(1, bottom - top + pad * 2)
        mask = Image.new("L", (w, h), 0)
        ImageDraw.Draw(mask).text((pad - left, pad - top), shaped, font=font, fill=255, **kwargs)
        raw_bytes = mask.tobytes()
        col_y = []
        default_y = h * 0.52
        last_y = default_y
        for x in range(w):
            ys = [y for y in range(h) if raw_bytes[y * w + x] > 40]
            if ys:
                last_y = (ys[0] + ys[-1]) * 0.5
            col_y.append(last_y)
        rendered.append((mask, w, h, col_y))
        max_w = max(max_w, w)

    lines = []
    y_cursor = 0
    for mask, w, h, col_y in rendered:
        if mask is not None:
            if align == "right":
                lx = max_w - w
            elif align == "center":
                lx = (max_w - w) // 2
            else:
                lx = 0
            lines.append((mask, lx, y_cursor, w, h, col_y))
        y_cursor += line_step
    total_h = max((ly + lh for _, _, ly, _, lh, _ in lines), default=0)
    return lines, max_w, total_h


@dataclass(frozen=True)
class StrokePath:
    points: list
    distances: list

    @classmethod
    def build(cls, vertices):
        distances = [0.0]
        for a, b in zip(vertices, vertices[1:]):
            distances.append(distances[-1] + math.dist(a, b))
        if distances[-1] <= 0:
            raise ValueError("A stroke must have a nonzero length")
        return cls(vertices, distances)

    def prefix(self, distance):
        end = bisect_right(self.distances, distance)
        if end >= len(self.points):
            return self.points
        left, right = self.distances[end - 1:end + 1]
        u = (distance - left) / (right - left)
        tip = tuple(mix(a, b, u) for a, b in zip(self.points[end - 1], self.points[end]))
        return [*self.points[:end], tip]


@dataclass(frozen=True)
class TextLabel:
    text: str
    at: tuple
    height: float
    align: str
    direction: str
    font_path: Path


@dataclass(frozen=True)
class ImageReveal:
    path: Path
    at: tuple
    width: float
    height: float
    direction: str


def label_paths(text, origin, height, glyphs):
    x, y = origin
    unit = height / 10
    for index, char in enumerate(text.upper()):
        if char == " ":
            continue
        if char not in glyphs:
            raise ValueError(f"Missing glyph {char!r}. Draw it as stroke paths or use a supported label.")
        drift = math.sin(index * 2.1) * 0.18
        for stroke in glyphs[char].split("|"):
            vertices = [tuple(map(float, token.split(","))) for token in stroke.split()]
            yield [
                (x + unit * (index * 8.2 + px + (10 - py) * 0.08), y + unit * (py + drift))
                for px, py in vertices
            ]


def needs_font_label(raw, glyphs, default_font):
    text = raw["text"]
    if default_font or any(k in raw for k in ("font", "align", "direction")):
        return True
    if contains_arabic(text) or "\n" in text:
        return True
    return any(ch != " " and ch not in glyphs for ch in text.upper())


@dataclass(frozen=True)
class Event:
    start: float
    end: float
    erase: float | None
    color: tuple
    width: float
    paths: list
    fill: list | None
    text_label: TextLabel | None = None
    image_reveal: ImageReveal | None = None


def build_event(raw, glyphs, default_font=None, board_dir=None):
    start, end = map(number, (raw["from"], raw["to"]))
    if not 0 <= start < end:
        raise ValueError("Expected 0 <= from < to")
    erase = number(raw["eraseAt"]) if "eraseAt" in raw else None
    if erase is not None and erase < end:
        raise ValueError("eraseAt must be at or after to")
    ink = color(raw.get("color", "ink"))
    kind = raw["type"]
    if kind == "fill":
        return Event(start, end, erase, ink, 0, [], points(raw["points"], 3))
    if kind == "image":
        src = raw.get("src")
        if not isinstance(src, str) or not src.strip():
            raise ValueError("Image event requires a non-empty 'src' path")
        img_path = Path(src)
        if not img_path.is_absolute() and board_dir is not None:
            img_path = (board_dir / img_path).resolve()
        if not img_path.is_file():
            raise ValueError(f"Image file not found: {src}")
        origin = points([raw["at"]], 1)[0]
        w = number(raw["width"])
        h = number(raw["height"])
        if w <= 0 or h <= 0:
            raise ValueError("Image width and height must be positive")
        direction = raw.get("direction", "rtl")
        if direction not in ("rtl", "ltr"):
            raise ValueError("Image direction must be 'rtl' or 'ltr'")
        return Event(start, end, erase, ink, 0, [], None, None, ImageReveal(img_path, origin, w, h, direction))
    if kind == "stroke":
        paths = [points(line, 2) for line in raw["paths"]]
        width = number(raw.get("width", 6))
    elif kind == "label":
        text = raw["text"]
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Label text must be a non-empty string")
        height = number(raw["height"])
        if height <= 0:
            raise ValueError("Label height must be positive")
        origin = points([raw["at"]], 1)[0]
        if needs_font_label(raw, glyphs, default_font):
            is_ar = contains_arabic(text)
            direction = raw.get("direction", "rtl" if is_ar else "ltr")
            if direction not in ("rtl", "ltr"):
                raise ValueError("Label direction must be 'rtl' or 'ltr'")
            align = raw.get("align", "right" if direction == "rtl" else "left")
            if align not in ("left", "center", "right"):
                raise ValueError("Label align must be 'left', 'center', or 'right'")
            font_path = resolve_font(raw.get("font", default_font))
            label = TextLabel(text, origin, height, align, direction, font_path)
            return Event(start, end, erase, ink, 0, [], None, label)
        paths = list(label_paths(text, origin, height, glyphs))
        width = number(raw.get("width", height * 0.094))
    else:
        raise ValueError(f"Unknown event type {kind!r}")
    if not paths or width <= 0:
        raise ValueError("A drawing needs paths and a positive width")
    return Event(start, end, erase, ink, width, [StrokePath.build(path) for path in paths], None)


def compile_board(raw, font_override=None, board_dir=None):
    width = raw.get("width", 1920)
    height = raw.get("height", 1080)
    fps = raw.get("fps", 24)
    if any(type(v) is not int or v <= 0 for v in (width, height, fps)) or width % 2 or height % 2:
        raise ValueError("Use positive integer dimensions and fps. MP4 dimensions must be even.")
    hold = number(raw.get("endHold", 0))
    if hold < 0:
        raise ValueError("endHold must be nonnegative")
    marker = raw.get("marker", True)
    if not isinstance(marker, bool):
        raise ValueError("marker must be a boolean")
    default_font = font_override or raw.get("font")
    camera = [tuple(map(number, frame)) for frame in raw.get("camera", [[0, width / 2, height / 2, 1]])]
    if any(len(frame) != 4 for frame in camera):
        raise ValueError("Each camera keyframe needs [time, centerX, centerY, zoom]")
    if not camera or camera[0][0] != 0 or any(z <= 0 for _, _, _, z in camera):
        raise ValueError("Camera needs a keyframe at zero and positive zoom values")
    if any(a[0] >= b[0] for a, b in zip(camera, camera[1:])):
        raise ValueError("Camera times must increase")
    glyphs = read_json(Path(__file__).with_name("glyphs.json"))
    events = []
    for index, raw_event in enumerate(raw["events"]):
        try:
            events.append(build_event(raw_event, glyphs, default_font, board_dir))
        except (AttributeError, KeyError, TypeError, ValueError) as error:
            raise ValueError(f"events[{index}]: {error}") from error
    if not events:
        raise ValueError("Add at least one drawing event")
    return Board(width, height, fps, hold, camera, events, marker)


@dataclass
class Board:
    width: int
    height: int
    fps: int
    hold: float
    camera: list
    events: list
    marker: bool

    def __post_init__(self):
        gradient = Image.new("RGB", (32, 1))
        gradient.putdata([
            tuple(round(mix(edge, center, math.sin(i / 31 * math.pi)))
                  for edge, center in zip((246, 246, 241), (255, 254, 249)))
            for i in range(32)
        ])
        self.background = gradient.resize(
            (self.width * SUPERSAMPLE, self.height * SUPERSAMPLE), Image.Resampling.BILINEAR
        )
        self._label_cache = {}
        self._image_cache = {}

    def _get_text_layout(self, label, font_size):
        key = (label.text, str(label.font_path), font_size, label.direction, label.align)
        cached = self._label_cache.get(key)
        if cached is None:
            if len(self._label_cache) >= 256:
                self._label_cache.clear()
            cached = render_text_layout(label.text, label.font_path, font_size, label.direction, label.align)
            self._label_cache[key] = cached
        return cached

    def _get_image(self, reveal, target_w, target_h):
        key = (str(reveal.path), target_w, target_h)
        cached = self._image_cache.get(key)
        if cached is None:
            if len(self._image_cache) >= 64:
                self._image_cache.clear()
            with Image.open(reveal.path) as src:
                img = src.convert("RGBA")
                img.thumbnail((target_w, target_h), Image.Resampling.LANCZOS)
                cached = img
                self._image_cache[key] = cached
        return cached

    def _draw_image_reveal(self, image, event, u, project, zoom):
        reveal = event.image_reveal
        target_w = max(1, round(reveal.width * zoom * SUPERSAMPLE))
        target_h = max(1, round(reveal.height * zoom * SUPERSAMPLE))
        img = self._get_image(reveal, target_w, target_h)
        iw, ih = img.size
        sx, sy = project([reveal.at])[0]
        ox = round(sx + (target_w - iw) / 2)
        oy = round(sy + (target_h - ih) / 2)
        eased = ease(u)
        if eased >= 1:
            image.paste(img, (ox, oy), img)
            return None
        vis_w = max(1, min(iw, round(eased * iw)))
        if reveal.direction == "rtl":
            x0 = iw - vis_w
            crop = img.crop((x0, 0, iw, ih))
            image.paste(crop, (ox + x0, oy), crop)
        else:
            crop = img.crop((0, 0, vis_w, ih))
            image.paste(crop, (ox, oy), crop)
        return None

    def _draw_text_label(self, image, event, u, project, zoom):
        label = event.text_label
        font_size = max(8, round(label.height * zoom * SUPERSAMPLE))
        lines, max_w, _ = self._get_text_layout(label, font_size)
        if not lines:
            return None
        sx, sy = project([label.at])[0]
        if label.align == "right":
            ox = round(sx - max_w)
        elif label.align == "center":
            ox = round(sx - max_w / 2)
        else:
            ox = round(sx)
        oy = round(sy)

        total_span = sum(w for _, _, _, w, _, _ in lines)
        remaining = u * total_span
        pen = None
        for mask, lx, ly, lw, lh, col_y in lines:
            if remaining <= 0:
                break
            if u >= 1 or remaining >= lw:
                dx, dy = ox + lx, oy + ly
                image.paste(event.color, (dx, dy, dx + lw, dy + lh), mask)
                remaining -= lw
                continue
            vis_w = max(1, min(lw, round(remaining)))
            if label.direction == "rtl":
                x0 = lw - vis_w
                crop = mask.crop((x0, 0, lw, lh))
                dx, dy = ox + lx + x0, oy + ly
                image.paste(event.color, (dx, dy, dx + vis_w, dy + lh), crop)
                pen = ((dx, dy + col_y[x0]), event.color)
            else:
                crop = mask.crop((0, 0, vis_w, lh))
                dx, dy = ox + lx, oy + ly
                image.paste(event.color, (dx, dy, dx + vis_w, dy + lh), crop)
                pen = ((dx + vis_w - 1, dy + col_y[vis_w - 1]), event.color)
            remaining = 0
        return pen

    def view(self, t):
        for a, b in zip(self.camera, self.camera[1:]):
            if t < b[0]:
                u = ease(max(0, (t - a[0]) / (b[0] - a[0])))
                return tuple(mix(left, right, u) for left, right in zip(a[1:], b[1:]))
        return self.camera[-1][1:]

    def frame(self, t, scale=1.0):
        image = self.background.copy()
        draw = ImageDraw.Draw(image, "RGBA")
        cx, cy, zoom = self.view(t)

        def project(vertices):
            return [((self.width / 2 + (x - cx) * zoom) * SUPERSAMPLE,
                     (self.height / 2 + (y - cy) * zoom) * SUPERSAMPLE) for x, y in vertices]

        pen = None
        for event in self.events:
            if t <= event.start or (event.erase is not None and t >= event.erase):
                continue
            u = min(1, (t - event.start) / (event.end - event.start))
            if event.fill:
                draw.polygon(project(event.fill), fill=(*event.color, round(255 * ease(u))))
                continue
            if event.image_reveal:
                self._draw_image_reveal(image, event, u, project, zoom)
                continue
            if event.text_label:
                label_pen = self._draw_text_label(image, event, u, project, zoom)
                if u < 1 and label_pen:
                    pen = label_pen
                continue
            lengths = [path.distances[-1] for path in event.paths]
            remaining = u * sum(lengths)
            line_width = max(1, round(event.width * zoom * SUPERSAMPLE))
            for path, length in zip(event.paths, lengths):
                if remaining <= 0:
                    break
                coords = project(path.prefix(min(length, remaining)))
                draw.line(coords, fill=event.color, width=line_width, joint="curve")
                radius = line_width / 2
                for x, y in (coords[0], coords[-1]):
                    draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=event.color)
                remaining -= length
                if u < 1:
                    pen = (coords[-1], event.color)
        if self.marker and pen:
            self.draw_marker(draw, *pen)
        out_w = max(2, int(round(self.width * scale)) & ~1)
        out_h = max(2, int(round(self.height * scale)) & ~1)
        return image.resize((out_w, out_h), Image.Resampling.LANCZOS)

    def draw_marker(self, draw, tip, ink):
        x, y = tip
        size = max(0.3, min(self.width, self.height) / 1080) * SUPERSAMPLE
        tilt = min(1, max(0, (y / (self.height * SUPERSAMPLE) - 0.12) / 0.15))
        heading = mix(0.19, -0.82, ease(tilt))
        cosine, sine = math.cos(heading), math.sin(heading)

        def part(vertices):
            return [(x + size * (px * cosine - py * sine), y + size * (px * sine + py * cosine))
                    for px, py in vertices]

        draw.polygon(part([(12, 8), (104, 8), (105, 18), (18, 17)]), fill=(38, 51, 58, 40))
        draw.polygon(part([(0, 0), (17, -7), (18, 7)]), fill=ink)
        draw.polygon(part([(15, -8), (101, -8), (105, -5), (105, 5), (101, 8), (15, 8)]),
                     fill=(247, 250, 250), outline=(159, 176, 184))
        draw.polygon(part([(19, -7), (27, -7), (27, 7), (19, 7)]), fill=ink)
        draw.polygon(part([(90, -7), (101, -7), (101, 7), (90, 7)]), fill=ink)

    def frame_count(self, audio_seconds):
        duration = audio_seconds + Decimal(str(self.hold))
        count = int((duration * self.fps).to_integral_value(rounding=ROUND_CEILING))
        last_change = max(self.camera[-1][0], *(max(event.end, event.erase or 0) for event in self.events))
        if last_change > (count - 1) / self.fps + 1e-9:
            raise ValueError(f"Action at {last_change:g}s falls after the last video frame. Adjust its timing or endHold.")
        return count


def audio_duration(file, ffprobe_bin="ffprobe"):
    result = subprocess.run(
        [ffprobe_bin, "-v", "error", "-select_streams", "a:0", "-show_entries",
         "stream=duration:format=duration", "-of", "json", str(file)],
        check=True, capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    data = json.loads(result.stdout)
    if not data.get("streams"):
        raise ValueError(f"No audio stream found in {file}")
    for raw in (data["streams"][0].get("duration"), data.get("format", {}).get("duration")):
        if raw and raw != "N/A":
            duration = Decimal(raw)
            if duration.is_finite() and duration > 0:
                return duration
    raise ValueError(f"Could not determine the duration of {file}")


def export(board, audio, output, count, ffmpeg_bin="ffmpeg", progress_json=False):
    if output.suffix.lower() != ".mp4":
        raise ValueError("The render output needs an .mp4 extension")
    if output.exists():
        raise FileExistsError(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        encoded = Path(folder) / "encoded.mp4"
        args = [
            ffmpeg_bin, "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{board.width}x{board.height}", "-framerate", str(board.fps), "-i", "pipe:0",
            "-i", str(audio), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-threads", "2",
            "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
            "-af", "asetpts=PTS-STARTPTS", "-movflags", "+faststart", str(encoded),
        ]
        with subprocess.Popen(args, stdin=subprocess.PIPE) as process:
            try:
                with process.stdin as stream:
                    for frame in range(count):
                        if _CANCELLED:
                            raise InterruptedError("تم إلغاء عملية التصدير")
                        stream.write(board.frame(frame / board.fps).tobytes())
                        if progress_json:
                            print(
                                json.dumps({"event": "progress", "frame": frame + 1, "total": count}),
                                flush=True,
                            )
            except BrokenPipeError:
                pass
            except InterruptedError:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                raise
            if process.wait() != 0:
                raise ValueError("FFmpeg could not encode this film. See its error above.")
        # Claim the target only after encoding, so concurrent exports cannot replace one another.
        output.touch(exist_ok=False)
        try:
            encoded.replace(output)
        except OSError:
            output.unlink()
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("check", "frame", "render"):
        cmd = commands.add_parser(name)
        cmd.add_argument("board", type=Path)
        cmd.add_argument("--font", type=str, default=None)
        cmd.add_argument("--ffprobe", type=str, default="ffprobe")
        if name == "render":
            cmd.add_argument("--ffmpeg", type=str, default="ffmpeg")
            cmd.add_argument("--progress-json", action="store_true")
        if name != "frame":
            cmd.add_argument("--voiceover", type=Path, required=name == "render")
        if name != "check":
            cmd.add_argument("--output", type=Path, required=True)
        if name == "frame":
            cmd.add_argument("--time", type=float, required=True)
            cmd.add_argument("--scale", type=float, default=1.0)
            cmd.add_argument("--overwrite", action="store_true")

    measure = commands.add_parser("measure")
    measure.add_argument("--text", type=str, required=True)
    measure.add_argument("--height", type=float, required=True)
    measure.add_argument("--direction", choices=("rtl", "ltr"), default="rtl")
    measure.add_argument("--align", choices=("left", "center", "right"), default="right")
    measure.add_argument("--font", type=str, default=None)

    args = parser.parse_args()
    try:
        if args.command == "measure":
            font_path = resolve_font(args.font)
            font_size = max(8, round(number(args.height)))
            lines, max_w, total_h = render_text_layout(
                args.text, font_path, font_size, args.direction, args.align
            )
            print(json.dumps({
                "width": max_w,
                "height": total_h,
                "lines": len(lines),
                "fontSize": font_size,
                "fontPath": str(font_path),
            }, ensure_ascii=False))
            return

        board_raw = read_json(args.board)
        board = compile_board(board_raw, font_override=args.font, board_dir=args.board.parent.resolve())
        if args.command == "frame":
            if number(args.time) < 0:
                raise ValueError("Frame time must be nonnegative")
            scale = number(args.scale)
            if scale <= 0 or scale > 2:
                raise ValueError("Scale must be between 0 and 2")
            args.output.parent.mkdir(parents=True, exist_ok=True)
            mode = "wb" if args.overwrite else "xb"
            with args.output.open(mode) as stream:
                board.frame(args.time, scale=scale).save(stream, format="PNG")
            return
        count = board.frame_count(audio_duration(args.voiceover, args.ffprobe)) if args.voiceover else None
        if args.command == "render":
            export(board, args.voiceover, args.output, count, args.ffmpeg, args.progress_json)
        details = f", {count} frames" if count is not None else ""
        if getattr(args, "progress_json", False):
            print(json.dumps({
                "event": "done",
                "width": board.width,
                "height": board.height,
                "fps": board.fps,
                "frames": count,
                "events": len(board.events),
            }), flush=True)
        else:
            print(f"{board.width}x{board.height} at {board.fps} fps{details}, {len(board.events)} drawing events")
    except InterruptedError as error:
        if getattr(args, "progress_json", False):
            print(json.dumps({"event": "cancelled", "message": str(error)}, ensure_ascii=False), flush=True)
        parser.exit(130, f"{error}\n")
    except (AttributeError, KeyError, OSError, TypeError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
