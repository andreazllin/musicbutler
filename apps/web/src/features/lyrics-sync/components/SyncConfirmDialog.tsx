import { Paper, SegmentedControl, Stack, Switch, Text } from "@mantine/core";
import type { FunctionComponent } from "react";
import { SYNC_TYPE_HELP, SYNC_TYPE_OPTIONS } from "@/features/lyrics-sync/constants";
import { useLyricsSyncStore } from "@/stores/lyrics-sync-store";
import { type SyncType, useSettingsStore } from "@/stores/settings-store";
import { ConfirmDialog } from "./ConfirmDialog";

type Props = {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	onConfirm: () => void;
};

/**
 * Shown when the editor already holds timestamps (docs/PLAN.md §7.5). It states
 * plainly that the sync discards them and overwrites the file, and that the
 * result is written on the server so no Save follows.
 */
export const SyncConfirmDialog: FunctionComponent<Props> = ({
	isOpen,
	onOpenChange,
	onConfirm,
}) => {
	const isolateVocals = useLyricsSyncStore((s) => s.isolateVocals);
	const setIsolateVocals = useLyricsSyncStore((s) => s.setIsolateVocals);
	const syncType = useSettingsStore((s) => s.syncType);
	const setSyncType = useSettingsStore((s) => s.setSyncType);
	return (
		<ConfirmDialog
			isOpen={isOpen}
			onOpenChange={onOpenChange}
			title="Replace the existing timestamps?"
			confirmLabel="Sync and overwrite"
			confirmColor="red"
			onConfirm={onConfirm}
		>
			<Text fz="sm">
				The sync{" "}
				<Text span fw={600} c="var(--mantine-color-text)">
					removes every timestamp
				</Text>{" "}
				in the editor. It makes new timestamps from the audio.
			</Text>
			<Text fz="sm">
				The sync also{" "}
				<Text span fw={600} c="var(--mantine-color-text)">
					writes the .lrc file
				</Text>{" "}
				on disk when it completes. You do not have to select Save.
			</Text>
			<Paper withBorder p="md" bg="var(--mantine-color-default)" mt="xs">
				<Stack gap="md">
					<Switch
						size="sm"
						label="Isolate vocals first"
						description="This is more accurate on a dense mix. It is about three times slower."
						checked={isolateVocals}
						onChange={(event) => setIsolateVocals(event.currentTarget.checked)}
					/>
					<Stack gap={4}>
						<Text fz="sm" id="confirm-sync-type-label">
							Sync type
						</Text>
						<SegmentedControl
							size="xs"
							aria-labelledby="confirm-sync-type-label"
							value={syncType}
							onChange={(value) => setSyncType(value as SyncType)}
							data={SYNC_TYPE_OPTIONS}
							maw={280}
						/>
						<Text fz="xs" c="dimmed">
							{SYNC_TYPE_HELP[syncType]} This also changes the setting.
						</Text>
					</Stack>
				</Stack>
			</Paper>
		</ConfirmDialog>
	);
};
