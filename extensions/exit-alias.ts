/**
 * /exit - alias for the built-in /quit command.
 *
 * The interactive mode handles `/quit` itself (shutdown), so an extension
 * command with that name would be shadowed; `/exit` is free and simply calls
 * the extension context's shutdown().
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.registerCommand("exit", {
		description: "Quit Pi (alias for /quit)",
		handler: async (_args, ctx) => {
			ctx.shutdown();
		},
	});
}
