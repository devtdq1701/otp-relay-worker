# otp-relay-worker

A tiny [Cloudflare Worker](https://developers.cloudflare.com/workers/) that relays a
short‑lived **one‑time SMS OTP code** from a pusher (e.g. a phone app that reads SMS) to a
consumer (e.g. an automation script that needs the code). The code is stored in
[Workers KV](https://developers.cloudflare.com/kv/) with a short TTL and is **consumed on
first read** (read‑once then delete).

Only the numeric code (`\d{4,8}`) is ever stored — never the full SMS body.

```
 pusher (phone app)                              consumer (script)
        │  POST /otp {"otp":"123456"}                   │  GET /otp
        │  Authorization: Bearer <PUSH_TOKEN>           │  Authorization: Bearer <PULL_TOKEN>
        ▼                                               ▼
   ┌──────────────────────── Cloudflare Worker ─────────────────────────┐
   │  POST -> validate PUSH_TOKEN, extract \d{4,8}, store in KV (TTL)    │
   │  GET  -> validate PULL_TOKEN, return {"otp":"..."} then DELETE      │
   └────────────────────────────────────────────────────────────────────┘
```

## API

| Method | Path   | Auth header                      | Body                 | Response |
|--------|--------|----------------------------------|----------------------|----------|
| `POST` | `/otp` | `Authorization: Bearer <PUSH_TOKEN>` | `{"otp":"123456"}` (or raw text containing the code) | `200 ok` · `400 no code` · `401 unauthorized` |
| `GET`  | `/otp` | `Authorization: Bearer <PULL_TOKEN>` | —                    | `200 {"otp":"123456"}` then deletes · `200 {"otp":""}` if none · `401 unauthorized` |

Two separate bearer tokens are used so the push side and pull side can be rotated
independently.

## Prerequisites

- A [Cloudflare account](https://dash.cloudflare.com/sign-up) (free plan is enough).
- [Node.js](https://nodejs.org/) 18+ and npm.
- [Wrangler](https://developers.cloudflare.com/workers/wrangler/) — used here via `npx`,
  no global install required.

## Create a Worker from scratch (optional)

This repo is already a complete Worker. If you want to scaffold one yourself instead:

```sh
npm create cloudflare@latest -- my-worker --type=hello-world
```

Then replace `src/index.js` and `wrangler.jsonc` with the ones here.

## Build & deploy

```sh
# 1. Get the code
git clone https://github.com/devtdq1701/otp-relay-worker.git
cd otp-relay-worker
npm install                              # optional; npx wrangler works without it

# 2. Authenticate Wrangler (opens a browser)
npx wrangler login

# 3. Create the KV namespace, then paste the printed "id" into wrangler.jsonc
#    (replace <YOUR_KV_NAMESPACE_ID>)
npx wrangler kv namespace create OTP

# 4. Deploy
npx wrangler deploy
#    -> https://otp-relay-worker.<your-subdomain>.workers.dev

# 5. Set the two secrets (generate strong values, e.g. `openssl rand -hex 32`)
npx wrangler secret put PUSH_TOKEN       # token the pusher uses
npx wrangler secret put PULL_TOKEN       # token the consumer uses
```

> The Worker reads `PUSH_TOKEN` / `PULL_TOKEN` from
> [Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) — they are
> never committed to the repo.

### Local development

```sh
# Provide secrets locally via a .dev.vars file (git-ignored):
printf 'PUSH_TOKEN=dev-push\nPULL_TOKEN=dev-pull\n' > .dev.vars
npx wrangler dev
```

## Verify

Replace `URL`, `PUSH_TOKEN`, `PULL_TOKEN` with your values:

```sh
URL=https://otp-relay-worker.<your-subdomain>.workers.dev/otp

# Push a code (simulating the pusher)
curl -s -X POST "$URL" -H "Authorization: Bearer $PUSH_TOKEN" \
  -H 'Content-Type: application/json' -d '{"otp":"123456"}'      # -> ok

# Pull it (consumes)
curl -s "$URL" -H "Authorization: Bearer $PULL_TOKEN"            # -> {"otp":"123456"}

# Pull again — already consumed
curl -s "$URL" -H "Authorization: Bearer $PULL_TOKEN"            # -> {"otp":""}

# Wrong token
curl -s -o /dev/null -w '%{http_code}\n' "$URL" -H "Authorization: Bearer wrong"   # -> 401
```

Inspect live logs with:

```sh
npx wrangler tail
```

## Client integration

The pusher should send only the **code**, not the full SMS, in a JSON body:

```http
POST /otp
Authorization: Bearer <PUSH_TOKEN>
Content-Type: application/json

{"otp":"123456"}
```

The Worker extracts the first `\d{4,8}` run, so a body like `{"otp":"code is 123456"}`
or raw text also works — but extracting client‑side and sending only the digits is
recommended. If your sender delivers several OTP formats, filter to the right one on the
client (e.g. match a phrase unique to the message you want).

## Security notes

- Relaying an OTP off a device **reduces the value of SMS 2FA** — only do this on
  infrastructure you control.
- Both endpoints require a bearer token; generate strong, distinct tokens
  (`openssl rand -hex 32`) and rotate by re‑running `wrangler secret put`.
- Codes are single‑use and expire from KV after `TTL` seconds; the `GET` deletes on read.

## License

MIT
