export const VERIFIED_BADGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 120" width="360" height="120" role="img" aria-label="Verified by JalurStok">
  <defs>
    <linearGradient id="jsCubeTop" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0%" stop-color="#102b5c"/>
      <stop offset="58%" stop-color="#0D9488"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
    <linearGradient id="jsShield" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0%" stop-color="#0D9488"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="352" height="112" rx="18" fill="#FFFFFF" stroke="#102b5c" stroke-width="5"/>
  <rect x="12" y="12" width="336" height="96" rx="12" fill="none" stroke="#0D9488" stroke-width="2"/>
  <g transform="translate(22 20) scale(0.76)">
    <polygon points="50,8 88,30 50,52 12,30" fill="url(#jsCubeTop)"/>
    <polygon points="12,30 50,52 50,92 12,70" fill="#0D9488"/>
    <polygon points="50,52 88,30 88,70 50,92" fill="#102b5c"/>
    <path d="M12,30 L50,52 L88,30 M50,52 L50,92" fill="none" stroke="#FFFFFF" stroke-width="3.2" stroke-linejoin="round"/>
  </g>
  <g transform="translate(64 53)">
    <path d="M19,2 L34,8 V20 C34,30 27,36 19,40 C11,36 4,30 4,20 V8 Z" fill="url(#jsShield)" stroke="#FFFFFF" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M12,20 L17,25 L26,15" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <text x="122" y="43" fill="#0D9488" font-family="Arial,Helvetica,sans-serif" font-size="18" font-style="italic" font-weight="700">Verified by</text>
  <text x="121" y="79" fill="#102b5c" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="800" letter-spacing="-1.2">JalurStok</text>
  <line x1="122" y1="90" x2="222" y2="90" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="230" y="94" fill="#64748b" font-family="Arial,Helvetica,sans-serif" font-size="11.5" font-weight="600">jalurstok.my.id</text>
</svg>`;

export const VERIFIED_BADGE_THERMAL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 120" width="360" height="120" role="img" aria-label="Verified by JalurStok">
  <rect x="4" y="4" width="352" height="112" rx="16" fill="#FFFFFF" stroke="#000000" stroke-width="5"/>
  <path d="M20,4 H104 V116 H20 A16,16 0 0 1 4,100 V20 A16,16 0 0 1 20,4 Z" fill="#000000"/>
  <path d="M54,28 L80,39 V59 C80,76 68,88 54,94 C40,88 28,76 28,59 V39 Z" fill="#FFFFFF"/>
  <path d="M43,60 L51,68 L67,51" fill="none" stroke="#000000" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="228" y="38" text-anchor="middle" fill="#000000" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="2.2">VERIFIED BY</text>
  <text x="228" y="76" text-anchor="middle" fill="#000000" font-family="Arial,Helvetica,sans-serif" font-size="40" font-weight="800" letter-spacing="-1.2">JalurStok</text>
  <text x="228" y="98" text-anchor="middle" fill="#000000" font-family="Arial,Helvetica,sans-serif" font-size="12.5" font-weight="700">jalurstok.my.id</text>
</svg>`;

export async function createVerifiedBadgePng(svg = VERIFIED_BADGE_SVG, scale = 2): Promise<string> {
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Gagal merender lencana verifikasi."));
  });
  const canvas = document.createElement("canvas");
  canvas.width = 360 * scale;
  canvas.height = 120 * scale;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas tidak tersedia untuk lencana verifikasi.");
  context.scale(scale, scale);
  context.drawImage(image, 0, 0, 360, 120);
  return canvas.toDataURL("image/png");
}
