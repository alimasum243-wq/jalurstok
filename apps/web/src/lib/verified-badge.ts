const NAVY = "#102b5c";
const TEAL = "#0D9488";

export const VERIFIED_BADGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="104" viewBox="0 0 360 104" role="img" aria-label="Verified by JalurStok"><rect x="1" y="1" width="358" height="102" rx="12" fill="#fff" stroke="${NAVY}" stroke-width="2"/><path d="M49 17 78 27v22c0 20-12 31-29 39C32 80 20 69 20 49V27z" fill="${NAVY}"/><path d="m34 51 10 10 21-23" fill="none" stroke="${TEAL}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><text x="94" y="31" font-family="Arial,sans-serif" font-size="13" font-weight="700" letter-spacing="3" fill="${TEAL}">VERIFIED BY</text><text x="94" y="66" font-family="Arial,sans-serif" font-size="29" font-weight="700" fill="${NAVY}">JalurStok</text><text x="95" y="86" font-family="Arial,sans-serif" font-size="12" fill="#64748b">jalurstok.my.id</text></svg>`;

export async function createVerifiedBadgePng(scale = 2): Promise<string> {
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(VERIFIED_BADGE_SVG);
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Gagal merender lencana verifikasi."));
  });
  const canvas = document.createElement("canvas");
  canvas.width = 360 * scale;
  canvas.height = 104 * scale;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas tidak tersedia untuk lencana verifikasi.");
  context.scale(scale, scale);
  context.drawImage(image, 0, 0, 360, 104);
  return canvas.toDataURL("image/png");
}
