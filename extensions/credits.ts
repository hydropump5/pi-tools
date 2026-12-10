/**
 * /credits - remaining OpenRouter credits.
 *
 * Usage:
 *   /credits          show remaining / purchased / used credits
 *   /credits setup    paste an OpenRouter API key, optionally save it
 *   /credits token    show which credential is in use (masked)
 *   /credits clear    delete the saved key
 *
 * Credential resolution order:
 *   1. OPENROUTER_API_KEY environment variable
 *   2. the key saved by /credits setup (~/.pi/agent/credits.json, mode 0600)
 *   3. Pi's own OpenRouter credential (pi auth login openrouter, auth.json, env)
 *   4. first-time onboarding prompt
 *
 * The key never lives in this repository, is never printed in full, and is
 * never written to logs or session entries.
 */

import { DynamicBorder, getAgentDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, Text, matchesKey } from "@earendil-works/pi-tui";
import { promises as fs } from "node:fs";
import path from "node:path";

const CREDITS_URL = "https://openrouter.ai/api/v1/credits";
const ENV_VAR = "OPENROUTER_API_KEY";
const REQUEST_TIMEOUT_MS = 15_000;
const savedKeyPath = (): string => path.join(getAgentDir(), "credits.json");

/** Where the credential came from, for display. Never holds a secret. */
type TokenSource = "env" | "saved" | "pi" | "session";

interface ResolvedToken {
	token: string;
	source: TokenSource;
}

interface CreditTotals {
	totalCredits: number;
	totalUsage: number;
}

type FetchResult =
	| { ok: true; totals: CreditTotals }
	| { ok: false; status?: number; message: string };

interface ReportTheme {
	fg(color: string, text: string): string;
	bold(text: string): string;
}

const plainTheme: ReportTheme = { fg: (_color, text) => text, bold: (text) => text };

const number = (value: unknown): number | undefined => {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return undefined;
};

const fmtUsd = (value: number): string => {
	if (!Number.isFinite(value)) return "-";
	const sign = value < 0 ? "-" : "";
	const magnitude = Math.abs(value);
	if (magnitude < 1) return `${sign}$${magnitude.toFixed(4)}`;
	return `${sign}$${magnitude.toFixed(2)}`;
};

/** Show only enough of a key to recognize it. */
const mask = (token: string): string => {
	if (token.length <= 10) return "…";
	return `${token.slice(0, 6)}…${token.slice(-4)}`;
};

const sourceLabel = (source: TokenSource): string => {
	switch (source) {
		case "env":
			return `environment variable ${ENV_VAR}`;
		case "saved":
			return `saved key (${savedKeyPath()})`;
		case "pi":
			return "Pi credential store (pi auth login openrouter)";
		case "session":
			return "key entered this run (not saved)";
	}
};

async function readSavedKey(): Promise<string | undefined> {
	try {
		const raw = await fs.readFile(savedKeyPath(), "utf8");
		const parsed = JSON.parse(raw) as { openrouterApiKey?: unknown };
		const key = typeof parsed.openrouterApiKey === "string" ? parsed.openrouterApiKey.trim() : "";
		return key || undefined;
	} catch {
		return undefined;
	}
}

async function writeSavedKey(token: string): Promise<void> {
	const file = savedKeyPath();
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, `${JSON.stringify({ openrouterApiKey: token }, null, 2)}\n`, {
		encoding: "utf8",
		mode: 0o600,
	});
	try {
		await fs.chmod(file, 0o600);
	} catch {
		// Windows and some filesystems ignore POSIX modes.
	}
}

async function deleteSavedKey(): Promise<boolean> {
	try {
		await fs.unlink(savedKeyPath());
		return true;
	} catch {
		return false;
	}
}

async function resolveToken(ctx: ExtensionContext): Promise<ResolvedToken | undefined> {
	const fromEnv = process.env[ENV_VAR]?.trim();
	if (fromEnv) return { token: fromEnv, source: "env" };

	const saved = await readSavedKey();
	if (saved) return { token: saved, source: "saved" };

	try {
		const piKey = (await ctx.modelRegistry.getApiKeyForProvider("openrouter"))?.trim();
		if (piKey) return { token: piKey, source: "pi" };
	} catch {
		// No credential available from Pi; fall through to onboarding.
	}

	return undefined;
}

