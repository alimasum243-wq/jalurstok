import type { Product } from "../PosView";
export type WarehouseLocation={id:string;name:string;type:string;is_locked:boolean};
export type WarehouseLedger={id:string;created_at:string;reference_type:string;reference_id:string|null;qty_change:number;balance_after:number;notes:string|null;product?:{name:string;sku:string}|null;location?:{name:string}|null;actor?:{name:string}|null};
export type WarehouseProduct=Product;
