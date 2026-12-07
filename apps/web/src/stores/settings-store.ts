import type { Lang, SyncMode } from "@musicbutler/shared";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * What a sync times. `line` writes one `[mm:ss.xx]` tag per line. `word` also
 * writes a `<mm:ss.xx>` tag per word (enhanced LRC).
 */
export const SYNC_TYPES = ["line", "word"] as const;
export type SyncType = (typeof SYNC_TYPES)[number];

/**
 * The user's settings (the Settings screen). They are preferences of this
 * browser, not of the library, so they persist in localStorage and never
 * reach the server.
 */
type SettingsState = {
	/**
	 * Where a lyrics sync runs. `browser` is the default: the models run in this
	 * page, so the server only serves the audio and saves the result.
	 */
	syncMode: SyncMode;
	setSyncMode: (mode: SyncMode) => void;

	/**
	 * The language the Lyrics Sync screen selects when it opens. `null` selects
	 * the first language that has a model.
	 */
	defaultLang: Lang | null;
	setDefaultLang: (lang: Lang | null) => void;

	/** What a sync times. `line` is the default. */
	syncType: SyncType;
	setSyncType: (type: SyncType) => void;
};

/** Bump when the shape changes, and give `persist` a `migrate`. */
const VERSION = 2;

type Persisted = Pick<SettingsState, "syncMode" | "defaultLang" | "syncType">;

export const useSettingsStore = create<SettingsState>()(
	persist(
		(set) => ({
			syncMode: "browser",
			setSyncMode: (syncMode) => set({ syncMode }),
			defaultLang: null,
			setDefaultLang: (defaultLang) => set({ defaultLang }),
			syncType: "line",
			setSyncType: (syncType) => set({ syncType }),
		}),
		{
			name: "musicbutler-settings",
			version: VERSION,
			storage: createJSONStorage(() => localStorage),
			partialize: ({ syncMode, defaultLang, syncType }): Persisted => ({
				syncMode,
				defaultLang,
				syncType,
			}),
			// Version 1 had no sync type. It gets the default.
			migrate: (persisted, version) => {
				const state = (persisted ?? {}) as Partial<Persisted>;
				if (version < 2) return { ...state, syncType: "line" } as Persisted;
				return state as Persisted;
			},
		},
	),
);
