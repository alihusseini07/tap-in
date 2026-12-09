# Exploration: OpenRouter and typed APIs for Tap In

**Status:** exploration, not a decision. Nothing here changes `docs/plan.md` or an issue until Ali decides.
**Date:** Dec 9, 2026.
**Why:** we have an OpenRouter API key until the end of December. What could Tap In use it for, and how do we keep those calls type-safe?

**How "typed APIs" is read here (Ali to confirm):** mainly **typed model calls**: the model's reply is constrained by a schema and checked before anything uses it. A shorter section covers **Tap In's own API** between the plugin, the Edge Function and the web app, where the same question comes up.

**Sources:** each fact about OpenRouter or Supabase is marked as one of:

- **docs:** read on the official page;
- **search:** from search summaries only;
- **unverified:** to check in the spike.

## In short

- **Where it runs:** model calls run only in the Supabase Edge Function, with the key as a function secret.
  - **Never in the plugin:** hooks must stay fast and fail open, and the plugin holds no secrets.
  - **Never in the browser:** anything `VITE_` reaches the browser, so the key would leak.
- **Best uses, ranked:**
  1. **A short AI digest on the brief,** written when the brief is created.
  2. **A "so far" summary on the live page** for someone joining late (Tovi, Dec 8).
  3. **Asking about the decision from the brief,** answered from the session log, never through Claude.
  These are stretch goal #27, split up.
- **Typed model calls:**
  - One Zod schema per feature, turned into a JSON Schema and sent as `response_format: json_schema` with `strict` and `require_parameters`.
  - Every reply is checked with the same Zod schema before it's stored. A reply that fails is retried once, then dropped.
  - The types come from Zod either way, so plain `fetch` is enough. OpenRouter's SDK only types the request, and its Deno support is unverified.
