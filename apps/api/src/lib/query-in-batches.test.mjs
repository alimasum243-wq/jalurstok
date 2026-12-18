import test from "node:test";
import assert from "node:assert/strict";
import { queryInBatches } from "./query-in-batches.mjs";

test("queryInBatches splits unique IDs into batches of at most 100", async () => {
  const ids = Array.from({ length: 251 }, (_, index) => "id-" + index);
  ids.push("id-0");
  const sizes = [];
  const result = await queryInBatches(ids, async (batch) => {
    sizes.push(batch.length);
    return { data: batch.map((id) => ({ id })), error: null };
  });
  assert.deepEqual(sizes, [100, 100, 51]);
  assert.equal(result.data.length, 251);
  assert.equal(result.error, null);
});

test("queryInBatches returns the first query error without partial data", async () => {
  const result = await queryInBatches(["a", "b"], async () => ({
    data: [{ id: "partial" }],
    error: { message: "failed" }
  }));
  assert.deepEqual(result.data, []);
  assert.deepEqual(result.error, { message: "failed" });
});

test("queryInBatches avoids issuing a query for an empty ID list", async () => {
  let called = false;
  const result = await queryInBatches([], async () => {
    called = true;
    return { data: [], error: null };
  });
  assert.equal(called, false);
  assert.deepEqual(result, { data: [], error: null });
});
