/**
 * Politicking mark: a small crown (politic-KING). Three points topped with
 * gold ballot squares, a tick on the crown's face: the record, checked.
 */
export function Crown({ size = 22, className = "", title }: { size?: number; className?: string; title?: string }) {
  return (
    <svg
      className={`crown ${className}`}
      width={size}
      height={(size * 18) / 28}
      viewBox="0 0 28 18"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      <path d="M3.2 15 2.5 6l6 4.6L14 4l5.5 6.6 6-4.6-.7 9z" className="crown-body" />
      <rect x="3" y="13.2" width="22" height="3.6" rx="1.2" className="crown-band" />
      <rect x="1" y="2.6" width="3" height="3" rx=".6" className="crown-gem" />
      <rect x="12.5" y=".4" width="3" height="3" rx=".6" className="crown-gem" />
      <rect x="24" y="2.6" width="3" height="3" rx=".6" className="crown-gem" />
      <path d="M11.1 9.9l2 2 3.9-4.1" className="crown-tick" />
    </svg>
  );
}

/** Wordmark: lowercase serif "politic" + emphasised "king", crowned. */
export function Wordmark() {
  return (
    <span className="wordmark" aria-label="politicking">
      <span aria-hidden>
        politic
        <span className="wm-king">
          <Crown className="wm-crown" />
          king
        </span>
      </span>
    </span>
  );
}

export default function Logo({ tag = false }: { tag?: boolean }) {
  return (
    <>
      <Wordmark />
      {tag && <span className="brand-tag">say · do · pay</span>}
    </>
  );
}
