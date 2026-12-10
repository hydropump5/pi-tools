/**
 * /usage - detailed session cost and token report.
 *
 * Usage:
 *   /usage        current branch only (what the model actually sees)
 *   /usage all    every entry in the session file, including abandoned branches
 */

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { DynamicBorder } from "@earendil-works/pi-coding-agent";
import { Container, Text, matchesKey } from "@earendil-works/pi-tui";

interface UsageLike {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cacheWrite1h?: number;
	reasoning?: number;
	totalTokens: number;
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
}

interface UsageRecord {
	provider: string;
	model: string;
	source: "assistant" | "compaction" | "branch_summary" | string;
	usage: UsageLike;
	timestamp?: number;
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Collect every usage record on the selected entry set. */
function collectUsage(entries: readonly Record<string, any>[]): UsageRecord[] {
	const records: UsageRecord[] = [];

	for (const entry of entries) {
		if (!entry || typeof entry !== "object") continue;
		const timestamp = num(entry.timestamp) || undefined;

		switch (entry.type) {
			case "message": {
				const message = entry.message;
				if (message?.role === "assistant" && message.usage) {
					records.push({
						provider: String(message.provider ?? "unknown"),
						model: String(message.model ?? "unknown"),
						source: "assistant",
						usage: message.usage as UsageLike,
						timestamp,
					});
				}
				break;
			}
			case "usage": {
				if (entry.usage) {
					records.push({
						provider: String(entry.provider ?? "unknown"),
						model: String(entry.model ?? "unknown"),
						source: entry.kind ? `usage:${entry.kind}` : "usage",
						usage: entry.usage as UsageLike,
						timestamp,
					});
				}
				break;
			}
			case "compaction":
			case "branch_summary": {
				if (entry.usage) {
					records.push({
						provider: String((entry.usage as any).provider ?? "unknown"),
						model: String((entry.usage as any).model ?? "unknown"),
						source: entry.type,
						usage: entry.usage as UsageLike,
						timestamp,
					});
				}
				break;
			}
		}
	}

	return records;
}

interface Totals {
	requests: number;
	input: number;
	output: number;
	reasoning: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
	costInput: number;
	costOutput: number;
	costCacheRead: number;
	costCacheWrite: number;
	costTotal: number;
}

const emptyTotals = (): Totals => ({
	requests: 0,
	input: 0,
	output: 0,
	reasoning: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	costInput: 0,
	costOutput: 0,
	costCacheRead: 0,
	costCacheWrite: 0,
	costTotal: 0,
});

function add(totals: Totals, usage: UsageLike): void {
	totals.requests += 1;
	totals.input += num(usage.input);
	totals.output += num(usage.output);
	totals.reasoning += num(usage.reasoning);
	totals.cacheRead += num(usage.cacheRead);
	totals.cacheWrite += num(usage.cacheWrite);
	totals.totalTokens += num(usage.totalTokens) || num(usage.input) + num(usage.output) + num(usage.cacheRead) + num(usage.cacheWrite);
	totals.costInput += usage.cost?.input ?? 0;
	totals.costOutput += usage.cost?.output ?? 0;
	totals.costCacheRead += usage.cost?.cacheRead ?? 0;
	totals.costCacheWrite += usage.cost?.cacheWrite ?? 0;
	totals.costTotal += usage.cost?.total ?? (usage.cost?.input ?? 0) + (usage.cost?.output ?? 0) + (usage.cost?.cacheRead ?? 0) + (usage.cost?.cacheWrite ?? 0);
}

const fmtTokens = (n: number): string => {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
	return String(n);
};

const fmtCost = (n: number): string => {
	if (n === 0) return "$0.00";
	if (n < 0.01) return `$${n.toFixed(4)}`;
	return `$${n.toFixed(2)}`;
};

/** USD per million tokens, or null when there is nothing to divide. */
const rate = (cost: number, tokens: number): number | null => (tokens > 0 ? cost / (tokens / 1_000_000) : null);

const fmtRate = (r: number | null): string => (r == null ? "-" : `$${r < 0.1 ? r.toFixed(3) : r.toFixed(2)}/M`);

const pct = (part: number, whole: number): string =>
	whole > 0 ? `${((part / whole) * 100).toFixed(part / whole >= 0.1 ? 0 : 1)}%` : "-";

/** Theme-shaped helper. `plain` drops all color so non-TUI output stays clean. */
interface ReportTheme {
	fg(color: string, text: string): string;
	bold(text: string): string;
}

const plainTheme: ReportTheme = { fg: (_color, text) => text, bold: (text) => text };

function buildReport(
	records: UsageRecord[],
	ctx: ExtensionCommandContext,
	scope: "branch" | "all",
	theme: ReportTheme = ctx.ui.theme as unknown as ReportTheme,
): string[] {
	const lines: string[] = [];

	const totals = emptyTotals();
	const byModel = new Map<string, Totals>();
	for (const record of records) {
		add(totals, record.usage);
		const key = `${record.provider}/${record.model}`;
		let bucket = byModel.get(key);
		if (!bucket) {
			bucket = emptyTotals();
			byModel.set(key, bucket);
		}
		add(bucket, record.usage);
	}

	const timestamps = records.map((r) => r.timestamp).filter((t): t is number => typeof t === "number");
	const durationMs = timestamps.length > 1 ? Math.max(...timestamps) - Math.min(...timestamps) : 0;

	// Header
	lines.push(theme.fg("accent", theme.bold("Session usage")));
	const sessionName = ctx.sessionManager.getSessionName();
	if (sessionName) lines.push(`${theme.fg("dim", "name")}  ${sessionName}`);
	lines.push(
		`${theme.fg("dim", "scope")}  ${scope === "all" ? "whole session file (all branches)" : "current branch"} · ${records.length} billed request${records.length === 1 ? "" : "s"}`,
	);
	if (durationMs > 0) {
		const seconds = Math.round(durationMs / 1000);
		lines.push(`${theme.fg("dim", "span")}  ${seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`} wall clock`);
	}

	if (records.length === 0) {
		lines.push("");
		lines.push(theme.fg("warning", "No usage recorded yet."));
		return lines;
	}

	// Cost block
	lines.push("");
	lines.push(theme.fg("accent", theme.bold("Cost")));
	const costRows: Array<[string, number, number]> = [
		["input (uncached)", totals.costInput, totals.input],
		["output", totals.costOutput, totals.output],
		["cache read", totals.costCacheRead, totals.cacheRead],
		["cache write", totals.costCacheWrite, totals.cacheWrite],
	];
	for (const [label, cost, tokens] of costRows) {
		lines.push(
			`  ${label.padEnd(16)} ${fmtCost(cost).padStart(9)}  ${pct(cost, totals.costTotal).padStart(5)}  ${fmtTokens(tokens).padStart(7)} tok  ${fmtRate(rate(cost, tokens))}`,
		);
	}
	lines.push(
		`  ${"total".padEnd(16)} ${theme.fg("success", fmtCost(totals.costTotal).padStart(9))}`,
	);

	// Tokens block
	lines.push("");
	lines.push(theme.fg("accent", theme.bold("Tokens")));
	const cacheable = totals.cacheRead + totals.input;
	lines.push(`  billed total     ${fmtTokens(totals.totalTokens).padStart(7)} tok`);
	lines.push(`  input            ${fmtTokens(totals.input).padStart(7)} tok   (${pct(totals.input, cacheable)} of uncached+cache-read)`);
	lines.push(`  output           ${fmtTokens(totals.output).padStart(7)} tok${totals.reasoning > 0 ? ` (incl. ${fmtTokens(totals.reasoning)} reasoning)` : ""}`);
	lines.push(`  cache read       ${fmtTokens(totals.cacheRead).padStart(7)} tok   hit rate ${pct(totals.cacheRead, cacheable)}`);
	lines.push(`  cache write      ${fmtTokens(totals.cacheWrite).padStart(7)} tok`);
	const blended = rate(totals.costTotal, totals.totalTokens);
	if (blended != null) lines.push(`  blended rate     ${fmtRate(blended)} across all token classes`);

	// Per-model block
	if (byModel.size > 0) {
		lines.push("");
		lines.push(theme.fg("accent", theme.bold("Per model")));
		const sorted = [...byModel.entries()].sort((a, b) => b[1].costTotal - a[1].costTotal || b[1].totalTokens - a[1].totalTokens);
		for (const [key, bucket] of sorted) {
			lines.push(
				`  ${theme.fg("toolTitle", key)}${bucket.requests > 1 ? theme.fg("dim", ` ×${bucket.requests}`) : ""}`,
			);
			lines.push(
				`    ${fmtCost(bucket.costTotal).padStart(9)} (${pct(bucket.costTotal, totals.costTotal)}) · ${fmtTokens(bucket.totalTokens)} tok · in ${fmtTokens(bucket.input)} / out ${fmtTokens(bucket.output)} / cache r ${fmtTokens(bucket.cacheRead)} w ${fmtTokens(bucket.cacheWrite)}`,
			);
		}
	}

	// Non-assistant sources (compaction, branch summaries, extension usage entries)
	const extras = records.filter((r) => r.source !== "assistant");
	if (extras.length > 0) {
		lines.push("");
		lines.push(theme.fg("accent", theme.bold("Other billed work")));
		const bySource = new Map<string, Totals>();
		for (const record of extras) {
			let bucket = bySource.get(record.source);
			if (!bucket) {
				bucket = emptyTotals();
				bySource.set(record.source, bucket);
			}
			add(bucket, record.usage);
		}
		for (const [source, bucket] of [...bySource.entries()].sort((a, b) => b[1].costTotal - a[1].costTotal)) {
			lines.push(
				`  ${source.padEnd(20)} ${fmtCost(bucket.costTotal).padStart(9)} · ${bucket.requests} call${bucket.requests === 1 ? "" : "s"} · ${fmtTokens(bucket.totalTokens)} tok`,
			);
		}
	}

	// Live context + rates from the active model definition
	const contextUsage = ctx.getContextUsage();
	if (contextUsage) {
		lines.push("");
		lines.push(theme.fg("accent", theme.bold("Context now")));
		const window = contextUsage.contextWindow;
		const tokens = contextUsage.tokens;
		if (tokens == null) {
			lines.push(`  unknown until the next response · window ${fmtTokens(window)} tok`);
		} else {
			lines.push(
				`  ${fmtTokens(tokens)} / ${fmtTokens(window)} tok (${contextUsage.percent?.toFixed(1) ?? "-"}%)`,
			);
			const model = ctx.model;
			if (model) {
				const cost = model.cost as any;
				lines.push(
					`  next request bills ~${fmtCost(((cost.input / 1e6) * tokens))} input + cache at ${theme.fg("dim", `${model.provider}/${model.id}`)} rates`,
				);
			}
		}
	}

	if (theme !== plainTheme) {
		lines.push("");
		lines.push(theme.fg("dim", "Press Enter or Esc to close"));
	}
	return lines;
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("usage", {
		description: "Show detailed session cost and token usage (/usage all for every branch)",
		getArgumentCompletions: (prefix: string) => {
			const items = [{ value: "all", label: "all", description: "Include abandoned branches" }];
			const filtered = items.filter((item) => item.value.startsWith(prefix));
			return filtered.length > 0 ? filtered : null;
		},
		handler: async (args, ctx) => {
			const scope: "branch" | "all" = /^\s*all\s*$/i.test(args ?? "") ? "all" : "branch";
			const entries = scope === "all" ? ctx.sessionManager.getEntries() : ctx.sessionManager.getBranch();
			const records = collectUsage(entries as unknown as Record<string, any>[]);

			if (ctx.mode !== "tui") {
				// Non-interactive: plain text, no ANSI.
				const report = buildReport(records, ctx, scope, plainTheme).join("\n");
				if (ctx.hasUI) {
					// RPC mode: forward through the protocol instead of stdout.
					await ctx.ui.notify(report, "info");
				} else if (ctx.mode === "json") {
					// stdout carries the JSON event stream; keep diagnostics off it.
					process.stderr.write(`${report}\n`);
				} else {
					console.log(report);
				}
				return;
			}

			const report = buildReport(records, ctx, scope);

			await ctx.ui.custom((_tui, theme, _keybindings, done) => {
				const container = new Container();
				container.addChild(new DynamicBorder((s: string) => theme.fg("accent", s)));
				for (const line of report) {
					container.addChild(new Text(line, 1, 0));
				}
				container.addChild(new DynamicBorder((s: string) => theme.fg("accent", s)));

				return {
					render: (width: number) => container.render(width),
					invalidate: () => container.invalidate(),
					handleInput: (data: string) => {
						if (matchesKey(data, "escape") || matchesKey(data, "enter")) done(undefined);
					},
				};
			});
		},
	});
}