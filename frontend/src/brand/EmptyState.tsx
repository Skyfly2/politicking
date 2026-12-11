import type { ReactNode } from "react";

/**
 * Friendly empty / error illustration.
 * "notfound": a magnifier hovering over an empty ballot box.
 * "error": a speech bubble that has run out of polite words.
 */
export function EmptyArt({ kind }: { kind: "notfound" | "error" }) {
  return (
    <svg className={`ea ea-${kind}`} width="168" height="112" viewBox="0 0 168 112" aria-hidden>
      <ellipse cx="84" cy="104" rx="52" ry="4" className="ea-shadow" />
      {/* ballot box */}
      <path d="M44 60h80v38a4 4 0 0 1-4 4H48a4 4 0 0 1-4-4z" className="ea-box" />
      <path d="M40 56h88v8H40z" className="ea-lid" />
      <rect x="70" y="58" width="28" height="3" rx="1.5" className="ea-slot" />
      <rect x="60" y="76" width="48" height="5" rx="2.5" className="ea-line" />
      <rect x="66" y="86" width="36" height="5" rx="2.5" className="ea-line" />
      <g className="ea-float">
        {kind === "notfound" ? (
          <g transform="translate(96 26)">
            <circle r="15" className="ea-lens" />
            <path d="M11 11l9 9" className="ea-handle" />
            <text y="6" textAnchor="middle" className="ea-glyph">?</text>
          </g>
        ) : (
          <g transform="translate(60 6)">
            <path d="M8 0h40a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8H24l-9 8v-8H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8z" className="ea-bubble" />
            <text x="28" y="21" textAnchor="middle" className="ea-glyph sm">#@%!</text>
          </g>
        )}
      </g>
    </svg>
  );
}

export default function EmptyState({
  kind,
  title,
  children,
  compact,
}: {
  kind: "notfound" | "error";
  title: string;
  children?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty ${compact ? "compact" : ""}`}>
      <EmptyArt kind={kind} />
      <h2 className="empty-t">{title}</h2>
      {children}
    </div>
  );
}
