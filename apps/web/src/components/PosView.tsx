import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { apiFetch } from "../lib/api";

import { labelPayment } from "../lib/labels";
import { CheckCircle2, Camera, Contact, Pin } from "lucide-react";
import BarcodeScanner from "./BarcodeScanner";
import { parseQris, buildDynamicQris } from "../lib/qris-emv";
import { encodeQrCode } from "../lib/qr-encode";
import QrisCodeSvg from "./QrisCodeSvg";
import { Modal } from "./ui";

export interface Product { id:string; sku:string; barcode?:string|null; name:string; brand?:string|null; oem_code?:string|null; compatible_models?:string|null; is_active?:boolean; is_pinned?:boolean; base_unit:string; retail_price:number; wholesale_price?:number|null; wholesale_min_qty?:number|null; stock_qty:number|null; cost_price?:number; purchase_unit?:string|null; conversion_rate?:number; }
interface CartItem extends Product { qty:number; }
interface LocationOption { id:string; name:string; is_locked:boolean; }
interface ApiResponse<T> { success?: boolean; message?: string; data?: T; }
interface ReceiptState { invoice:string; verificationToken:string|null; items:Array<{name:string;qty:number;price:number}>; total:number; payment:string; customerName:string; cashReceived:number; change:number; dueDate:string|null; createdAt:string; }
interface CustomerLite { id:string; name:string; phone:string|null; }
interface HeldOrderItem { product_id:string; qty:number; }
interface HeldOrder { id:string; location_id:string; user_id:string; customer_name:string|null; customer_phone:string|null; items_json:HeldOrderItem[]; notes:string|null; expires_at:string|null; created_at:string; updated_at:string; }

const money = (value: number) => "Rp" + value.toLocaleString("id-ID");
const heldDateTime = (value: string) => new Date(value).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" });

