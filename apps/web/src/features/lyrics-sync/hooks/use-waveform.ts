import { useQuery } from "@tanstack/react-query";
import { mediaStreamUrl } from "@/lib/axios";
import { computePeaks, type Waveform } from "../helpers/waveform";

/** Peak buckets per second: 10 ms, finer than the centisecond an LRC tag can hold. */
const PEAKS_PER_SECOND = 100;

/**
 * A low rate is enough for a picture of the loudness, and it keeps a long song
 * small: four minutes of stereo at 8 kHz is 15 MB of samples, not 85 MB.
 */
const DECODE_RATE = 8000;

/**
 * The waveform of a song for the timeline. The browser fetches and decodes the
 * song once, and the query keeps the result while the song is open. The key is
 * written by hand, because the audio is a plain HTTP stream and not a tRPC
 * procedure.
 */
export function useWaveform(audioPath: string | null, enabled: boolean) {
	return useQuery({
		queryKey: ["waveform", audioPath],
		queryFn: ({ signal }) => loadWaveform(audioPath ?? "", signal),
		enabled: enabled && audioPath !== null,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 60_000,
		retry: false,
	});
}

async function loadWaveform(audioPath: string, signal: AbortSignal): Promise<Waveform> {
	const response = await fetch(mediaStreamUrl(audioPath), { signal, credentials: "include" });
	if (!response.ok) throw new Error(`The server answered ${response.status} for the audio.`);
	const bytes = await response.arrayBuffer();
	signal.throwIfAborted();
	let context: OfflineAudioContext;
	try {
		context = new OfflineAudioContext(1, 1, DECODE_RATE);
	} catch {
		// An older Safari takes no rate below 22,050 Hz.
		context = new OfflineAudioContext(1, 1, 44_100);
	}
	const audio = await context.decodeAudioData(bytes);
	const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, c) =>
		audio.getChannelData(c),
	);
	return computePeaks(channels, audio.sampleRate, PEAKS_PER_SECOND);
}
