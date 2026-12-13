import { timingSafeEqual } from "node:crypto";

/**
 * Auth cron : Bearer CRON_SECRET ou header x-cron-secret.
 */
export function isCronAuthorized(request: Request): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;

  const candidates = [
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "")?.trim(),
    request.headers.get("x-cron-secret")?.trim(),
  ].filter((v): v is string => Boolean(v));

  const expectedBuf = Buffer.from(expected);
  for (const candidate of candidates) {
    const candBuf = Buffer.from(candidate);
    if (
      candBuf.length === expectedBuf.length &&
      timingSafeEqual(candBuf, expectedBuf)
    ) {
      return true;
    }
  }
  return false;
}