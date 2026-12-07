import type { SyncType } from "@/stores/settings-store";

/** Playback speeds offered by the sync checker (docs/PLAN.md §7.6). */
export const PLAYBACK_RATES = [0.75, 1, 1.25] as const;

/** Seek step for ← and → while the player holds focus, in seconds. */
export const SEEK_STEP_SECONDS = 2;

/** Preview offset range and step (docs/PLAN.md §7.6). */
export const OFFSET_MIN_SECONDS = -5;
export const OFFSET_MAX_SECONDS = 5;
export const OFFSET_STEP_SECONDS = 0.01;

/** Auto-scroll of the lyric preview pauses this long after a manual scroll. */
export const AUTOSCROLL_SUSPEND_MS = 3000;

/** Timeline zoom range, in pixels per second. */
export const TIMELINE_ZOOM_MIN = 8;
export const TIMELINE_ZOOM_MAX = 480;

/** A dragged clip snaps to the playhead when it comes this close, in pixels. */
export const TIMELINE_SNAP_PX = 8;

/** ← and → move a selected clip by this much; with Shift, by ten times this. */
export const TIMELINE_NUDGE_SECONDS = 0.01;

/** nuqs key that holds the selected audio path in the URL (docs/PLAN.md §13.6). */
export const SONG_QUERY_KEY = "song";

/**
 * Labels for the stages of a sync job. `download` and `load` happen only when
 * the sync runs in this browser.
 */
export const SYNC_STAGE_LABELS = {
	queued: "In the queue",
	download: "Downloads the models",
	load: "Loads the models",
	decode: "Reads the audio",
	separate: "Isolates the vocals",
	transcribe: "Listens to the audio",
	align: "Aligns the lyrics",
	write: "Writes the .lrc file",
} as const;

export type SyncProgressStage = keyof typeof SYNC_STAGE_LABELS;

/** The two sync types, in the order the controls show them. */
export const SYNC_TYPE_OPTIONS: { value: SyncType; label: string }[] = [
	{ value: "line", label: "Line by line" },
	{ value: "word", label: "Word by word" },
];

export const SYNC_TYPE_HELP: Record<SyncType, string> = {
	line: "The sync writes one [mm:ss.xx] tag for each line.",
	word: "The sync writes a [mm:ss.xx] tag for each line and a <mm:ss.xx> tag for each word (enhanced LRC).",
};
