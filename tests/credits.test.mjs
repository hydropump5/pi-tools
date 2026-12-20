import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";

// Exercise the real Pi extension loader and registry with an isolated profile.
const dir = mkdtempSync(join(tmpdir(), "pi-tools-credits-"));
after(() => rmSync(dir, { recursive: true, force: true }));
process.env.PI_CODING_AGENT_DIR = dir;
process.env.PI_OFFLINE = "1";
process.env.OPENROUTER_API_KEY = "test-only-openrouter-key";
// Match Pi Desktop's extension-only copy, including any private helper modules.
cpSync(new URL("../extensions/", import.meta.url), join(dir, "extensions"), { recursive: true });
const authPath = join(dir, "auth.json");
const credential = access => ({ type: "oauth", access, refresh: "fixture", expires: Date.now() + 3600000 });
writeFileSync(authPath, JSON.stringify({ openai: credential("native-test"), "openai-codex": credential("codex-test") }));
const { discoverAndLoadExtensions, ModelRegistry, ModelRuntime } = await import("@earendil-works/pi-coding-agent");
const registry = new ModelRegistry(await ModelRuntime.create({
	authPath, modelsPath: null, modelsStorePath: join(dir, "models-store.json"), allowModelNetwork: false,
}));
const codex = registry.getProvider("openai-codex").getModels()[0];
const native = registry.getProvider("openai").getModels()[0];
const router = { provider: "openrouter" };
const local = { provider: "local" };
const usage = { rate_limit: {
	primary_window: { used_percent: 80, limit_window_seconds: 18000, reset_at: 2000000000 },
	secondary_window: { used_percent: 55, limit_window_seconds: 604800 },
} };
const requests = [];
let reply;
beforeEach(t => {
	delete process.env.PI_CREDITS_STATUS;
	delete process.env.PI_CREDITS_CODEX_COMPANION;
	requests.length = 0;
	reply = url => Response.json(url.includes("openrouter.ai") ? { data: { total_credits: 10, total_usage: 5.47 } } : usage);
	t.mock.method(globalThis, "fetch", async (url, options) => {
		requests.push({ url, options });
		return reply(url);
	});
});

async function session(model, modelRegistry = registry) {
	const loaded = await discoverAndLoadExtensions([], dir, dir);
	assert.deepEqual(loaded.errors, []);
	const ext = loaded.extensions.find(e => e.commands.has("credits"));
	const messages = [];
	const statuses = new Map();
	const ctx = {
		model, modelRegistry, mode: "rpc", hasUI: true,
		ui: {
			setStatus: (key, text) => statuses.set(key, text),
			notify: text => messages.push(text),
		},
	};
	return {
		ctx, messages, footer: () => statuses.get("command:/credits"),
		command: (args = "") => ext.commands.get("credits").handler(args, ctx),
		event: async name => {
			for (const handler of ext.handlers.get(name)) await handler({}, ctx);
			await tick();
		},
	};
}

const waitFor = async predicate => {
	for (let i = 0; i < 100 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 5));
	assert.ok(predicate());
};

test("Codex: official OAuth request, real window lengths, report and clickable footer", async () => {
	const s = await session(codex);
	await s.event("session_start");
	await waitFor(() => s.footer());
	assert.match(s.footer(), /Codex used · 5h █████░ 80% · Weekly ███░░░ 55%/);
	assert.equal(requests[0].url, "https://chatgpt.com/backend-api/wham/usage");
	assert.equal(requests[0].options.headers.Authorization, "Bearer codex-test");
	assert.equal(requests[0].options.redirect, "error");
	await s.event("agent_end");
	assert.equal(requests.length, 1);
	await s.command();
	assert.equal(requests.length, 2);
	assert.match(s.messages[0], /5h +█{16}░{4} 80% used\n +Resets .+\nWeekly +█{11}░{9} 55% used/);
	assert.doesNotMatch(s.messages[0], /codex-test|native-test/);
});

test("Pi TUI / Pi Web report renders in a narrow panel and Esc closes it", async () => {
	const s = await session(codex);
	s.ctx.mode = "tui";
	let closed = false;
	let report;
	s.ctx.ui.custom = async factory => {
		const panel = factory({}, { fg: (_, text) => text }, {}, () => { closed = true; });
		report = panel.render(44).join("\n");
		panel.handleInput("\x1b");
	};
	await s.command();
	assert.match(report, /5h +█{16}░{4} 80% used/);
	assert.match(report, /Weekly +█{11}░{9} 55% used/);
	assert.equal(closed, true);
});

test("direct ChatGPT never sends its credential; companion is explicit, reversible and session-local", async () => {
	const s = await session(native);
	const other = await session(native);
	await s.event("session_start");
	await s.command();
	assert.match(s.messages[0], /chatgpt.com\/settings\/usage/);
	assert.doesNotMatch(s.footer(), /%|\$/);
	assert.equal(requests.length, 0);
	await s.command("codex");
	assert.match(s.messages.at(-1), /Separate Codex/);
	assert.doesNotMatch(s.footer(), /%/);
	await s.command("companion on");
	assert.match(s.footer(), /80%/);
	await other.command();
	assert.doesNotMatch(other.footer(), /%/);
	await s.command("companion off");
	assert.doesNotMatch(s.footer(), /%/);
	assert.deepEqual(requests.map(r => r.options.headers.Authorization), ["Bearer codex-test", "Bearer codex-test"]);
});

