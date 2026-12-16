import Dexie, { type Table } from "dexie";

export interface OfflineTx {
  id?: number;
  offline_sync_id: string;
  payload: Record<string, unknown>;
  created_at: string;
  status: "PENDING" | "FAILED";
  error_message?: string;
}

export interface CachedProduct {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  base_unit: string;
  retail_price: number;
  wholesale_price?: number | null;
  wholesale_min_qty?: number | null;
  stock_qty: number | null;
}

class JalurStokDB extends Dexie {
  offlineTxs!: Table<OfflineTx, number>;
  products!: Table<CachedProduct, string>;

  constructor() {
    super("jalurstok_offline");
    this.version(1).stores({ offlineTxs: "++id, offline_sync_id" });
    this.version(2)
      .stores({
        offlineTxs: "++id, offline_sync_id, status, created_at",
        products: "id, sku, name"
      })
      .upgrade(async (tx) => {
        await tx.table("offlineTxs").toCollection().modify((row: OfflineTx) => {
          row.status ??= "PENDING";
        });
      });
    this.version(3).stores({
      offlineTxs: "++id, offline_sync_id, status, created_at",
      products: "id, sku, barcode, name"
    });
  }
}

export const offlineDb = new JalurStokDB();
