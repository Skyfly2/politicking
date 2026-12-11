import { useEffect, useMemo, useRef, useState } from "react";
import type { Analysis, Finance, Member } from "../types";
import { photoFailed } from "../brand/Portrait";
import { FORMATS, VARIANTS, canvasToBlob, cardFilename, drawCard, loadAssets, type CardData, type Format, type Variant } from "./renderCard";
import "./share.css";

type Props = {
  member: Member;
  analysis: Analysis | null;
  finance: Finance | null;
  partyAlignment: number | null;
  onClose: () => void;
};

function canShareFiles(): boolean {
  try {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      typeof navigator.canShare === "function" &&
      navigator.canShare({ files: [new File([""], "card.png", { type: "image/png" })] })
    );
  } catch {
    return false;
  }
}

/** Lightweight, non-modal share panel: live preview, variant + format pickers, download / copy / share. */
export default function SharePanel({ member, analysis, finance, partyAlignment, onClose }: Props) {
  const [variant, setVariant] = useState<Variant>("scorecard");
  const [format, setFormat] = useState<Format>("square");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const shareFiles = useMemo(canShareFiles, []);
  const data: CardData = useMemo(() => ({ member, analysis, finance, partyAlignment }), [member, analysis, finance, partyAlignment]);
  const available = (v: Variant) => !VARIANTS.find((x) => x.id === v)?.needsAnalysis || !!analysis;
  const active: Variant = available(variant) ? variant : "scorecard";
  const filename = cardFilename(member, active, format);
  const fmt = FORMATS.find((f) => f.id === format)!;
  const noPhoto = photoFailed(member.photo || `https://unitedstates.github.io/images/congress/225x275/${member.id}.jpg`);

  // Focus the panel on open; Esc closes (focus returns to the Share button via the parent).
  useEffect(() => {
    panelRef.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Debounced preview render. Asset loading is async + cached; the draw itself is synchronous,
  // so a stale request can never paint over a newer one.
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    const t = window.setTimeout(() => {
      loadAssets(member, noPhoto).then((assets) => {
        if (my !== seq.current || !canvasRef.current) return;
        drawCard(canvasRef.current, data, assets, active, format);
        setReady(true);
      });
    }, 90);
    return () => window.clearTimeout(t);
  }, [data, active, format, member, noPhoto]);

  async function renderBlob(): Promise<Blob> {
    const assets = await loadAssets(member, noPhoto);
    const c = document.createElement("canvas");
    drawCard(c, data, assets, active, format);
    return canvasToBlob(c);
  }

  async function download() {
    setBusy(true);
    setStatus("");
    try {
      const blob = await renderBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      setStatus(`Saved ${filename}`);
    } catch (e) {
      setStatus((e as Error).message || "Couldn't create the image.");
    } finally {
      setBusy(false);
    }
  }

  const profileUrl = `${window.location.origin}/member/${member.id}`;
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(profileUrl);
      setStatus("Link copied");
    } catch {
      setStatus(`Copy this link: ${profileUrl}`);
    }
  }

  async function shareFile() {
    setBusy(true);
    setStatus("");
    try {
      const blob = await renderBlob();
      const file = new File([blob], filename, { type: "image/png" });
      await navigator.share({ files: [file], title: `${member.name} on Politicking`, text: profileUrl });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setStatus("Sharing isn't available here. Download the PNG instead.");
    } finally {
      setBusy(false);
    }
  }

  const variantLabel = VARIANTS.find((v) => v.id === active)!.label;
  return (
    <div className="share-panel" role="dialog" aria-modal="false" aria-labelledby="share-title" ref={panelRef}>
      <div className="share-head">
        <h2 id="share-title">Share card</h2>
        <button type="button" className="share-x" onClick={onClose} aria-label="Close share panel">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <path d="M3 3l12 12M15 3L3 15" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className={`share-preview fmt-${format}`}>
        <canvas
          ref={canvasRef}
          width={fmt.w}
          height={fmt.h}
          role="img"
          aria-label={`Preview: ${variantLabel} card for ${member.name}, ${fmt.label.toLowerCase()} format`}
          className={ready ? "on" : ""}
        />
      </div>

      <fieldset className="share-opts">
        <legend>Card</legend>
        <div className="seg">
          {VARIANTS.map((v) => (
            <label key={v.id} className={!available(v.id) ? "off" : ""} title={!available(v.id) ? "Needs the full analysis" : undefined}>
              <input
                type="radio"
                name="share-variant"
                value={v.id}
                checked={active === v.id}
                disabled={!available(v.id)}
                onChange={() => setVariant(v.id)}
              />
              <span>{v.label}</span>
            </label>
          ))}
        </div>
        {!analysis && <p className="share-note">The Good and The Bad need the full analysis.</p>}
      </fieldset>

      <fieldset className="share-opts">
        <legend>Format</legend>
        <div className="seg">
          {FORMATS.map((f) => (
            <label key={f.id}>
              <input type="radio" name="share-format" value={f.id} checked={format === f.id} onChange={() => setFormat(f.id)} />
              <span>
                {f.label}
                <small>{f.hint}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="share-actions">
        <button type="button" className="btn primary" onClick={download} disabled={busy} aria-label={`Download PNG: ${filename}`}>
          Download PNG
        </button>
        <button type="button" className="btn" onClick={copyLink}>
          Copy link
        </button>
        {shareFiles && (
          <button type="button" className="btn" onClick={shareFile} disabled={busy}>
            Share…
          </button>
        )}
      </div>
      <div className="share-status" role="status" aria-live="polite">
        {status}
      </div>
    </div>
  );
}
