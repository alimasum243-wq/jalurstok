import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

export const fieldClass = "w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base sm:text-sm text-slate-900 transition-colors duration-150 hover:border-slate-400 focus:border-js-navy focus:outline-none focus:ring-2 focus:ring-js-navy/20 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors duration-150 active:scale-[0.985] motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-js-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-js-navy text-white shadow-sm shadow-js-navy/15 hover:bg-[#183c78]",
        primary: "bg-js-navy text-white shadow-sm shadow-js-navy/15 hover:bg-[#183c78]",
        accent: "bg-js-teal-ink text-white shadow-sm shadow-js-teal-ink/15 hover:bg-[#115E59]",
        secondary: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
        danger: "bg-rose-600 text-white shadow-sm shadow-rose-900/10 hover:bg-rose-700",
        ghost: "bg-transparent text-slate-700 hover:bg-slate-100",
      },
      size: {
        default: "min-h-11 px-4 py-2.5 text-base sm:text-sm",
        sm: "min-h-11 px-3 py-2 text-sm",
        lg: "min-h-12 px-5 py-3 text-base",
        icon: "min-h-11 min-w-11 p-2",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export function Button({
  variant = "primary",
  size = "default",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return <button {...props} className={cn(buttonVariants({ variant, size }), className)} />;
}

export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block min-w-0 space-y-1.5", className)}>
      {label && <span className="block text-sm font-semibold text-slate-700">{label}</span>}
      {children}
      {hint && <span className="block text-xs leading-5 text-slate-500">{hint}</span>}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(fieldClass, props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(fieldClass, props.className)} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(fieldClass, "min-h-24", props.className)} />;
}
