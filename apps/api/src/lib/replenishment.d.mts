export function calculateReplenishmentSuggestion(args: {
  minStock: number;
  reorderQty: number | null;
  totalStock: number;
  incomingQty: number;
  orderMultiple: number | null;
}): {
  stockPosition: number;
  suggestedQty: number;
};
