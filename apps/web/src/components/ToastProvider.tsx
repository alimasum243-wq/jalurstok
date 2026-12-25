import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

type ToastVariant = "success" | "error";
type ToastInput = { title: string; description?: string; variant?: ToastVariant };
type ToastMessage = ToastInput & { id: string };
type ToastContextValue = { toast: (message: ToastInput) => void };

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<ToastMessage[]>([]);
  const toast = useCallback((message: ToastInput) => {
    setMessages(current => [...current.slice(-2), { ...message, id: crypto.randomUUID() }]);
  }, []);

  useEffect(() => {
    if (!messages.length) return;
    const timer = window.setTimeout(() => setMessages(current => current.slice(1)), 4500);
    return () => window.clearTimeout(timer);
  }, [messages]);

  const value = { toast };
  return <ToastContext.Provider value={value}>
    {children}
    <div className="pointer-events-none fixed inset-x-3 top-3 z-[120] mx-auto flex max-w-md flex-col gap-2" aria-live="polite">
      {messages.map(message => <section
        key={message.id}
        role={message.variant === "error" ? "alert" : "status"}
        className={"pointer-events-auto rounded-xl border p-3 shadow-lg " + (message.variant === "error" ? "border-rose-200 bg-white text-rose-900" : "border-emerald-200 bg-white text-emerald-950")}
      >
        <p className="text-sm font-bold">{message.title}</p>
        {message.description && <p className="mt-1 text-xs leading-5">{message.description}</p>}
        <button type="button" onClick={() => setMessages(current => current.filter(item => item.id !== message.id))} className="mt-2 min-h-8 text-xs font-semibold underline underline-offset-2">Tutup</button>
      </section>)}
    </div>
  </ToastContext.Provider>;
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast harus digunakan di dalam ToastProvider.");
  return context;
}
