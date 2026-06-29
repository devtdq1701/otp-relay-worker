// otp-relay-worker — Cloudflare Worker that relays a short-lived SMS OTP code.
//   POST /otp  (Bearer PUSH_TOKEN): a client (e.g. a phone app) pushes the code -> stored in KV, short TTL.
//   GET  /otp  (Bearer PULL_TOKEN): a consumer reads & DELETES the code (one-time). Empty -> 200 {"otp":""}.
// Only the numeric code (\d{4,8}) is kept; the full SMS body is never stored.
const KEY = "latest";
const TTL = 180;            // seconds the code stays in KV (enough for one login round)
const CODE_RE = /\d{4,8}/;  // matches the OTP code
const MAX_BODY = 1024;      // bytes; OTP payloads are tiny — reject anything larger
const enc = new TextEncoder();

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json" },
  });

// Timing-safe bearer-token check: compare SHA-256 digests (fixed length) so neither the
// comparison time nor the token length leaks via a side channel.
async function authorized(request, expected) {
  if (!expected) return false;
  const header = request.headers.get("Authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(header.slice(7))),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/otp") return new Response("not found", { status: 404 });

    if (request.method === "POST") {
      if (!(await authorized(request, env.PUSH_TOKEN)))
        return new Response("unauthorized", { status: 401 });
      if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
        return new Response("payload too large", { status: 413 });
      const raw = await request.text();
      let candidate = raw;
      try {
        candidate = String(JSON.parse(raw).otp ?? "").trim() || raw;
      } catch {
        /* not JSON -> use raw body */
      }
      const m = CODE_RE.exec(candidate);
      if (!m) return new Response("no code", { status: 400 });
      await env.OTP.put(KEY, m[0], { expirationTtl: TTL });
      return new Response("ok");
    }

    if (request.method === "GET") {
      if (!(await authorized(request, env.PULL_TOKEN)))
        return new Response("unauthorized", { status: 401 });
      const code = await env.OTP.get(KEY);
      if (code) await env.OTP.delete(KEY); // consume: read once then delete
      return json({ otp: code ?? "" });
    }

    return new Response("method not allowed", { status: 405 });
  },
};
