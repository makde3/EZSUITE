const LABELS = {
  suite: "E-Z Suite",
  people: "E-Z People",
  perf: "E-Z Perf",
  forecast: "E-Z Forecast",
} as const;

export function EzLogo({
  app = "suite",
  tone = "navy",
}: {
  app?: keyof typeof LABELS;
  tone?: "navy" | "inverse";
}) {
  const text = tone === "inverse" ? "text-white" : "text-[#0F2D46]";

  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 100 100" fill="none" className="h-9 w-9 shrink-0" aria-hidden>
        <rect x="4" y="4" width="92" height="92" rx="22" fill="#16273B" />
        <path d="M18 24 H42 V34 H28 V45 H38 V55 H28 V66 H42 V76 H18 Z" fill="#FFFFFF" />
        <path d="M47 24 H81 V34 L59.5 66 H81 V76 H47 V66 L68.5 34 H47 Z" fill="#FFFFFF" />
        <line x1="22" y1="74" x2="43" y2="50" stroke="#F59E0B" strokeWidth="3.2" strokeDasharray="5.2 3.7" strokeLinecap="butt" />
        <line x1="43" y1="50" x2="53" y2="60" stroke="#F59E0B" strokeWidth="3.2" strokeDasharray="0 3.87 6.4 3.87" strokeLinecap="butt" />
        <line x1="53" y1="60" x2="74" y2="36" stroke="#F59E0B" strokeWidth="3.2" strokeDasharray="5.2 3.7" strokeLinecap="butt" />
        <polygon points="81.4,27.6 77.9,39.8 69.7,32.6" fill="#F59E0B" />
      </svg>
      <span className={`font-[family-name:var(--font-montserrat)] text-base font-bold ${text}`}>
        {LABELS[app]}
      </span>
    </div>
  );
}