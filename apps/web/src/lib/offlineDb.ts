import Dexie, { type Table } from "dexie";

export interface OfflineTx {
  id?: number;
  tenant_id: string;
  offline_sync_id: string;
  payload: Record<string, unknown>;
  created_at: string;
  status: "PENDING" | "FAILED";
  error_message?: string;
}

export interface CachedProduct {
  id: string;
  tenant_id: string;
  location_id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  base_unit: string;
  retail_price: number;
  wholesale_price?: number | null;
  wholesale_min_qty?: number | null;
  stock_qty: number | null;
  cost_price?: number;
  purchase_unit?: string | null;
  conversion_rate?: number;
}

export interface CachedLocation {
  id: string;
  tenant_id: string;
  name: string;
  is_locked: boolean;
}

class JalurStokDB extends Dexie {
  offlineTxs!: Table<OfflineTx, number>;
  products!: Table<CachedProduct, [string, string, string]>;
  locations!: Table<CachedLocation, string>;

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
    this.version(4)
      .stores({
        offlineTxs: "++id, tenant_id, offline_sync_id, status, created_at",
        products: "[tenant_id+location_id+id], tenant_id, location_id, id, sku, barcode, name",
        locations: "id, tenant_id"
      })
      .upgrade(async (tx) => {
        // Old product rows have no trustworthy tenant/location scope; discard them.
        await tx.table("products").clear();
        await tx.table("offlineTxs").toCollection().modify((row: OfflineTx) => {
          row.tenant_id ??= "__legacy_unassigned__";
          row.status ??= "PENDING";
        });
      });
  }
}

export const offlineDb = new JalurStokDB();
