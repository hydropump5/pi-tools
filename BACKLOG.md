# Backlog

Deferred requests. Nothing here is implemented or scheduled yet.

## Show subscription plan usage in /credits

- **Type:** Feature request
- **Requested behavior:** When the active session uses a plan/subscription-backed model, show its plan usage in `/credits` with hourly and weekly percentages and bars. When the active provider is a supported subscription provider, show a compact version of that usage in the footer status too, instead of leaving the footer empty or showing unrelated OpenRouter credits.
- **Current state:** `extensions/credits.ts` only queries OpenRouter account credits (`GET https://openrouter.ai/api/v1/credits`) and shows `credits $X.XX` only while the active provider is `openrouter` (unless `PI_CREDITS_STATUS=always`). It does not query subscription-plan usage.
- **Implementation notes:** Use real provider-reported usage and label the windows the active provider actually exposes (currently requested: hourly and weekly). Do not infer plan usage from token counts or cost. Add provider-specific credential resolution and queries for supported subscription providers, keeping OpenRouter balance handling intact and credentials masked. Match the existing on-demand refresh, throttled footer refresh and quiet failure behavior. Confirm which providers to support before implementing.
- **Done when:** `/credits` shows hourly and weekly plan usage percentages and bars for a supported subscription session; the footer status shows the active plan's usage when available; OpenRouter credit behavior is unchanged; and loading, refresh and unavailable/error states behave sensibly without leaking credentials.
