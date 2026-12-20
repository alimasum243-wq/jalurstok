type IdempotencyResult = { status: number; body: unknown; replayed?: boolean };
type IdempotencyContext = {
  req: { header(name: string): string | undefined };
};
type AdminClient = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
type AuthUser = { tenant_id: string; id: string };

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

export async function requestHash(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(stableValue(payload)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function getIdempotencyKey(context: IdempotencyContext, body?: unknown): { key: string | null; error?: string } {
  const bodyKey = body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>).idempotency_key : undefined;
  const raw = context.req.header("Idempotency-Key") ?? (typeof bodyKey === "string" ? bodyKey : undefined);
  if (raw === undefined || raw === "") return { key: null };
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(raw)) return { key: null, error: "Idempotency-Key harus 8–128 karakter alfanumerik, _ atau -." };
  return { key: raw };
}

export async function runIdempotent(
  admin: AdminClient,
  user: AuthUser,
  operation: string,
  key: string | null,
  payload: unknown,
  execute: () => Promise<IdempotencyResult>
): Promise<IdempotencyResult> {
  if (!key) return execute();
  const hash = await requestHash(payload);
  const claim = await admin.rpc("claim_inventory_idempotency", {
    p_tenant_id: user.tenant_id, p_operation: operation, p_key: key,
    p_request_hash: hash, p_user_id: user.id
  });
  if (claim.error) return { status: 500, body: { success: false, message: "Gagal mengunci permintaan agar tidak diproses ganda." } };
  const state = claim.data as { state?: string; response_status?: number; response_body?: unknown; reason?: string } | null;
  if (state?.state === "REPLAY") return { status: state.response_status ?? 200, body: state.response_body, replayed: true };
  if (state?.state !== "CLAIMED") {
    return { status: 409, body: { success: false, code: state?.reason ?? "IDEMPOTENCY_CONFLICT",
      message: state?.reason === "KEY_REUSED" ? "Idempotency-Key sudah digunakan untuk isi permintaan berbeda." : "Permintaan dengan kunci ini masih diproses. Tunggu lalu coba lagi." } };
  }
  try {
    const result = await execute();
    if (result.status >= 500 || result.status >= 400) {
      await admin.rpc("release_inventory_idempotency", { p_tenant_id: user.tenant_id, p_operation: operation, p_key: key });
      return result;
    }
    const completed = await admin.rpc("complete_inventory_idempotency", {
      p_tenant_id: user.tenant_id, p_operation: operation, p_key: key,
      p_response_status: result.status, p_response_body: result.body
    });
    if (completed.error || completed.data !== true) {
      await admin.rpc("release_inventory_idempotency", { p_tenant_id: user.tenant_id, p_operation: operation, p_key: key });
      return { status: 503, body: { success: false, message: "Mutasi tersimpan, tetapi status idempotency belum dapat dikunci. Periksa riwayat sebelum mengulangi." } };
    }
    return result;
  } catch (error) {
    await admin.rpc("release_inventory_idempotency", { p_tenant_id: user.tenant_id, p_operation: operation, p_key: key });
    throw error;
  }
}
