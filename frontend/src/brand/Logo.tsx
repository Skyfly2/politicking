import { useId } from "react";

/**
 * The Politicking mark: a speech bubble split down the middle.
 * Left half = what they SAY (ink), right half = what they DO (civic gold).
 * One tick runs across both halves: the claim, checked against the record.
 */
export function Mark({ size = 26, title }: { size?: number; title?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 32 32" role={title ? "img" : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <defs>
        <clipPath id={`${id}l`}>
          <rect width="16" height="32" />
        </clipPath>
        <clipPath id={`${id}r`}>
          <rect x="16" width="16" height="32" />
        </clipPath>
      </defs>
      <rect x="3" y="4" width="26" height="20" rx="6" fill="var(--gold)" />
      <path d="M16 4H9a6 6 0 0 0-6 6v8a6 6 0 0 0 6 6h7zM8.5 22 7 29.5l8-6.5z" fill="var(--ink)" />
      <path className="mark-tick" d="M9.5 14.2l4 4L22.8 9" fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" stroke="var(--bg)" clipPath={`url(#${id}l)`} />
      <path className="mark-tick" d="M9.5 14.2l4 4L22.8 9" fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" stroke="var(--brand-ink)" clipPath={`url(#${id}r)`} />
    </svg>
  );
}

/** Wordmark: lowercase serif with the three i-dots set as gold ballot squares. */
export function Wordmark() {
  const i = <span className="wm-i">ı</span>;
  return (
    <span className="wordmark" aria-label="politicking">
      <span aria-hidden>
        pol{i}t{i}ck{i}ng
      </span>
    </span>
  );
}

export default function Logo({ tag = true }: { tag?: boolean }) {
  return (
    <>
      <Mark />
      <Wordmark />
      {tag && <span className="brand-tag">say · do · pay</span>}
    </>
  );
}
