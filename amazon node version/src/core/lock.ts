const locks = new Map<string, Promise<void>>();

export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
	const prev = locks.get(key) || Promise.resolve();
	let release!: () => void;
	const p = new Promise<void>(r => (release = r));
	locks.set(key, prev.then(() => p));
	try {
		const out = await fn();
		return out;
	} finally {
		release();
		// cleanup chain end
		prev.then(() => setTimeout(() => { if (locks.get(key) === p) locks.delete(key); }, 0));
	}
} 