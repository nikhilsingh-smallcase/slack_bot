# Analytics Slack Bot — HLD

> Reference doc. Mirrors implemented behavior in `src/`. Update this when you change behavior.

## 1. Goal

Slack bot accepting NL analytics questions (`@bot how many DAU last week`), forwards to in-house analytics backend, renders a rich Slack Block Kit answer with a deep-link to Mixpanel.

Bot is **frontend-only** — backend (NL → SQL/Mixpanel) lives in a separate repo, owned by analytics team.

## 2. Scope

**In** Slack ingress (Socket Mode), ack+edit UX, backend call, Block Kit rendering, thread-aware follow-ups, refine flow, retry button, in-memory state, `/healthz`, structured console logs.

**Out (v1)** auth on backend (open routes), per-user OAuth, rate limits, inline charts, marketplace distribution, Home tab, feedback (👍/👎), persistent state, multi-instance HA, SIGTERM-graceful shutdown, retries.

## 3. Tech

| | |
|---|---|
| Runtime | Node **22 LTS**, npm |
| Lang | TypeScript (strict, ESM, NodeNext) |
| Slack SDK | `@slack/bolt` 4.x (Socket Mode), `@slack/types`, `@slack/web-api` |
| HTTP client | native `fetch` + `AbortController` (no axios) |
| Schema | `zod` |
| Lint/format | ESLint + Prettier + Husky + lint-staged (pre-commit) |
| Tests | Vitest |
| Env loading | Node 22 native `--env-file=.env` (no `dotenv` dep) |
| Dep pinning | exact versions (no `^`/`~`) |

## 4. Architecture

```
┌──────────┐  WebSocket  ┌────────────────────────┐  HTTP POST  ┌──────────────────┐
│  Slack   │ ◄─────────► │  Bot (this repo)        │ ──────────► │  Analytics       │
│          │             │  Bolt + Socket Mode     │             │  Backend (TBD)   │
│          │             │  ThreadStore (memory)   │ ◄────────── │  NL→SQL/Mixpanel │
└──────────┘             └────────────────────────┘  JSON       └──────────────────┘
                                  │
                                  └── /healthz (HTTP, separate tiny server on $HEALTH_PORT)
```

Single Node process. Outbound WebSocket to Slack (no public ingress). Outbound HTTP to backend (`BACKEND_URL`, no auth header).

## 5. Slack app config

Click-configure in `api.slack.com/apps`:

**Scopes (bot)** `app_mentions:read`, `chat:write`, `im:read`, `im:write`, `im:history`, `users:read`
**Events** `app_mention`, `message.im`
**Features** Socket Mode ON, Interactivity ON, Bot user ON
**Tokens** `xoxb-…` (bot), `xapp-…` (app-level for Socket Mode)
**Signing secret** still required by Bolt even in Socket Mode

Bot identity: **Pixel** (display name `Pixel`, handle `@pixel`). Avatar: pixel-art robot/face (artwork TBD). Vibe: friendly, approachable.

## 6. Interaction model

- **`@mention` in channel** → top-level msg = NEW query · in-thread reply (to a bot answer) = follow-up
- **DM the bot** → top-level DM = NEW query · in-thread reply in DM = follow-up
- **Bot must be invited** to a channel before it responds (`/invite @bot`)
- **Mention text is stripped** of leading `<@U…>` tags via regex `/<@[A-Z0-9]+>\s*/g`
- **DM filter** ignores: messages with any `subtype` (edits, deletes, joins), messages from any `bot_id`, messages from `context.botUserId`
- **Thread key** is the canonical identifier of a conversation: `${team_id}|${channel_id}|${thread_ts}` (pipe-separated). For top-level messages, `thread_ts = event.ts`. For in-thread, `thread_ts = event.thread_ts`.

## 7. Backend contract

`POST {BACKEND_URL}` (no path appended — the env var IS the URL)
`Content-Type: application/json`, `Accept: application/json`
Timeout: `BACKEND_TIMEOUT_MS` (default `60000`) via `AbortController`.
No retries. No auth header.

