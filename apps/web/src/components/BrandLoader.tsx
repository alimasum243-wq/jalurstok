type BrandLoaderProps = { label?: string; size?: "sm" | "md" | "lg"; showTrack?: boolean; className?: string };

const sizes = {
  sm: "w-32",
  md: "w-44",
  lg: "w-56",
};

export default function BrandLoader({ label, size = "md", showTrack = true, className = "" }: BrandLoaderProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label ?? "Memuat JalurStok"}
      className={`flex flex-col items-center gap-3 ${className}`.trim()}
    >
      <img
        src="/logo/jalurstok-logo.svg"
        alt="JalurStok"
        className={`js-logo-breathe ${sizes[size]} h-auto motion-reduce:animate-none`}
      />
      {showTrack && (
        <span
          className="relative block h-[3px] w-28 overflow-hidden rounded-full bg-slate-200 sm:w-32"
          aria-hidden="true"
        >
          <span className="js-loader-runner absolute inset-y-0 left-0 w-1/2 rounded-full bg-gradient-to-r from-[#102B5C] via-[#0D9488] to-[#10B981] motion-reduce:animate-none" />
        </span>
      )}
      <span className="text-sm font-medium text-slate-600">{label ?? "Memuat JalurStok"}</span>
    </div>
  );
}
