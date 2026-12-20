# Backlog

## Direct ChatGPT usage API

`/credits` now supports shared plan usage through Pi's `openai-codex` OAuth login, including an opt-in companion for native OpenAI sessions. See [setup and limits](README.md#credits).

- [ ] Validate live usage and reset values against the selected account's usage page in both the CLI and Pi Desktop.
- [ ] Revisit native `openai` quota reporting when a supported read-only API exists ([upstream discussion](https://github.com/openai/codex/issues/54219)). Keep the app-specific allowance distinct from shared plan windows.
