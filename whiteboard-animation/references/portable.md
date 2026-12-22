# Portable whiteboard renderer

Use the bundled renderer for original diagrams, comparisons, maps drawn from supplied data, or other explainers that can be built from strokes, fills, and labels. Copy the whole skill folder. The renderer, its bundled Arabic font (`scripts/fonts/Tajawal-Bold.ttf`), and its hand-drawn glyph data are local. It needs Python 3.10 or newer with Pillow (with `libraqm` enabled, or `arabic-reshaper` + `python-bidi` installed for Arabic shaping), plus `ffmpeg` and `ffprobe` on `PATH`. Use the project's available environment. If a program is missing, identify the specific dependency.

## Build and run a film

1. Probe the voiceover and time its phrases. Save the script and the cues next to the editable board. For each beat decide what to introduce, what to keep in view, and how long viewers need to read it.
2. Use [the diagonal example](../examples/diagonal.json) to see how an Arabic RTL board is structured. Create original artwork for the new script. The example is timed to the three lines «ارسم مستطيلًا. القطر يقسمه إلى مثلثين متساويين. إذن مساحة كل مثلث تساوي نصف مساحة المستطيل.» Use its cue times as an example and time each new board against its own audio.
3. Run the commands below from the skill folder with paths to the current project. Keep the board, script, audio, and final MP4 in the project folder. Rename outputs when iterating so prior versions stay available.

```sh
python scripts/render.py check /path/to/board.json --voiceover /path/to/voiceover.wav
python scripts/render.py frame /path/to/board.json --time 2.4 --output /path/to/frame.png
python scripts/render.py render /path/to/board.json --voiceover /path/to/voiceover.wav --output /path/to/final.mp4
```

`check` validates the board and confirms that the last action fits when given a voiceover. Use `frame` on an early drawing (such as a partly written Arabic label), the middle of a move, and the final hold. Render with the original voiceover and review the film with sound. When the user wants a quick draft, create a smaller version of the canvas with a proportionally narrower camera zoom and the same timing. Check the final MP4 with `ffprobe` before delivery.

## Board format

Use UTF-8 JSON. Coordinates are in board units, with positive X to the right and positive Y down. All times are seconds from the start of the supplied voiceover. For Arabic explainers, start the first cluster on the right side of the board and progress leftward so camera pans and arrows match the RTL reading direction.

| Board key | Meaning |
|---|---|
| `events` | Required array. Earlier entries are painted beneath later entries, even when their time windows overlap. |
| `width`, `height`, `fps` | Export size and frame rate. Defaults are 1920, 1080 and 24. Use even frame dimensions. |
| `camera` | Optional keyframes `[time, centerX, centerY, zoom]`. Begin at time zero. Zoom 1 uses one output pixel per board unit. To hold and then move, repeat the previous camera position at the time when the move should start. |
| `endHold` | Optional seconds of picture after the audio, zero by default. Finish on a readable hold so every last mark is visible. |
| `marker` | Optional boolean, true by default. The nib follows the active stroke tip (or the writing edge of an Arabic label). |
| `font` | Optional default TrueType font path (or filename inside `scripts/fonts/`) for font-rendered labels. Defaults to the bundled `Tajawal-Bold.ttf`. |

Every event has `type`, `from`, and `to` with `0 <= from < to`. Set `color` to a hex color or one of `ink`, `blue`, `accent`, `wash`, and `warm`. `eraseAt` optionally clears that event at the specified time after its reveal.

| Event type | Additional fields |
|---|---|
| `stroke` | `paths` is an array of polylines. A polyline contains at least two `[x, y]` points. Each polyline is a separate pen gesture. Set optional `width` in board units. Sample points along arcs or curves when drawing rounded objects. |
| `fill` | `points` is a polygon with at least three `[x, y]` points. The filled area fades in over the event window. Place fills before the corresponding stroke entries to keep outlines clear. |
| `label` | `text`, `at: [x, y]` (anchor point: top-right for `align: "right"`, top-center for `"center"`, top-left for `"left"`), and `height` for text height. Arabic text (and multi-line text using `\n` or mixed Arabic/English labels) automatically uses the bundled Arabic font with full RTL shaping, defaults to `direction: "rtl"` and `align: "right"`, and reveals right to left. Optional `align` (`"right"`, `"center"`, `"left"`), `direction` (`"rtl"`, `"ltr"`), and `font` override these defaults. Pure ASCII uppercase/digit labels without `font`/`align`/`direction` continue to use the stroke alphabet (`glyphs.json`, which also includes `←` and `→`) with optional `width`. |

Budget enough time for the drawing to finish at the narration cue. If multiple ink events overlap, the marker follows the last active event in the list. Schedule one main gesture at a time unless the overlaps are intentional. Use fills, arrows, and labels to clarify the subject. Give labels and the marker breathing room at the edge of every framing. Use custom Canvas/SVG code for visual requirements beyond these primitives while preserving the same timing and editing workflow.