### 7.1 Request

```ts
{
  question: string,
  user_id: string,         // Slack user id (e.g., "U0123")
  thread_id: string,       // thread_key, pipe-separated
  history: { q: string, a: string }[]  // last ≤5 turns from ThreadStore
}
```

### 7.2 Response — success (`AnswerPayload`)

```ts
{
  status: "ok",
  answer_text: string,
  summary?: string | null,
  assumptions?: string[] | null,
  confidence: "high" | "medium" | "low",
  data_source: "mixpanel" | "db",
  mixpanel_url?: string | null,     // must be a valid URL if present
  markdown?: string | null,          // optional — GFM rendered via Slack 'markdown' block (12000 char cap)
  query_id?: string | null,          // optional — trace id when backend has one
  took_ms: number                    // non-negative
}
```

### 7.3 Response — error (`ErrorPayload`)

```ts
{
  status: "error",
  error_code: string,
  error_message: string,
  query_id?: string | null
}
```

### 7.4 Parsing — `parsePayload(raw)` discriminated union

```ts
| { kind: 'ok',          payload: AnswerPayload }
| { kind: 'error',       payload: ErrorPayload }
| { kind: 'fallback',    answer_text: string }      // only answer_text present
| { kind: 'parse_error', reason: string }            // none of the above matched
```

Resolution order: AnswerPayloadSchema → ErrorPayloadSchema → **LooseErrorShape** → AnswerTextFallbackSchema → `parse_error`.

**LooseErrorShape** catches malformed error responses (`status:'error'` but missing `error_code`/`error_message`, or leaking success-side fields like `answer_text`/`summary`). Synthesizes a valid `ErrorPayload`:
- `error_code` ← `error_code` if non-empty, else `'backend_error'`
- `error_message` ← first non-empty of `error_message`, `answer_text`, `summary`, else `'Backend returned an error.'`
- `query_id` ← `query_id ?? null`

### 7.5 Backend-call result envelope — `postQuery` returns

```ts
{
  parsed: ParsedPayload,
  raw: unknown,
  http_status: number,   // 0 on network/timeout failure
  took_ms: number
}
```

### 7.6 Synthesized error envelopes (client-side)

| condition | becomes |
|---|---|
| `AbortError` (timeout) | `{ status:'error', error_code:'backend_timeout', error_message: 'Backend timed out after Xms.' }` |
| any other thrown error | `{ status:'error', error_code:'network_error', error_message: <err.message> }` |
| empty/non-JSON body | `{ kind:'parse_error', reason:'empty or non-JSON response' }` |

## 8. UI / rendering

### 8.1 Success layout (Block Kit)

```
[ section · mrkdwn ]    *<answer_text>*
[ section · plain  ]    <summary>                      (skipped if empty)
[ context · mrkdwn ]    • <assumption 1>               (skipped if empty)
                        • <assumption 2>
[ markdown ]            <markdown>                     (skipped if null/empty after trim)
[ context · mrkdwn ]    🟢 high · mixpanel · 4.2s · `<query_id>`     (query_id chip omitted if absent)
[ actions  ]            [ Open in Mixpanel ↗ ] [ Refine ]
```

- Markdown block is skipped if `markdown` is null or empty after trim. Renders GFM: headers, lists, tables, code blocks, links, etc.
- Confidence emoji: `high → 🟢`, `medium → 🟡`, `low → 🔴`
- `Open in Mixpanel` button: URL link, `action_id: 'open_mixpanel'` (no handler — Slack opens externally). Rendered only if `mixpanel_url` is non-null.
- `Refine` button: `action_id: 'refine_query'`, `value: <thread_key>`. Always present on success.
- `block_id: 'answer_actions'` on the action row.

### 8.2 Fallback layout (only `answer_text` was parseable)

```
[ section · mrkdwn ]    *<answer_text>*
[ actions  ]            [ Refine ]
```

