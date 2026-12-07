import {
	ActionIcon,
	Box,
	Button,
	Group,
	Paper,
	Skeleton,
	Slider,
	Text,
	Tooltip,
	useComputedColorScheme,
} from "@mantine/core";
import { useElementSize, useMergedRef } from "@mantine/hooks";
import { locateTimeTags, retimeChanges, type TextChange } from "@musicbutler/lrc";
import {
	IconArrowBackUp,
	IconArrowForwardUp,
	IconChevronDown,
	IconChevronRight,
	IconInfoCircle,
	IconLock,
	IconZoomIn,
	IconZoomOut,
} from "@tabler/icons-react";
import {
	type FunctionComponent,
	type KeyboardEvent,
	type PointerEvent,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { formatClock } from "@/lib/format";
import { useLyricsSyncStore } from "@/stores/lyrics-sync-store";
import {
	AUTOSCROLL_SUSPEND_MS,
	TIMELINE_NUDGE_SECONDS,
	TIMELINE_SNAP_PX,
	TIMELINE_ZOOM_MAX,
	TIMELINE_ZOOM_MIN,
} from "../constants";
import { findActiveLine } from "../helpers/active-line";
import {
	buildTimeline,
	moveEdits,
	rulerStep,
	type TimelineLine,
	type TimelineTarget,
	targetBounds,
	targetStart,
	timelineSeconds,
	toCentiseconds,
} from "../helpers/timeline";
import { peakBetween, type Waveform } from "../helpers/waveform";
import { useAudioClock } from "../hooks/use-audio-clock";
import { useWaveform } from "../hooks/use-waveform";
import classes from "./LyricTimeline.module.css";

/** Heights of the lanes, in pixels, from the top. */
const RULER_H = 20;
const WAVE_H = 52;
const LINE_H = 32;
const WORD_H = 26;
const BOTTOM_PAD = 4;

/** A drag moves a clip only after the pointer travels this far, so a click stays a click. */
const DRAG_THRESHOLD_PX = 3;

const HINT =
	"Select a clip to go to its time. Drag a clip to change its time. Hold Alt to stop the snap to the playhead. The arrow keys move the selected clip by 10 ms, and by 100 ms with Shift.";

type Props = {
	/** The editor text. The timeline reads its tags and follows unsaved edits. */
	text: string;
	audioRef: RefObject<HTMLAudioElement | null>;
	audioPath: string;
	durationSeconds: number | undefined;
	/** True while the editor is read only. The clips then only seek. */
	disabled: boolean;
	/** Apply the changes to the editor as one undoable step. */
	onRetime: (changes: TextChange[]) => void;
	onUndo: () => void;
	onRedo: () => void;
};

type Drag = {
	target: TimelineTarget;
	pointerId: number;
	startX: number;
	baseStart: number;
	start: number;
	moved: boolean;
};

type Colors = { scheme: string; dimmed: string; border: string; marker: string; font: string };

/**
 * A timeline like the one in a video editor, under the editor. It opens when
 * the text has at least one timed line. Each line tag is a clip on the line
 * track and each word tag is a clip on the word track. A drag or an arrow key
 * moves the tag in the editor text, as one step of the editor's undo history.
 * The ruler and the waveform are drawn on one canvas. Selecting the ruler or
 * the waveform seeks, and a drag there scrubs.
 */
export const LyricTimeline: FunctionComponent<Props> = ({
	text,
	audioRef,
	audioPath,
	durationSeconds,
	disabled,
	onRetime,
	onUndo,
	onRedo,
}) => {
	const open = useLyricsSyncStore((s) => s.timelineOpen);
	const setOpen = useLyricsSyncStore((s) => s.setTimelineOpen);
	const pps = useLyricsSyncStore((s) => s.timelineZoom);
	const setZoom = useLyricsSyncStore((s) => s.setTimelineZoom);
	const scheme = useComputedColorScheme("light");

	const tags = useMemo(() => locateTimeTags(text), [text]);
	const unlocked = tags.length > 0;
	const shown = open && unlocked;
	const baseLines = useMemo(() => buildTimeline(tags, durationSeconds), [tags, durationSeconds]);
	const total = timelineSeconds(baseLines, durationSeconds);

	// A drag shows through `preview` and changes the text only when it ends.
	const [preview, setPreview] = useState<{ target: TimelineTarget; start: number } | null>(null);
	const lines = useMemo(() => {
		if (!preview) return baseLines;
		const edits = moveEdits(baseLines, preview.target, preview.start, total);
		return buildTimeline(tags, durationSeconds, new Map(edits.map((e) => [e.from, e.seconds])));
	}, [baseLines, preview, tags, durationSeconds, total]);
	const hasWords = lines.some((l) => l.words.length > 0);

	const [selected, setSelected] = useState<string | null>(null);
	const [activeKey, setActiveKey] = useState<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new song starts with no selection
	useEffect(() => setSelected(null), [audioPath]);

	const waveform = useWaveform(audioPath, shown);

	const { ref: sizeRef, width: viewWidth } = useElementSize<HTMLDivElement>();
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const mergedScrollerRef = useMergedRef(sizeRef, scrollerRef);
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const playheadRef = useRef<HTMLDivElement>(null);

	// Read by the audio clock and the wheel handler, which must not rebind on every render.
	const ppsRef = useRef(pps);
	ppsRef.current = pps;
	const linesRef = useRef<TimelineLine[]>(lines);
	linesRef.current = lines;
	const startsRef = useRef<Float64Array>(new Float64Array());
	startsRef.current = useMemo(() => Float64Array.from(lines, (l) => l.start), [lines]);

	const playheadTime = useRef(0);
	const activeRef = useRef<string | null>(null);
	const dragRef = useRef<Drag | null>(null);
	const suppressClick = useRef(false);
	const scrubPointer = useRef<number | null>(null);
	const followSuspendedUntil = useRef(0);
	const expectedScroll = useRef<number | null>(null);
	const zoomAnchor = useRef<{ time: number; x: number } | null>(null);
	const colors = useRef<Colors | null>(null);
	const drawFrame = useRef(0);

	const contentWidth = Math.max(viewWidth, Math.ceil(total * pps) + 24);
	const contentHeight = RULER_H + WAVE_H + LINE_H + (hasWords ? WORD_H : 0) + BOTTOM_PAD;

	/** Scrolls the view, and marks the scroll as the app's own so it does not stop the follow. */
	const scrollTo = useCallback((el: HTMLElement, left: number) => {
		const clamped = Math.max(0, left);
		expectedScroll.current = clamped;
		el.scrollLeft = clamped;
	}, []);

	const draw = useCallback(() => {
		const canvas = canvasRef.current;
		const scroller = scrollerRef.current;
		if (!canvas || !scroller || viewWidth === 0) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		const dpr = window.devicePixelRatio || 1;
		const height = RULER_H + WAVE_H;
		if (canvas.width !== Math.round(viewWidth * dpr) || canvas.height !== height * dpr) {
			canvas.width = Math.round(viewWidth * dpr);
			canvas.height = height * dpr;
			canvas.style.width = `${viewWidth}px`;
			canvas.style.height = `${height}px`;
		}
		if (colors.current?.scheme !== scheme) colors.current = resolveColors(canvas, scheme);
		const c = colors.current;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, viewWidth, height);
		const left = scroller.scrollLeft;
		const zoom = ppsRef.current;

		// The ruler.
		ctx.fillStyle = c.border;
		ctx.fillRect(0, RULER_H - 1, viewWidth, 1);
		ctx.font = `10px ${c.font}`;
		ctx.textBaseline = "top";
		const step = rulerStep(zoom);
		const first = Math.floor(left / zoom / step);
		for (let i = first; i * step * zoom - left < viewWidth; i++) {
			const t = i * step;
			const x = Math.round(t * zoom - left);
			ctx.fillStyle = c.border;
			ctx.fillRect(x, RULER_H - 6, 1, 5);
			ctx.fillStyle = c.dimmed;
			ctx.fillText(rulerLabel(t, step), x + 3, 3);
		}

		// The waveform, mirrored on the middle line.
		const mid = RULER_H + WAVE_H / 2;
		ctx.fillStyle = c.border;
		ctx.fillRect(0, Math.round(mid), viewWidth, 1);
		const wf: Waveform | undefined = waveform.data;
		if (wf) {
			ctx.fillStyle = c.dimmed;
			ctx.globalAlpha = 0.7;
			const half = WAVE_H / 2 - 3;
			for (let x = 0; x < viewWidth; x++) {
				const t0 = (left + x) / zoom;
				const h = Math.max(0.5, peakBetween(wf, t0, t0 + 1 / zoom) * half);
				ctx.fillRect(x, mid - h, 1, h * 2);
			}
			ctx.globalAlpha = 1;
		}

		// A mark at the start of each line, so a line can be set against the waveform.
		ctx.fillStyle = c.marker;
		ctx.globalAlpha = 0.6;
		for (const line of linesRef.current) {
			const x = Math.round(line.start * zoom - left);
			if (x < -1 || x > viewWidth) continue;
			ctx.fillRect(x, RULER_H, 1, WAVE_H);
		}
		ctx.globalAlpha = 1;
	}, [viewWidth, scheme, waveform.data]);

	// Redraw after every change that the canvas shows. `lines` and `pps` are read through refs.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the listed values change the picture
	useLayoutEffect(() => {
		if (shown) draw();
	}, [draw, shown, lines, pps]);

	// Keep the time under the pointer (or the playhead) in place across a zoom.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs after the zoom renders
	useLayoutEffect(() => {
		const el = scrollerRef.current;
		const anchor = zoomAnchor.current;
		zoomAnchor.current = null;
		if (el && anchor) scrollTo(el, anchor.time * pps - anchor.x);
		const playhead = playheadRef.current;
		if (playhead) playhead.style.transform = `translateX(${playheadTime.current * pps}px)`;
		if (shown) draw();
	}, [pps, shown]);

	const zoomAt = useCallback(
		(next: number, anchorX: number) => {
			const el = scrollerRef.current;
			const clamped = Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, next));
			if (el) zoomAnchor.current = { time: (el.scrollLeft + anchorX) / ppsRef.current, x: anchorX };
			// Several wheel events can arrive before the next render.
			ppsRef.current = clamped;
			setZoom(clamped);
		},
		[setZoom],
	);

	/** The playhead when it is in view, else the middle of the view. */
	const zoomAnchorX = () => {
		const el = scrollerRef.current;
		if (!el) return 0;
		const x = playheadTime.current * ppsRef.current - el.scrollLeft;
		return x >= 0 && x <= el.clientWidth ? x : el.clientWidth / 2;
	};

	// Ctrl or Cmd with the wheel zooms. A plain wheel scrolls the timeline sideways.
	// The listener is not passive, because it must stop the page from scrolling.
	useEffect(() => {
		const el = scrollerRef.current;
		if (!el || !shown) return;
		const onWheel = (e: WheelEvent) => {
			if (e.ctrlKey || e.metaKey) {
				e.preventDefault();
				const x = e.clientX - el.getBoundingClientRect().left;
				zoomAt(ppsRef.current * Math.exp(-e.deltaY * 0.0025), x);
				return;
			}
			followSuspendedUntil.current = performance.now() + AUTOSCROLL_SUSPEND_MS;
			if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
			const max = el.scrollWidth - el.clientWidth;
			// At either end the wheel goes back to the page.
			if ((e.deltaY > 0 && el.scrollLeft >= max) || (e.deltaY < 0 && el.scrollLeft <= 0)) return;
			e.preventDefault();
			el.scrollLeft += e.deltaY;
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, [shown, zoomAt]);

	const onScroll = () => {
		const el = scrollerRef.current;
		if (!el) return;
		if (expectedScroll.current !== null && Math.abs(el.scrollLeft - expectedScroll.current) < 2) {
			expectedScroll.current = null;
		} else {
			// The user moved the view. The view stops following the playhead for a while.
			followSuspendedUntil.current = performance.now() + AUTOSCROLL_SUSPEND_MS;
		}
		cancelAnimationFrame(drawFrame.current);
		drawFrame.current = requestAnimationFrame(draw);
	};

	const onTick = useCallback(
		(t: number) => {
			playheadTime.current = t;
			const playhead = playheadRef.current;
			if (playhead) playhead.style.transform = `translateX(${t * ppsRef.current}px)`;

			const index = findActiveLine(startsRef.current, t);
			const key = linesRef.current[index]?.key ?? null;
			if (key !== activeRef.current) {
				activeRef.current = key;
				setActiveKey(key);
			}

			// While the song plays, the view turns the page when the playhead reaches the edge.
			const el = scrollerRef.current;
			const audio = audioRef.current;
			if (!el || !audio || audio.paused || dragRef.current) return;
			if (performance.now() < followSuspendedUntil.current) return;
			const x = t * ppsRef.current;
			if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 24) {
				scrollTo(el, x - el.clientWidth * 0.15);
			}
		},
		[audioRef, scrollTo],
	);
	useAudioClock(audioRef, onTick);

	const seek = (t: number) => {
		const audio = audioRef.current;
		if (!audio) return;
		audio.currentTime = Math.max(0, Math.min(t, total));
	};

	const timeAt = (clientX: number) => {
		const el = scrollerRef.current;
		if (!el) return 0;
		return (clientX - el.getBoundingClientRect().left + el.scrollLeft) / pps;
	};

	const retime = (target: TimelineTarget, start: number) => {
		const changes = retimeChanges(text, moveEdits(baseLines, target, start, total));
		if (changes.length > 0) onRetime(changes);
	};

	// The empty parts of the timeline: a mouse or a pen scrubs, and a tap seeks.
	const onBackgroundPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
		setSelected(null);
		if (e.pointerType === "touch") return;
		scrubPointer.current = e.pointerId;
		e.currentTarget.setPointerCapture(e.pointerId);
		seek(timeAt(e.clientX));
	};
	const onBackgroundPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		if (scrubPointer.current === e.pointerId) seek(timeAt(e.clientX));
	};
	const onBackgroundPointerUp = (e: PointerEvent<HTMLDivElement>) => {
		if (scrubPointer.current === e.pointerId) {
			scrubPointer.current = null;
			return;
		}
		if (e.pointerType === "touch" && !(e.target as HTMLElement).closest("button")) {
			seek(timeAt(e.clientX));
		}
	};

	const onClipPointerDown = (e: PointerEvent<HTMLButtonElement>, target: TimelineTarget) => {
		if (e.button !== 0) return;
		suppressClick.current = false;
		if (disabled) return;
		const start = targetStart(baseLines, target);
		if (start === null) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		dragRef.current = {
			target,
			pointerId: e.pointerId,
			startX: e.clientX,
			baseStart: start,
			start,
			moved: false,
		};
	};

	const onClipPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		const dx = e.clientX - drag.startX;
		if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
		if (!drag.moved) setSelected(drag.target.key);
		drag.moved = true;
		let start = drag.baseStart + dx / pps;
		if (!e.altKey && Math.abs(start - playheadTime.current) * pps <= TIMELINE_SNAP_PX) {
			start = playheadTime.current;
		}
		const bounds = targetBounds(baseLines, drag.target, total);
		if (bounds) start = Math.min(bounds[1], Math.max(bounds[0], start));
		drag.start = toCentiseconds(start);
		setPreview({ target: drag.target, start: drag.start });
	};

	const finishDrag = (commit: boolean) => {
		const drag = dragRef.current;
		dragRef.current = null;
		setPreview(null);
		if (!drag?.moved) return;
		// The browser sends a click after the drag. It must not seek.
		suppressClick.current = true;
		if (commit && drag.start !== drag.baseStart) retime(drag.target, drag.start);
	};

	const onClipClick = (target: TimelineTarget) => {
		if (suppressClick.current) {
			suppressClick.current = false;
			return;
		}
		setSelected(target.key);
		const start = targetStart(baseLines, target);
		if (start !== null) seek(start);
	};

	const onKeyDown = (e: KeyboardEvent<HTMLElement>, target: TimelineTarget) => {
		const mod = e.metaKey || e.ctrlKey;
		const key = e.key.toLowerCase();
		if (mod && key === "z") {
			e.preventDefault();
			if (e.shiftKey) onRedo();
			else onUndo();
			return;
		}
		if (mod && key === "y") {
			e.preventDefault();
			onRedo();
			return;
		}
		if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
		e.preventDefault();
		setSelected(target.key);
		const start = targetStart(baseLines, target);
		if (disabled || start === null) return;
		const sign = e.key === "ArrowLeft" ? -1 : 1;
		retime(target, start + sign * TIMELINE_NUDGE_SECONDS * (e.shiftKey ? 10 : 1));
	};

	const clipProps = (target: TimelineTarget, start: number) => ({
		onPointerDown: (e: PointerEvent<HTMLButtonElement>) => onClipPointerDown(e, target),
		onPointerMove: onClipPointerMove,
		onPointerUp: () => finishDrag(true),
		onPointerCancel: () => finishDrag(false),
		onLostPointerCapture: () => finishDrag(false),
		onClick: () => onClipClick(target),
		onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => onKeyDown(e, target),
		"aria-describedby": "timeline-hint",
		"aria-pressed": selected === target.key,
		title: `${formatClock(start)}`,
	});

	const clipClass = (key: string, extra: string) =>
		[
			classes.clip,
			extra,
			selected === key && classes.selected,
			preview?.target.key === key && classes.dragging,
			disabled && classes.readOnly,
		]
			.filter(Boolean)
			.join(" ");

	const badge = (() => {
		const key = preview?.target.key ?? selected;
		if (!key) return null;
		for (const line of lines) {
			if (line.key === key) return line.start;
			const word = line.words.find((w) => w.key === key);
			if (word) return word.start;
		}
		return null;
	})();

	return (
		<Paper withBorder style={{ flexShrink: 0 }}>
			<Group
				gap="xs"
				px="sm"
				py={6}
				wrap="nowrap"
				style={
					shown ? { borderBottom: "1px solid var(--mantine-color-default-border)" } : undefined
				}
			>
				<ActionIcon
					variant="subtle"
					color="gray"
					size="sm"
					onClick={() => setOpen(!open)}
					disabled={!unlocked}
					aria-expanded={shown}
					aria-controls="lyric-timeline"
					aria-label={open ? "Close the timeline" : "Open the timeline"}
				>
					{shown ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
				</ActionIcon>
				<Text fz="sm" fw={500}>
					Timeline
				</Text>
				{!unlocked ? (
					<Group gap={4} wrap="nowrap" miw={0}>
						<IconLock size={14} color="var(--mantine-color-dimmed)" style={{ flexShrink: 0 }} />
						<Text fz="xs" c="dimmed" truncate>
							The timeline opens when the lyrics have timestamps.
						</Text>
					</Group>
				) : (
					shown && (
						<>
							<Tooltip label={HINT} multiline w={300} withArrow>
								<IconInfoCircle
									size={16}
									color="var(--mantine-color-dimmed)"
									aria-label="How to use the timeline"
									style={{ flexShrink: 0 }}
								/>
							</Tooltip>
							<Group gap={4} ml="auto" wrap="nowrap">
								<Tooltip label="Undo">
									<ActionIcon
										variant="subtle"
										color="gray"
										size="sm"
										onClick={onUndo}
										disabled={disabled}
										aria-label="Undo"
									>
										<IconArrowBackUp size={16} />
									</ActionIcon>
								</Tooltip>
								<Tooltip label="Redo">
									<ActionIcon
										variant="subtle"
										color="gray"
										size="sm"
										onClick={onRedo}
										disabled={disabled}
										aria-label="Redo"
									>
										<IconArrowForwardUp size={16} />
									</ActionIcon>
								</Tooltip>
								<ActionIcon
									variant="subtle"
									color="gray"
									size="sm"
									ml="xs"
									onClick={() => zoomAt(pps / 1.5, zoomAnchorX())}
									disabled={pps <= TIMELINE_ZOOM_MIN}
									aria-label="Zoom out"
								>
									<IconZoomOut size={16} />
								</ActionIcon>
								<Slider
									w={120}
									visibleFrom="sm"
									size="xs"
									label={null}
									thumbLabel="Timeline zoom"
									min={Math.log2(TIMELINE_ZOOM_MIN)}
									max={Math.log2(TIMELINE_ZOOM_MAX)}
									step={0.01}
									value={Math.log2(pps)}
									onChange={(v) => {
										if (Number.isFinite(v)) zoomAt(2 ** v, zoomAnchorX());
									}}
								/>
								<ActionIcon
									variant="subtle"
									color="gray"
									size="sm"
									onClick={() => zoomAt(pps * 1.5, zoomAnchorX())}
									disabled={pps >= TIMELINE_ZOOM_MAX}
									aria-label="Zoom in"
								>
									<IconZoomIn size={16} />
								</ActionIcon>
							</Group>
						</>
					)
				)}
			</Group>

			{shown && (
				<Box id="lyric-timeline" className={classes.viewport}>
					<span id="timeline-hint" hidden>
						{HINT}
					</span>
					<div ref={mergedScrollerRef} className={classes.scroller} onScroll={onScroll}>
						{/* The pointer handlers give the mouse a scrub and a touch screen a tap
						    to seek. The keyboard seeks with the player and the clips. */}
						<div
							className={classes.content}
							style={{ width: contentWidth, height: contentHeight }}
							onPointerDown={onBackgroundPointerDown}
							onPointerMove={onBackgroundPointerMove}
							onPointerUp={onBackgroundPointerUp}
						>
							<canvas ref={canvasRef} className={classes.canvas} />

							<div className={classes.track} style={{ top: RULER_H + WAVE_H, height: LINE_H }}>
								{lines.map((line) => {
									const target: TimelineTarget = { kind: "line", key: line.key };
									return (
										<button
											key={line.key}
											type="button"
											className={clipClass(
												line.key,
												[classes.lineClip, activeKey === line.key && classes.active]
													.filter(Boolean)
													.join(" "),
											)}
											style={{
												left: line.start * pps,
												width: Math.max(4, (line.end - line.start) * pps - 1),
											}}
											aria-label={`Line ${line.sourceLine + 1} at ${formatClock(line.start)}: ${line.text || "instrumental"}`}
											{...clipProps(target, line.start)}
										>
											{line.text || "♪"}
										</button>
									);
								})}
							</div>

							{hasWords && (
								<div
									className={classes.track}
									style={{ top: RULER_H + WAVE_H + LINE_H, height: WORD_H }}
								>
									{lines.flatMap((line) =>
										line.words.map((word) => {
											const target: TimelineTarget = { kind: "word", key: word.key };
											return (
												<button
													key={word.key}
													type="button"
													className={clipClass(word.key, "")}
													style={{
														left: word.start * pps,
														width: Math.max(3, (word.end - word.start) * pps - 1),
													}}
													aria-label={`Word at ${formatClock(word.start)}: ${word.text || "end of line"}`}
													{...clipProps(target, word.start)}
												>
													{word.text}
												</button>
											);
										}),
									)}
								</div>
							)}

							{badge !== null && (
								<span
									className={classes.badge}
									style={{ left: Math.max(0, badge * pps - 1), top: RULER_H + 2 }}
								>
									{formatClock(badge)}
								</span>
							)}

							<div ref={playheadRef} className={classes.playhead} />
						</div>
					</div>

					{waveform.isPending && (
						<div className={classes.waveState} style={{ top: RULER_H + 8, height: WAVE_H - 16 }}>
							<Skeleton h="100%" w="100%" mx="sm" radius="sm" style={{ pointerEvents: "none" }} />
						</div>
					)}
					{waveform.isError && (
						<div className={classes.waveState} style={{ top: RULER_H, height: WAVE_H }}>
							<Group gap="xs" wrap="nowrap">
								<Text fz="xs" c="dimmed">
									The app could not draw the waveform. The timeline still works.
								</Text>
								<Button size="compact-xs" variant="default" onClick={() => void waveform.refetch()}>
									Try again
								</Button>
							</Group>
						</div>
					)}
				</Box>
			)}
		</Paper>
	);
};

/** `m:ss` on a ruler with whole-second steps, `m:ss.xx` on a finer one. */
function rulerLabel(t: number, step: number): string {
	const clock = formatClock(t);
	const short = clock.startsWith("0") ? clock.slice(1) : clock;
	return step >= 1 ? short.slice(0, -3) : short;
}

/**
 * The canvas cannot read a CSS variable, so each token is resolved to a color
 * through the canvas's own style. It is done again when the color scheme
 * changes.
 */
function resolveColors(el: HTMLElement, scheme: string): Colors {
	const resolve = (value: string) => {
		el.style.color = value;
		return getComputedStyle(el).color;
	};
	const colors: Colors = {
		scheme,
		dimmed: resolve("var(--mantine-color-dimmed)"),
		border: resolve("var(--mantine-color-default-border)"),
		marker: resolve("var(--mantine-primary-color-filled)"),
		font: getComputedStyle(el).getPropertyValue("--mantine-font-family-monospace") || "monospace",
	};
	el.style.color = "";
	return colors;
}
