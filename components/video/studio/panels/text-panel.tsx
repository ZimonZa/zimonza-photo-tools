"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { Button, FieldGroup, Slider, Toggle } from "@/components/ui";
import { renderOverlayFrame } from "@/lib/video/overlay";
import { EDIT_LIMITS, type ImageOverlay, type OverlayAnchor, type OverlayPosition, type TextOverlay } from "@/lib/video/recipe";
import { cn } from "@/lib/utils";
import { useVideoStore } from "@/store/useVideoStore";

/** The 3×3 grid, row by row, with where each cell's dot sits. */
const ANCHORS: { anchor: OverlayAnchor; label: string; dot: string }[] = [
  { anchor: "top-left", label: "Top left", dot: "items-start justify-start" },
  { anchor: "top", label: "Top", dot: "items-start justify-center" },
  { anchor: "top-right", label: "Top right", dot: "items-start justify-end" },
  { anchor: "left", label: "Left", dot: "items-center justify-start" },
  { anchor: "center", label: "Centre", dot: "items-center justify-center" },
  { anchor: "right", label: "Right", dot: "items-center justify-end" },
  { anchor: "bottom-left", label: "Bottom left", dot: "items-end justify-start" },
  { anchor: "bottom", label: "Bottom", dot: "items-end justify-center" },
  { anchor: "bottom-right", label: "Bottom right", dot: "items-end justify-end" },
];

const SWATCHES = [
  { color: "#ffffff", label: "White" },
  { color: "#000000", label: "Black" },
  { color: "#facc15", label: "Yellow" },
  { color: "#ef4444", label: "Red" },
  { color: "#3b82f6", label: "Blue" },
  { color: "#22c55e", label: "Green" },
];

/** Font size as % of the frame's short side (the overlay shrinks text that is too wide to fit). */
const TEXT_SIZE = { min: 3, max: 20 };
/** Logo width as % of the frame width, and its opacity in %. */
const LOGO_WIDTH = { min: 5, max: 50 };
const LOGO_OPACITY = { min: 10, max: 100 };

type TextStyle = Omit<TextOverlay, "text">;
type LogoStyle = Omit<ImageOverlay, "image">;

const DEFAULT_TEXT: TextStyle = { sizePct: 8, color: "#ffffff", box: true, position: { anchor: "center" } };
const DEFAULT_LOGO: LogoStyle = { widthPct: 20, opacity: 0.8, position: { anchor: "bottom-right" } };

const textStyleOf = ({ text: _text, ...style }: TextOverlay): TextStyle => style;
const logoStyleOf = ({ image: _image, ...style }: ImageOverlay): LogoStyle => style;

