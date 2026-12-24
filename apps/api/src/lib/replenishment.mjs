export function calculateReplenishmentSuggestion({
  minStock,
  reorderQty,
  totalStock,
  incomingQty,
  orderMultiple
}) {
  const stockPosition = Number(totalStock) + Number(incomingQty);
  const targetStock = reorderQty == null ? Number(minStock) * 2 : Number(reorderQty);
  const gap = Math.max(1, targetStock - stockPosition);
  const multiple = Number(orderMultiple ?? 1);
  const suggestedQty = multiple > 1
    ? Math.ceil(gap / multiple) * multiple
    : gap;
  return { stockPosition, suggestedQty };
}
