import { clsx, type ClassValue as ClsxClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export type ClassValue = ClsxClassValue;

export function cn(...values: ClassValue[]): string {
  return twMerge(clsx(values));
}