- **Tap In's own API:**
  - The plugin → function contract is a comment plus hand-written checks.
  - The function's database calls aren't checked against the generated types.
  - `deno check` now runs on the function in CI (#42, merged Dec 9).
  - Typing the function's database client is cheap and worth it. Moving every action to Zod isn't, this week.
- **Optional by design:**
  - Core features call no model API (`CLAUDE.md`). With no key, or once it expires, the AI parts hide and everything else works.
  - OpenRouter and a model provider become new recipients of session content. Send only rows already on the server (redacted on the laptop), with `zdr` and `data_collection: "deny"`, and say so in the sharing message.

## The data path

```
host's laptop ──(redacted steps, briefs)──▶ Edge Function ──▶ Postgres
                                               │
                                               └─(those same rows, no key to the browser)──▶ OpenRouter ──▶ model provider
                                                                                                    │
                     viewers ◀──(validated summary, shown as text, marked as AI)── Postgres ◀───────┘
```

- **What crosses to OpenRouter:** only step summaries, step content and brief fields already stored for a shared session. These are already redacted, and paths are already relative.
- **What never crosses:** the transcript, file bodies, anything from an unshared session, Claude's `session_id`, and the link token.
- **What never comes back to Claude:** model output. It's shown to viewers only, never returned as `additionalContext`. Session and viewer text can steer a summary, and Claude must not act on it.

## What OpenRouter gives us

| Feature | What it does | Source |
| --- | --- | --- |
| One key, many models | One OpenAI-style endpoint (`/api/v1/chat/completions`) for hundreds of models | docs |
| Structured outputs | `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`. Support is per endpoint. With `provider.require_parameters: true`, only endpoints that support it are used, or the request fails | docs |
| Strict isn't a guarantee | Providers without a native strict mode treat the schema as a strong hint, so validate every reply | docs |
| Privacy controls | Per request: `provider.zdr: true` (zero-data-retention endpoints only) and `provider.data_collection: "deny"` (no providers that store and may train). Account-wide settings live at openrouter.ai/settings/privacy. ZDR doesn't cover plugins or tools such as web search | docs |
| OpenRouter's own logging | Whether OpenRouter stores prompts by default for traffic that isn't ZDR | unverified |
| Provider routing | `provider.order`, `only`, `ignore`, `allow_fallbacks`, `sort: "price" \| "throughput" \| "latency"`, `max_price`, and a `models` list for fallbacks | docs |
| Key spend limit | Each key can have a credit `limit` (with an optional `limit_reset`); requests are refused once it's used up. An expired, deleted or disabled key gets `401` | docs |
| Prompt caching | For Claude: `cache_control: { type: "ephemeral" }`, 5 min by default, `ttl: "1h"` for longer; Gemini caches implicitly. Little use here, since our prompts are short | docs |
| TypeScript SDK | `@openrouter/sdk`, ESM only, typed request and response objects, "any JS or TS runtime". Beta status, version and Deno support aren't stated | docs, unverified |
| Agent SDK | `@openrouter/agent`: `callModel` plus `tool()` with Zod input schemas, for loops where the model calls tools. Not needed here | search |

## Where a model call can run

- **The Edge Function (the only place):**
  - Supabase limits:
    - a request with no response for 150 s gets `504` (all plans);
    - a worker lives at most 150 s on Free and 400 s on paid;
    - CPU time is capped at 2 s.
  - Waiting on `fetch` shouldn't count against CPU time. To confirm in the spike.
  - A summary call takes seconds, so one call fits easily. Wrap it in a hard deadline of about 20 s.
  - *Source: docs (search summary of Supabase's limits page).*
- **Not in a hook:** UserPromptSubmit times out at 30 s, every hook fails open, and each costs about 33 ms today. A model call there would slow every step.
- **Not in the browser:** the key would be public.

**What triggers a call matters more than where it runs.** The function runs with `auth: 'none'`, and viewers are anonymous.

- **Triggered by the host's plugin (an `ask`, or a Stop):** the caller proves itself with Claude's `session_id`, as today. Spend grows with the host's own activity, and each result is stored once and read by every viewer.
- **Triggered by a viewer (asking a question from the brief):** this needs a new browser → function path with its own check: an anonymous sign-in that has joined the session through a live link. It also needs a rate limit, because anyone with a link could run up the bill.
- **Recommendation:** start with plugin-triggered features only. Viewer-triggered Q&A comes later, with a per-session cap on top of the key's credit `limit`.

## The ideas, ranked

| # | Idea | Triggered by | Fits | Notes |
| --- | --- | --- | --- | --- |
| 1 | **AI digest on the brief:** 3–4 lines on what led to the decision, from the session's recent steps | the `ask` action | #27, MicroMentor idea 2, #20 | Generated in the background (`EdgeRuntime.waitUntil`) so `ask_teammate` still returns at once. The page fills it in through Realtime. #20 stays the version without AI, and is the fallback when there's no key |
| 2 | **"So far" summary on the live page** for someone joining late | Stop (once per turn) | #27, Tovi Dec 8 ("a visually rich experience for someone coming in") | One row per session, updated each turn. Late joiners read it first |
| 3 | **Ask about this decision** from the brief, answered from the session log | the viewer | #27 Q&A, MicroMentor idea 4 | Never passed to Claude. Needs the viewer path, its check and a rate limit (above) |
| 4 | **Brief check:** flag a brief that leaves out something the steps show (a constraint, an earlier decision) | the `ask` action | plan.md ("checked against the session log") | Show the host a warning; never block the send |
| 5 | **Suggested role** for a decision | the `ask` action | #25 | Needs teammates and specialties first |

Not for OpenRouter: #21 (Claude's reasoning from the transcript) is read locally and needs no model.

## Typed model calls: the design

**One Zod schema per feature.** It's the single source of three things:

- the JSON Schema sent to OpenRouter;
- the check on the reply;
- the TypeScript type the rest of the code uses.

Sketch for the Edge Function (Deno; not final code, imports pinned in the spike):

```ts
import { z } from "zod"; // "npm:zod@4" in the function's deno.json

const Digest = z.object({
  lines: z.array(z.string().max(200)).min(1).max(4),
  open_questions: z.array(z.string().max(200)).max(3),
});
type Digest = z.infer<typeof Digest>;

async function digest(steps: string[], signal: AbortSignal): Promise<Digest | null> {
  const key = Deno.env.get("OPENROUTER_API_KEY");
  if (!key) return null; // optional feature: no key, no digest

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal, // AbortSignal.timeout(20_000), or one combined with the caller's signal
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL, // chosen in the spike
      messages: [{ role: "system", content: DIGEST_PROMPT }, { role: "user", content: steps.join("\n") }],
      response_format: {
        type: "json_schema",
        json_schema: { name: "digest", strict: true, schema: z.toJSONSchema(Digest) },
      },
      provider: { require_parameters: true, zdr: true, data_collection: "deny", sort: "latency" },
    }),
  });
  if (!res.ok) return null; // 401 (expired key), 402, 404 (no endpoint) and so on: the feature hides
  const text = (await res.json())?.choices?.[0]?.message?.content;
  const parsed = Digest.safeParse(JSON.parse(text ?? "null"));
  return parsed.success ? parsed.data : null; // the caller may retry once on a schema miss
}
```

**Rules that come with it:**

- **Never store or show unchecked output.** A reply that fails `safeParse` is retried once, then dropped.
- **Show it as plain text** (like summaries today), marked as AI-written.
- **Never log prompts or replies.** Ids, counts and durations only, as now.
- **A hard deadline around the whole call.** OpenRouter can keep a connection open past a client timeout while it waits for the model, and providers for the same model vary a lot in speed. So use an `AbortSignal` deadline, plus `sort: "latency"` or a pinned `provider.order`.
- **To verify in the spike:** whether `z.toJSONSchema` output passes the chosen endpoint's strict mode. Strict modes often require `additionalProperties: false` and every property listed in `required`.

**Typing the request:**

| Option | Request typed | Reply typed | Cost |
| --- | --- | --- | --- |
| `fetch` + our own small request type + Zod | yes, by us | yes (Zod) | No new dependency besides Zod; certain to work in the edge runtime |
| `@openrouter/sdk` + Zod | yes, generated (`provider` fields and so on) | yes (Zod; the SDK returns the JSON as a string) | A beta dependency; Deno support unverified |
| `openai` SDK pointed at OpenRouter + Zod | partly (no `provider` fields) | yes (Zod) | A bigger dependency that doesn't know OpenRouter's options |
| `@openrouter/agent` | yes | yes | Built for tool loops we don't have |

**Recommendation:** `fetch` + Zod. The SDK is the better choice only if the spike shows it loads in `supabase functions serve` and passes `deno check`. It catches typos in `provider` fields, but not in the reply.

**Picking a model (spike):** filter the models page by `structured_outputs`, prefer endpoints that offer ZDR, and time a few cheap fast models on fake session data. Other AXL teams found it best to:

- **use alias slugs** (`~author/family-latest`) so a model upgrade needs no code change;
- **size timeouts from measured throughput** rather than guessing.

## Tap In's own API: how typed it is today

| Boundary | Today | Gap |
| --- | --- | --- |
| Plugin → Edge Function (`hook`) | The contract is a comment at the top of `supabase/functions/hook/index.ts`. The body is `Record<string, unknown>`, checked field by field (`shortString` and similar). The plugin side is JavaScript with JSDoc, checked by `tsc --checkJs` | The two sides share no type. A renamed field would only fail at runtime |
| Edge Function → Postgres | `ctx.supabaseAdmin.rpc("record_step", {...})` and so on | Whether this client is typed with the generated `Database` types is unverified; the function doesn't import them |
| The function as a whole | `deno check` on every Edge Function in CI (`supabase/tests/check-functions.sh`, #42, merged Dec 9) | Done |
| Web → Postgres | The generated `web/src/lib/database.types.ts`; CI fails if it's out of date | Fine |

**Options, cheapest first:**

1. **#42 is done.** `deno check` in CI was the prerequisite for any typed work in the function, including the OpenRouter call above.
2. **Type the function's database client** with the generated `Database` types, so `rpc` names and arguments are checked. It's the same file the web app uses, imported or generated a second time. #42's check then covers it.
3. **Zod for each action's body** at the function boundary, replacing the hand-written checks. The function gets real types, but the plugin can't share them (it has no dependencies), and it touches every action. Not this week.

**Recommendation:** 2 now; 3 only if the contract keeps changing after the demo.

## Privacy, spend and expiry

- **A new recipient.** Once any AI feature ships:
  - the sharing messages (`/collaborate`, and the forced prompt for `ask_teammate`) say session content may go to an AI model for summaries;
  - `CLAUDE.md`'s "Key behaviours" gets a line about it.
- **Send only what's already on the server for a shared session.** The plugin sends nothing new for these features.
- **Per request:** `zdr: true` and `data_collection: "deny"`. They're separate controls; set both. Ali should also check the account's privacy settings.
- **Spend:**
  - a credit `limit` on the key;
  - one generation per brief, and one per turn for the summary, stored and reused;
  - viewer-triggered calls (idea 3) only behind a per-session rate limit.
  - Another AXL team's open AI routes are bounded only by in-memory per-client and site-wide limits, which they say are just a speed bump on serverless.
- **Expiry:** the key ends with December.
  - On `401`, or with no key set, the AI parts hide quietly.
  - The demo (Dec 14) is covered. Anything after the month needs a new key or the feature stays off.
- **Demo data is fake** (project rule), so nothing real reaches a provider during the hackathon.

## Spike (before any issue)

Run on the local stack with fake data, the key set as a function secret (never committed):

1. **Runtime:**
   - `npm:zod@4` and `z.toJSONSchema` load in the edge runtime and pass `deno check`;
   - same check for `@openrouter/sdk`, to decide between it and `fetch`.
2. **Strict mode:** one structured-output call per candidate model with `require_parameters`, `zdr` and `data_collection: "deny"`. Record:
   - whether the schema is accepted in strict mode;
   - latency (median and slowest) over about 10 calls;
   - how often the reply fails `safeParse`.
3. **Failure paths:** behaviour with no key, with a wrong key (`401`), and past the deadline.
4. **Wall clock:** `EdgeRuntime.waitUntil` from the `ask` action keeps the MCP reply fast while the digest finishes.
5. **Spend:** what one digest costs, from the `usage` returned.

## Suggested issues

- **#42** (`deno check` in CI) is merged (Dec 9), so typed work in the function is checked from the start.
- **Type the hook function's database client** with the generated `Database` types: a new, small issue.
- **Rescope #27** into:
  - (a) the AI digest on the brief, plugin-triggered (idea 1): now **#65** (Ali, Dec 9);
  - (b) the "so far" summary on the live page (idea 2);
  - (c) Q&A from the brief (idea 3), later, with the viewer path and rate limit.
- **Idea 4:** a note on (a).
- **Idea 5:** stays with #25.

## How other AXL teams did it (company project cards)

- **andam-photos, "LLM reliability wrapper"** (`src/lib/reliability/`, `docs/reliability.md`; reuse: module; tied to Zod and their OpenRouter and Anthropic error classes):
  - `withRetry` gives each JSON call 3 attempts, a 20 s per-attempt timeout and a 45 s total budget;
  - it retries Zod errors, bad JSON, 429 and 5xx, but never auth errors or other 4xx;
  - their docs list four ways model JSON fails: schema violations, fenced or partial JSON, rate limits and server errors, and stalls.
  - The shape fits our call directly; we'd need a smaller budget.
- **debateroomvc, "Rate limiting and spend caps"** (`src/lib/security/`, `src/middleware.ts`; reuse: module): open AI routes, bounded by per-client and site-wide per-minute and per-day caps. Their own comment says this is a cost control and only a speed bump on serverless. Relevant to idea 3.
- **palladium, "LLM provider routing"** (`backend/app/llm/`): lessons on OpenRouter alias slugs and on timeouts sized from measured throughput.
- **majel, "LLM provider routing"** (`majel/Core/Services/Inference/`): one OpenRouter key for every call, and a table that maps each use to one model.

No code is copied. Ask first if any of it should be.

## Open questions for Ali

1. Is "typed APIs" what you meant: typed model calls first, then Tap In's own contract? Or another service?
2. Which AI features, if any, are worth it before the Dec 14 demo: idea 1 only, or 1 and 2?
3. The key:
   - Is it ours to use for Tap In?
   - What's its credit limit?
   - Who checks the account's privacy (ZDR) settings?
4. Should the typed database client go ahead whether or not we use OpenRouter?

## Sources

- OpenRouter docs:
  - [TypeScript SDK](https://openrouter.ai/docs/client-sdks/typescript/overview)
  - [Structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs)
  - [Zero data retention](https://openrouter.ai/docs/guides/privacy/zero-data-retention)
  - [Privacy and logging](https://openrouter.ai/docs/guides/features/privacy-and-logging)
  - [Provider selection](https://openrouter.ai/docs/guides/routing/provider-selection)
  - [API keys](https://openrouter.ai/docs/guides/overview/auth/provisioning-api-keys)
  - [Authentication](https://openrouter.ai/docs/api-reference/authentication)
  - [Prompt caching](https://openrouter.ai/docs/guides/best-practices/prompt-caching)
  - [Agent SDK tools](https://openrouter.ai/docs/agent-sdk/call-model/tools) (search only)
- Supabase:
  - [Edge Functions limits](https://supabase.com/docs/guides/functions/limits)
  - [Wall clock time limit](https://supabase.com/kb/troubleshooting/edge-function-wall-clock-time-limit-reached-Nk38bW)
  - [CPU limits](https://supabase.com/docs/guides/troubleshooting/edge-function-cpu-limits)
- This repo:
  - `supabase/functions/hook/index.ts`
  - `docs/plan.md` (stretch goals)
  - issues #20, #21, #25, #27, #42
  - `docs/explorations/2026-12-09-micromentor.md`
