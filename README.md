# pi-tools

Personal [Pi](https://pi.dev) (`@earendil-works/pi-coding-agent`) customizations, packaged so they can be installed on any machine with one command.

## Install on another system

```bash
pi install git:github.com/hydropump5/pi-tools@v1
```

Then confirm and activate:

```bash
pi list          # shows git:github.com/hydropump5/pi-tools@v1
# in an already-open session: /reload   (or just restart pi)
```

Variants:

```bash
pi install git:github.com/hydropump5/pi-tools@v1     # pinned to the v1 tag (recommended)
pi install git:github.com/hydropump5/pi-tools        # tracks the default branch
pi -e git:github.com/hydropump5/pi-tools@v1         # try once, without writing settings
pi install git:github.com/hydropump5/pi-tools -l    # opt a single project in via .pi/settings.json
```

The repo is public, so no GitHub credentials are needed. Pi runs git with `GIT_TERMINAL_PROMPT=0`, so if you ever make this repo private, each machine needs a git credential helper (`gh auth setup-git`) or an ssh agent *before* installing.

## Contents

| Resource | What it does |
| --- | --- |
| `extensions/usage.ts` | `/usage` — session cost and token report. `/usage` covers the current branch (what the model actually sees); `/usage all` includes every entry in the session file, including abandoned branches. Per-model breakdown, cache hit rate, blended $/M rate, and live context usage. |
| `extensions/credits.ts` | `/credits` — Codex plan usage bars or OpenRouter balance in the report and footer. See [Setup and limits](#credits). |
| `extensions/effort.ts` | `/effort [level]` — alias for the built-in `/thinking`: pick a level from a selector or set it directly (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`). Session-scoped, like `/thinking <level>`. |
| `extensions/exit-alias.ts` | `/exit` — alias for the built-in `/quit` (calls `ctx.shutdown()`). |

## Recommended packages

Third-party Pi packages I use alongside this one. They are **not** part of this repo, not written by me, and not reviewed here — treat them like any other code that runs with your permissions. Try one with `pi -e …` before installing, and pin a version when you do.

| Package | What it adds | Install |
| --- | --- | --- |
| [pi-web-access](https://github.com/nicobailon/pi-web-access) | Web search, URL fetching, GitHub repo cloning, PDF extraction, and YouTube video understanding. | `pi install npm:pi-web-access` |
| [pi-subagents](https://github.com/nicobailon/pi-subagents) | Single-agent delegation and scripted multi-agent workflows. | `pi install npm:pi-subagents` |
| [pi-mcp-adapter](https://github.com/nicobailon/pi-mcp-adapter) | MCP (Model Context Protocol) adapter extension. | `pi install npm:pi-mcp-adapter` |
| [pi-claude-bridge](https://github.com/elidickinson/pi-claude-bridge) | Uses Claude Code (via the Agent SDK) as a model provider. | `pi install npm:pi-claude-bridge` |
| [pi-memory](https://github.com/jayzeng/pi-memory) | Memory with semantic search across daily logs. | `pi install npm:pi-memory` |

Browse more at the [Pi package gallery](https://pi.dev/packages) or the npm keyword search for [`pi-package`](https://www.npmjs.com/search?q=keywords:pi-package). Descriptions above are taken from each package's own npm metadata.

## Credits

Use `/credits` to refresh the active provider's report, or click its status in Pi Web. In the CLI the same status is plain text. For example, if Codex reports two windows:

```text
Codex used · 5h █████░ 80% · Weekly ███░░░ 55%
```

Bars show **percent used**, not remaining. The full report includes local reset times when available. Windows come from the provider, not session token counts, and may differ by account. No model call is made.

### ChatGPT subscriptions

- **`openai-codex`** (legacy Pi login): `/credits` uses Pi's Codex OAuth session to read the main plan windows from `https://chatgpt.com/backend-api/wham/usage`. This undocumented, read-only endpoint can change. The extension does not read browser cookies, save OAuth credentials or follow redirects.
- **`openai`** (Sign in with ChatGPT): [the direct login does not expose a quota API](https://github.com/openai/sign-in-with-chatgpt-devkit/issues/3). By default `/credits` points to [ChatGPT Settings → Usage](https://chatgpt.com/settings/usage). The extension never sends the direct login's token to the Codex endpoint. OpenAI API keys are not treated as subscriptions.
- **Optional companion:** If your Pi version offers the separate `openai-codex` login, sign in with **the same ChatGPT account and workspace** using `/login openai-codex`. Keep `openai` as the active provider. Try `/credits codex` once, then `/credits companion on` to use those bars for the current session. `/credits companion off` disables it. For a default across new sessions, set `PI_CREDITS_CODEX_COMPANION=1` before starting Pi or Pi Desktop. No preference is written by the commands.

The companion displays the **Codex login's** plan. It does not verify that both logins match or measure the direct app's individual allowance. If the account differs or Codex isn't available, use the ChatGPT usage page instead.

### OpenRouter credentials

`/credits openrouter` calls `GET https://openrouter.ai/api/v1/credits` and reports remaining, purchased, and used credits. It resolves a token in this order:

1. `OPENROUTER_API_KEY` environment variable.
2. The key saved by `/credits setup` at `${PI_CODING_AGENT_DIR:-~/.pi/agent}/credits.json`, written mode `0600`.
3. Pi's own OpenRouter credential — `pi auth login openrouter`, `auth.json`, or the provider env var — so Pi users already signed in to OpenRouter need no extra setup.
4. A first-time prompt that validates the pasted key and offers to save it.

Nothing is hardcoded and nothing is committed: the saved key lives in the agent config directory, never in this repository (`credits.json` is gitignored here as a belt-and-braces measure). Keys are validated before they are saved, masked (`sk-or-…7f20`) in every report, and never written to logs or session entries.

| Command | Behavior |
| --- | --- |
| `/credits` or `/credits refresh` | Refresh the active provider's usage. |
| `/credits codex` | Check the Codex login once, without changing models or opting into companion mode. |
| `/credits companion on` or `/credits companion off` | Use or stop using the separate Codex login for native OpenAI sessions until reload or restart. |
| `/credits openrouter` | Show the OpenRouter balance from any model; prompts in the TUI if no key is available. |
| `/credits setup` | Paste, validate, and optionally save a key (also used to override a bad one). |
| `/credits token` | Show the OpenRouter credential source, masked. |
| `/credits clear` | Delete the saved key; `OPENROUTER_API_KEY` and Pi's store are untouched. |

### Footer status

The extension checks the active provider on session start and model switches, then refreshes at most once per minute after an agent response. It does not poll while idle. Background failures never open a prompt. Use `/credits` to retry or see details. Checking a different provider explicitly does not replace the active provider's footer.

Override the visibility with the `PI_CREDITS_STATUS` environment variable:

| `PI_CREDITS_STATUS` | Behavior |
| --- | --- |
| unset / `auto` | Show OpenRouter's `credits $4.53`, Codex plan bars, or a ChatGPT usage shortcut for direct sign-in. Hide on unrelated models. |
| `always` | Use OpenRouter as the fallback on other models, including custom provider names. |
| `off` | No footer or automatic requests. Manual commands still work. |

```bash
export PI_CREDITS_STATUS=always   # macOS/Linux, or set it in your shell profile
```

```powershell
$env:PI_CREDITS_STATUS = "always"  # Windows PowerShell (session scope)
```

The variable is read at refresh time, so a `/reload` is enough to pick up a changed value in a running session. Anything other than `always`, `off`, or `auto` falls back to `auto`.

## Update

```bash
pi update git:github.com/hydropump5/pi-tools   # one package
pi update --extensions                          # every installed package
```

A pinned git ref (tag or commit) is not moved by an update; to follow new work, re-install with the new tag or drop the ref.

Deferred requests are tracked in [BACKLOG.md](BACKLOG.md).

## Do not double-load

Once this package is installed, do not also keep copies in `~/.pi/agent/extensions/` — the same command or handler would be registered twice. The package is the single source of truth: edit here, commit, then `pi update`.

## Settings are not part of the package

Packages carry extensions, skills, prompt templates, and themes only. Model defaults and other preferences live in `~/.pi/agent/settings.json` and must be copied by hand. `settings.example.json` holds the personal defaults used alongside this package.

Never commit `auth.json` or anything else holding credentials.

## Development

```bash
# load the working tree without installing it
pi -e ./extensions/usage.ts

# or install the local checkout (loaded in place, no copy)
pi install ./
```

Extensions are TypeScript run through jiti, so there is no build step. Host packages (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`, `@earendil-works/pi-ai`) are supplied by Pi and declared as `peerDependencies` — never add them to `dependencies` or bundle them.

For the offline `/credits` tests, use Node 24 with the peer dependencies available locally (tested with Pi 1.10.0) and run `npm test`. The tests use Pi's extension loader, temporary profiles, synthetic credentials and mocked HTTP responses.

## Layout

```text
pi-tools/
├── package.json            # name, version, keywords, peerDependencies
├── settings.example.json   # personal settings template (not auto-applied)
├── CHANGELOG.md
└── extensions/
    ├── credits.ts
    ├── lib/plan-usage.ts   # helper; copy the extensions directory as a unit
    ├── effort.ts
    ├── exit-alias.ts
    └── usage.ts
```

Conventional directories are discovered automatically; no `pi` manifest is needed while resources live in `extensions/`, `skills/`, `prompts/`, and `themes/`.
