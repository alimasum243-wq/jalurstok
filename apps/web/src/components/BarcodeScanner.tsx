import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { Modal } from "./ui";

type BarcodeResult = { rawValue: string };
type BarcodeDetectorLike = { detect: (source: HTMLVideoElement) => Promise<BarcodeResult[]> };
type BarcodeDetectorConstructor = (new (options?: { formats?: string[] }) => BarcodeDetectorLike) & { getSupportedFormats?: () => Promise<string[]> };

const EAN_L = ["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
const EAN_G = ["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"];
const EAN_R = ["1110010","1100110","1101100","1000010","1011100","1001110","1010000","1000100","1001000","1110100"];
const EAN_PARITY = ["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];

function decodeEanRow(image: ImageData): string | null {
  const { data, width, height } = image;
  const y = Math.floor(height / 2);
  const row: number[] = [];
  for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    row.push((data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 < 128 ? 1 : 0);
  }
  const runs: Array<{ color: number; length: number }> = [];
  for (const pixel of row) {
    const last = runs[runs.length - 1];
    if (last && last.color === pixel) last.length++;
    else runs.push({ color: pixel, length: 1 });
  }
  for (let start = 0; start + 59 < runs.length; start++) {
    if (runs[start].color !== 1 || runs[start + 1]?.color !== 0 || runs[start + 2]?.color !== 1) continue;
    const module = (runs[start].length + runs[start + 1].length + runs[start + 2].length) / 3;
    if (module < 1.2) continue;
    const bits: number[] = [];
    let cursor = start;
    for (let i = 0; i < 59; i++) {
      const run = runs[cursor];
      if (!run) break;
      const count = Math.max(1, Math.round(run.length / module));
      for (let n = 0; n < count; n++) bits.push(run.color);
      cursor++;
    }
    const bitString = bits.slice(0, 95).join("");
    if (bitString.length < 95 || bitString.slice(0, 3) !== "101" || bitString.slice(45, 50) !== "01010" || bitString.slice(92, 95) !== "101") continue;
    const left = bitString.slice(3, 45), right = bitString.slice(50, 92);
    let leftDigits = "", parity = "", rightDigits = "";
    for (let i = 0; i < 6; i++) {
      const chunk = left.slice(i * 7, i * 7 + 7);
      let digit = EAN_L.indexOf(chunk), mode = "L";
      if (digit < 0) { digit = EAN_G.indexOf(chunk); mode = "G"; }
      if (digit < 0) break;
      leftDigits += digit; parity += mode;
    }
    for (let i = 0; i < 6; i++) {
      const digit = EAN_R.indexOf(right.slice(i * 7, i * 7 + 7));
      if (digit < 0) break;
      rightDigits += digit;
    }
    if (leftDigits.length !== 6 || rightDigits.length !== 6) continue;
    const first = EAN_PARITY.indexOf(parity);
    if (first < 0) continue;
    const digits = String(first) + leftDigits + rightDigits;
    const values = digits.split("").map(Number);
    const checksum = values.slice(0, 12).reduce((sum, value, index) => sum + value * (index % 2 ? 3 : 1), 0);
    if ((10 - checksum % 10) % 10 === values[12]) return digits;
  }
  return null;
}

function decodeFallback(video: HTMLVideoElement, canvas: HTMLCanvasElement): string | null {
  const width = 960, height = 180;
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || video.videoWidth === 0) return null;
  context.drawImage(video, 0, Math.max(0, (video.videoHeight - video.videoHeight * 0.35) / 2), video.videoWidth, video.videoHeight * 0.35, 0, 0, width, height);
  const image = context.getImageData(0, 0, width, height);
  return decodeEanRow(image);
}

export default function BarcodeScanner({ open, onClose, onDetected, formats, title, hint }: { open:boolean; onClose:()=>void; onDetected:(value:string)=>void; formats?:string[]; title?:string; hint?:string }) {
  const videoRef=useRef<HTMLVideoElement>(null);
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const callbacksRef=useRef({onClose,onDetected}); callbacksRef.current={onClose,onDetected};
  const optionsRef=useRef({formats,title,hint}); optionsRef.current={formats,title,hint};
  const [message,setMessage]=useState("Menyiapkan kamera...");
  const [cameraState,setCameraState]=useState<"starting"|"ready"|"error">("starting");
  const stopCamera=()=>{streamRef.current?.getTracks().forEach(track=>track.stop());streamRef.current=null;if(videoRef.current)videoRef.current.srcObject=null;};
  useEffect(()=>{
    if(!open)return;
    let active=true, decoding=false;let timer:number|undefined;
    const Detector=(window as Window&{BarcodeDetector?:BarcodeDetectorConstructor}).BarcodeDetector;
    const currentOptions=optionsRef.current;
    const qrMode = Boolean(currentOptions.formats?.includes("qr_code"));
    const start=async()=>{
      if(qrMode&&!Detector){setCameraState("error");setMessage("Browser ini belum mendukung pemindaian QR otomatis. Gunakan unggah foto atau tempel teks QRIS secara manual.");return;}
      if(!navigator.mediaDevices?.getUserMedia){setCameraState("error");setMessage("Akses kamera tidak tersedia. Gunakan HTTPS atau masukkan barcode manual.");return;}
      try{
        const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}},audio:false});
        if(!active){stream.getTracks().forEach(track=>track.stop());return;}
        streamRef.current=stream;
        const video=videoRef.current;if(!video)throw new Error("Elemen kamera tidak tersedia.");
        video.srcObject=stream;await video.play();
        const detector=Detector?new Detector({formats:currentOptions.formats??["ean_13","ean_8","upc_a","upc_e","code_128","qr_code"]}):null;
        setCameraState("ready");
        setMessage(currentOptions.hint??(detector?(qrMode?"Kamera aktif. Arahkan QRIS ke dalam bingkai.":"Kamera aktif. Arahkan barcode ke tengah bingkai."):"Mode kompatibilitas aktif. Arahkan barcode EAN-13 ke tengah bingkai."));
        timer=window.setInterval(async()=>{
          if(!active||decoding||video.readyState<HTMLMediaElement.HAVE_CURRENT_DATA)return;
          decoding=true;
          try{
            let value:string|null=null;
            if(detector){const found=await detector.detect(video);value=found.find(item=>item.rawValue?.trim())?.rawValue?.trim()??null;}
            else if(!qrMode&&canvasRef.current)value=decodeFallback(video,canvasRef.current);
            if(value&&active){active=false;if(timer!==undefined)window.clearInterval(timer);stopCamera();try{navigator.vibrate?.(40);const AudioContextConstructor=window.AudioContext;const audio=AudioContextConstructor?new AudioContextConstructor():null;if(audio){const oscillator=audio.createOscillator();const gain=audio.createGain();oscillator.frequency.value=880;gain.gain.value=0.035;oscillator.connect(gain);gain.connect(audio.destination);oscillator.start();oscillator.stop(audio.currentTime+0.07);oscillator.onended=()=>void audio.close();}}catch{/* Haptic/audio feedback is optional. */}callbacksRef.current.onDetected(value);callbacksRef.current.onClose();}
          }catch{setMessage(qrMode?"QR belum terbaca. Atur cahaya dan pastikan seluruh QRIS terlihat.":"Barcode belum terbaca. Atur cahaya dan posisikan garis barcode mendatar.");}
          finally{decoding=false;}
        },300);
      }catch(error){const denied=error instanceof DOMException&&error.name==="NotAllowedError";setCameraState("error");setMessage(denied?"Izin kamera ditolak. Izinkan akses kamera di pengaturan browser.":"Kamera tidak dapat dibuka. Pastikan halaman menggunakan HTTPS dan kamera tidak dipakai aplikasi lain.");}
    };
    void start();
    return()=>{active=false;if(timer!==undefined)window.clearInterval(timer);stopCamera();};
  },[open]);
  return <Modal open={open} onClose={onClose} title={title??"Scan Kamera HP"} className="max-w-xl"><div className="space-y-3"><div className="relative overflow-hidden rounded-xl bg-slate-950"><video ref={videoRef} playsInline muted className="aspect-[4/3] w-full object-cover"/><div className="pointer-events-none absolute inset-x-6 top-1/2 border-t-2 border-emerald-400 shadow-[0_0_10px_rgba(52,211,153,.8)]"/><span className="absolute right-3 top-3 rounded-full bg-slate-950/75 px-3 py-1 text-xs font-semibold text-white">{cameraState==="ready"?"Kamera aktif":cameraState==="error"?"Kamera bermasalah":"Menghubungkan kamera"}</span></div><canvas ref={canvasRef} className="hidden"/><p role="status" aria-live="polite" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{message}</p><button type="button" onClick={onClose} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-base font-semibold text-slate-800"><X size={19}/> Tutup pemindai</button></div></Modal>;
}
