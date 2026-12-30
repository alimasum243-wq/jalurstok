import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

type SheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  side?: "left" | "right" | "bottom";
  children: ReactNode;
  className?: string;
};

const sideClasses: Record<NonNullable<SheetProps["side"]>, string> = {
  left: "inset-y-0 left-0 max-h-[100dvh] w-[min(22rem,88vw)] rounded-r-2xl",
  right: "inset-y-0 right-0 max-h-[100dvh] w-[min(22rem,88vw)] rounded-l-2xl",
  bottom: "inset-x-0 bottom-0 max-h-[88dvh] w-full rounded-t-2xl",
};

export function Sheet({
  open,
  onOpenChange,
  title,
  side = "right",
  children,
  className = "",
}: SheetProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[85] bg-[#0B1F44]/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          data-side={side}
          className={cn(
            "fixed z-[86] flex flex-col overflow-y-auto bg-white p-4 shadow-2xl focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out motion-reduce:animate-none",
            sideClasses[side],
            side === "left" && "data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left",
            side === "right" && "data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right",
            side === "bottom" && "data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom",
            className,
          )}
        >
          {side === "bottom" && (
            <div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-slate-200" />
          )}
          <header className="mb-4 flex min-h-11 items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <DialogPrimitive.Title className="text-lg font-bold text-slate-950">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                aria-label="Tutup"
                className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-js-navy/30"
              >
                <X size={18} />
              </button>
            </DialogPrimitive.Close>
          </header>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