State turn stored with `query_id: 'fallback'`.

### 8.3 Error layout

```
[ section · mrkdwn ]    ⚠️ <error_message>
[ context · mrkdwn ]    code: `<error_code>` · `<query_id>`     (query_id omitted if absent)
[ actions  ]            [ Retry ]
```

`Retry` button: `action_id: 'retry_query'`, `value: JSON.stringify({ thread_key, last_question })`.
`block_id: 'error_actions'`.

### 8.4 Thinking / progress (`stages.ts`)

1. Post placeholder `🤔 Thinking…` via `chat.postMessage` w/ `thread_ts`.
2. Start jittered stage scheduler — randomized order from pool, **3000–6000 ms** spacing, **max 2 intermediate edits** before final.
3. Each scheduled edit calls `chat.update` on the placeholder.
4. Failed `chat.update` is logged at `warn` and **non-fatal** — scheduler continues so the final edit still lands.
5. On backend response: `scheduler.cancel()` aborts pending edits, then the final blocks are written via `chat.update`.

Starter pool (`STARTER_POOL`) — 30 playful entries, randomized + max 2 shown per query so repetition is rare. Sample:
- `🕵️ Sniffing around the data…`
- `🪛 Tightening the JOINs…`
- `🎩 Pulling numbers out of the hat…`
- `🦊 Outfoxing the outliers…`
- `🤝 Negotiating with the query planner…`

Full list lives in `src/renderer/stages.ts` — edit there.

Scheduler accepts `rng`, `setTimer`, `clearTimer` overrides for deterministic tests.

### 8.5 Long-answer split