test("no companion requests for API keys, custom origins or non-OAuth Codex credentials", async () => {
	process.env.PI_CREDITS_CODEX_COMPANION = "1";
	for (const [model, overrides] of [
		[native, { isUsingOAuth: () => false }],
		[{ ...codex, baseUrl: "https://custom.invalid" }, {}],
		[native, { getProviderAuth: async () => undefined }],
		[native, { getProviderAuth: async () => ({ source: "environment", auth: { apiKey: "not-oauth" } }) }],
		[native, { getProviderAuth: async () => ({ source: "OAuth", auth: { baseUrl: "https://custom.invalid", apiKey: "bad-origin" } }) }],
	]) {
		const s = await session(model, Object.assign(Object.create(registry), overrides));
		await s.command();
		assert.doesNotMatch(s.messages.join(""), /%|bad-origin|not-oauth/);
	}
	assert.equal(requests.length, 0);
});

test("opted-in companion routes a Codex workspace hint only to the Codex endpoint", async () => {
	process.env.PI_CREDITS_CODEX_COMPANION = "1";
	const payload = { "https://api.openai.com/auth": { chatgpt_account_id: "workspace-1" } };
	const apiKey = `fake.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.fixture`;
	const s = await session(native, Object.assign(Object.create(registry), {
		getProviderAuth: async provider => provider === "openai-codex" ? { source: "OAuth", auth: { apiKey } } : undefined,
	}));
	await s.event("session_start");
	await waitFor(() => s.footer()?.includes("80%"));
	assert.equal(requests[0].options.headers["ChatGPT-Account-Id"], "workspace-1");
	assert.doesNotMatch(s.footer(), /workspace-1|fixture/);
});

test("missing, partial and malformed windows never imply a made-up quota or duration", async () => {
	const s = await session(codex);
	for (const [seconds, used, label] of [[3600, 0, "1h"], [900, 100, "15m"], [undefined, 6.5, "Primary"]]) {
		reply = () => Response.json({ rate_limit: { primary_window: { limit_window_seconds: seconds, used_percent: used } } });
		await s.command();
		assert.ok(s.footer().includes(label));
		assert.ok(s.footer().includes(`${used}%`));
		assert.doesNotMatch(s.messages.at(-1), /Weekly|Resets/);
	}
	for (const invalid of [null, -1, 101, "50", true]) {
		reply = () => Response.json({ rate_limit: { primary_window: { used_percent: invalid } }, credits: { balance: 88 } });
		await s.command();
		assert.doesNotMatch(s.footer(), /%/);
		assert.match(s.messages.at(-1), /no plan usage windows/);
	}
});

test("errors are quiet in background, redacted on demand and throttled", async () => {
	const s = await session(codex);
	reply = () => new Response("secret response", { status: 401 });
	await s.event("session_start");
	await waitFor(() => s.footer());
	await s.event("agent_end");
	assert.equal(requests.length, 1);
	assert.deepEqual(s.messages, []);
	await s.command();
	assert.match(s.messages[0], /401/);
	reply = () => { throw new Error("secret transport"); };
	await s.command();
	assert.doesNotMatch(s.messages.join(""), /secret/);
});

test("late responses cannot overwrite a different model or a closed session", async () => {
	for (const event of ["model_select", "session_shutdown"]) {
		const s = await session(codex);
		const late = Promise.withResolvers();
		reply = () => late.promise;
		const pending = s.command();
		await waitFor(() => requests.length);
		if (event === "model_select") s.ctx.model = local;
		await s.event(event);
		assert.equal(requests[0].options.signal.aborted, true);
		late.resolve(Response.json(usage));
		await pending;
		assert.equal(s.footer(), undefined);
		assert.deepEqual(s.messages, []);
		requests.length = 0;
	}
});

test("OpenRouter balance, masking, alternate report and model switching", async () => {
	const s = await session(router);
	await s.command();
	assert.equal(s.footer(), "credits $4.53");
	assert.match(s.messages[0], /OpenRouter credits/);
	assert.doesNotMatch(s.messages[0], /test-only-openrouter-key/);
	assert.equal(requests[0].options.headers.Authorization, "Bearer test-only-openrouter-key");
	s.ctx.model = codex;
	await s.event("model_select");
	await waitFor(() => s.footer()?.includes("80%"));
	await s.command("openrouter");
	assert.match(s.messages.at(-1), /OpenRouter credits/);
	assert.match(s.footer(), /80%/);
	s.ctx.model = local;
	await s.event("model_select");
	assert.equal(s.footer(), undefined);
});

test("off disables automatic requests, always retains the OpenRouter fallback", async () => {
	process.env.PI_CREDITS_STATUS = "off";
	const s = await session(codex);
	await s.event("session_start");
	await s.event("agent_end");
	assert.equal(requests.length, 0);
	await s.command();
	assert.match(s.messages[0], /80%/);
	assert.equal(s.footer(), undefined);
	process.env.PI_CREDITS_STATUS = "always";
	s.ctx.model = local;
	await s.event("model_select");
	await waitFor(() => s.footer() === "credits $4.53");
});
