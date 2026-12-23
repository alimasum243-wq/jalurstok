export interface QrisMetadata { merchantName: string | null; merchantCity: string | null; }
export interface QrisValidation extends QrisMetadata { valid: boolean; error: string | null; tags: Array<{ id: string; value: string }>; }
function crc16(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
export function parseQris(payload: string): QrisValidation {
  const fail = (error: string): QrisValidation => ({ valid: false, error, merchantName: null, merchantCity: null, tags: [] });
  if (typeof payload !== "string" || !payload.startsWith("000201")) return fail("Payload QRIS harus diawali 000201.");
  if (payload.length > 1000) return fail("Payload QRIS maksimal 1000 karakter.");
  if (/[\u0000-\u001f\u007f]/.test(payload)) return fail("Payload QRIS mengandung karakter kontrol.");
  const tags: Array<{ id: string; value: string }> = [];
  let cursor = 0;
  while (cursor < payload.length) {
    if (cursor + 4 > payload.length) return fail("Header TLV QRIS tidak lengkap.");
    const id = payload.slice(cursor, cursor + 2);
    const rawLength = payload.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(rawLength)) return fail("Format ID atau panjang TLV tidak valid.");
    const end = cursor + 4 + Number(rawLength);
    if (end > payload.length) return fail("Panjang nilai TLV melebihi payload.");
    tags.push({ id, value: payload.slice(cursor + 4, end) });
    cursor = end;
  }
  const crcTag = tags[tags.length - 1];
  if (tags.slice(0, -1).some(tag => tag.id === "63") || !crcTag || crcTag.id !== "63" || crcTag.value.length !== 4 || !/^[0-9A-F]{4}$/.test(crcTag.value)) return fail("Tag CRC 63 harus berada di akhir dan berisi 4 digit hex uppercase.");
  if (payload.slice(-8, -4) !== "6304" || crc16(payload.slice(0, -4)) !== crcTag.value) return fail("CRC-16/CCITT-FALSE QRIS tidak cocok.");
  return { valid: true, error: null, tags, merchantName: tags.find(tag => tag.id === "59")?.value ?? null, merchantCity: tags.find(tag => tag.id === "60")?.value ?? null };
}
export function buildDynamicQris(staticPayload: string, amountIdr: number): string {
  if (!Number.isSafeInteger(amountIdr) || !Number.isFinite(amountIdr) || amountIdr <= 0) throw new Error("Nominal harus berupa bilangan Rupiah bulat positif yang aman.");
  const parsed = parseQris(staticPayload);
  if (!parsed.valid) throw new Error(parsed.error ?? "Payload QRIS tidak valid.");
  const tags = parsed.tags.filter(tag => tag.id !== "63").map(tag => ({ ...tag }));
  const point = tags.find(tag => tag.id === "01");
  if (point?.value === "11") point.value = "12";
  const amount = String(Math.round(amountIdr));
  const amountIndexes = tags.map((tag, index) => tag.id === "54" ? index : -1).filter(index => index >= 0);
  if (amountIndexes.length) {
    tags[amountIndexes[0]].value = amount;
    for (const index of amountIndexes.slice(1).reverse()) tags.splice(index, 1);
  } else {
    const insertAt = tags.findIndex(tag => tag.id > "54");
    tags.splice(insertAt < 0 ? tags.length : insertAt, 0, { id: "54", value: amount });
  }
  const body = tags.map(tag => tag.id + String(tag.value.length).padStart(2, "0") + tag.value).join("") + "6304";
  const result = body + crc16(body);
  if (result.length > 1000) throw new Error("Payload QRIS hasil dinamis melebihi 1000 karakter.");
  return result;
}
