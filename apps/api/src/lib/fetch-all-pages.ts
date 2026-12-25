export type FetchAllPagesResult<T> = {
  data: T[];
  error: unknown | null;
  truncated: boolean;
};

export async function fetchAllPages<T = any>(
  queryFactory: () => any,
  options: { pageSize?: number; maxRows?: number } = {}
): Promise<FetchAllPagesResult<T>> {
  const pageSize = Math.min(1000, Math.max(1, options.pageSize ?? 1000));
  const maxRows = Math.min(20000, Math.max(pageSize, options.maxRows ?? 20000));
  const rows: T[] = [];

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await queryFactory().range(offset, offset + pageSize - 1);
    if (error) return { data: rows, error, truncated: false };

    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < pageSize) return { data: rows, error: null, truncated: false };
  }

  return {
    data: rows,
    error: new Error("QUERY_MAX_ROWS_REACHED"),
    truncated: true
  };
}
