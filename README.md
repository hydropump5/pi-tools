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
| `extensions/exit-alias.ts` | `/exit` — alias for the built-in `/quit` (calls `ctx.shutdown()`). |

## Update

```bash
pi update git:github.com/hydropump5/pi-tools   # one package
pi update --extensions                          # every installed package
```

A pinned git ref (tag or commit) is not moved by an update; to follow new work, re-install with the new tag or drop the ref.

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

Extensions are TypeScript run through jiti, so there is no build step. Host packages (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`) are supplied by Pi and declared as `peerDependencies` — never add them to `dependencies` or bundle them.

## Layout

```text
pi-tools/
├── package.json            # name, version, keywords, peerDependencies
├── settings.example.json   # personal settings template (not auto-applied)
├── CHANGELOG.md
└── extensions/
    ├── exit-alias.ts
    └── usage.ts
```

Conventional directories are discovered automatically; no `pi` manifest is needed while resources live in `extensions/`, `skills/`, `prompts/`, and `themes/`.
