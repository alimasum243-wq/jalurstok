const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isUuid(value){return typeof value==="string"&&UUID_PATTERN.test(value);}
export function validateHeldOrderPayload(input){
 if(!input||typeof input!=="object"||Array.isArray(input))return{ok:false,error:"Payload harus berupa objek."};
 if(!isUuid(input.location_id))return{ok:false,error:"Lokasi tidak valid."};
 if(!Array.isArray(input.items_json)||input.items_json.length<1||input.items_json.length>100)return{ok:false,error:"Nota harus berisi 1–100 item."};
 const items=[];
 for(const item of input.items_json){if(!item||typeof item!=="object"||!isUuid(item.product_id)||typeof item.qty!=="number"||!Number.isFinite(item.qty)||item.qty<=0||item.qty>1000000)return{ok:false,error:"Produk dan jumlah item tidak valid."};items.push({product_id:item.product_id,qty:item.qty});}
 const normalized={};
 for(const [field,max] of [["customer_name",120],["customer_phone",32],["notes",500]]){const value=input[field];if(value!==undefined&&value!==null&&(typeof value!=="string"||value.length>max))return{ok:false,error:field+" tidak valid."};normalized[field]=typeof value==="string"&&value.trim()?value.trim():null;}
 return{ok:true,data:{location_id:input.location_id,items_json:items,...normalized}};
}
export function canWriteHeldOrderLocation(role,assigned,requested){if(role==="OWNER")return true;if(["CASHIER","SALES","WAREHOUSE_ADMIN"].includes(role))return Boolean(assigned&&requested===assigned);return false;}
export function resolveHeldOrderReadLocation(role,assigned,requested){if(role==="CASHIER"||role==="SALES")return assigned||null;if(role==="WAREHOUSE_ADMIN"&&!assigned)return null;return requested||assigned||null;}
