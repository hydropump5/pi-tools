/**
 * /credits - active plan usage or OpenRouter balance.
 *
 * Usage:
 *   /credits          refresh the active provider's report
 *   /credits codex    check Pi's separate Codex login once
 *   /credits companion on|off   use that plan for native OpenAI this session
 *   /credits openrouter   show remaining / purchased / used credits
 *   /credits setup    paste an OpenRouter API key, optionally save it
 *   /credits token    show which credential is in use (masked)
 *   /credits clear    delete the saved key
 *
 * OpenRouter credential resolution order:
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
import { activePlan, fetchPlan, planReport, planStatus, USAGE_PAGE } from "./lib/plan-usage.ts";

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

async function fetchCredits(token: string, signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)): Promise<FetchResult> {
	let response: Response;
	try {
		response = await fetch(CREDITS_URL, {
			method: "GET",
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json",
			},
			redirect: "error",
			signal,
		});
	} catch {
		return { ok: false, message: "request failed" };
	}

	if (!response.ok) return { ok: false, status: response.status, message: `HTTP ${response.status}` };
	const body = await response.text().catch(() => "");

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
async function showReport(ctx: ExtensionContext, lines: string[]): Promise<void> {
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
async function onboard(ctx: ExtensionContext): Promise<{ resolved: ResolvedToken; totals: CreditTotals } | undefined> {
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
		return { resolved: { token, source: "saved" }, totals: check.totals };
	}

	ctx.ui.notify("Using the key for this run only; it was not written to disk.", "info");
	return { resolved: { token, source: "session" }, totals: check.totals };
}

// Pi Web turns this status into a /credits button. The CLI just renders the text.
const STATUS_KEY = "command:/credits";
const STATUS_REFRESH_MS = 60_000;
const STATUS_MODE_ENV = "PI_CREDITS_STATUS";

type StatusMode = "auto" | "always" | "off";

function statusMode(): StatusMode {
	const raw = (process.env[STATUS_MODE_ENV] ?? "").trim().toLowerCase();
	return raw === "always" || raw === "off" || raw === "auto" ? raw : "auto";
}

type Source = "openrouter" | "codex" | "native";

function currentSource(ctx: ExtensionContext, companion: boolean): Source | undefined {
	const plan = activePlan(ctx);
	if (plan === "openai-codex") return "codex";
	if (plan === "openai") return companion ? "codex" : "native";
	if (ctx.model?.provider === "openrouter" || statusMode() === "always") return "openrouter";
}

const nativeHelp = [
	"Sign in with ChatGPT does not expose plan percentages to Pi.",
	USAGE_PAGE,
	"Optional: /login openai-codex with the same account and workspace,",
	"then /credits companion on to show that login's shared plan limits.",
];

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
	// Pi Web shares the loaded module between sessions, not the extension factory.
	let companion = process.env.PI_CREDITS_CODEX_COMPANION === "1";
	const pending = new Map<Source, AbortController>();
	let lastRefresh = -Infinity;

	function clear(ctx: ExtensionContext) {
		for (const request of pending.values()) request.abort();
		pending.clear();
		lastRefresh = -Infinity;
		ctx.ui.setStatus(STATUS_KEY, undefined);
	}

	// Background events never prompt, never wait on the network, and are throttled
	// even on failure. A command supersedes an automatic refresh immediately.
	async function refresh(ctx: ExtensionContext, command?: "refresh" | "openrouter" | "codex" | "setup") {
		const active = currentSource(ctx, companion);
		const requested = command === "setup" ? "openrouter" : command;
		const source = !requested || requested === "refresh" ? active : requested;
		const footer = source === active && statusMode() !== "off";
		if (!command && (!footer || !source)) return;
		if (!source) {
			ctx.ui.notify("No plan usage available for this model. Use /credits openrouter for your balance.", "info");
			return;
		}
		if (!command && (pending.has(source) || Date.now() - lastRefresh < STATUS_REFRESH_MS)) return;
		pending.get(source)?.abort();
		const request = new AbortController();
		pending.set(source, request);
		if (footer) lastRefresh = Date.now();
		const networkSignal = () => AbortSignal.any([request.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
		const status = (text: string | undefined) => {
			if (footer && !request.signal.aborted) ctx.ui.setStatus(STATUS_KEY, text);
		};
		try {
			if (source === "native") {
				status("ChatGPT usage · /credits");
				if (command) await showReport(ctx, nativeHelp);
				return;
			}
			if (source === "codex") {
				const result = await fetchPlan(ctx, networkSignal());
				if (request.signal.aborted) return;
				if (!result.ok) {
					status("Codex usage unavailable · /credits");
					if (command) ctx.ui.notify(`${result.message}\n${USAGE_PAGE}`, "warning");
					return;
				}
				status(planStatus(result.windows));
				if (command) await showReport(ctx, planReport(result.windows, ctx.model?.provider !== "openai-codex"));
				return;
			}

			let resolved = command === "setup" ? undefined : await resolveToken(ctx);
			if (request.signal.aborted) return;
			let totals: CreditTotals;
			if (resolved) {
				const result = await fetchCredits(resolved.token, networkSignal());
				if (request.signal.aborted) return;
				if (!result.ok) {
					const hint = result.status === 401 || result.status === 403 ? " Try /credits setup or /credits clear." : "";
					if (command) ctx.ui.notify(`Could not read OpenRouter credits: ${result.message}${hint}`, "error");
					return;
				}
				totals = result.totals;
			} else {
				if (!command) return status(undefined);
				const setup = await onboard(ctx);
				if (!setup || request.signal.aborted) return;
				({ resolved, totals } = setup);
			}
			status(`credits ${fmtUsd(totals.totalCredits - totals.totalUsage)}`);
			if (command) await showReport(ctx, buildReport(totals, resolved, ctx.mode === "tui" ? ctx.ui.theme : plainTheme));
		} finally {
			if (pending.get(source) === request) pending.delete(source);
		}
	}

	pi.registerCommand("credits", {
		description: "Show active plan usage or OpenRouter credits (/credits codex|companion on|off|openrouter|setup|token|clear)",
		getArgumentCompletions: (prefix: string) => {
			const items = [
				{ value: "refresh", label: "refresh", description: "Refresh the active provider's report" },
				{ value: "codex", label: "codex", description: "Read the Codex login's plan once" },
				{ value: "companion on", label: "companion on", description: "Use a separate Codex login for OpenAI plan usage this session" },
				{ value: "companion off", label: "companion off", description: "Stop using companion plan usage this session" },
				{ value: "openrouter", label: "openrouter", description: "Show OpenRouter balance" },
				{ value: "setup", label: "setup", description: "Paste and save an OpenRouter API key" },
				{ value: "token", label: "token", description: "Show the OpenRouter credential source (masked)" },
				{ value: "clear", label: "clear", description: "Delete the saved key" },
			];
			const filtered = items.filter((item) => item.value.startsWith(prefix.trim()));
			return filtered.length > 0 ? filtered : null;
		},
		handler: async (args, ctx) => {
			const action = (args ?? "").trim().toLowerCase() || "refresh";
			switch (action) {
				case "refresh":
				case "codex":
				case "openrouter":
				case "setup":
					return refresh(ctx, action);
				case "companion on":
				case "companion off":
					companion = action === "companion on";
					ctx.ui.notify(`Codex companion ${companion ? "enabled" : "disabled"} for this session.`, "info");
					if (activePlan(ctx) === "openai") {
						clear(ctx);
						return refresh(ctx, "refresh");
					}
					return;
				case "token":
				case "status":
					await showTokenSource(ctx);
					return;
				case "clear":
				case "logout":
					await clearSaved(ctx);
					return;
				default:
					ctx.ui.notify("Try /credits, /credits codex, /credits companion on|off, /credits openrouter, setup, token or clear.", "warning");
			}
		},
	});

	function background(ctx: ExtensionContext, reset = false) {
		if (reset) clear(ctx);
		if (ctx.hasUI) void refresh(ctx).catch(() => {});
	}
	pi.on("session_start", (_event, ctx) => {
		companion = process.env.PI_CREDITS_CODEX_COMPANION === "1";
		background(ctx, true);
	});
	pi.on("model_select", (_event, ctx) => background(ctx, true));
	pi.on("agent_end", (_event, ctx) => background(ctx));
	pi.on("session_shutdown", (_event, ctx) => clear(ctx));
}
