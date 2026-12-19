import type { Context, Env, Input } from "hono";

export function consumeRateLimit(
  scope: string,
  clientIp: string | undefined,
  limit: number,
  windowMs: number,
  now?: number
): { allowed: boolean; retryAfterSeconds: number };

export function rateLimitResponse<E extends Env, P extends string, I extends Input>(
  context: Context<E, P, I>,
  retryAfterSeconds: number
): Response;

export function resetRateLimitForTests(): void;
