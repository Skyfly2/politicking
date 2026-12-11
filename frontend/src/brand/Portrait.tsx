import { useState } from "react";

/** Photo URLs that already 404'd this session: never retried, rendered as the default portrait at once. */
const failed = new Set<string>();
export function markPhotoFailed(src: string) {
  failed.add(src);
}
export function photoFailed(src: string) {
  return failed.has(src);
}

const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
function initials(name: string, first?: string, last?: string): string {
  if (first && last) return (first[0] + last[0]).toUpperCase();
  const parts = name.replace(/[,.]/g, " ").split(/\s+/).filter((p) => p && !SUFFIX.test(p));
  if (!parts.length) return "?";
  return ((parts[0][0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

type PortraitMember = { id?: string; name: string; first?: string; last?: string; photo?: string | null };

/**
 * A member's photo, or (when it's missing or 404s) a neutral silhouette with
 * their initials. Same box either way, so nothing shifts.
 */
export default function Portrait({
  member,
  width,
  height,
  className = "",
  alt,
}: {
  member: PortraitMember;
  width: number;
  height: number;
  className?: string;
  alt?: string;
}) {
  const src = member.photo || (member.id ? `https://unitedstates.github.io/images/congress/225x275/${member.id}.jpg` : "");
  // Track the failed URL (not a boolean) so a reused instance (map tooltip) recovers when the member changes.
  const [bad, setBad] = useState<string | null>(null);
  const broken = !src || bad === src || failed.has(src);
  const label = alt ?? member.name;
  if (!broken)
    return (
      <img
        className={className}
        src={src}
        alt={label}
        width={width}
        height={height}
        decoding="async"
        onError={() => {
          failed.add(src);
          setBad(src);
        }}
      />
    );
  return <DefaultPortrait className={className} width={width} height={height} label={label} text={initials(member.name, member.first, member.last)} />;
}

function DefaultPortrait({ className, width, height, label, text }: { className: string; width: number; height: number; label: string; text: string }) {
  return (
    <svg
      className={`portrait-default ${className}`}
      width={width}
      height={height}
      viewBox="0 0 225 275"
      preserveAspectRatio="xMidYMid slice"
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    >
      <rect width="225" height="275" className="pd-bg" />
      <ellipse cx="112.5" cy="104" rx="43" ry="52" className="pd-fig" />
      <path d="M18 275c6-58 40-92 94.5-92S201 217 207 275z" className="pd-fig" />
      <rect x="0" y="222" width="225" height="53" className="pd-band" />
      <text x="112.5" y="262" textAnchor="middle" className="pd-ini">
        {text}
      </text>
    </svg>
  );
}
