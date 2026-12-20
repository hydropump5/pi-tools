# Changelog

## [1.5.0]

- `/credits` shows Codex plan windows, percent-used bars and reset times, with a compact clickable Pi Web status and a CLI footer. Native OpenAI sign-in gets a usage-page link and an optional, separately authenticated Codex companion.
- `/credits openrouter` and `/credits codex` request a specific report without switching models. OpenRouter setup, masked credential and clear commands are unchanged.
- Isolate footer state between sessions, cancel late updates after switches, and keep background refreshes off the agent's critical path.

## [1.4.2]

- README: trim "Recommended packages" to the starting five (pi-web-access, pi-subagents, pi-mcp-adapter, pi-claude-bridge, pi-memory); more get added over time.

## [1.4.1]

- README: add a "Recommended packages" section for third-party Pi packages, with install commands.

## [1.4.0]

- Add `/effort [level]` — alias for the built-in `/thinking`. Selector with no argument, direct set otherwise, using the same per-model level list and session-scoped change as `/thinking <level>`.

## [1.3.0]

- Footer is now provider-aware: shown only while the active model's provider is `openrouter` (default `auto` mode), re-evaluated on model switch and cleared when leaving.
- Add `PI_CREDITS_STATUS` override: `auto` (default), `always`, `off`. Documented in the README under "Footer status".

## [1.2.0]

- `/credits` now also shows the remaining balance in the status line (`credits $4.53`).
- Refreshes at session start and at most once a minute after an agent response; silent on failure; cleared on shutdown.

## [1.1.0]

- Add `/credits` — remaining/purchased/used OpenRouter credits via `GET https://openrouter.ai/api/v1/credits`.
- Credential resolution: `OPENROUTER_API_KEY` → saved key (`~/.pi/agent/credits.json`, mode 0600) → Pi's OpenRouter credential → first-time prompt. No token is hardcoded or committed.
- Subcommands: `/credits setup`, `/credits token`, `/credits clear`.

## [1.0.1]

- README: added an "Install on another system" section up front, rewritten in plain Markdown.
- Move the `v1` tag to this release so `@v1` installs include the new README.

## [1.0.0]

- Add `/usage` — session cost and token report, current branch or whole session file (`/usage all`).
- Add `/exit` — alias for the built-in `/quit`.
- Package both extensions for `pi install git:github.com/hydropump5/pi-tools`.
