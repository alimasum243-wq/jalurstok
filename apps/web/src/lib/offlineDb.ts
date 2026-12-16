import Dexie, { type Table } from "dexie";

export interface OfflineTx {
  id?: number;
  offline_sync_id: string;
  payload: Record<string, unknown>;
  created_at: string;
}

class JalurStokDB extends Dexie {
  offlineTxs!: Table<OfflineTx, number>;
  constructor() {
    super("jalurstok_offline");
    this.version(1).stores({ offlineTxs: "++id, offline_sync_id" });
  }
}
export const offlineDb = new JalurStokDB();
