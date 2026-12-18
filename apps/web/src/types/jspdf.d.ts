declare module "jspdf" {
  export class jsPDF {
    constructor(options?: { orientation?: "portrait" | "landscape"; unit?: "mm"; format?: "a4" });
    internal: { pageSize: { getWidth(): number; getHeight(): number } };
    setFont(font: string, style?: string): this;
    setFontSize(size: number): this;
    setTextColor(color: string | number, green?: number, blue?: number): this;
    setFillColor(color: string | number, green?: number, blue?: number): this;
    setDrawColor(color: string | number, green?: number, blue?: number): this;
    text(text: string | string[], x: number, y: number, options?: { align?: "left" | "center" | "right"; maxWidth?: number }): this;
    splitTextToSize(text: string, width: number): string[];
    roundedRect(x: number, y: number, width: number, height: number, rx: number, ry: number, style?: "F" | "S" | "FD"): this;
    line(x1: number, y1: number, x2: number, y2: number): this;
    addImage(imageData: string, format: string, x: number, y: number, width: number, height: number): this;
    addPage(): this;
    output(type: "blob"): Blob;
  }
}
