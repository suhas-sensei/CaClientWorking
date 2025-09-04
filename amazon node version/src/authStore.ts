// src/authStore.ts
// Works in JS or TS (remove types if your project is JS)

export type UserAuth = {
	candidateId?: string;
	sessionToken?: string;   // cookie or session id string your code already uses
	accessToken?: string;    // Bearer JWT
	region?: "CA" | "US" | string;
	lastUpdated?: number;
};

const DEFAULT_USER = "default";
const bags = new Map<string, UserAuth>();

// Initialize default bag from existing env/config (non-breaking)
function bootstrapDefaultFromEnv() {
	const existing: UserAuth = {
		candidateId: process.env.CANDIDATE_ID || process.env.BB_CANDIDATE_ID,
		sessionToken: process.env.SESSION_TOKEN,
		accessToken: process.env.ACCESS_TOKEN,
		region: process.env.REGION as any,
		lastUpdated: Date.now(),
	};
	// only set if at least one exists
	if (existing.candidateId || existing.sessionToken || existing.accessToken) {
		bags.set(DEFAULT_USER, existing);
	}
}
bootstrapDefaultFromEnv();

export function putAuth(userId: string | undefined, patch: Partial<UserAuth>) {
	const key = userId || DEFAULT_USER;
	const curr = bags.get(key) || {};
	const next = { ...curr, ...patch, lastUpdated: Date.now() };
	bags.set(key, next);
	return next;
}

export function getAuth(userId?: string): UserAuth | undefined {
	return bags.get(userId || DEFAULT_USER);
}

export function requireAuth(userId?: string): UserAuth {
	const bag = getAuth(userId);
	if (!bag) throw new Error(`No auth bag for userId="${userId || DEFAULT_USER}"`);
	return bag;
}

export function withAuthHeaders(userId: string | undefined, base: Record<string, string> = {}) {
	const { accessToken, candidateId, sessionToken } = requireAuth(userId);
	const headers: Record<string, string> = { ...base };

	// Preserve your existing header strategy – this just injects from the right bag
	if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;
	if (candidateId) headers["x-candidate-id"] = candidateId;            // or the exact header your code already uses
	if (sessionToken) headers["cookie"] = mergeCookie(headers["cookie"], sessionToken);

	return headers;
}

function mergeCookie(existingCookie: string | undefined, sessionToken: string) {
	if (!existingCookie) return sessionToken;
	// Prefer not to duplicate; simple concat if different
	if (!existingCookie.includes(sessionToken)) return `${existingCookie}; ${sessionToken}`;
	return existingCookie;
} 