Constants (`renderer/blocks.ts`):
- `SLACK_BLOCK_LIMIT = 50` (informational, Slack's hard cap)
- `SLACK_SECTION_TEXT_LIMIT = 3000` (informational, Slack's section text cap)
- `BLOCK_SOFT_LIMIT = 45` (split trigger)
- `SECTION_TEXT_SOFT_LIMIT = 2800` (split trigger)

If total blocks > `BLOCK_SOFT_LIMIT` OR any section text > `SECTION_TEXT_SOFT_LIMIT` OR any markdown block text > `SECTION_TEXT_SOFT_LIMIT`:
- `primary` = first **2** blocks → posted as `chat.update` on the placeholder
- `overflow` = remaining blocks → posted as a new `chat.postMessage` in the same thread

## 9. Refine flow

1. User clicks **Refine** → `block_actions` event, `action_id: 'refine_query'`, `action.value` = `thread_key`.
2. Bot opens modal via `views.open`:
   - `callback_id: 'refine_modal_submit'`
   - `private_metadata: JSON.stringify({ thread_key, channel_id, thread_ts, original_query_id })`
   - Single input block `block_id: 'refine_input_block'`, `action_id: 'refine_input_action'`, `initial_value: <last_question from ThreadStore>` (empty if not in state)
3. User edits + submits → `view_submission` event.
4. Bot parses `private_metadata`, extracts new question, re-fires `executeQuery` with **same `thread_key`** so the new turn appends to the same conversation history.

## 10. Retry flow

1. User clicks **Retry** → `block_actions` event, `action_id: 'retry_query'`, `action.value` = `JSON.stringify({ thread_key, last_question })`.
2. Bot parses value, prefers `ThreadStore.get(thread_key).last_question` over embedded `last_question` (state is more current; embedded value is the post-restart fallback).
3. Re-fires `executeQuery` with the resolved question and same `thread_key`.

## 11. State (`ThreadStore`)

Singleton `threads` exported from `src/state/threads.ts`.

```ts
type Turn = { q: string; a: string; query_id: string; ts: number };
type ThreadState = {
  turns: Turn[];                  // capped at 5, oldest dropped
  last_question: string;
  last_query_id: string;
  updated_at: number;             // epoch ms
};
```

- **Map key:** thread_key (`team_id|channel_id|thread_ts`)
- **Turn cap:** 5
- **TTL:** 1 hour since `updated_at`
- **Eviction:** lazy on `get()` + periodic `sweep()` every 5 min (interval `unref()`'d so process can exit)
- **API:** `get(key)`, `appendTurn(key, turn)`, `setLastQuestion(key, q, query_id)`, `sweep()`, `size()`, `startSweep()`, `stopSweep()`
- **Lost on restart.** Acceptable for v1. Move to Redis at k8s migration.

Note: in the `error` and `parse_error` paths the bot calls `setLastQuestion` (not `appendTurn`) — the failed attempt is remembered for Retry but doesn't pollute conversation history sent to backend.

## 12. Concurrency

Per-user parallel queries allowed. Each call posts an independent placeholder + scheduler. No locking, no queueing. ThreadStore mutations are synchronous JS — no race within a single Node process.

## 13. Identity & access

Any workspace member. No allowlist. Bot uses no auth header to backend (open routes inside trusted network).

## 14. Logging

`src/util/logger.ts` — single-line JSON via `console.{log|warn|error}` keyed by level. Format:

```json
{ "ts": "<ISO>", "level": "info", "event": "<dotted>", "<...fields>": "..." }
```

- Level routing: `error` → `console.error`, `warn` → `console.warn`, `debug|info` → `console.log`
- Gated by `LOG_LEVEL` (`debug|info|warn|error`, default `info`)
- Unserializable fields fall back to plain text line

Question text **is** logged in plaintext (HLD §13 privacy choice). No PII redaction.

## 15. Deployment

- **Now** local: `npm run dev` (tsx + `--env-file=.env`)
- **Next** single VM (supervisor TBD — pm2/systemd/docker decided at deploy time)
- **Later** k8s — at that point: Redis for ThreadStore, multi-replica, add SIGTERM handler

## 16. Env vars

Validated at boot in `src/config.ts` (Zod). Fail-fast with aggregated issue list on missing/invalid.

| name | required | default | notes |
|---|---|---|---|
| `SLACK_BOT_TOKEN` | yes | — | `xoxb-…` |
| `SLACK_APP_TOKEN` | yes | — | `xapp-…` (Socket Mode) |
| `SLACK_SIGNING_SECRET` | yes | — | required by Bolt even in Socket Mode |
| `BACKEND_URL` | yes | — | full URL incl. path, e.g. `http://analytics-backend.internal/query` |
| `BACKEND_TIMEOUT_MS` | no | `60000` | coerced to int |
| `HEALTH_PORT` | no | `3000` | coerced to int |
| `NODE_ENV` | no | `development` | `development \| production \| test` |
| `LOG_LEVEL` | no | `info` | `debug \| info \| warn \| error` |

Loaded via Node 22's `--env-file=.env` flag in `dev` and `start` scripts. No `dotenv` import.

## 17. Module layout

```
src/
  index.ts                bootstrap, env, Bolt app, healthz, wire all 4 handlers, start sweep
  config.ts               env Zod
  handlers/
    mention.ts            app_mention → strip tag → executeQuery
    dm.ts                 message (im) → filter subtypes/bots → executeQuery
    refine_modal.ts       action(refine_query) + view(refine_modal_submit)
    retry_button.ts       action(retry_query)
    execute_query.ts      SHARED §18 flow (placeholder → scheduler → backend → render → state)
  backend/
    client.ts             postQuery: fetch + AbortController, error envelopes
    schema.ts             AnswerPayload, ErrorPayload, AnswerTextFallback, parsePayload
    types.ts              QueryRequest, QueryHistoryItem
  renderer/
    blocks.ts             renderAnswer, renderFallbackAnswerText, splitForSlack
    error.ts              renderError
    stages.ts             startStageScheduler, STARTER_POOL
  state/
    threads.ts            ThreadStore + singleton `threads`
  health/
    server.ts             startHealthServer → GET /healthz → { ok, uptime_s }
  util/
    logger.ts             log(event, fields, level)
    thread_key.ts         buildThreadKey, parseThreadKey
tests/
  schema.test.ts          payload parsing
  renderer.test.ts        block layout + split
  state.test.ts           TTL eviction, turn cap
  stages.test.ts          cancel, max edits, jitter range
  handlers.test.ts        executeQuery against mocked WebClient + global fetch
```

Note: `execute_query.ts` is shared by mention.ts, dm.ts, refine_modal.ts (view_submission), and retry_button.ts. All four handlers are thin entry points that build `{question, user_id, team_id, channel_id, thread_ts, thread_key}` and delegate.

## 18. End-to-end flow (`executeQuery`)

```
1.  log query.start
2.  client.chat.postMessage({channel, thread_ts, text:'🤔 Thinking…'})
    → placeholderTs. If missing, log query.placeholder_failed (error) and return.
3.  startStageScheduler({onEdit: chat.update on placeholder})
4.  threads.get(thread_key) → history = turns.map({q,a})
5.  postQuery({question, user_id, thread_id: thread_key, history}, {BACKEND_URL, BACKEND_TIMEOUT_MS})
6.  scheduler.cancel()
7.  switch on result.parsed.kind:
    ok        → renderAnswer → chat.update primary blocks
                if overflow.length > 0 → chat.postMessage(thread_ts, overflow blocks)
                threads.appendTurn(turn)
                log query.ok
    fallback  → renderFallbackAnswerText → chat.update
                threads.appendTurn(turn with query_id:'fallback')
                log query.fallback
    error     → renderError(payload, thread_key, question) → chat.update
                threads.setLastQuestion(question, query_id ?? 'unknown')
                log query.error (warn)
    parse_err → renderError({error_code:'parse_error', error_message:'Backend returned an unexpected response.'}) → chat.update
                threads.setLastQuestion(question, 'unknown')
                log query.parse_error (error) with raw + reason
8.  any throw in render/post phase → log query.render_failed (error). Placeholder may remain as 'Thinking…'.
```

Refine and Retry buttons re-enter at step 1 with same `thread_key`.

## 19. Slack action / block / callback IDs

Stable contract — don't change without coordinated update across handlers + renderers.

| kind | id | where |
|---|---|---|
| action | `open_mixpanel` | success Mixpanel button (no handler, URL only) |
| action | `refine_query` | success/fallback Refine button → opens modal |
| action | `retry_query` | error Retry button → re-fires query |
| view callback | `refine_modal_submit` | refine modal submission |
| block | `answer_actions` | success/fallback actions row |
| block | `error_actions` | error actions row |
| block | `refine_input_block` | modal input wrapper |
| input action | `refine_input_action` | modal text input element |

### Action `value` payloads

- `refine_query.value` = `thread_key` (plain string)
- `retry_query.value` = `JSON.stringify({ thread_key, last_question })`
- modal `private_metadata` = `JSON.stringify({ thread_key, channel_id, thread_ts, original_query_id })`

## 20. Health endpoint

`GET /healthz` on `HEALTH_PORT` (default 3000):
```json
{ "ok": true, "uptime_s": <int> }
```
Any other path returns `404` with `{ "ok": false, "error": "not_found" }`.

## 21. Logging event catalog

| event | level | emitted by |
|---|---|---|
| `boot.fatal` | error | index.ts (uncaught from `main()`) |
| `config.loaded` | info | index.ts |
| `bolt.start` | info | index.ts |
| `health.listen` | info | health/server.ts |
| `mention.empty` | debug | handlers/mention.ts |
| `mention.handler_error` | error | handlers/mention.ts |
| `dm.handler_error` | error | handlers/dm.ts |
| `query.start` | info | handlers/execute_query.ts |
| `query.placeholder_failed` | error | handlers/execute_query.ts |
| `query.ok` | info | handlers/execute_query.ts |
| `query.fallback` | info | handlers/execute_query.ts |
| `query.error` | warn | handlers/execute_query.ts |
| `query.parse_error` | error | handlers/execute_query.ts (includes raw payload) |
| `query.render_failed` | error | handlers/execute_query.ts |
| `stage.edit_failed` | warn | handlers/execute_query.ts (non-fatal) |
| `backend.response` | info | backend/client.ts |
| `backend.parse_error` | warn | backend/client.ts (includes raw + reason) |
| `backend.error` | error | backend/client.ts (timeout or network) |
| `refine.bad_thread_key` | warn | handlers/refine_modal.ts |
| `refine.bad_meta` | warn | handlers/refine_modal.ts |
| `refine.empty_question` | debug | handlers/refine_modal.ts |
| `refine.open_error` | error | handlers/refine_modal.ts |
| `refine.submit_error` | error | handlers/refine_modal.ts |
| `retry.bad_value` | warn | handlers/retry_button.ts |
| `retry.bad_thread_key` | warn | handlers/retry_button.ts |
| `retry.no_question` | warn | handlers/retry_button.ts |
| `retry.handler_error` | error | handlers/retry_button.ts |

## 22. Implementation invariants (don't break)

1. **`executeQuery` is the only path that calls backend + edits the placeholder.** All four entry handlers funnel into it. If you add a new entry (e.g., slash command), build `ExecuteQueryArgs` and call it.
2. **Thread key format `team|channel|thread_ts`** is a stable contract — used in button `value`, modal `private_metadata`, log fields, and Map key. Don't introduce a 4th part without updating `parseThreadKey`.
3. **Placeholder edit is idempotent** for the final result — we always `chat.update` the same `placeholderTs`. Overflow is a `postMessage` reply, not another update.
4. **Scheduler cancellation precedes final edit.** Inverse order risks a stage edit overwriting the answer after it lands.
5. **`appendTurn` vs `setLastQuestion`:** success/fallback append (becomes history sent to backend). Errors / parse_error only set last_question (won't be sent to backend as history).
6. **Backend never sees Slack-specific data.** `thread_id` is opaque to it; it's just the same string echoed back across follow-ups.
7. **State is process-local.** Restart wipes ThreadStore. Retry button embeds `last_question` so it survives a restart of just the bot (not Slack-side state).
8. **Bot ignores its own messages in DMs** via `bot_id` + `context.botUserId` checks. Otherwise the bot's own placeholder would re-trigger a query loop.
9. **Mention regex strips ALL leading user-mention tokens.** If a user pastes a tag from another conversation, it's also stripped — fine for v1 but worth knowing.
10. **Block IDs `answer_actions` / `error_actions` are reserved.** Don't reuse for non-action blocks; they're convenient targets if we ever need to update buttons in place.
11. **Markdown block sits between assumptions and footer** — don't reposition without updating tests.

## 23. Defaults assumed for unresolved items

| item | default chosen | rationale |
|---|---|---|
| mascot name | **Pixel** (resolved) | friendly pixel-art direction |
| backend URL per env | env-driven only | dev/prod via `.env` |
| jitter pool copy | playful set in §8.4 (resolved) | personality, may rotate later |
| SIGTERM handler | deferred to k8s phase | not needed on VM |
| modal thread_key | reuse original | refine = continuation |
| zod fallback raw log | yes, log raw payload | needed for debug |
| refine button after click | stays visible | low friction |
| map key | `team_id\|channel_id\|thread_ts` | safe across workspaces |
| DM new-query rule | same as channel (top-level=new, in-thread=continue) | consistent |
| repo name | `slack-bot` (current dir) | already named |
| dep pinning | exact versions | reproducible v1 |
| env loader | Node 22 `--env-file` | zero deps |

## 24. Open questions (non-blocking)

- Pixel avatar artwork — who designs / source?
- prod `BACKEND_URL` (when backend ready)?
- which Slack workspace for first install (test vs prod)?
- who creates the Slack app + holds tokens?
- when backend ships, do we add per-user OAuth + remove the shared-creds simplification?
- emoji reactions (⏳ → ✅) as an alt UX path if rate limits on `chat.update` ever bite?
