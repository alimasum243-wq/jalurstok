export function parseLocalizedNumber(input) {
  if (input === null || input === undefined || String(input).trim() === "") return null;
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  let value = String(input).trim().replace(/\\s/g, "").replace(/^(rp|idr)/i, "").replace(/rp/ig, "").replace(/idr/ig, "");
  value = value.replace(/[^0-9,.-]/g, "");
  if (!value || value === "-" || value === ".") return null;
  const comma = value.lastIndexOf(","), dot = value.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? "," : ".";
    const thousands = decimal === "," ? /\\./g : /,/g;
    value = value.replace(thousands, "").replace(decimal, ".");
  } else if (comma >= 0) {
    const decimals = value.length - comma - 1;
    value = decimals === 1 || decimals === 2 ? value.replace(",", ".") : value.replace(/,/g, "");
  } else if (dot >= 0) {
    const decimals = value.length - dot - 1;
    if (decimals === 3 && /^-?\\d{1,3}(?:\\.\\d{3})+$/.test(value)) value = value.replace(/\\./g, "");
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
