import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, X } from "lucide-react";
type BarcodeResult = { rawValue: string };
type BarcodeDetectorLike = { detect: (source: HTMLVideoElement) => Promise<BarcodeResult[]> };
type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;
export default function BarcodeScanner({ open, onClose, onDetected }: { open:boolean; onClose:()=>void; onDetected:(value:string)=>void }) {
  const videoRef=useRef<HTMLVideoElement>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const callbacksRef=useRef({onClose,onDetected}); callbacksRef.current={onClose,onDetected};
  const [message,setMessage]=useState("Menyiapkan kamera...");
  const stopCamera=()=>{streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;if(videoRef.current)videoRef.current.srcObject=null;};
  useEffect(()=>{
    if(!open)return;
    let active=true;let timer:number|undefined;
    const Detector=(window as Window&{BarcodeDetector?:BarcodeDetectorConstructor}).BarcodeDetector;
    const start=async()=>{
      if(!Detector){setMessage("Browser ini belum mendukung pemindaian kamera. Gunakan pemindai eksternal atau ketik barcode.");return;}
      if(!navigator.mediaDevices?.getUserMedia){setMessage("Akses kamera tidak tersedia. Ketik barcode secara manual.");return;}
      try{
        const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"},audio:false});
        if(!active){stream.getTracks().forEach(track=>track.stop());return;}
        streamRef.current=stream;
        if(!videoRef.current)return;
        videoRef.current.srcObject=stream;await videoRef.current.play();
        const detector=new Detector({formats:["ean_13","ean_8","code_128","upc_a","upc_e","qr_code"]});
        setMessage("Arahkan kamera ke barcode produk.");
        timer=window.setInterval(async()=>{
          const video=videoRef.current;if(!active||!video||video.readyState<HTMLMediaElement.HAVE_CURRENT_DATA)return;
          try{const found=await detector.detect(video);const value=found.find(item=>item.rawValue?.trim())?.rawValue?.trim();if(value&&active){active=false;if(timer!==undefined)window.clearInterval(timer);stopCamera();callbacksRef.current.onDetected(value);callbacksRef.current.onClose();}}
          catch{setMessage("Barcode belum terbaca. Atur pencahayaan dan posisikan barcode di tengah kamera.");}
        },350);
      }catch(error){const denied=error instanceof DOMException&&error.name==="NotAllowedError";setMessage(denied?"Izin kamera ditolak. Izinkan akses kamera di browser atau ketik barcode manual.":"Kamera tidak dapat dibuka. Pastikan perangkat memiliki kamera dan halaman menggunakan HTTPS.");}
    };
    void start();
    return()=>{active=false;if(timer!==undefined)window.clearInterval(timer);stopCamera();};
  },[open]);
  if(!open)return null;
  return typeof document === "undefined" ? null : createPortal(<div className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/70 p-3" role="dialog" aria-modal="true" aria-label="Pemindai barcode"><section className="w-full max-w-md space-y-3 rounded-2xl bg-white p-4 shadow-xl"><div className="flex items-center justify-between"><div className="flex items-center gap-2"><Camera className="text-[#0D9488]"/><h2 className="font-bold text-[#102b5c]">Pindai Barcode</h2></div><button type="button" onClick={onClose} aria-label="Tutup pemindai" className="grid min-h-11 min-w-11 place-items-center rounded-xl border"><X size={18}/></button></div><video ref={videoRef} playsInline muted className="aspect-[4/3] w-full rounded-xl bg-slate-950 object-cover"/><p role="status" aria-live="polite" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{message}</p><button type="button" onClick={onClose} className="min-h-11 w-full rounded-xl border border-slate-300 font-semibold text-slate-700">Tutup</button></section></div>, document.body);
}