async function fetchCredits(token: string): Promise<FetchResult> {
	let response: Response;
	try {
		response = await fetch(CREDITS_URL, {
			method: "GET",
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json",
			},
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, message: `request failed: ${message}` };
	}

	const body = await response.text().catch(() => "");

	if (!response.ok) {
		const detail = body.trim().slice(0, 200);
		return {
			ok: false,
			status: response.status,
			message: `HTTP ${response.status}${detail ? ` — ${detail}` : ""}`,
		};
	}

	let payload: unknown;
	try {
		payload = JSON.parse(body);
	} catch {
		return { ok: false, status: response.status, message: "response was not valid JSON" };
	}

	const data = (payload as { data?: Record<string, unknown> })?.data;
	if (!data) return { ok: false, status: response.status, message: "response had no data object" };

	const totalCredits = number(data.total_credits);
	const totalUsage = number(data.total_usage);
	if (totalCredits === undefined && totalUsage === undefined) {
		return { ok: false, status: response.status, message: "response had no total_credits or total_usage" };
	}

	return { ok: true, totals: { totalCredits: totalCredits ?? 0, totalUsage: totalUsage ?? 0 } };
}

function bar(fraction: number, width = 20): string {
	const clamped = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
	const filled = Math.round(clamped * width);
	return `${"#".repeat(filled)}${"-".repeat(width - filled)}`;
}

function buildReport(
	totals: CreditTotals,
	resolved: ResolvedToken,
	theme: ReportTheme = plainTheme,
): string[] {
	const remaining = totals.totalCredits - totals.totalUsage;
	const usedFraction = totals.totalCredits > 0 ? totals.totalUsage / totals.totalCredits : 0;
	const remainingFraction = totals.totalCredits > 0 ? remaining / totals.totalCredits : 0;
	const lines: string[] = [];

	lines.push(theme.fg("accent", theme.bold("OpenRouter credits")));
	lines.push(
		`  ${theme.fg("dim", "remaining")}   ${theme.fg(remaining > 0 ? "success" : "error", fmtUsd(remaining).padStart(10))}  ${bar(remainingFraction)}`,
	);
	lines.push(`  ${theme.fg("dim", "purchased")}   ${fmtUsd(totals.totalCredits).padStart(10)}`);
	lines.push(
		`  ${theme.fg("dim", "used")}        ${fmtUsd(totals.totalUsage).padStart(10)}  ${bar(usedFraction)} ${(usedFraction * 100).toFixed(1)}%`,
	);
	lines.push(`${theme.fg("dim", "credential")}  ${sourceLabel(resolved.source)} · ${mask(resolved.token)}`);

	return lines;
}

/** TUI: scrollable-looking overlay, Enter/Esc closes. Other modes: plain text. */
async function showReport(ctx: ExtensionCommandContext, lines: string[]): Promise<void> {
	if (ctx.mode === "tui") {
		await ctx.ui.custom<void>((_tui, theme, _keybindings, done) => {
			const container = new Container();
			container.addChild(new DynamicBorder((s: string) => theme.fg("accent", s)));
			for (const line of lines) container.addChild(new Text(line, 1, 0));
			container.addChild(new DynamicBorder((s: string) => theme.fg("accent", s)));

			return {
				render: (width: number) => container.render(width),
				invalidate: () => container.invalidate(),
				handleInput: (data: string) => {
					if (matchesKey(data, "escape") || matchesKey(data, "enter")) done(undefined);
				},
			};
		});
		return;
	}

	const report = lines.join("\n");
	if (ctx.hasUI) {
		ctx.ui.notify(report, "info");
	} else if (ctx.mode === "json") {
		// stdout carries the JSON event stream; keep diagnostics off it.
		process.stderr.write(`${report}\n`);
	} else {
		console.log(report);
	}
}

