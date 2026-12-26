export interface CheckoutCartItem {
  id: string;
  qty: number;
  stock_qty: number | null;
}

export interface CheckoutKeyRecord {
  key: string;
  fingerprint: string | null;
}

export function createCheckoutFingerprint<T extends { id: string; qty: number }>(
  cart: T[],
  payment: string,
  customerId: string,
  locationId: string,
  dueDate: string,
  customerName: string,
  customerPhone: string,
  cashReceived: number
): string;

export function resolveCheckoutKeyRecord(
  stored: CheckoutKeyRecord | null,
  currentKey: string,
  fingerprint: string,
  createKey: () => string
): CheckoutKeyRecord;

export function applyCheckoutQtyDrafts<T extends CheckoutCartItem>(
  cart: T[],
  drafts: Record<string, string>,
  updateQty: (item: T, qty: number) => void
): { cart: T[]; invalid: boolean };
