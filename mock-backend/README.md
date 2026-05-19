# mock-backend

Zero-dep, native `http` mock of the analytics backend. Drives the Slack bot through every render path (`ok` / `error` / `fallback` / `parse_error`) without needing the real backend.

## Why

The real analytics backend is owned by another team and may not be reachable from your laptop. This mock lets you point `BACKEND_URL` at `localhost:4000`, fire questions at the bot, and exercise the rendering pipeline (success, error, fallback, parse_error, long-answer split, stage scheduler timing).

## Run

Two shells:

```sh
# shell 1
npm run mock                 # listens on $MOCK_PORT (default 4000)

# shell 2 — point bot at the mock
# .env:
#   BACKEND_URL=http://localhost:4000/query
npm run dev
```

Optionally pin a specific case for every bot query (the bot does NOT add query params, so bake the case into the URL):

```
BACKEND_URL=http://localhost:4000/query?case=ok_full
```

## How a case is chosen (per request)

1. `?case=<name>` query param (if known)
2. `X-Mock-Case` request header (if known)
3. Otherwise random from the random-eligible pool

Override delay: `?delay=NNNN` (ms). Otherwise the case's default `delayMs` is used (0 for most).

Every response sets `X-Mock-Case: <chosen>` so you can correlate bot logs with the mock's dispatch.

## Quick checks

```sh
curl -X POST 'http://localhost:4000/query?case=ok_full' -d '{}' -H 'content-type: application/json' -i
curl http://localhost:4000/cases
curl http://localhost:4000/             # human help page
```

## Cases

| name | parsed.kind | what it exercises |
|---|---|---|
| `ok_full` | ok | every `AnswerPayload` field set, high confidence, Mixpanel button |
| `ok_minimal` | ok | only required fields |
| `ok_no_summary` | ok | summary skipped (`null`) |
| `ok_no_assumptions` | ok | assumptions skipped (`[]`) |
| `ok_no_mixpanel` | ok | no Mixpanel button (`mixpanel_url` omitted) |
| `ok_conf_medium` | ok | yellow emoji footer |
| `ok_conf_low` | ok | red emoji footer |
| `ok_source_db` | ok | `data_source: "db"` |
| `ok_many_assumptions` | ok | 15 assumptions in one context block |
| `ok_long_answer` | ok | `answer_text` ~3000 chars → triggers split |
| `ok_long_summary` | ok | `summary` ~3200 chars → triggers split |
| `ok_with_markdown` | ok | GFM table rendered via Slack `markdown` block |
| `ok_markdown_rich` | ok | rich markdown (heading, list, fenced `sql` code, inline emphasis) |
| `ok_markdown_long` | ok | markdown ~2900 chars → triggers markdown-aware split |
| `err_timeout` | error | `error_code: "backend_timeout"` (server-side, distinct from client AbortController) |
| `err_ambiguous` | error | clarifying-style error |
| `err_internal` | error | generic 500-style envelope |
| `err_no_query_id` | error | error template without the query_id chip |
| `fallback` | fallback | only `answer_text` present |
| `garbage` | parse_error | totally unexpected JSON shape |
| `bad_url` | fallback | invalid `mixpanel_url` fails `AnswerPayloadSchema`; falls through to `AnswerTextFallbackSchema` |
| `empty` | parse_error | HTTP 200, empty body |
| `html` | parse_error | non-JSON body (`text/html`) |
| `http_500` | error | HTTP 500 with a valid `ErrorPayload` body |
| `slow_2s` | ok | `ok_full` shape, 2s delay → 1 stage edit |
| `slow_8s` | ok | `ok_full` shape, 8s delay → 2 stage edits (excluded from random) |
| `very_slow` | error | `ok_full` shape, 65s delay → trips client `BACKEND_TIMEOUT_MS`, synthesizes `backend_timeout` envelope (excluded from random) |

## Env

| var | default | notes |
|---|---|---|
| `MOCK_PORT` | `4000` | listen port |

## Not done on purpose

- No tests for the mock — it is itself a testing tool.
- No router framework — manual `URL` parsing.
- Not part of `npm run build` — kept out of `tsconfig.build.json` so it never ships in `dist/`.