/**
 * First-time onboarding. Validates the pasted key against the credits
 * endpoint before offering to save it, so a typo never gets persisted.
 */
async function onboard(ctx: ExtensionCommandContext): Promise<ResolvedToken | undefined> {
	if (ctx.mode !== "tui" || !ctx.hasUI) {
		ctx.ui.notify(
			`No OpenRouter credential found. Set ${ENV_VAR}, run \`pi auth login openrouter\`, or run /credits setup in the interactive TUI.`,
			"error",
		);
		return undefined;
	}

	const entered = await ctx.ui.input(
		"OpenRouter API key",
		"sk-or-v1-… (visible while typing; prefer OPENROUTER_API_KEY to avoid that)",
	);
	const token = entered?.trim();
	if (!token) return undefined;

	const check = await fetchCredits(token);
	if (!check.ok) {
		ctx.ui.notify(`That key did not work: ${check.message}`, "error");
		return undefined;
	}

	const save = await ctx.ui.confirm(
		"Save this key?",
		`Write it to ${savedKeyPath()} (mode 0600, outside this repository) so /credits works without setup next time.`,
	);

	if (save) {
		await writeSavedKey(token);
		ctx.ui.notify(`Saved to ${savedKeyPath()}`, "info");
		return { token, source: "saved" };
	}

	ctx.ui.notify("Using the key for this run only; it was not written to disk.", "info");
	return { token, source: "session" };
}

const STATUS_KEY = "credits";
const STATUS_REFRESH_MS = 60_000;
const STATUS_MODE_ENV = "PI_CREDITS_STATUS";

/**
 * When to show the footer:
 *   auto (default) - only while the active model's provider is OpenRouter
 *   always         - regardless of the active model
 *   off            - never; /credits still works on demand
 */
type StatusMode = "auto" | "always" | "off";

function statusMode(): StatusMode {
	const raw = (process.env[STATUS_MODE_ENV] ?? "").trim().toLowerCase();
	return raw === "always" || raw === "off" || raw === "auto" ? raw : "auto";
}

/** Providers whose spend is billed to the OpenRouter balance. */
const OPENROUTER_PROVIDERS = new Set(["openrouter"]);

/** Whether the footer should be visible for the active model. */
function statusAllowed(ctx: ExtensionContext): boolean {
	const mode = statusMode();
	if (mode === "off") return false;
	if (mode === "always") return true;
	const provider = ctx.model?.provider;
	return typeof provider === "string" && OPENROUTER_PROVIDERS.has(provider);
}

let lastStatusFetchAt = 0;
let statusFetchInFlight: Promise<void> | undefined;
let statusShown = false;

/** Push the balance into the footer/status bar. */
function setCreditStatus(ctx: ExtensionContext, totals: CreditTotals): void {
	lastStatusFetchAt = Date.now();
	statusShown = true;
	ctx.ui.setStatus(STATUS_KEY, `credits ${fmtUsd(totals.totalCredits - totals.totalUsage)}`);
}

/** Drop the footer when it stops applying (model or mode changed). */
function clearCreditStatus(ctx: ExtensionContext): void {
	if (!statusShown) return;
	statusShown = false;
	ctx.ui.setStatus(STATUS_KEY, undefined);
}

/**
 * Refresh the footer, throttled so a long turn loop does not hammer the API.
 * Failures stay quiet: /credits reports them, and a stale footer is better than
 * a notification per turn.
 */
async function refreshStatus(ctx: ExtensionContext, force = false): Promise<void> {
	if (statusFetchInFlight) return statusFetchInFlight;

	if (!statusAllowed(ctx)) {
		clearCreditStatus(ctx);
		lastStatusFetchAt = 0;
		return;
	}

	if (!force && Date.now() - lastStatusFetchAt < STATUS_REFRESH_MS) return;

	statusFetchInFlight = (async () => {
		try {
			const resolved = await resolveToken(ctx);
			if (!resolved) {
				clearCreditStatus(ctx);
				return;
			}
			const result = await fetchCredits(resolved.token);
			if (result.ok) setCreditStatus(ctx, result.totals);
		} finally {
			statusFetchInFlight = undefined;
		}
	})();

	return statusFetchInFlight;
}

