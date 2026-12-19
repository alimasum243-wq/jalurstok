const buckets = new Map();

export function consumeRateLimit(scope, clientIp, limit, windowMs, now = Date.now()) {
  const ip = typeof clientIp === "string" && clientIp.length > 0 ? clientIp.slice(0, 64) : "unknown";
  const key = scope + ":" + ip;
  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (buckets.size > 10_000) {
    for (const [bucketKey, value] of buckets) {
      if (now >= value.resetAt) buckets.delete(bucketKey);
      if (buckets.size <= 8_000) break;
    }
  }
  const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return { allowed: bucket.count <= limit, retryAfterSeconds };
}

export function rateLimitResponse(context, retryAfterSeconds) {
  return context.json(
    { success: false, code: "RATE_LIMITED", message: "Terlalu banyak permintaan. Coba kembali beberapa saat lagi." },
    429,
    { "Cache-Control": "no-store", "Retry-After": String(retryAfterSeconds) }
  );
}

export function resetRateLimitForTests() {
  buckets.clear();
}
