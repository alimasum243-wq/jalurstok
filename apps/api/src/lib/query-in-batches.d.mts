export function queryInBatches<T>(
  ids: readonly string[],
  query: (batch: string[]) => PromiseLike<{ data: T[] | null; error: unknown | null }>,
  batchSize?: number
): Promise<{ data: T[]; error: unknown | null }>;
