export function calculateReplenishmentSuggestion({
  minStock,
  reorderQty,
  totalStock,
  incomingQty,
  orderMultiple
}) {
  const stockPosition = Number(totalStock) + Number(incomingQty);
  const minimum = Number(minStock);
  const reorder = reorderQty == null ? null : Number(reorderQty);
  const gap = reorder == null
    ? Math.max(1, minimum * 2 - stockPosition)
    : reorder <= minimum
      ? Math.max(1, reorder - Number(incomingQty))
      : Math.max(1, reorder - stockPosition);
  const multiple = Number(orderMultiple ?? 1);
  const suggestedQty = multiple > 1
    ? Math.ceil(gap / multiple) * multiple
    : gap;
  return { stockPosition, suggestedQty };
}
