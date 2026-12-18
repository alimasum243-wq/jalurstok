export async function queryInBatches(ids, query, batchSize = 100) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new RangeError("Ukuran batch harus antara 1 dan 100.");
  }

  const uniqueIds = [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0))];
  if (uniqueIds.length === 0) return { data: [], error: null };

  const batches = [];
  for (let index = 0; index < uniqueIds.length; index += batchSize) {
    batches.push(uniqueIds.slice(index, index + batchSize));
  }

  const results = await Promise.all(batches.map((batch) => query(batch)));
  const failed = results.find((result) => result.error);
  if (failed) return { data: [], error: failed.error };

  return {
    data: results.flatMap((result) => result.data ?? []),
    error: null
  };
}
