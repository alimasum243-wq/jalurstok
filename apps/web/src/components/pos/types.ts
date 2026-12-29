export interface Product { id:string; sku:string; barcode?:string|null; name:string; brand?:string|null; oem_code?:string|null; compatible_models?:string|null; is_active?:boolean; base_unit:string; retail_price:number; wholesale_price?:number|null; wholesale_min_qty?:number|null; stock_qty:number|null; cost_price?:number; purchase_unit?:string|null; conversion_rate?:number; }
export interface CartItem extends Product { qty:number; }
export type CheckoutKeyRecord={key:string;fingerprint:string|null};
export function parseCheckoutKeyRecord(raw:string|null):CheckoutKeyRecord|null{if(!raw)return null;try{const value=JSON.parse(raw) as Partial<CheckoutKeyRecord>;if(typeof value.key==="string"&&/^[A-Za-z0-9_-]{8,64}$/.test(value.key))return{key:value.key,fingerprint:typeof value.fingerprint==="string"?value.fingerprint:null};}catch{if(/^[A-Za-z0-9_-]{8,64}$/.test(raw))return{key:raw,fingerprint:null};}return null;}
export interface LocationOption{id:string;name:string;is_locked:boolean;type?:"WAREHOUSE"|"STORE"|"SALES";}
export interface ApiResponse<T>{success?:boolean;message?:string;data?:T;}
export interface ReceiptState{invoice:string;verificationToken:string|null;items:Array<{name:string;qty:number;price:number;unit?:string|null}>;total:number;payment:string;customerName:string;cashReceived:number;change:number;dueDate:string|null;createdAt:string;}
export interface CustomerLite{id:string;name:string;phone:string|null;}
export const money=(value:number)=>"Rp"+value.toLocaleString("id-ID");
