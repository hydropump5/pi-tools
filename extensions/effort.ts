/**
 * /effort - alias for the built-in /thinking command.
 *
 *   /effort            pick a thinking level (selector in the TUI)
 *   /effort <level>    set it directly: off, minimal, low, medium, high, xhigh, max
 *
 * An extension command cannot invoke a built-in command, so this mirrors
 * /thinking's behavior: the same available-level list for the active model
 * and the same session-scoped change (no persisted default).
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";

const LEVELS_HINT = "off, minimal, low, medium, high, xhigh, max";

/** Levels the active model supports, exactly as the built-in command computes them. */
function levelsFor(ctx: ExtensionContext): string[] {
	if (!ctx.model) return ["off"];
	try {
		const levels = getSupportedThinkingLevels(ctx.model as never) as unknown as string[];
		return levels.length > 0 ? levels.map((level) => level.toLowerCase()) : ["off"];
	} catch {
		return ["off"];
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("effort", {
		description: `Alias for /thinking - set or pick the thinking level (${LEVELS_HINT})`,
		getArgumentCompletions: (prefix: string) => {
			const needle = prefix.trim().toLowerCase();
			const items = LEVELS_HINT.split(", ").map((value) => ({
				value,
				label: value,
				description: "thinking level",
			}));
			const filtered = items.filter((item) => item.value.startsWith(needle));
			return filtered.length > 0 ? filtered : null;
		},
		handler: async (args, ctx) => {
			const levels = levelsFor(ctx);
			const requested = (args ?? "").trim().toLowerCase();

			if (!requested) {
				const current = pi.getThinkingLevel();
				if (ctx.mode !== "tui" || !ctx.hasUI) {
					ctx.ui.notify(`Thinking level: ${current} (available: ${levels.join(", ")})`, "info");
					return;
				}
				const choice = await ctx.ui.select(`Thinking level (current: ${current})`, levels);
				if (!choice) return;
				pi.setThinkingLevel(choice as never);
				ctx.ui.notify(`Thinking level: ${pi.getThinkingLevel()}`, "info");
				return;
			}

			const match = levels.find((level) => level === requested);
			if (!match) {
				ctx.ui.notify(`Unknown thinking level "${requested}". Available: ${levels.join(", ")}.`, "error");
				return;
			}

			pi.setThinkingLevel(match as never);
			ctx.ui.notify(`Thinking level: ${pi.getThinkingLevel()}`, "info");
		},
	});
}
