import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

const CODEX = "openai-codex";
const CODEX_BASE = "https://chatgpt.com/backend-api";
const OPENAI_BASE = "https://api.openai.com/v1";
export const USAGE_PAGE = "https://chatgpt.com/settings/usage";

export type PlanWindow = { label: string; used: number; resetAt?: number };
export type PlanResult = { ok: true; windows: PlanWindow[] } | { ok: false; message: string };

// Native OpenAI also supports API keys. Neither a provider name nor a model name
// alone identifies a subscription. Never send native OAuth to the Codex endpoint.
export function activePlan(ctx: ExtensionContext): "openai" | "openai-codex" | undefined {
	const { model, modelRegistry } = ctx;
	if (!model || (model.provider !== CODEX && model.provider !== "openai")) return;
	const base = model.provider === CODEX ? CODEX_BASE : OPENAI_BASE;
	if (model.baseUrl !== base || modelRegistry.getProvider(model.provider)?.baseUrl !== base) return;
	if (modelRegistry.isUsingOAuth(model)) return model.provider;
}

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function windowLabel(seconds: unknown, fallback: string): string {
	if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds <= 0) return fallback;
	if (seconds === 604800) return "Weekly";
	if (seconds % 86400 === 0) return `${seconds / 86400}d`;
	if (seconds % 3600 === 0) return `${seconds / 3600}h`;
	if (seconds % 60 === 0) return `${seconds / 60}m`;
	return `${seconds}s`;
}

// Only the account's main windows. Separate feature/app limits and credit
// balances are not additional measurements of the user's shared plan.
export function planWindows(payload: unknown): PlanWindow[] {
	const limits = object(object(payload)?.rate_limit);
	const windows: PlanWindow[] = [];
	for (const [key, fallback] of [["primary_window", "Primary"], ["secondary_window", "Secondary"]]) {
		const window = object(limits?.[key]);
		const used = window?.used_percent;
		if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 100) continue;
		const reset = window?.reset_at;
		windows.push({
			label: windowLabel(window?.limit_window_seconds, fallback),
			used,
			resetAt: typeof reset === "number" && Number.isSafeInteger(reset) && reset > 0 && reset < 1e11 ? reset * 1000 : undefined,
		});
	}
	return windows;
}

// Match Pi's Codex workspace selection when present. This is a routing hint,
// not proof of identity or a basis for matching two different logins.
function codexHeaders(token: string): Record<string, string> {
	const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: "application/json" };
	const parts = token.split(".");
	if (parts.length === 3) {
		const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
		const id = claims?.["https://api.openai.com/auth"]?.chatgpt_account_id;
		if (typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) headers["ChatGPT-Account-Id"] = id;
	}
	return headers;
}

export async function fetchPlan(ctx: ExtensionContext, signal: AbortSignal): Promise<PlanResult> {
	const registry = ctx.modelRegistry;
	const login = { ok: false, message: "A separate Pi /login openai-codex subscription login is required." } as const;
	try {
		if (registry.getProvider(CODEX)?.baseUrl !== CODEX_BASE) return login;
		const result = await registry.getProviderAuth(CODEX);
		if (result?.source !== "OAuth" || !result.auth.apiKey || (result.auth.baseUrl && result.auth.baseUrl !== CODEX_BASE)) return login;
		signal.throwIfAborted();
		const response = await fetch(`${CODEX_BASE}/wham/usage`, {
			headers: codexHeaders(result.auth.apiKey),
			redirect: "error",
			signal,
		});
		if (!response.ok) return { ok: false, message: `Codex usage unavailable (HTTP ${response.status}).` };
		const windows = planWindows(await response.json());
		return windows.length ? { ok: true, windows } : { ok: false, message: "Codex reported no plan usage windows." };
	} catch {
		// Authentication and HTTP errors can contain secrets. Never log the error or body.
		return { ok: false, message: "Could not read Codex plan usage." };
	}
}

function meter(window: PlanWindow, width: number): string {
	const filled = Math.round(window.used * width / 100);
	return `${"█".repeat(filled)}${"░".repeat(width - filled)} ${window.used}%`;
}

export function planStatus(windows: PlanWindow[]): string {
	return `Codex used · ${windows.map(w => `${w.label} ${meter(w, 6)}`).join(" · ")}`;
}

export function planReport(windows: PlanWindow[], companion: boolean): string[] {
	const lines = ["ChatGPT plan usage · Codex login"];
	if (companion) lines.push("Separate Codex login; these are not app-specific limits.");
	for (const window of windows) {
		lines.push(`${window.label.padEnd(9)} ${meter(window, 20)} used`);
		if (window.resetAt) lines.push(`          Resets ${new Date(window.resetAt).toLocaleString()}`);
	}
	lines.push(USAGE_PAGE);
	return lines;
}
