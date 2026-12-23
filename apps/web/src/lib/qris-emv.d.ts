export interface QrisMetadata { merchantName: string | null; merchantCity: string | null; }
export interface QrisValidation extends QrisMetadata { valid: boolean; error: string | null; tags: Array<{ id: string; value: string }>; }
export function parseQris(payload: string): QrisValidation;
export function buildDynamicQris(staticPayload: string, amountIdr: number): string;
