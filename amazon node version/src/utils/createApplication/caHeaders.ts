// bot-node/amazon node version/src/utils/createApplication/caHeaders.ts
export type RegionCtx = {
	isCA: boolean;
	locale: string;      // "en-CA" or "en-US"
	countryName: string; // "Canada" or "United States"
	countryCode: string; // "CA" or "US"
	baseHost: string;    // https://hiring.amazon.ca or .com
	referer: string;     // CA must include /application/ca/en
};

export function resolveRegion(jobLocationName?: string): RegionCtx {
	const isCA = /,\s*[A-Z]{2}$|Canada/i.test(jobLocationName || "");
	const locale = isCA ? "en-CA" : "en-US";
	const countryName = isCA ? "Canada" : "United States";
	const countryCode = isCA ? "CA" : "US";
	const baseHost = isCA ? "https://hiring.amazon.ca" : "https://hiring.amazon.com";
	const referer = isCA
		? `${baseHost}/application/ca/en?CS=true&locale=${locale}`
		: `${baseHost}/application/us/en?CS=true&locale=${locale}`;
	return { isCA, locale, countryName, countryCode, baseHost, referer };
}

export function buildCookieJar(
	sessionToken: string,
	locale: string,
	countryCode: string
): string {
	const bbLoggedIn = `bb-logged-in-status=Status|logged-in|Session|${sessionToken}`;
	const bbCountry = `bb-country=${countryCode}`;
	const bbLocale = `bb-locale=${locale}`;
	return [bbLoggedIn, bbCountry, bbLocale].join("; ");
}

export function buildBaseHeaders(
	baseHost: string,
	referer: string,
	locale: string,
	countryName: string,
	countryCode: string,
	sessionToken: string,
	cookieJar: string
): Record<string, string> {
	return {
		accept: "application/json, text/plain, */*",
		"accept-language": `${locale},en;q=0.9`,
		"content-type": "application/json;charset=UTF-8",
		origin: baseHost,
		referer,
		pragma: "no-cache",
		"cache-control": "no-cache",
		"bb-ui-version": "bb-ui-v2",
		"user-agent":
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
		"sec-fetch-site": "same-site",
		"sec-fetch-mode": "cors",
		"sec-fetch-dest": "empty",
		// Regional hints
		country: countryName,
		"x-bb-country-code": countryCode,
		"x-bb-locale": locale,
		// Session in header
		"x-bb-session": sessionToken,
		// Cookies
		cookie: cookieJar,
	};
}

export function normalizeBearer(token: string): string {
	return token?.startsWith("Bearer ") ? token : `Bearer ${token}`;
}

// NEW: user-aware builder that merges per-user auth into headers without changing base behavior
import { withAuthHeaders } from "../../authStore";
export function buildCaHeaders(userId: string | undefined, base: Record<string, string> = {}) {
	return withAuthHeaders(userId, { ...base });
} 