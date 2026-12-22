export type DeviceType = "HP" | "TABLET" | "PC";

export function detectDeviceType(userAgent = "", secChUaMobile?: string): DeviceType {
  const ua = userAgent.toLowerCase();
  if (/ipad|tablet|kindle|silk|playbook|sm-t\d|tab\b/.test(ua)) return "TABLET";
  if (secChUaMobile?.trim() === "?1") return "HP";
  if (/iphone|ipod|android.*mobile|windows phone|mobile|blackberry|opera mini/.test(ua)) return "HP";
  return "PC";
}
