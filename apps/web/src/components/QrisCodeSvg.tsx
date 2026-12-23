
import { encodeQrCode } from "../lib/qr-encode";

export default function QrisCodeSvg({ payload, label, className }: { payload: string; label?: string; className?: string }) {
  const qr = encodeQrCode(payload);
  const quiet = 4;
  const size = qr.size + quiet * 2;
  const path: string[] = [];
  for (let y = 0; y < qr.size; y++) {
    let runStart = -1;
    for (let x = 0; x <= qr.size; x++) {
      const dark = x < qr.size && qr.modules[y][x];
      if (dark && runStart < 0) runStart = x;
      if (!dark && runStart >= 0) {
        path.push(`M${runStart + quiet} ${y + quiet}h${x - runStart}v1H${runStart + quiet}z`);
        runStart = -1;
      }
    }
  }
  return <svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label={label || "Kode QRIS"} viewBox={`0 0 ${size} ${size}`} width="256" height="256" className={className} shapeRendering="crispEdges">
    <rect width={size} height={size} fill="#ffffff" />
    <path d={path.join("")} fill="#000000" shapeRendering="crispEdges" />
  </svg>;
}
