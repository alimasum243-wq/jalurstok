export function redactSensitiveText(value, maxLength = 500) {
  return String(value ?? "")
    .replace(/Bearer\\s+[^\\s]+/gi, "[redacted]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/gi, "[email]")
    .replace(/(?:\\+?62|0)\\d{8,13}\\b/g, "[nomor]")
    .slice(0, maxLength);
}

export function redactErrorPath(value, maxLength = 500) {
  const pathWithoutQuery = String(value ?? "").split("?", 1)[0];
  return redactSensitiveText(pathWithoutQuery, maxLength);
}
