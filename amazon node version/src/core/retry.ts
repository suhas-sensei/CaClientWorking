export type RetryOpts = {
	tries?: number;                 // default 3
	baseMs?: number;                // default 300
	maxMs?: number;                 // default 1500
	shouldRetry?: (err: any, attempt: number) => boolean;
};

export async function retry<T>(fn: () => Promise<T>, opts: RetryOpts = {}): Promise<T> {
	const tries = opts.tries ?? 3;
	const base = opts.baseMs ?? 300;
	const max = opts.maxMs ?? 1500;
	const should = opts.shouldRetry ?? ((e: any, a: number) => {
		const code = e?.status || e?.code || 0;
		return a < tries && (code === 401 || code === 409 || (code >= 500 && code < 600));
	});

	let lastErr: any;
	for (let attempt = 1; attempt <= tries; attempt++) {
		try {
			return await fn();
		} catch (e: any) {
			lastErr = e;
			if (!should(e, attempt)) break;
			const ms = Math.min(max, base * (0.8 + Math.random()*0.6) * attempt);
			await new Promise(r => setTimeout(r, ms));
		}
	}
	throw lastErr;
} 