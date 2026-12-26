export function createCheckoutFingerprint(cart, payment, customerId, locationId, dueDate, customerName, customerPhone, cashReceived) {
  const items = cart.map(item => ({ product_id: item.id, qty: item.qty }))
    .sort((a, b) => a.product_id.localeCompare(b.product_id));
  return JSON.stringify({
    items,
    payment_method: payment,
    customer_id: payment === "CREDIT" ? customerId : null,
    customer_name: payment === "CREDIT" ? null : customerName.trim() || null,
    customer_phone: payment === "CREDIT" ? null : customerPhone.trim() || null,
    due_date: payment === "CREDIT" ? dueDate || null : null,
    cash_received: payment === "CASH" ? cashReceived : null,
    location_id: locationId
  });
}

export function resolveCheckoutKeyRecord(stored, currentKey, fingerprint, createKey) {
  if (stored?.key === currentKey && stored.fingerprint === fingerprint) return stored;
  return { key: createKey(), fingerprint };
}

export function applyCheckoutQtyDrafts(cart, drafts, updateQty) {
  let nextCart = cart;
  let invalid = false;
  for (const item of cart) {
    const raw = drafts[item.id];
    if (raw === undefined) continue;
    const normalized = raw.trim();
    const qty = Number(normalized);
    if (!/^\d+$/.test(normalized) || !Number.isSafeInteger(qty) || qty < 1) {
      invalid = true;
      continue;
    }
    if (item.stock_qty !== null && qty > item.stock_qty) {
      invalid = true;
      continue;
    }
    updateQty(item, qty);
    nextCart = nextCart.map(row => row.id === item.id ? { ...row, qty } : row);
  }
  return { cart: nextCart, invalid };
}
