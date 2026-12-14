/**
 * GET /api/health → { ok, version, checks: { "neon-auth", neon } }, each "ok" | "degraded" | "fail".
 *
 * Read by App Control Tower (budhap-dev/AppControlTower) every few minutes. The app itself has no
 * server: the browser talks to Neon Auth and the Neon Data API directly. So this only checks that
 * both answer, using the same public URLs the app is built with:
 *   - Neon Auth:  GET <auth>/ok must say { ok: true }.
 *   - Data API:   any reply below 500 counts (without a signed-in user's token it answers 401).
 * It never says why something failed. If HEALTH_TOKEN is set, callers must send it as x-health-token.
 */
const SLOW_MS = 3000; // Neon wakes from scale-to-zero in a second or two; only slower than this is "degraded".
const TIMEOUT_MS = 6000;

async function timed(check) {
  const started = Date.now();
  let timer;
  try {
    await Promise.race([check(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS); })]);
    return Date.now() - started > SLOW_MS ? 'degraded' : 'ok';
  } catch {
    return 'fail';
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request) {
  const headers = { 'cache-control': 'no-store' };
  const expected = process.env.HEALTH_TOKEN;
  if (expected && request.headers.get('x-health-token') !== expected) return Response.json({ ok: false }, { status: 401, headers });

  const auth = (process.env.VITE_NEON_AUTH_URL || '').trim().replace(/\/$/, '');
  const data = (process.env.VITE_NEON_DATA_API_URL || '').trim().replace(/\/$/, '');
  // Sync is optional in this app: without both URLs it runs fully local and there is nothing to check.
  if (!auth || !data) return Response.json({ ok: true, version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, checks: {} }, { headers });

  const [neonAuth, neon] = await Promise.all([
    timed(async () => {
      const r = await fetch(`${auth}/ok`);
      if (!r.ok || (await r.json()).ok !== true) throw new Error('auth');
    }),
    timed(async () => {
      const r = await fetch(`${data}/`);
      if (r.status >= 500) throw new Error('data api');
    }),
  ]);
  const checks = { 'neon-auth': neonAuth, neon };
  return Response.json(
    { ok: Object.values(checks).every((v) => v !== 'fail'), version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null, checks },
    { headers },
  );
}