/** Nine buttons, one per anchor, for `name` ("Text", "Logo"). */
function PositionGrid({ name, position, onChange }: { name: string; position: OverlayPosition; onChange(p: OverlayPosition): void }) {
  const current = "anchor" in position ? position.anchor : null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">Position</p>
      <div role="group" aria-label={`${name} position`} className="grid w-40 grid-cols-3 gap-1.5 lg:w-32">
        {ANCHORS.map((a) => (
          <button
            key={a.anchor}
            type="button"
            aria-label={a.label}
            aria-pressed={current === a.anchor}
            onClick={() => current !== a.anchor && onChange({ anchor: a.anchor })}
            className={cn(
              "flex h-11 rounded-lg border p-1.5 transition-colors lg:h-9",
              a.dot,
              current === a.anchor
                ? "border-accent/60 bg-accent/10 text-accent"
                : "border-border text-muted-foreground hover:bg-muted"
            )}
          >
            <span aria-hidden className="h-2 w-2 rounded-full bg-current" />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Text, size, colour, box and position. Empty text means no text in the recipe; the style is kept for the next. */
function TextSection() {
  const text = useVideoStore((s) => s.recipe.text);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const id = useId();
  const [draft, setDraft] = useState(text?.text ?? "");
  const [style, setStyle] = useState<TextStyle>(() => (text ? textStyleOf(text) : DEFAULT_TEXT));

  // Text cleared elsewhere (a new clip) clears the field; blank typing (spaces) stays as typed.
  useEffect(() => {
    if (text) setDraft(text.text);
    else setDraft((d) => (d.trim() ? "" : d));
  }, [text]);

  const write = (nextDraft: string) => {
    setDraft(nextDraft);
    if (nextDraft.trim()) updateRecipe({ text: { ...style, text: nextDraft } });
    else if (text) updateRecipe({ text: null });
  };
  const restyle = (patch: Partial<TextStyle>) => {
    setStyle((s) => ({ ...s, ...patch }));
    if (text) updateRecipe({ text: { ...text, ...patch } });
  };
  const custom = !SWATCHES.some((s) => s.color === style.color);

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-muted-foreground">
          Text
        </label>
        <textarea
          id={id}
          rows={2}
          maxLength={EDIT_LIMITS.maxTextLength}
          value={draft}
          onChange={(e) => write(e.target.value)}
          placeholder="Type text to show on the video"
          className="w-full resize-none rounded-xl border border-border bg-card/60 px-3 py-2 text-sm outline-none transition-all duration-200 focus:border-accent/60 focus:shadow-glow"
        />
      </div>
      <Slider
        label="Size"
        min={TEXT_SIZE.min}
        max={TEXT_SIZE.max}
        value={style.sizePct}
        display={`${style.sizePct}%`}
        onChange={(sizePct) => sizePct !== style.sizePct && restyle({ sizePct })}
      />
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Colour</p>
        <div className="flex flex-wrap items-center gap-2">
          {SWATCHES.map((s) => (
            <button
              key={s.color}
              type="button"
              aria-label={s.label}
              aria-pressed={style.color === s.color}
              onClick={() => style.color !== s.color && restyle({ color: s.color })}
              style={{ backgroundColor: s.color }}
              className={cn(
                "h-11 w-11 rounded-full border border-border-strong transition-shadow lg:h-8 lg:w-8",
                style.color === s.color && "ring-2 ring-accent ring-offset-2 ring-offset-background"
              )}
            />
          ))}
          <input
            type="color"
            aria-label="Custom colour"
            value={style.color}
            onChange={(e) => restyle({ color: e.target.value })}
            className={cn(
              "h-11 w-11 cursor-pointer rounded-full border border-border-strong bg-transparent p-0.5 lg:h-8 lg:w-8",
              custom && "ring-2 ring-accent ring-offset-2 ring-offset-background"
            )}
          />
        </div>
      </div>
      <Toggle label="Background box" checked={style.box} onChange={(box) => restyle({ box })} className="min-h-11 lg:min-h-0" />
      <PositionGrid name="Text" position={style.position} onChange={(position) => restyle({ position })} />
    </div>
  );
}

/** A URL for `blob` while it is shown, revoked when it changes or goes. */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

/**
 * A PNG or JPG logo with width, opacity and position. A file that can't be decoded never reaches
 * the recipe; the message is the overlay's own (the one an export would give).
 */
function WatermarkSection() {
  const watermark = useVideoStore((s) => s.recipe.watermark);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const [style, setStyle] = useState<LogoStyle>(() => (watermark ? logoStyleOf(watermark) : DEFAULT_LOGO));
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const thumb = useObjectUrl(watermark?.image ?? null);

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const image = e.target.files?.[0];
    e.target.value = ""; // the same file can be picked again
    if (!image) return;
    const next = { ...style, image };
    try {
      await renderOverlayFrame(null, next, { width: 16, height: 16 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "This image can't be used.");
      return;
    }
    setError(null);
    updateRecipe({ watermark: next });
  };
  const restyle = (patch: Partial<LogoStyle>) => {
    setStyle((s) => ({ ...s, ...patch }));
    if (watermark) updateRecipe({ watermark: { ...watermark, ...patch } });
  };
  const widthPct = Math.round(style.widthPct);
  const opacityPct = Math.round(style.opacity * 100);

  return (
    <FieldGroup title="Watermark">
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg"
        aria-label="Logo image"
        tabIndex={-1}
        onChange={(e) => void pick(e)}
        className="hidden"
      />
      <div className="flex items-center gap-3">
        {thumb && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt="Logo" className="h-12 w-12 shrink-0 rounded-lg border border-border bg-muted object-contain p-1" />
        )}
        <Button className="flex-1" onClick={() => input.current?.click()}>
          <ImagePlus className="h-4 w-4" />
          {watermark ? "Change logo" : "Add logo"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-500">
          {error}
        </p>
      )}
      {watermark && (
        <>
          <Slider
            label="Width"
            min={LOGO_WIDTH.min}
            max={LOGO_WIDTH.max}
            value={widthPct}
            display={`${widthPct}%`}
            onChange={(w) => w !== widthPct && restyle({ widthPct: w })}
          />
          <Slider
            label="Opacity"
            min={LOGO_OPACITY.min}
            max={LOGO_OPACITY.max}
            value={opacityPct}
            display={`${opacityPct}%`}
            onChange={(o) => o !== opacityPct && restyle({ opacity: o / 100 })}
          />
          <PositionGrid name="Logo" position={style.position} onChange={(position) => restyle({ position })} />
          <Button variant="ghost" className="w-full" onClick={() => updateRecipe({ watermark: null })}>
            <Trash2 className="h-4 w-4" />
            Remove logo
          </Button>
        </>
      )}
    </FieldGroup>
  );
}

/** Text over the whole video, and an image watermark; the preview draws both as the export will. */
export function TextPanel() {
  return (
    <div className="space-y-6">
      <TextSection />
      <WatermarkSection />
    </div>
  );
}
