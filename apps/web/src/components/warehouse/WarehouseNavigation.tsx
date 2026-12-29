import { SegmentedTabs } from "../ui";
type WarehouseTab="products"|"inbound"|"transfer"|"ledger";
export default function WarehouseNavigation({salesFeaturesEnabled,value,onChange,items}:{salesFeaturesEnabled:boolean;value:WarehouseTab;onChange:(value:WarehouseTab)=>void;items:ReadonlyArray<readonly [WarehouseTab,string]>}) {
 return <SegmentedTabs ariaLabel="Navigasi persediaan" value={value} onChange={onChange}
  className={salesFeaturesEnabled?"grid grid-cols-4 gap-1 sm:flex sm:gap-2":"grid grid-cols-3 gap-1 sm:flex sm:gap-2"}
  items={items.map(([tab,label])=>({value:tab,label,mobileLabel:tab==="inbound"?"Masuk":tab==="transfer"?"Transfer":tab==="ledger"?"Mutasi":"Produk"}))}/>;
}