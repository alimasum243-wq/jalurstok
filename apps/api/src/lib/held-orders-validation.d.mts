export function isUuid(value: unknown): boolean;
export function validateHeldOrderPayload(input: unknown):
  | { ok: true; data: { location_id: string; items_json: Array<{ product_id: string; qty: number }>; customer_name: string | null; customer_phone: string | null; notes: string | null } }
  | { ok: false; error: string };
export function canWriteHeldOrderLocation(role: string, assignedLocationId: string | null, requestedLocationId: string): boolean;
export function resolveHeldOrderReadLocation(role: string, assignedLocationId: string | null, requestedLocationId?: string): string | null;
