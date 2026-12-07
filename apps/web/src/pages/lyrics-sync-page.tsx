import { Box, Button, Code, Drawer, Flex, Group, Paper, Stack, Text } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { applyChanges, shiftTimestamps, type TextChange } from "@musicbutler/lrc";
import type { BrowserModel, Lang } from "@musicbutler/shared";
import { IconDeviceFloppy, IconDownload, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { type FunctionComponent, useCallback, useEffect, useRef, useState } from "react";
import {
	type ImportedLyrics,
	ImportLyricsModal,
} from "@/features/lyrics-import/components/ImportLyricsModal";
import { AudioPlayer } from "@/features/lyrics-sync/components/AudioPlayer";
import { ColumnResizer } from "@/features/lyrics-sync/components/ColumnResizer";
import { ConfirmDialog } from "@/features/lyrics-sync/components/ConfirmDialog";
import { DownloadModelsDialog } from "@/features/lyrics-sync/components/DownloadModelsDialog";
import { EditorHeader } from "@/features/lyrics-sync/components/EditorHeader";
import { FileTree, SurfaceError } from "@/features/lyrics-sync/components/FileTree";
import { LanguageSelect } from "@/features/lyrics-sync/components/LanguageSelect";
import { LrcEditor, type LrcEditorHandle } from "@/features/lyrics-sync/components/LrcEditor";
import { LyricPreview } from "@/features/lyrics-sync/components/LyricPreview";
import { LyricTimeline } from "@/features/lyrics-sync/components/LyricTimeline";
import { NoSongSelected } from "@/features/lyrics-sync/components/NoSongSelected";
import { SyncButton } from "@/features/lyrics-sync/components/SyncButton";
import { SyncConfirmDialog } from "@/features/lyrics-sync/components/SyncConfirmDialog";
import { SyncProgress } from "@/features/lyrics-sync/components/SyncProgress";
import { baseNameOf } from "@/features/lyrics-sync/helpers/paths";
import { setHasLrc } from "@/features/lyrics-sync/helpers/set-has-lrc";
import { useLanguages } from "@/features/lyrics-sync/hooks/use-languages";
import { useLrcFile } from "@/features/lyrics-sync/hooks/use-lrc-file";
import { saveErrorMessage, useSaveLrc } from "@/features/lyrics-sync/hooks/use-save-lrc";
import { useSelectedSong } from "@/features/lyrics-sync/hooks/use-selected-song";
import { useSyncJob } from "@/features/lyrics-sync/hooks/use-sync-job";
import { mediaStreamUrl } from "@/lib/axios";
import { notify } from "@/lib/notify";
import { useTRPC, useTRPCClient } from "@/lib/trpc";
import { useLyricsSyncStore } from "@/stores/lyrics-sync-store";
import { useSettingsStore } from "@/stores/settings-store";

const TREE_MIN = 220;
const TREE_MAX = 640;

/**
 * Below this the library cannot sit beside the editor: 320 px of tree plus an
 * editor does not fit on a phone. It becomes a drawer instead.
 */
const NARROW = "(max-width: 768px)";

/**
 * The Lyrics Sync screen (docs/PLAN.md §7.3): the library tree on the left, the
 * editor, the sync checker and the action row on the right. Server data lives in
 * TanStack Query, the selected song in the URL, everything else in the store.
 */
export const LyricsSyncPage: FunctionComponent = () => {
	const trpc = useTRPC();
	const trpcClient = useTRPCClient();
	const queryClient = useQueryClient();
	const [song, setSong] = useSelectedSong();
	const lrc = useLrcFile(song);
	const save = useSaveLrc();
	const languages = useLanguages();

	const buffer = useLyricsSyncStore((s) => s.buffer);
	const bufferPath = useLyricsSyncStore((s) => s.bufferPath);
	const setBuffer = useLyricsSyncStore((s) => s.setBuffer);
	const clearBuffer = useLyricsSyncStore((s) => s.clearBuffer);
	const pendingSwitch = useLyricsSyncStore((s) => s.pendingSwitch);
	const setPendingSwitch = useLyricsSyncStore((s) => s.setPendingSwitch);
	const confirmSyncOpen = useLyricsSyncStore((s) => s.confirmSyncOpen);
	const setConfirmSyncOpen = useLyricsSyncStore((s) => s.setConfirmSyncOpen);
	const conflictOpen = useLyricsSyncStore((s) => s.conflictOpen);
	const setConflictOpen = useLyricsSyncStore((s) => s.setConflictOpen);
	const deleteOpen = useLyricsSyncStore((s) => s.deleteOpen);
	const setDeleteOpen = useLyricsSyncStore((s) => s.setDeleteOpen);
	const isolateVocals = useLyricsSyncStore((s) => s.isolateVocals);
	const setPreviewOffset = useLyricsSyncStore((s) => s.setPreviewOffset);
	const defaultLang = useSettingsStore((s) => s.defaultLang);
	const syncType = useSettingsStore((s) => s.syncType);

	const [treeWidth, setTreeWidth] = useState(320);
	const [duration, setDuration] = useState<number | undefined>(undefined);
	const [lang, setLang] = useState<Lang | null>(null);
	const [importOpen, setImportOpen] = useState(false);
	/** The models to download before a browser sync, while the app asks. */
	const [downloadAsk, setDownloadAsk] = useState<BrowserModel[] | null>(null);
	// `useMediaQuery` is undefined on the first render, before it can measure.
	const isNarrow = useMediaQuery(NARROW) ?? false;
	const [libraryOpen, setLibraryOpen] = useState(false);
	const audioRef = useRef<HTMLAudioElement | null>(null);
	const editorRef = useRef<LrcEditorHandle | null>(null);

	// Start on the default language of the Settings screen when it has a model,
	// else on the first language that has one (docs/PLAN.md §7.5).
	useEffect(() => {
		if (lang !== null || !languages.data) return;
		const { langs } = languages.data;
		const preferred = langs.find((l) => l.code === defaultLang && l.available);
		const first = preferred ?? langs.find((l) => l.available) ?? langs[0];
		if (first) setLang(first.code);
	}, [lang, languages.data, defaultLang]);

	const savedContent = lrc.data?.content ?? "";
	const bufferActive = song !== null && buffer !== null && bufferPath === song;
	const editorText = bufferActive ? buffer : savedContent;
	const dirty = bufferActive && buffer !== savedContent;
	const songSelected = song !== null;

	/** Writes the given content into the lrc.get cache so the editor never flashes stale text. */
	const primeLrcCache = useCallback(
		(audioPath: string, content: string, mtimeMs: number | null) => {
			queryClient.setQueryData(trpc.lrc.get.queryKey({ audioPath }), (old) =>
				old
					? { ...old, content, mtimeMs, exists: mtimeMs !== null }
					: { lrcPath: "", content, mtimeMs, exists: mtimeMs !== null },
			);
		},
		[queryClient, trpc],
	);

	const sync = useSyncJob({
		song,
		onDone: ({ audioPath, content, mtimeMs }) => {
			// The result belongs to the song that was aligned. The user may have
			// moved on, so only touch the editor when that song is still open.
			if (audioPath === song) {
				editorRef.current?.replaceText(content);
				clearBuffer();
			}
			primeLrcCache(audioPath, content, mtimeMs);
			void queryClient.invalidateQueries({ queryKey: trpc.lrc.get.queryKey({ audioPath }) });
			// A finished sync writes the file, so the song now has lyrics.
			setHasLrc(queryClient, trpc.library.tree.queryKey(), audioPath, true);
			notify.success(`The sync finished and saved the lyrics for ${baseNameOf(audioPath)}.`);
		},
		onError: ({ code, message }) => {
			if (code === "CANCELLED") notify.info("You cancelled the sync. The file did not change.");
			else notify.error(message);
		},
	});

	const selectSong = (path: string | null) => {
		clearBuffer();
		setPreviewOffset(0);
		void setSong(path);
		// On a narrow screen the library covers the editor, so close it once the
		// choice is made.
		setLibraryOpen(false);
	};
	/** Applies the unsaved-changes guard. `null` clears the selection. */
	const requestSelect = (path: string | null) => {
		if (path === song) return;
		if (dirty) setPendingSwitch({ toPath: path });
		else selectSong(path);
	};

	const doSave = (content: string, expectedMtimeMs: number | null) => {
		if (!song) return;
		save.mutate(
			{ audioPath: song, content, expectedMtimeMs },
			{
				onSuccess: (result) => {
					primeLrcCache(song, result.action === "deleted" ? "" : content, result.mtimeMs);
					clearBuffer();
					setConflictOpen(false);
					setDeleteOpen(false);
				},
				onError: (error) => {
					if (error.data?.code === "CONFLICT") setConflictOpen(true);
				},
			},
		);
	};
	const onSave = () => doSave(editorText, lrc.data?.mtimeMs ?? null);
	const onOverwrite = async () => {
		if (!song) return;
		try {
			const fresh = await trpcClient.lrc.get.query({ audioPath: song });
			doSave(editorText, fresh.mtimeMs);
		} catch (error) {
			notify.error(error instanceof Error ? error.message : "The app could not read the file.");
		}
	};
	const onReload = () => {
		clearBuffer();
		setConflictOpen(false);
		void lrc.refetch();
	};

	/**
	 * Starts the sync. A sync in this browser that lacks a model asks first, and
	 * `downloadConfirmed` is that yes.
	 */
	const startSync = (downloadConfirmed = false) => {
		if (!song || !lang) return;
		setConfirmSyncOpen(false);
		const missing = sync.missingModels(lang, isolateVocals);
		if (!downloadConfirmed && missing.length > 0) {
			setDownloadAsk(missing);
			return;
		}
		setDownloadAsk(null);
		sync.start({
			audioPath: song,
			lyrics: editorText,
			lang,
			options: { isolateVocals, wordTimestamps: syncType === "word" },
		});
	};

	/** Puts imported words in the editor. The user still has to save them. */
	const onImport = ({ text, synced, source }: ImportedLyrics) => {
		if (!song) return;
		// One transaction, so a wrong import is one undo away.
		editorRef.current?.replaceText(text);
		setBuffer(song, text);
		notify.success(
			synced
				? `The app read timed lyrics from ${source}. Check the timing, then save.`
				: `The app read the lyrics from ${source}. Select Sync lyrics to time them.`,
		);
	};

	const applyOffset = (offset: number) => {
		if (!song) return;
		const next = shiftTimestamps(editorText, offset);
		// One transaction, so the editor's undo reverses the whole shift.
		editorRef.current?.replaceText(next);
		setBuffer(song, next);
	};

	/** A timeline edit: the editor applies it as one undo step, and the buffer follows. */
	const onRetime = (changes: TextChange[]) => {
		if (!song) return;
		editorRef.current?.applyChanges(changes);
		setBuffer(song, applyChanges(editorText, changes));
	};

	return (
		<Flex h="100%" w="100%" mih={0}>
			{isNarrow ? (
				<Drawer
					opened={libraryOpen}
					onClose={() => setLibraryOpen(false)}
					title="Library"
					position="left"
					size="85%"
					padding={0}
					styles={{ body: { height: "calc(100% - 60px)", padding: 0 } }}
				>
					<FileTree selectedPath={song} onSelectAudio={requestSelect} />
				</Drawer>
			) : (
				<>
					<Box
						component="aside"
						w={treeWidth}
						h="100%"
						style={{
							flexShrink: 0,
							borderRight: "1px solid var(--mantine-color-default-border)",
						}}
					>
						<FileTree selectedPath={song} onSelectAudio={requestSelect} />
					</Box>
					{/* The resizer is a pointer drag, which a touch screen has no use for. */}
					<ColumnResizer
						width={treeWidth}
						min={TREE_MIN}
						max={TREE_MAX}
						onChange={setTreeWidth}
						label="Resize library column"
					/>
				</>
			)}

			<Flex component="section" direction="column" flex={1} miw={0}>
				<EditorHeader
					songPath={song}
					dirty={dirty}
					lrcExists={lrc.data?.exists}
					onClear={() => requestSelect(null)}
					onOpenLibrary={isNarrow ? () => setLibraryOpen(true) : undefined}
				/>

				{!songSelected ? (
					<NoSongSelected />
				) : (
					<Stack
						gap="sm"
						flex={1}
						mih={0}
						p="md"
						style={isNarrow ? { overflowY: "auto" } : undefined}
					>
						{lrc.isError ? (
							<SurfaceError
								title="The app could not read the lyrics file"
								detail={lrc.error.message}
								onRetry={() => void lrc.refetch()}
							/>
						) : isNarrow ? (
							// A flex child in a scrolling column collapses to nothing, so the
							// editor is given a height of its own here.
							<Box mih={240} style={{ display: "flex", flexDirection: "column" }}>
								<LrcEditor
									handleRef={editorRef}
									value={editorText}
									onChange={(text) => {
										if (song) setBuffer(song, text);
									}}
									disabled={lrc.isPending || sync.isRunning}
									durationSeconds={duration}
									placeholder="Type or paste the lyrics here. Then select Sync lyrics to make the timestamps."
								/>
							</Box>
						) : (
							<LrcEditor
								handleRef={editorRef}
								value={editorText}
								onChange={(text) => {
									if (song) setBuffer(song, text);
								}}
								disabled={lrc.isPending || sync.isRunning}
								durationSeconds={duration}
								placeholder="Type or paste the lyrics here. Then select Sync lyrics to make the timestamps."
							/>
						)}

						<LyricTimeline
							text={editorText}
							audioRef={audioRef}
							audioPath={song}
							durationSeconds={duration}
							disabled={lrc.isPending || sync.isRunning}
							onRetime={onRetime}
							onUndo={() => editorRef.current?.undo()}
							onRedo={() => editorRef.current?.redo()}
						/>

						{/* The card does not clip. The slider labels of the player sit above
						    their thumbs, and the card's own top edge used to cut them in half.
						    Only the preview below needs clipping, so only it clips. */}
						<Paper withBorder h={isNarrow ? undefined : "38%"} mih={isNarrow ? 260 : 224}>
							<Stack gap={0} h="100%">
								<Box style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
									<AudioPlayer
										src={mediaStreamUrl(song)}
										audioRef={audioRef}
										onDurationChange={setDuration}
									/>
								</Box>
								{/* A flex column, so the lyric list scrolls and the offset row under it
								    stays in the card however short the card is. */}
								<Box
									flex={1}
									mih={0}
									style={{
										overflow: "hidden",
										borderRadius: "inherit",
										display: "flex",
										flexDirection: "column",
									}}
								>
									<LyricPreview text={editorText} audioRef={audioRef} onApplyOffset={applyOffset} />
								</Box>
							</Stack>
						</Paper>

						{sync.progress && <SyncProgress progress={sync.progress} />}

						<Group gap="md" wrap="wrap">
							<Button
								leftSection={<IconDeviceFloppy size={18} />}
								disabled={!dirty || sync.isRunning}
								loading={save.isPending}
								onClick={onSave}
							>
								Save
							</Button>
							<LanguageSelect value={lang} onChange={setLang} isDisabled={sync.isRunning} />
							<Button
								variant="default"
								leftSection={<IconDownload size={18} />}
								disabled={sync.isRunning}
								onClick={() => setImportOpen(true)}
							>
								Import lyrics
							</Button>
							<SyncButton
								editorText={editorText}
								jobRunning={sync.isRunning}
								onRequestSync={(needsConfirm) => {
									if (needsConfirm) setConfirmSyncOpen(true);
									else startSync();
								}}
								onCancel={sync.cancel}
								isCancelling={sync.isCancelling}
							/>
							{/* Destructive, but secondary to Save: an outline rather than a fill, so
							    the row's only filled button stays the one you are meant to press. */}
							<Button
								ml="auto"
								variant="outline"
								color="red"
								leftSection={<IconTrash size={18} />}
								disabled={sync.isRunning || (!lrc.data?.exists && !dirty)}
								onClick={() => setDeleteOpen(true)}
							>
								Delete lyrics
							</Button>
						</Group>
					</Stack>
				)}
			</Flex>

			{song !== null && (
				<ImportLyricsModal
					isOpen={importOpen}
					onClose={() => setImportOpen(false)}
					audioPath={song}
					durationSec={duration}
					onImport={onImport}
				/>
			)}

			<SyncConfirmDialog
				isOpen={confirmSyncOpen}
				onOpenChange={setConfirmSyncOpen}
				onConfirm={() => startSync()}
			/>

			<DownloadModelsDialog
				models={downloadAsk}
				onClose={() => setDownloadAsk(null)}
				onConfirm={() => startSync(true)}
			/>

			<ConfirmDialog
				isOpen={pendingSwitch !== null}
				onOpenChange={(open) => {
					if (!open) setPendingSwitch(null);
				}}
				title="Discard unsaved changes?"
				confirmLabel={pendingSwitch?.toPath === null ? "Discard and close" : "Discard and switch"}
				confirmColor="red"
				onConfirm={() => {
					const to = pendingSwitch?.toPath ?? null;
					setPendingSwitch(null);
					selectSong(to);
				}}
			>
				<Text fz="sm">
					The lyrics for this song have edits that you did not save. If you leave, the app discards
					them.
				</Text>
			</ConfirmDialog>

			<ConfirmDialog
				isOpen={conflictOpen}
				onOpenChange={setConflictOpen}
				title="The file changed on disk"
				confirmLabel="Overwrite"
				confirmColor="red"
				onConfirm={() => void onOverwrite()}
				isConfirming={save.isPending}
				secondaryAction={
					<Button variant="default" onClick={onReload}>
						Reload from disk
					</Button>
				}
			>
				<Text fz="sm">
					A different user saved this <Code>.lrc</Code> file after you opened it. Select Reload from
					disk to get that version. Your edits are lost. Select Overwrite to keep your edits.
				</Text>
			</ConfirmDialog>

			<ConfirmDialog
				isOpen={deleteOpen}
				onOpenChange={setDeleteOpen}
				title="Delete the lyrics file?"
				confirmLabel="Delete"
				confirmColor="red"
				onConfirm={() => doSave("", lrc.data?.mtimeMs ?? null)}
				isConfirming={save.isPending}
			>
				<Text fz="sm">
					This clears the editor. It also deletes the <Code>.lrc</Code> file from the library. The
					audio file does not change.
				</Text>
				{save.isError && save.error.data?.code !== "CONFLICT" && (
					<Text fz="sm" c="red">
						{saveErrorMessage(save.error)}
					</Text>
				)}
			</ConfirmDialog>
		</Flex>
	);
};