export default function PosView({ businessName, businessLogoUrl, businessPhone, businessAddress, subscriptionStatus, readOnly, tenantId, role = "CASHIER", assignedLocationId = null, qrisImageUrl = null, qrisPayload = null, allowCredit = false }: {
  businessName:string; businessLogoUrl:string|null; businessPhone:string|null; businessAddress:string|null; subscriptionStatus:string; readOnly:boolean; tenantId:string; role?:string; assignedLocationId?:string|null; qrisImageUrl?:string|null; qrisPayload?:string|null; allowCredit?:boolean;
}) {
  const privileged = role === "OWNER" || role === "WAREHOUSE_ADMIN";
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const selectableLocations = locations.filter((l) => !l.is_locked);
  const [locationId, setLocationId] = useState(assignedLocationId ?? "");
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([]);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [heldBusy, setHeldBusy] = useState(false);
  const [heldNotes, setHeldNotes] = useState("");
  const [checkoutKey, setCheckoutKey] = useState(() => crypto.randomUUID());
  const [pay, setPay] = useState<"CASH" | "TRANSFER" | "QRIS" | "CREDIT">("CASH");
  const [customers, setCustomers] = useState<CustomerLite[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [phone, setPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [contactInfo, setContactInfo] = useState("");
  const [cashReceived, setCashReceived] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{type:"error"|"success"|"info";text:string}|null>(null);
  const [receipt, setReceipt] = useState<ReceiptState|null>(null);
  const [catalogRefreshWarning, setCatalogRefreshWarning] = useState(false);
  const [receiptPdfFile, setReceiptPdfFile] = useState<File|null>(null);
  const [receiptTools, setReceiptTools] = useState<typeof import("../lib/receipt") | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [qrisExpanded, setQrisExpanded] = useState(false);
  const [scanDirectAdd, setScanDirectAdd] = useState(true);
  const [recentlyAdded, setRecentlyAdded] = useState<string | null>(null);
  const [cartModalOpen, setCartModalOpen] = useState(false);
  const cartRef = useRef<HTMLDivElement | null>(null);

  async function choosePhoneContact() {
    type ContactPickerNavigator = Navigator & { contacts?: { select: (properties: string[], options?: { multiple?: boolean }) => Promise<Array<{ name?: string[]; tel?: string[] }>> } };
    const contactNavigator = navigator as ContactPickerNavigator;
    if (!("contacts" in navigator) || !("ContactsManager" in window) || !contactNavigator.contacts) {
      setContactInfo("Akses kontak tersedia di Chrome Android; silakan ketik manual.");
      return;
    }
    try {
      const selected = await contactNavigator.contacts.select(["name", "tel"], { multiple: false });
      const contact = selected[0];
      if (!contact) return;
      if (contact.name?.[0]) setCustomerName(contact.name[0].trim());
      if (contact.tel?.[0]) {
        let normalized = contact.tel[0].replace(/[\s\-()]/g, "");
        if (normalized.startsWith("+62")) normalized = "0" + normalized.slice(3);
        else if (normalized.startsWith("62")) normalized = "0" + normalized.slice(2);
        setPhone(normalized);
      }
      setContactInfo("");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setContactInfo("Kontak tidak dapat dibuka. Silakan isi manual.");
    }
  }

  const products = useMemo(() => {
    const term = query.trim().toLocaleLowerCase("id-ID");
    const filtered = !term ? catalog : catalog.filter((p) => [p.name, p.sku, p.barcode ?? "", p.oem_code ?? "", p.compatible_models ?? ""].some((value) => value.toLocaleLowerCase("id-ID").includes(term)));
    return [...filtered].sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)) || a.name.localeCompare(b.name, "id-ID"));
  }, [catalog, query]);

  useEffect(() => {
    let active = true;
    setLocationId(assignedLocationId ?? "");
    setCart([]);
    const loadLocations = async () => {
      try {
        const response = await apiFetch<ApiResponse<LocationOption[]>>("/api/locations");
        if (!response.ok) throw new Error(response.data.message || "Gagal memuat lokasi usaha.");
        const rows = response.data.data ?? [];
        if (!active) return;
        setLocations(rows);
        const availableRows = rows.filter((row) => !row.is_locked);
        setLocationId((current) => availableRows.some((row) => row.id === current)
          ? current
          : availableRows.some((row) => row.id === assignedLocationId)
            ? assignedLocationId || ""
            : availableRows[0]?.id || "");
      } catch (error) {
        if (active) setMessage({type:"error",text:error instanceof Error?error.message:"Gagal memuat lokasi usaha."});
      }
    };
    void loadLocations();
    return () => { active = false; };
  }, [tenantId, assignedLocationId]);

  useEffect(() => {
    let active = true;
    if (!allowCredit) { setCustomers([]); setSelectedCustomerId(""); if (pay === "CREDIT") setPay("CASH"); return; }
    void apiFetch<ApiResponse<CustomerLite[]>>("/api/receivables/customers-lite").then((res) => {
      if (!active) return;
      if (!res.ok) throw new Error(res.data.message || "Gagal memuat pelanggan.");
      setCustomers(res.data.data ?? []);
    }).catch((error) => {
      if (active) setMessage({ type: "error", text: error instanceof Error ? error.message : "Gagal memuat pelanggan." });
    });
    return () => { active = false; };
  }, [allowCredit, tenantId]);

  const loadProducts = async (notify = true): Promise<boolean> => {
    if (!tenantId || !locationId) { setCatalog([]); return true; }
    try {
      const params = new URLSearchParams({ location_id: locationId });
      const res = await apiFetch<ApiResponse<Product[]>>("/api/products?" + params.toString());
      if (!res.ok) throw new Error(res.data.message || "Gagal memuat katalog produk.");
      setCatalog(res.data.data ?? []);
      return true;
    } catch (error) {
      setCatalog([]);
      if (notify) setMessage({type:"error",text:error instanceof Error?error.message:"Gagal memuat katalog produk."});
      return false;
    }
  };
  useEffect(() => { void loadProducts(); }, [tenantId, locationId]);

  const loadHeldOrders = async () => {
    if (!locationId) { setHeldOrders([]); return; }
    try {
      const params = new URLSearchParams({ location_id: locationId });
      const res = await apiFetch<ApiResponse<HeldOrder[]>>("/api/held-orders?" + params.toString());
      if (res.ok) setHeldOrders(res.data.data ?? []);
    } catch { /* Nota tertahan tidak boleh memblokir POS. */ }
  };
  useEffect(() => { void loadHeldOrders(); }, [tenantId, locationId]);

  async function togglePinned(product: Product) {
    if (!privileged) return;
    try {
      const res = await apiFetch<ApiResponse<Product>>("/api/products/" + product.id, { method: "PATCH", body: JSON.stringify({ is_pinned: !product.is_pinned }) });
      if (!res.ok) throw new Error(res.data.message || "Gagal mengubah sematan produk.");
      setCatalog(rows => rows.map(row => row.id === product.id ? { ...row, is_pinned: !product.is_pinned } : row)
        .sort((a,b) => Number(Boolean(b.is_pinned))-Number(Boolean(a.is_pinned)) || a.name.localeCompare(b.name,"id-ID")));
    } catch(error) { setMessage({type:"error",text:error instanceof Error?error.message:"Gagal mengubah sematan produk."}); }
  }

  async function holdCurrentOrder() {
    if (!cart.length || !locationId || readOnly || heldBusy) return;
    setHeldBusy(true);
    try {
      const res = await apiFetch<ApiResponse<HeldOrder>>("/api/held-orders", { method:"POST", body:JSON.stringify({
        location_id:locationId, customer_name:customerName.trim()||null, customer_phone:phone.trim()||null,
        notes:heldNotes.trim()||null, items_json:cart.map(item=>({product_id:item.id,qty:item.qty}))
      })});
      if (!res.ok) throw new Error(res.data.message||"Gagal menahan nota.");
      setCart([]); setCheckoutKey(crypto.randomUUID()); setCustomerName(""); setPhone(""); setHeldNotes(""); setCartModalOpen(false);
      setMessage({type:"success",text:"Nota berhasil ditahan."}); await loadHeldOrders();
    } catch(error) { setMessage({type:"error",text:error instanceof Error?error.message:"Gagal menahan nota."}); }
    finally { setHeldBusy(false); }
  }

  async function deleteHeldOrder(id:string) {
    if (heldBusy) return; setHeldBusy(true);
    try {
      const res=await apiFetch<ApiResponse<unknown>>("/api/held-orders/"+id,{method:"DELETE"});
      if(!res.ok) throw new Error(res.data.message||"Gagal menghapus nota tertahan.");
      setHeldOrders(rows=>rows.filter(row=>row.id!==id));
    } catch(error) { setMessage({type:"error",text:error instanceof Error?error.message:"Gagal menghapus nota tertahan."}); }
    finally { setHeldBusy(false); }
  }

  async function resumeHeldOrder(order:HeldOrder) {
    if(heldBusy) return;
    const restored=(Array.isArray(order.items_json)?order.items_json:[])
      .map(item=>({item,product:catalog.find(p=>p.id===item.product_id)}))
      .filter((entry):entry is {item:HeldOrderItem;product:Product}=>Boolean(entry.product&&Number.isFinite(entry.item.qty)&&entry.item.qty>0));
    if(!restored.length){setMessage({type:"error",text:"Produk pada nota ini tidak lagi tersedia di katalog lokasi."});return;}
    const next=[...cart];
    for(const {item,product} of restored){
      const existing=next.find(row=>row.id===product.id), qty=(existing?.qty??0)+item.qty;
      if(product.stock_qty!==null&&qty>product.stock_qty){setMessage({type:"error",text:"Jumlah "+product.name+" melebihi stok lokasi yang tersedia."});return;}
      if(existing){const index=next.findIndex(row=>row.id===product.id);next[index]={...existing,qty};}
      else next.push({...product,qty:item.qty});
    }
    setHeldBusy(true);
    try{
      const res=await apiFetch<ApiResponse<unknown>>("/api/held-orders/"+order.id,{method:"DELETE"});
      if(!res.ok) throw new Error(res.data.message||"Nota belum dapat dilanjutkan. Nota tetap tersimpan.");
      setCart(next);setCheckoutKey(crypto.randomUUID());setCustomerName(order.customer_name??"");setPhone(order.customer_phone??"");
      setHeldOrders(rows=>rows.filter(row=>row.id!==order.id));setHeldModalOpen(false);
      setMessage({type:"success",text:restored.length+" produk dipulihkan ke keranjang."});
    }catch(error){setMessage({type:"error",text:error instanceof Error?error.message:"Gagal melanjutkan nota."});}
    finally{setHeldBusy(false);}
  }

  const priceOf = (item: CartItem) => item.wholesale_price != null && item.wholesale_min_qty != null && item.qty >= item.wholesale_min_qty ? item.wholesale_price : item.retail_price;
  const total = cart.reduce((sum,item) => sum + priceOf(item) * item.qty, 0);
  const qrisInfo = qrisPayload ? parseQris(qrisPayload) : null;
  const dynamicQrisPayload = useMemo(() => {
    if (pay !== "QRIS" || !qrisPayload || total <= 0) return null;
    try { if (!parseQris(qrisPayload).valid) return null; const payload = buildDynamicQris(qrisPayload, total); encodeQrCode(payload); return payload; }
    catch { return null; }
  }, [pay, qrisPayload, total]);
  const received = Number(cashReceived) || 0;
  const change = Math.max(0, received-total);

  const add = (product: Product) => {
    if (product.is_active === false) { setMessage({ type: "error", text: "Produk nonaktif tidak dapat ditambahkan ke keranjang." }); return; }
    setMessage(null);
    const existing = cart.find((item) => item.id === product.id);
    const nextQty = (existing?.qty ?? 0) + 1;
    if (product.stock_qty !== null && nextQty > product.stock_qty) {
      setMessage({ type: "error", text: "Jumlah melebihi stok yang tersedia." });
      return;
    }
    setCheckoutKey(crypto.randomUUID());
    setCart((current) => existing
      ? current.map((item) => item.id === product.id ? { ...item, qty: nextQty } : item)
      : [...current, { ...product, qty: 1 }]);
    setRecentlyAdded(product.id);
    window.setTimeout(() => setRecentlyAdded(current => current === product.id ? null : current), 650);
  };

  const handleScannedBarcode = (value: string) => {
    const term = value.trim().toLocaleLowerCase("id-ID");
    const matches = catalog.filter((product) => product.is_active !== false && (product.sku.trim().toLocaleLowerCase("id-ID") === term || (product.barcode ?? "").trim().toLocaleLowerCase("id-ID") === term));
    if (matches.length !== 1) {
      setQuery(value);
      setMessage({ type: "error", text: matches.length ? "Barcode cocok dengan lebih dari satu produk. Periksa data SKU/barcode." : "Barcode " + value + " belum terdaftar pada produk aktif." });
      return;
    }
    const product = matches[0];
    const inCart = cart.find((item) => item.id === product.id)?.qty ?? 0;
    if (product.stock_qty !== null && product.stock_qty <= inCart) {
      setMessage({ type: "error", text: "Stok " + product.name + " habis atau sudah mencapai batas stok yang tersedia." });
      return;
    }
    if (scanDirectAdd) {
      add(product);
      setQuery("");
      setMessage({ type: "success", text: product.name + " ditambahkan +1 ke keranjang." });
    } else {
      setQuery(value);
      setMessage({ type: "success", text: "Barcode cocok: " + product.name + ". Tekan produk untuk menambahkan." });
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    const term = query.trim().toLocaleLowerCase("id-ID");
    if (!term) return;
    const matches = catalog.filter((product) => product.is_active !== false && (product.sku.trim().toLocaleLowerCase("id-ID") === term || (product.barcode ?? "").trim().toLocaleLowerCase("id-ID") === term));
    if (matches.length === 1) handleScannedBarcode(term);
    else if (matches.length > 1) setMessage({ type: "error", text: "Kode cocok dengan lebih dari satu produk. Periksa data SKU/barcode." });
  };

  const updateQty = (item: CartItem, qty: number) => {
    if (qty <= 0) { setCheckoutKey(crypto.randomUUID()); setCart((rows) => rows.filter((row) => row.id !== item.id)); return; }
    if (qty === item.qty) return;
    if (item.stock_qty !== null && qty > item.stock_qty) {
      setMessage({ type: "error", text: "Jumlah melebihi stok lokal yang tersedia." });
      return;
    }
    setCheckoutKey(crypto.randomUUID());
    setCart((rows) => rows.map((row) => row.id === item.id ? { ...row, qty } : row));
  };

  async function checkout() {
    if (!cart.length || readOnly || busy || !locationId || !tenantId) return;
    if (pay === "CREDIT" && (!allowCredit || !selectedCustomerId)) { setMessage({ type: "error", text: "Pilih pelanggan untuk transaksi kredit." }); return; }
    if (pay === "CASH" && received < total) { setMessage({type:"error",text:"Uang diterima belum mencukupi total belanja."}); return; }
    if (!navigator.onLine) { setMessage({ type:"error", text:"Koneksi internet diperlukan. Transaksi belum disimpan." }); return; }
    setBusy(true); setMessage(null);
    const syncId = "SALE-" + checkoutKey;
    const payload = {
      offline_sync_id: checkoutKey,
      location_id: locationId, payment_method: pay, cash_received: pay === "CASH" ? received : null, customer_name: customerName.trim() || null,
      customer_phone: phone.trim() || null,
      customer_id: pay === "CREDIT" ? selectedCustomerId : null,
      due_date: pay === "CREDIT" && dueDate ? dueDate : null,
      items: cart.map((item)=>({product_id:item.id,qty:item.qty,selling_price:priceOf(item)}))
    };
    const receiptItems = cart.map((item)=>({name:item.name,qty:item.qty,price:priceOf(item)}));
    const checkoutTotal = total;
    try {
      const res = await apiFetch<ApiResponse<{invoice_number:string;verification_token:string|null;due_date?:string|null;customer_id?:string;receivable_id?:string}>>("/api/transactions/checkout",{method:"POST",body:JSON.stringify(payload)});
      if (res.ok) {
        setReceipt({invoice:res.data.data?.invoice_number||syncId,verificationToken:res.data.data?.verification_token??null,items:receiptItems,total:checkoutTotal,payment:pay,customerName:pay==="CREDIT"?(customers.find(c=>c.id===selectedCustomerId)?.name??""):customerName.trim(),cashReceived:pay==="CASH"?received:0,change:pay==="CASH"?change:0,dueDate:pay==="CREDIT"?((res.data.data?.due_date ?? dueDate) || null):null,createdAt:new Date().toISOString()});
        setSelectedCustomerId(""); setDueDate(""); setCart([]); setCheckoutKey(crypto.randomUUID()); setCashReceived(""); setCatalogRefreshWarning(false); setMessage({type:"success",text:"Transaksi berhasil disimpan."});
        void loadProducts(false).then(refreshed=>{if(!refreshed)setCatalogRefreshWarning(true);});
        return;
      }
      if (res.status===0 || !navigator.onLine) { setMessage({type:"error",text:"Koneksi ke server terputus. Transaksi belum disimpan; periksa internet lalu coba kembali."}); return; }
      setMessage({type:"error",text:res.data.message||"Transaksi gagal. Keranjang tetap tersimpan."});
    } catch (error) {
      const detail = error instanceof Error ? error.message : "";
      setMessage({type:"error",text:detail.includes("API_TIMEOUT") || detail.includes("Server terlalu lama merespons") ? "Server terlalu lama merespons. Periksa Riwayat Penjualan terlebih dahulu sebelum menyimpan ulang agar tidak terjadi transaksi ganda." : detail || "Koneksi bermasalah. Transaksi belum disimpan; keranjang tetap tersedia."});
    } finally { setBusy(false); }
  }

  const receiptPdfData = useMemo(() => receipt ? {
    businessName, businessLogoUrl, invoice: receipt.invoice, createdAt: receipt.createdAt,
    businessPhone, businessAddress, verificationToken: receipt.verificationToken, customerName: receipt.customerName, dueDate: receipt.dueDate,
    items: receipt.items, total: receipt.total, payment: receipt.payment,
    cashReceived: receipt.cashReceived, change: receipt.change, isTrial: subscriptionStatus === "TRIALING"
  } : null, [receipt?.invoice, receipt?.createdAt, receipt?.items, receipt?.total, receipt?.payment, receipt?.customerName, receipt?.verificationToken, receipt?.cashReceived, receipt?.change, receipt?.dueDate, businessName, businessLogoUrl, businessPhone, businessAddress, subscriptionStatus]);

  useEffect(() => {
    let active = true;
    if (!receiptPdfData) {
      setReceiptPdfFile(null);
      setReceiptTools(null);
      return () => { active = false; };
    }
    void import("../lib/receipt").then(tools => {
      if (!active) return;
      setReceiptTools(tools);
      void tools.generateReceiptPdf(receiptPdfData).then(file => {
        if (active) setReceiptPdfFile(file);
      }).catch((err) => {
        console.error("Receipt PDF failed", err);
        if (active) setMessage({ type: "error", text: "Transaksi tersimpan, tetapi PDF nota gagal disiapkan. Silakan coba kembali dari Riwayat Penjualan." });
      });
    }).catch(() => {
      if (active) setMessage({ type: "error", text: "Fitur nota gagal dimuat. Silakan coba kembali dari Riwayat Penjualan." });
    });
    return () => { active = false; };
  }, [receiptPdfData]);

  function downloadPdf() {
    if (!receiptPdfFile || !receiptTools) return;
    receiptTools.downloadReceiptPdf(receiptPdfFile);
  }
  async function printThermal() {
    if (!receiptPdfData) return;
    const popup = window.open("", "_blank", "width=420,height=720");
    if (!popup) {
      setMessage({type:"error",text:"Jendela cetak diblokir browser. Izinkan pop-up untuk mencetak nota atau gunakan Unduh PDF."});
      return;
    }
    try {
      const tools = receiptTools ?? await import("../lib/receipt");
      if (!receiptTools) setReceiptTools(tools);
      await tools.printReceipt(receiptPdfData, popup);
    } catch (error) {
      popup.close();
      setMessage({type:"error",text:error instanceof Error ? error.message : "Gagal menyiapkan struk. Izinkan pop-up atau gunakan Unduh PDF."});
    }
  }

  function sharePdf() {
    if (!receiptPdfFile || !receiptTools) return;
    void receiptTools.shareReceiptPdf(receiptPdfFile, () => setMessage({type:"info",text:"PDF nota berhasil diunduh. Lampirkan file PDF tersebut ke WhatsApp pembeli."}), "Halo, terlampir nota resmi dari " + businessName + ". Terima kasih.");
  }

  const cartPanel = (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5 lg:sticky lg:top-24">
      <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-bold text-slate-900">Keranjang</h2><p className="mt-1 text-xs text-slate-500">Periksa barang dan jumlah sebelum menyimpan.</p></div><span className="shrink-0 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">{cart.length} produk</span></div>
      {cart.map((item)=><div key={item.id} className="flex items-center justify-between gap-3 border-b border-slate-100 py-3 text-sm"><div className="min-w-0"><div className="truncate font-medium">{item.name}</div><div className="text-xs tabular-nums text-slate-500">{money(priceOf(item))} × {item.qty.toLocaleString("id-ID")}{item.wholesale_price!=null&&item.wholesale_min_qty!=null&&item.qty>=item.wholesale_min_qty?<span className="ml-2 rounded bg-emerald-100 px-2 py-0.5 text-emerald-800">Grosir aktif</span>:null}</div></div><div className="flex shrink-0 items-center gap-1"><button type="button" aria-label={`Kurangi ${item.name}`} onClick={()=>updateQty(item,item.qty-1)} className="min-h-11 min-w-11 rounded-xl border text-lg">−</button><span className="min-w-7 text-center font-semibold tabular-nums">{item.qty}</span><button type="button" aria-label={`Tambah ${item.name}`} onClick={()=>updateQty(item,item.qty+1)} className="min-h-11 min-w-11 rounded-xl border text-lg">+</button></div></div>)}
      {!cart.length&&<div className="rounded-xl border border-dashed bg-slate-50 px-4 py-7 text-center"><p className="font-semibold text-slate-700">Keranjang masih kosong</p><p className="mt-1 text-sm text-slate-500">Pilih produk dari daftar untuk mulai transaksi.</p></div>}
      <div className="space-y-2 rounded-xl border border-dashed border-slate-300 p-3">
        <label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Catatan nota tertahan (opsional)</span><input value={heldNotes} onChange={event=>setHeldNotes(event.target.value)} maxLength={500} placeholder="Contoh: pembeli kembali sore" className="min-h-11 w-full rounded-xl border px-3 py-2 text-sm"/></label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!cart.length||!locationId||readOnly||heldBusy} onClick={()=>void holdCurrentOrder()} className="min-h-11 rounded-xl bg-[#102b5c] px-3 text-sm font-semibold text-white disabled:bg-slate-300">{heldBusy?"Menyimpan...":"Tahan Nota"}</button>
          <button type="button" onClick={()=>setHeldModalOpen(true)} className="min-h-11 rounded-xl border border-[#102b5c] px-3 text-sm font-semibold text-[#102b5c]">Nota Tertahan ({heldOrders.length})</button>
        </div>
      </div>
      <div className="space-y-1"><span className="block text-xs font-semibold text-slate-600">Nama Pembeli (opsional)</span><div className="flex gap-2"><input value={customerName} onChange={(e)=>setCustomerName(e.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border px-3 py-3 text-base"/><button type="button" onClick={()=>void choosePhoneContact()} aria-label="Pilih dari kontak HP" title="Pilih dari kontak HP" className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-[#102b5c] text-[#102b5c]"><Contact size={19}/></button></div>{contactInfo&&<p role="status" className="text-xs text-amber-700">{contactInfo}</p>}</div>
      <label className="block space-y-1"><span className="text-xs font-semibold text-slate-600">Nomor WhatsApp (opsional)</span><input value={phone} onChange={(e)=>setPhone(e.target.value)} className="min-h-11 w-full rounded-xl border px-3 py-2 text-sm" placeholder="Contoh: 081234567890"/></label>{pay==="CREDIT"&&<div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3"><label className="block space-y-1"><span className="text-sm font-semibold text-amber-950">Pelanggan *</span><select required value={selectedCustomerId} onChange={(e)=>{setSelectedCustomerId(e.target.value);const selected=customers.find(c=>c.id===e.target.value);if(selected?.phone)setPhone(selected.phone);}} className="min-h-11 w-full rounded-xl border border-amber-300 bg-white px-3 text-sm"><option value="">Pilih pelanggan aktif</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.phone?" · "+c.phone:""}</option>)}</select></label><label className="block space-y-1"><span className="text-sm font-semibold text-amber-950">Jatuh tempo (opsional)</span><input type="date" value={dueDate} onChange={(e)=>setDueDate(e.target.value)} className="min-h-11 w-full rounded-xl border border-amber-300 bg-white px-3 text-sm"/></label></div>}
      <div className={`grid gap-2 ${allowCredit?"grid-cols-2 sm:grid-cols-4":"grid-cols-3"}`}><button type="button" onClick={()=>setPay("CASH")} className={`min-h-12 rounded-xl border px-2 py-2 text-sm font-semibold ${pay==="CASH"?"border-[#102b5c] bg-[#102b5c] text-white":"text-slate-700"}`}>Tunai</button><button type="button" onClick={()=>setPay("TRANSFER")} className={`min-h-12 rounded-xl border px-2 py-2 text-sm font-semibold ${pay==="TRANSFER"?"border-[#102b5c] bg-[#102b5c] text-white":"text-slate-700"}`}>Transfer</button><button type="button" onClick={()=>setPay("QRIS")} className={`min-h-12 rounded-xl border px-2 py-2 text-sm font-semibold ${pay==="QRIS"?"border-[#102b5c] bg-[#102b5c] text-white":"text-slate-700"}`}>QRIS</button>{allowCredit&&<button type="button" onClick={()=>setPay("CREDIT")} className={`min-h-12 rounded-xl border px-2 py-2 text-sm font-semibold ${pay==="CREDIT"?"border-amber-700 bg-amber-700 text-white":"text-amber-900"}`}>Kredit</button>}</div>{pay==="TRANSFER"&&<div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600">Catat pembayaran melalui transfer bank di luar aplikasi. Pastikan dana telah masuk ke rekening usaha sebelum menyimpan transaksi.</div>}{pay==="QRIS"&&<section className="space-y-3 rounded-xl border border-teal-200 bg-teal-50 p-3"><div className="flex items-center justify-between gap-2"><span className="text-sm font-bold text-teal-950">Pembayaran QRIS</span><span className="text-lg font-bold tabular-nums text-slate-950">{money(total)}</span></div>{dynamicQrisPayload?<><div className="mx-auto w-full max-w-64 rounded-xl bg-white p-3 shadow-sm"><QrisCodeSvg payload={dynamicQrisPayload} label="QRIS Dinamis Nominal Otomatis" className="h-auto w-full"/></div><p className="text-center text-sm font-semibold text-slate-800">{qrisInfo?.merchantName||"Merchant QRIS"}{qrisInfo?.merchantCity?" · "+qrisInfo.merchantCity:""}</p></>:qrisImageUrl?<img src={qrisImageUrl} alt="QRIS statis toko" referrerPolicy="no-referrer" className="mx-auto max-h-64 max-w-full rounded-lg border border-slate-200 bg-white p-2 object-contain"/>:<p className="text-sm leading-5 text-slate-700">QRIS toko belum diatur. Owner dapat mengunggah foto QRIS di Profil & Struk.</p>}{(dynamicQrisPayload||qrisImageUrl)&&<><button type="button" onClick={()=>setQrisExpanded(true)} className="min-h-11 w-full rounded-xl border border-teal-700 bg-white px-3 text-sm font-semibold text-teal-900">Perbesar QR</button><button type="button" onClick={()=>{const w=window.open("","_blank","width=420,height=620");if(!w){setMessage({type:"error",text:"Pop-up diblokir browser. Izinkan pop-up untuk mencetak QRIS, atau gunakan tombol Perbesar QR."});return;}const doc=w.document;const style=doc.createElement("style");style.textContent="@page{margin:12mm}body{margin:0;padding:16px;background:#fff;color:#111;font:16px Arial,sans-serif;text-align:center}.sheet{max-width:420px;margin:auto}.sheet svg,.sheet img{display:block;width:100%;max-width:300px;height:auto;margin:20px auto}.amount{font-size:24px;font-weight:700}";doc.head.replaceChildren(style);const sheet=doc.createElement("main");sheet.className="sheet";const heading=doc.createElement("h1");heading.textContent="QRIS Pembayaran";sheet.append(heading);const area=document.querySelector("#pos-qris-print-area");if(area){for(const child of Array.from(area.childNodes)){sheet.append(doc.importNode(child,true));}}const amount=doc.createElement("p");amount.className="amount";amount.textContent=${money(total)};sheet.append(amount);doc.body.replaceChildren(sheet);doc.title="QRIS Pembayaran";doc.close();w.focus();w.print();}} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700">Cetak QRIS</button></>}{<div id="pos-qris-print-area" className="hidden">{dynamicQrisPayload?<QrisCodeSvg payload={dynamicQrisPayload} label="QRIS untuk dicetak" className="h-auto w-full"/>:qrisImageUrl?<img src={qrisImageUrl} alt="QRIS statis toko"/>:null}</div>}<p className="text-xs font-semibold leading-5 text-amber-900">Cek notifikasi pembayaran masuk di HP merchant/owner sebelum menyimpan transaksi.</p></section>}{pay==="CASH"&&<div className="space-y-2 rounded-xl bg-slate-50 p-3"><label className="block space-y-1"><span className="text-xs font-semibold text-slate-700">Uang diterima</span><input type="number" inputMode="numeric" min="0" value={cashReceived} onChange={(e)=>setCashReceived(e.target.value)} placeholder="0" className="min-h-11 w-full rounded-xl border px-3 py-2 text-sm"/></label><div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><button type="button" onClick={()=>setCashReceived(String(total))} className="min-h-11 min-w-11 rounded-xl border bg-white px-2 py-2 text-xs font-semibold">Uang Pas</button>{[20000,50000,100000].map((v)=><button key={v} type="button" onClick={()=>setCashReceived(String(v))} className="min-h-11 min-w-11 rounded-xl border bg-white px-2 py-2 text-xs">{money(v)}</button>)}</div><div className="flex justify-between text-sm"><span>Kembalian</span><strong className="text-xl tabular-nums text-emerald-700">{money(change)}</strong></div></div>}
      {catalogRefreshWarning&&<p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Transaksi tersimpan, tetapi daftar stok belum diperbarui. Muat ulang katalog.</p>}{message&&<p role="status" aria-live="polite" className={`rounded-xl p-3 text-sm ${message.type==="error"?"bg-rose-50 text-rose-700":message.type==="success"?"bg-emerald-50 text-emerald-800":"bg-amber-50 text-amber-900"}`}>{message.text}</p>}
      <button aria-busy={busy} disabled={!cart.length||readOnly||busy||!locationId||(pay==="CASH"&&received<total)||(pay==="CREDIT"&&(!allowCredit||!selectedCustomerId))} onClick={()=>void checkout()} className="min-h-12 w-full rounded-xl bg-emerald-700 py-3 text-base font-bold text-white shadow-sm transition hover:bg-emerald-800 disabled:bg-slate-300">{busy?"Menyimpan transaksi...":"Simpan & Selesaikan Transaksi"}</button>
      {receipt&&<div className="js-success-enter space-y-3 rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-4 shadow-sm"><div className="flex items-start gap-3"><span className="js-check-pop grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-700"><CheckCircle2 size={25}/></span><div className="min-w-0"><h3 className="text-base font-bold text-emerald-950">Transaksi berhasil disimpan</h3><p className="mt-0.5 text-xs font-semibold text-emerald-800">Nota {receipt.invoice}</p><p className="mt-2 text-2xl font-extrabold tabular-nums tracking-tight text-slate-950">{money(receipt.total)}</p><p className="text-xs text-slate-500">Total akhir · {receipt.payment==="CREDIT"?"Kredit / Tempo":labelPayment(receipt.payment)}</p>{receipt.dueDate&&<p className="mt-1 text-xs font-semibold text-amber-800">Jatuh tempo: {new Date(receipt.dueDate+"T00:00:00").toLocaleDateString("id-ID")}</p>}</div></div><div className="flex flex-wrap gap-2"><button type="button" disabled={!receiptPdfData||!receiptTools} onClick={printThermal} className="min-h-11 rounded-xl bg-[#102b5c] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Cetak Struk</button><button type="button" disabled={!receiptPdfFile||!receiptTools} onClick={sharePdf} className="min-h-11 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Bagikan PDF ke WA</button><button type="button" disabled={!receiptPdfFile||!receiptTools} onClick={downloadPdf} className="min-h-11 rounded-xl border border-[#102b5c] bg-white px-3 py-2 text-xs font-semibold text-[#102b5c] disabled:opacity-50">{receiptPdfFile?"Unduh PDF":"Menyiapkan PDF..."}</button><button type="button" onClick={()=>{setReceipt(null);setPhone("");setCustomerName("");setSelectedCustomerId("");setDueDate("");setMessage(null);}} className="min-h-11 rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-900">Transaksi Baru</button></div>
</div>}
    </section>
  );

  return <div className="space-y-4 pb-28 lg:pb-0">{receipt && <>      <style>{`@media print { body * { visibility: hidden !important; } .receipt-print, .receipt-print * { visibility: visible !important; } .receipt-print { display: block !important; position: fixed; inset: 0 auto auto 0; width: 80mm; padding: 5mm; background: #fff; color: #000; font: 12px/1.4 Arial, sans-serif; } .receipt-print img { max-width: 48mm; max-height: 22mm; object-fit: contain; } @page { size: 80mm auto; margin: 0; } }`}</style>
      <section className="receipt-print hidden text-black">
        <header className="mb-3 text-center">{businessLogoUrl&&<img src={businessLogoUrl} alt={`Logo ${businessName}`} className="mx-auto mb-2"/>}<h1 className="text-base font-bold">{businessName}</h1><p className="text-xs">Struk Pembelian</p></header>
        <div className="border-y border-dashed border-black py-2 text-xs"><p>No: {receipt.invoice}</p><p>Tanggal: {new Date(receipt.createdAt).toLocaleString("id-ID")}</p></div>
        <div className="space-y-1 py-2 text-xs">{receipt.items.map((item,index)=><div key={index}><div>{item.name}</div><div className="flex justify-between gap-2"><span className="tabular-nums">{item.qty.toLocaleString("id-ID")} × {money(item.price)}</span><span>{money(item.qty*item.price)}</span></div></div>)}</div>
        <div className="border-t border-dashed border-black py-2 text-xs"><div className="flex justify-between font-bold"><span>Total</span><span>{money(receipt.total)}</span></div><p className="mt-1">Pembayaran: {receipt.payment==="CREDIT"?"Kredit / Tempo":labelPayment(receipt.payment)}</p>{receipt.dueDate&&<p className="mt-1">Jatuh tempo: {new Date(receipt.dueDate+"T00:00:00").toLocaleDateString("id-ID")}</p>}</div>
        <footer className="mt-3 border-t border-dashed border-black pt-2 text-center text-xs text-slate-500">Dicatat rapi dengan JalurStok · jalurstok.my.id</footer>
      </section></>}<BarcodeScanner open={scannerOpen} onClose={()=>setScannerOpen(false)} onDetected={handleScannedBarcode}/><header className="space-y-1"><p className="text-xs font-semibold uppercase tracking-wide text-[#0D9488]">Transaksi penjualan</p><h1 className="text-2xl font-bold text-slate-950">Kasir</h1><p className="text-sm text-slate-600">Cari barang, masukkan ke keranjang, lalu selesaikan pembayaran.</p></header><div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(360px,.9fr)]">
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      {privileged && selectableLocations.length > 1 ? <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Lokasi transaksi</span><select aria-label="Lokasi transaksi" value={locationId} onChange={(e)=>setLocationId(e.target.value)} className="min-h-12 w-full rounded-xl border px-3 py-3 text-base">{selectableLocations.map((l)=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label> : privileged ? null :
        <div className="rounded-xl bg-[#102b5c]/5 px-3 py-2 text-sm text-[#0B1F44]">Lokasi penugasan: <strong>{locations.find((l)=>l.id===locationId)?.name || "Belum ditugaskan"}</strong></div>}
      <label className="block space-y-1"><span className="text-sm font-semibold text-slate-700">Cari nama, SKU, atau barcode</span><span className="flex gap-2"><input value={query} onChange={(e)=>setQuery(e.target.value)} onKeyDown={onSearchKeyDown} placeholder="Pindai barcode atau ketik nama produk..." className="min-h-12 min-w-0 flex-1 rounded-xl border px-3 py-3 text-base outline-none focus:border-[#102b5c] focus:ring-2 focus:ring-blue-100"/><button type="button" onClick={()=>setScannerOpen(true)} aria-label="Pindai barcode dengan kamera" className="grid min-h-12 min-w-12 place-items-center rounded-xl border border-[#102b5c] text-[#102b5c]"><Camera size={20}/></button><button type="button" onClick={() => setHeldModalOpen(true)} className="min-h-12 shrink-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-[#102b5c]">Nota Tertahan ({heldOrders.length})</button></span></label><label className="flex min-h-11 items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={scanDirectAdd} onChange={e=>setScanDirectAdd(e.target.checked)} className="h-4 w-4"/>Scan Langsung Tambah (+1 ke keranjang)</label>
      <div className="max-h-[55vh] min-h-56 grid grid-cols-2 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 overflow-y-auto sm:max-h-[34rem] lg:max-h-[calc(100vh-16rem)]">
        {products.map((p) => {
          const cartQty = cart.find((item) => item.id === p.id)?.qty ?? 0;
          return <article key={p.id} className={`relative min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3 transition-shadow hover:shadow-sm ${recentlyAdded === p.id ? "ring-2 ring-emerald-300 bg-emerald-50/40" : ""}`}>
            {privileged && <button type="button" onClick={(event) => { event.stopPropagation(); void togglePinned(p); }} aria-label={p.is_pinned ? "Lepas sematan " + p.name : "Sematkan " + p.name} title={p.is_pinned ? "Lepas sematan" : "Sematkan produk"} className={`absolute right-2 top-2 z-10 grid min-h-11 min-w-11 place-items-center rounded-xl border bg-white/95 ${p.is_pinned ? "border-teal-600 text-teal-700" : "border-slate-200 text-slate-500"}`}><Pin size={16}/></button>}
            <button type="button" onClick={() => add(p)} disabled={navigator.onLine && p.stock_qty === 0} className="flex min-h-[150px] w-full flex-col items-stretch justify-between gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700 disabled:opacity-50">
              <div className="min-w-0 space-y-1.5 pr-8">
                <div className="flex min-w-0 items-start gap-1.5">
                  {p.is_pinned && <span aria-label="Produk disematkan" title="Produk disematkan" className="shrink-0 text-amber-500">★</span>}
                  <span className="line-clamp-2 min-h-11 break-words text-sm font-semibold leading-5 text-slate-900">{p.name}</span>
                </div>
                <p className="truncate text-[11px] text-slate-500">{p.sku} · {p.base_unit}</p>
                {(p.oem_code || p.compatible_models) && <p className="line-clamp-1 text-[10px] text-slate-500">{p.oem_code ? "OEM " + p.oem_code : ""}{p.oem_code && p.compatible_models ? " · " : ""}{p.compatible_models || ""}</p>}
              </div>
              <div className="space-y-2">
                <p className="text-base font-extrabold leading-5 tabular-nums tracking-tight text-slate-950">{money(p.retail_price)}</p>
                <div className="flex min-h-6 items-center justify-between gap-1">
                  <span className={`inline-flex max-w-full truncate rounded-full px-2 py-1 text-[10px] font-semibold ${p.stock_qty === 0 ? "bg-rose-100 text-rose-700" : p.stock_qty !== null && p.stock_qty <= 5 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"}`}>{p.stock_qty === null ? "Stok -" : p.stock_qty === 0 ? "Habis" : p.stock_qty <= 5 ? "Menipis · " + p.stock_qty : "Stok · " + p.stock_qty}</span>
                  {cartQty > 0 && <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-[#0D9488] px-1.5 text-xs font-bold text-white">{cartQty}</span>}
                </div>
              </div>
            </button>
          </article>;
        })}
        {!products.length && <p className="col-span-full py-8 text-center text-sm text-slate-500">Produk tidak ditemukan.</p>}
      </div>
    </section>
    <div id="pos-cart" ref={cartRef} className="hidden lg:block">{cartPanel}</div>
    <Modal open={cartModalOpen} onClose={() => setCartModalOpen(false)} title="Keranjang & Pembayaran" className="max-w-xl !max-h-[92dvh] overflow-y-auto">{cartPanel}</Modal>
    <Modal open={heldModalOpen} onClose={() => setHeldModalOpen(false)} title="Nota Tertahan" className="max-w-xl">
      <div className="space-y-3">
        <p className="text-xs text-slate-500">{heldOrders.length} nota aktif di lokasi ini</p>
        {!heldOrders.length && <p className="py-10 text-center text-sm text-slate-500">Belum ada nota tertahan.</p>}
        {heldOrders.map(order => <article key={order.id} className="space-y-3 rounded-xl border border-slate-200 p-3">
          <div><p className="truncate font-semibold text-slate-900">{order.customer_name || "Pembeli tanpa nama"}</p><p className="text-xs text-slate-500">{order.customer_phone || "Tanpa nomor WhatsApp"} · {order.items_json?.reduce((sum, item) => sum + item.qty, 0) ?? 0} item</p><p className="mt-1 text-xs text-slate-500">{heldDateTime(order.created_at)}</p>{order.notes && <p className="mt-2 break-words text-sm text-slate-700">{order.notes}</p>}</div>
          <div className="grid grid-cols-2 gap-2"><button type="button" disabled={heldBusy} onClick={() => void resumeHeldOrder(order)} className="min-h-11 rounded-xl bg-emerald-700 px-3 text-sm font-semibold text-white disabled:opacity-50">Lanjutkan</button><button type="button" disabled={heldBusy} onClick={() => void deleteHeldOrder(order.id)} className="min-h-11 rounded-xl border border-rose-300 px-3 text-sm font-semibold text-rose-700 disabled:opacity-50">Hapus</button></div>
        </article>)}
      </div>
    </Modal>
    {pay==="QRIS"&&qrisExpanded&&(dynamicQrisPayload||qrisImageUrl)&&<div role="dialog" aria-modal="true" aria-label="Perbesar QRIS" className="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4"><section className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 text-center shadow-2xl"><div className="flex items-center justify-between"><h2 className="text-lg font-bold text-slate-900">QRIS Pembayaran</h2><button type="button" onClick={()=>setQrisExpanded(false)} aria-label="Tutup QR besar" className="min-h-11 min-w-11 rounded-lg border text-xl">×</button></div>{dynamicQrisPayload?<QrisCodeSvg payload={dynamicQrisPayload} label="QRIS Dinamis untuk dipindai" className="mx-auto h-auto w-full max-w-80"/>:qrisImageUrl&&<img src={qrisImageUrl} alt="QRIS statis toko" className="mx-auto max-h-[70vh] max-w-full object-contain"/>}<p className="text-2xl font-extrabold tabular-nums">{money(total)}</p><p className="text-sm text-slate-600">{qrisInfo?.merchantName||"QRIS toko"}{qrisInfo?.merchantCity?" · "+qrisInfo.merchantCity:""}</p><p className="text-xs text-amber-800">Cek notifikasi pembayaran masuk di HP merchant/owner sebelum menyimpan transaksi.</p></section></div>}
    {(cart.length > 0 || receipt) && <div className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 lg:hidden">
      <button type="button" onClick={() => setCartModalOpen(true)} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 p-3 text-left shadow-[0_8px_30px_rgba(15,23,42,.18)] backdrop-blur">
        <span className="min-w-0"><span className="block text-xs font-semibold text-slate-500">{cart.length > 0 ? `${cart.reduce((sum, item) => sum + item.qty, 0)} item` : `Nota ${receipt?.invoice ?? ""}`}</span><span className="block truncate text-base font-bold tabular-nums text-[#102b5c]">{cart.length > 0 ? money(total) : money(receipt?.total ?? 0)}</span></span>
        <span className="shrink-0 rounded-xl bg-[#102b5c] px-4 py-2.5 text-sm font-bold text-white">{cart.length > 0 ? <>Lihat &amp; Bayar</> : "Lihat Struk"}</span>
      </button>
    </div>}
  </div></div>;
}
