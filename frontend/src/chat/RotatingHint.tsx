import { useEffect, useRef, useState } from "react";

/** Cycles through prompt ideas in the empty chat bar (pure CSS transitions on transform/opacity). */
export default function RotatingHint({ hints, onChange, every = 3200 }: { hints: string[]; onChange?: (h: string) => void; every?: number }) {
  const [i, setI] = useState(0);
  const key = hints.join("|");
  useEffect(() => setI(0), [key]);
  useEffect(() => {
    if (hints.length < 2) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t = setInterval(() => setI((n) => (n + 1) % hints.length), reduce ? every * 2 : every);
    return () => clearInterval(t);
  }, [key, every, hints.length]);
  const hint = hints[i % Math.max(1, hints.length)] ?? "";
  // Keep the latest callback in a ref so the effect only runs when the hint changes,
  // and never return its result (React would treat a return value as cleanup).
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    cb.current?.(hint);
  }, [hint]);
  return (
    <span className="cd-hint" id="cd-hint" aria-live="off">
      <span key={hint} className="cd-hint-t">
        {hint}
      </span>
    </span>
  );
}