async function showCredits(ctx: ExtensionCommandContext): Promise<void> {
	let resolved = await resolveToken(ctx);

	if (!resolved) {
		resolved = await onboard(ctx);
		if (!resolved) return;
	}

	const result = await fetchCredits(resolved.token);

	if (!result.ok) {
		const hint =
			result.status === 401 || result.status === 403
				? `\nThe credential from ${sourceLabel(resolved.source)} was rejected. Run /credits setup to use a different key, or /credits clear to forget it.`
				: "";
		ctx.ui.notify(`Could not read OpenRouter credits: ${result.message}${hint}`, "error");
		return;
	}

	const theme = (ctx.ui.theme as unknown as ReportTheme) ?? plainTheme;
	if (statusAllowed(ctx)) setCreditStatus(ctx, result.totals);
	else clearCreditStatus(ctx);
	await showReport(ctx, buildReport(result.totals, resolved, ctx.mode === "tui" ? theme : plainTheme));
}

async function showTokenSource(ctx: ExtensionCommandContext): Promise<void> {
	const resolved = await resolveToken(ctx);
	if (!resolved) {
		ctx.ui.notify(`No OpenRouter credential found. ${ENV_VAR} is unset, no saved key, and Pi has none.`, "warning");
		return;
	}
	ctx.ui.notify(`Using ${sourceLabel(resolved.source)} · ${mask(resolved.token)}`, "info");
}

async function clearSaved(ctx: ExtensionCommandContext): Promise<void> {
	const removed = await deleteSavedKey();
	ctx.ui.notify(
		removed
			? `Deleted ${savedKeyPath()}. ${ENV_VAR} and Pi's credential store are untouched.`
			: `No saved key to delete (${savedKeyPath()} does not exist).`,
		"info",
	);
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("credits", {
		description: "Show remaining OpenRouter credits in the footer (/credits setup|token|clear)",
		getArgumentCompletions: (prefix: string) => {
			const items = [
				{ value: "setup", label: "setup", description: "Paste and save an OpenRouter API key" },
				{ value: "token", label: "token", description: "Show which credential is in use (masked)" },
				{ value: "clear", label: "clear", description: "Delete the saved key" },
			];
			const filtered = items.filter((item) => item.value.startsWith(prefix.trim()));
			return filtered.length > 0 ? filtered : null;
		},
		handler: async (args, ctx) => {
			switch ((args ?? "").trim().toLowerCase()) {
				case "":
					await showCredits(ctx);
					return;
				case "setup": {
					const resolved = await onboard(ctx);
					if (!resolved) return;
					const result = await fetchCredits(resolved.token);
					if (!result.ok) {
						ctx.ui.notify(`Could not read credits: ${result.message}`, "error");
						return;
					}
					if (statusAllowed(ctx)) setCreditStatus(ctx, result.totals);
					else clearCreditStatus(ctx);
					await showReport(ctx, buildReport(result.totals, resolved, plainTheme));
					return;
				}
				case "token":
				case "status":
					await showTokenSource(ctx);
					return;
				case "clear":
				case "logout":
					await clearSaved(ctx);
					return;
				default:
					ctx.ui.notify(`Unknown argument: ${args}. Try /credits, /credits setup, /credits token, or /credits clear.`, "warning");
			}
		},
	});

	// Keep the footer balance current: once at session start, then at most once
	// per STATUS_REFRESH_MS after an agent response, since spending is what
	// changes the number.
	pi.on("session_start", async (_event, ctx) => {
		await refreshStatus(ctx, true);
	});

	// Re-evaluate immediately when the active model changes: entering
	// OpenRouter fetches, leaving it clears the footer.
	pi.on("model_select", async (_event, ctx) => {
		await refreshStatus(ctx, true);
	});

	pi.on("agent_end", async (_event, ctx) => {
		await refreshStatus(ctx);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		ctx.ui.setStatus(STATUS_KEY, undefined);
	});
}
