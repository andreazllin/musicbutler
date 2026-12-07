/** The loudness of a song, sampled for the timeline. */
export type Waveform = {
	/** Peak level of each bucket, 0 to 1, scaled so that the loudest bucket is 1. */
	peaks: Float32Array;
	/** Buckets per second. */
	perSecond: number;
};

/**
 * The peak level of each bucket of `perSecond` buckets a second, over every
 * channel. The levels are scaled so that the loudest bucket is 1, because a
 * quiet master would otherwise draw as a flat line.
 */
export function computePeaks(
	channels: Float32Array[],
	sampleRate: number,
	perSecond: number,
): Waveform {
	const length = channels[0]?.length ?? 0;
	const size = sampleRate / perSecond;
	const count = Math.ceil(length / size);
	const peaks = new Float32Array(count);
	let loudest = 0;
	for (let b = 0; b < count; b++) {
		const from = Math.floor(b * size);
		const to = Math.min(length, Math.floor((b + 1) * size));
		let peak = 0;
		for (const channel of channels) {
			for (let i = from; i < to; i++) {
				const v = Math.abs(channel[i] ?? 0);
				if (v > peak) peak = v;
			}
		}
		peaks[b] = peak;
		if (peak > loudest) loudest = peak;
	}
	if (loudest > 0) for (let b = 0; b < count; b++) peaks[b] = (peaks[b] ?? 0) / loudest;
	return { peaks, perSecond };
}

/** The highest peak between two times, 0 outside the song. */
export function peakBetween(waveform: Waveform, fromSeconds: number, toSeconds: number): number {
	const { peaks, perSecond } = waveform;
	const from = Math.max(0, Math.floor(fromSeconds * perSecond));
	const to = Math.min(peaks.length, Math.max(from + 1, Math.ceil(toSeconds * perSecond)));
	let peak = 0;
	for (let i = from; i < to; i++) {
		const v = peaks[i] ?? 0;
		if (v > peak) peak = v;
	}
	return peak;
}
