import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  SlidersHorizontal,
  RotateCw,
  FlipHorizontal,
  Copy,
  Check,
  Code2,
  Eye,
  RotateCcw,
  RefreshCw,
  Sparkles,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { CopyCodeButton } from './MarkdownRenderer';
import {
  DEFAULT_IMAGE_EDITS,
  IMAGE_ASPECT_RATIOS,
  IMAGE_STYLE_PRESETS,
  buildCssFilterString,
  parseSvgDimensions,
  sanitizeSvg,
  svgToDataUrl,
  type ImageAspectRatioId,
  type ImageDesignPayload,
  type ImageEditRecipe,
  type ImageStylePresetId,
} from '../utils/imageEditor';

interface ImageDesignCardProps {
  design: ImageDesignPayload;
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
  onRegenerate?: (opts: {
    prompt: string;
    style: ImageStylePresetId;
    aspectRatio: ImageAspectRatioId;
    seed: number;
  }) => Promise<void> | void;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export const ImageDesignCard: React.FC<ImageDesignCardProps> = ({
  design,
  onNotify,
  onRegenerate,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const initialEdits: ImageEditRecipe = design.edits
    ? { ...DEFAULT_IMAGE_EDITS, ...design.edits }
    : DEFAULT_IMAGE_EDITS;

  const [edits, setEdits] = useState<ImageEditRecipe>(initialEdits);
  const [showOriginal, setShowOriginal] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [copiedImg, setCopiedImg] = useState(false);
  const [imgReady, setImgReady] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState<ImageStylePresetId>(
    design.style || (design.action === 'vector_design' ? 'vector-svg' : 'photorealistic'),
  );
  const [selectedRatio, setSelectedRatio] = useState<ImageAspectRatioId>(
    design.aspectRatio || '1:1',
  );

  const rasterSourceUrl =
    design.action === 'generate_ai'
      ? design.imageDataUrl || ''
      : design.action === 'edit_photo'
      ? design.sourceImageDataUrl || ''
      : '';
  const isRaster = Boolean(rasterSourceUrl);
  const isPhotoEdit = design.action === 'edit_photo' && Boolean(design.sourceImageDataUrl);
  const isGeneratedAi = design.action === 'generate_ai' && Boolean(design.imageDataUrl);
  const cleanSvg = design.svg ? sanitizeSvg(design.svg) : '';
  const svgDataUrl = cleanSvg ? svgToDataUrl(cleanSvg) : '';

  useEffect(() => {
    setEdits(design.edits ? { ...DEFAULT_IMAGE_EDITS, ...design.edits } : DEFAULT_IMAGE_EDITS);
    if (design.style) setSelectedStyle(design.style);
    if (design.aspectRatio) setSelectedRatio(design.aspectRatio);
  }, [design]);

  // Load raster image (uploaded photo OR keyless AI-generated image) onto canvas
  useEffect(() => {
    if (!isRaster || !rasterSourceUrl) return;
    setImgReady(false);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imgRef.current = img;
      setImgReady(true);
    };
    img.src = rasterSourceUrl;
  }, [isRaster, rasterSourceUrl]);

  // Render raster artwork onto HTML5 canvas whenever edits change
  useEffect(() => {
    if (!isRaster || !imgReady || !imgRef.current || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = imgRef.current;
    const activeEdits = showOriginal ? DEFAULT_IMAGE_EDITS : edits;
    const rotated = activeEdits.rotation === 90 || activeEdits.rotation === 270;
    const maxDim = 1400;
    const rawW = rotated ? img.naturalHeight : img.naturalWidth;
    const rawH = rotated ? img.naturalWidth : img.naturalHeight;
    const scale = Math.min(1, maxDim / Math.max(rawW, rawH, 1));
    const drawW = Math.max(1, Math.round(rawW * scale));
    const drawH = Math.max(1, Math.round(rawH * scale));
    const pad = Math.round(activeEdits.framePadding * (Math.min(drawW, drawH) / 720));

    canvas.width = drawW + pad * 2;
    canvas.height = drawH + pad * 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (pad > 0) {
      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, activeEdits.gradientFrom || activeEdits.backgroundColor);
      grad.addColorStop(1, activeEdits.gradientTo || activeEdits.backgroundColor);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    ctx.save();
    drawRoundedRect(ctx, pad, pad, drawW, drawH, activeEdits.borderRadius);
    ctx.clip();

    ctx.save();
    ctx.filter = buildCssFilterString(activeEdits);
    ctx.translate(pad + drawW / 2, pad + drawH / 2);
    if (activeEdits.rotation) ctx.rotate((activeEdits.rotation * Math.PI) / 180);
    if (activeEdits.flipHorizontal) ctx.scale(-1, 1);

    const innerW = rotated ? drawH : drawW;
    const innerH = rotated ? drawW : drawH;
    ctx.drawImage(img, -innerW / 2, -innerH / 2, innerW, innerH);
    ctx.restore();

    if (activeEdits.tintOpacity > 0) {
      ctx.save();
      ctx.globalAlpha = activeEdits.tintOpacity;
      ctx.fillStyle = activeEdits.tintColor;
      ctx.fillRect(pad, pad, drawW, drawH);
      ctx.restore();
    }

    if (activeEdits.vignette > 0) {
      const cx = pad + drawW / 2;
      const cy = pad + drawH / 2;
      const rOuter = Math.hypot(drawW, drawH) * 0.56;
      const vGrad = ctx.createRadialGradient(cx, cy, rOuter * 0.35, cx, cy, rOuter);
      vGrad.addColorStop(0, 'rgba(0,0,0,0)');
      vGrad.addColorStop(1, `rgba(7,14,28,${activeEdits.vignette})`);
      ctx.fillStyle = vGrad;
      ctx.fillRect(pad, pad, drawW, drawH);
    }

    const hasText =
      activeEdits.textPosition !== 'none' &&
      Boolean(activeEdits.headline || activeEdits.subheadline || activeEdits.badge);
    if (hasText) {
      const baseSize = Math.max(18, Math.round(drawW / 22));
      const padText = Math.round(drawW * 0.06);

      const scrim =
        activeEdits.textPosition === 'top'
          ? ctx.createLinearGradient(0, pad, 0, pad + drawH * 0.45)
          : activeEdits.textPosition === 'bottom'
            ? ctx.createLinearGradient(0, pad + drawH, 0, pad + drawH * 0.55)
            : null;
      if (scrim) {
        scrim.addColorStop(0, 'rgba(7,14,28,0.72)');
        scrim.addColorStop(1, 'rgba(7,14,28,0)');
        ctx.fillStyle = scrim;
        ctx.fillRect(pad, pad, drawW, drawH);
      } else {
        ctx.fillStyle = 'rgba(7,14,28,0.42)';
        ctx.fillRect(pad, pad, drawW, drawH);
      }

      ctx.fillStyle = activeEdits.textColor || '#FFFFFF';
      ctx.textAlign = 'left';
      const maxTextW = drawW - padText * 2;
      ctx.font = `700 ${baseSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const headLines = activeEdits.headline ? wrapText(ctx, activeEdits.headline, maxTextW) : [];
      ctx.font = `400 ${Math.round(baseSize * 0.5)}px "DM Sans", system-ui, sans-serif`;
      const subLines = activeEdits.subheadline ? wrapText(ctx, activeEdits.subheadline, maxTextW) : [];

      const headLineH = Math.round(baseSize * 1.15);
      const subLineH = Math.round(baseSize * 0.68);
      const badgeH = activeEdits.badge ? Math.round(baseSize * 0.9) : 0;
      const totalH =
        badgeH + headLines.length * headLineH + (subLines.length ? 8 + subLines.length * subLineH : 0);

      let y =
        activeEdits.textPosition === 'top'
          ? pad + padText
          : activeEdits.textPosition === 'center'
            ? pad + (drawH - totalH) / 2
            : pad + drawH - padText - totalH;

      const x = pad + padText;

      if (activeEdits.badge) {
        ctx.font = `700 ${Math.round(baseSize * 0.34)}px "DM Sans", system-ui, sans-serif`;
        ctx.letterSpacing = '1px';
        const bw = ctx.measureText(activeEdits.badge.toUpperCase()).width + 20;
        const bh = Math.round(baseSize * 0.62);
        ctx.fillStyle = 'rgba(29,78,216,0.92)';
        drawRoundedRect(ctx, x, y, bw, bh, 8);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textBaseline = 'middle';
        ctx.fillText(activeEdits.badge.toUpperCase(), x + 10, y + bh / 2);
        y += badgeH;
      }

      ctx.fillStyle = activeEdits.textColor || '#FFFFFF';
      ctx.textBaseline = 'top';
      ctx.font = `700 ${baseSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      for (const line of headLines) {
        ctx.fillText(line, x, y);
        y += headLineH;
      }

      if (subLines.length > 0) {
        y += 6;
        ctx.globalAlpha = 0.9;
        ctx.font = `400 ${Math.round(baseSize * 0.5)}px "DM Sans", system-ui, sans-serif`;
        for (const line of subLines) {
          ctx.fillText(line, x, y);
          y += subLineH;
        }
        ctx.globalAlpha = 1;
      }
    }

    ctx.restore();
  }, [isRaster, imgReady, edits, showOriginal]);

  const triggerRegenerate = async (
    styleOverride?: ImageStylePresetId,
    ratioOverride?: ImageAspectRatioId,
  ) => {
    if (!onRegenerate) return;
    const basePrompt = design.originalPrompt || design.summary || '';
    if (!basePrompt.trim()) return;
    const nextStyle = styleOverride ?? selectedStyle;
    const nextRatio = ratioOverride ?? selectedRatio;
    const nextSeed = Math.floor(1000 + Math.random() * 999000);
    setSelectedStyle(nextStyle);
    setSelectedRatio(nextRatio);
    setIsRegenerating(true);
    try {
      await onRegenerate({
        prompt: basePrompt,
        style: nextStyle,
        aspectRatio: nextRatio,
        seed: nextSeed,
      });
    } finally {
      setIsRegenerating(false);
    }
  };

  const downloadRaster = (format: 'png' | 'jpeg') => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const url = canvas.toDataURL(mime, format === 'jpeg' ? 0.94 : undefined);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aetheris-${isGeneratedAi ? 'ai-image' : 'redesigned'}.${format === 'jpeg' ? 'jpg' : 'png'}`;
    a.click();
    onNotify(`Downloaded ${format.toUpperCase()} image.`, 'success');
  };

  const copyRasterToClipboard = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
      onNotify('Clipboard image copy is not supported in this browser.', 'info');
      return;
    }
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopiedImg(true);
        setTimeout(() => setCopiedImg(false), 1800);
        onNotify('Copied image to clipboard.', 'success');
      } catch {
        onNotify('Unable to copy image to clipboard.', 'error');
      }
    }, 'image/png');
  };

  const downloadSvg = () => {
    if (!cleanSvg) return;
    const blob = new Blob([cleanSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aetheris-design.svg';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Downloaded SVG artwork.', 'success');
  };

  const downloadSvgAsPng = () => {
    if (!cleanSvg || !svgDataUrl) return;
    const dims = parseSvgDimensions(cleanSvg);
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = dims.width * scale;
    canvas.height = dims.height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = 'aetheris-design.png';
      a.click();
      onNotify('Downloaded high-resolution PNG.', 'success');
    };
    img.onerror = () => {
      onNotify('Could not rasterize SVG to PNG.', 'error');
    };
    img.src = svgDataUrl;
  };

  const headerTitle = isGeneratedAi
    ? design.engineLabel || 'AI Image Studio (No API Key)'
    : isPhotoEdit
      ? 'Redesigned Image'
      : 'Generated Vector Graphic';

  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-[#0B1B3B]/10 bg-white shadow-[0_8px_28px_rgba(11,27,59,0.06)] dark:border-slate-700/80 dark:bg-[#0E1729]">
      {/* Header toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0B1B3B]/8 px-3.5 py-2.5 sm:px-4 dark:border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-[#1D4ED8] dark:text-sky-300">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="truncate font-display text-xs font-semibold text-[#0B1B3B] dark:text-white">
            {headerTitle}
          </span>
          {design.width && design.height && (
            <span className="hidden rounded bg-[#EAF1FC] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#1D4ED8] sm:inline dark:bg-white/10 dark:text-sky-200">
              {design.width}×{design.height}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isRaster ? (
            <>
              {isPhotoEdit && (
                <button
                  type="button"
                  onClick={() => setShowOriginal((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#0B1B3B]/10 px-2.5 py-1 text-xs font-medium text-[#4A5D80] hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Eye className="h-3.5 w-3.5" />
                  {showOriginal ? 'Show Edit' : 'Original'}
                </button>
              )}
              {isGeneratedAi && onRegenerate && (
                <button
                  type="button"
                  disabled={isRegenerating}
                  onClick={() => void triggerRegenerate()}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-sky-500/20 disabled:opacity-60 dark:border-sky-400/30 dark:text-sky-200"
                >
                  {isRegenerating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  New Variation
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowControls((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  showControls
                    ? 'border-[#1D4ED8]/40 bg-[#EAF1FC] text-[#1D4ED8] dark:border-blue-500/40 dark:bg-[#162747] dark:text-blue-300'
                    : 'border-[#0B1B3B]/10 text-[#4A5D80] hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Studio Edit
              </button>
              <button
                type="button"
                onClick={() => void copyRasterToClipboard()}
                className="inline-flex items-center gap-1 rounded-lg border border-[#0B1B3B]/10 px-2.5 py-1 text-xs font-medium text-[#4A5D80] hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {copiedImg ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                Copy
              </button>
              <button
                type="button"
                onClick={() => downloadRaster('png')}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1D4ED8] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF]"
              >
                <Download className="h-3.5 w-3.5" />
                PNG
              </button>
              <button
                type="button"
                onClick={() => downloadRaster('jpeg')}
                className="inline-flex items-center gap-1 rounded-lg border border-[#0B1B3B]/10 px-2.5 py-1 text-xs font-medium text-[#0B1B3B] hover:bg-[#EDF3FB] dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                JPG
              </button>
            </>
          ) : (
            <>
              {onRegenerate && (design.originalPrompt || design.summary) && (
                <button
                  type="button"
                  disabled={isRegenerating}
                  onClick={() => void triggerRegenerate('photorealistic')}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-sky-500/20 disabled:opacity-60 dark:border-sky-400/30 dark:text-sky-200"
                >
                  {isRegenerating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Render Photo
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#0B1B3B]/10 px-2.5 py-1 text-xs font-medium text-[#4A5D80] hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Code2 className="h-3.5 w-3.5" />
                {showCode ? 'Hide SVG' : 'SVG Code'}
              </button>
              <button
                type="button"
                onClick={downloadSvg}
                className="inline-flex items-center gap-1 rounded-lg border border-[#0B1B3B]/10 px-2.5 py-1 text-xs font-medium text-[#0B1B3B] hover:bg-[#EDF3FB] dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                SVG
              </button>
              <button
                type="button"
                onClick={downloadSvgAsPng}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1D4ED8] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1E40AF]"
              >
                <Download className="h-3.5 w-3.5" />
                PNG (2x)
              </button>
            </>
          )}
        </div>
      </div>

      {/* Rendered artwork preview */}
      <div className="relative flex min-h-[220px] items-center justify-center bg-[#F4F8FD] p-3 sm:p-4 dark:bg-[#091120]">
        {isRegenerating && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#0B1B3B]/45 backdrop-blur-sm text-white">
            <Loader2 className="h-6 w-6 animate-spin text-sky-300" />
            <span className="text-xs font-semibold">Rendering fresh variation…</span>
          </div>
        )}
        {isRaster ? (
          <canvas
            ref={canvasRef}
            className="max-h-[520px] w-auto max-w-full rounded-xl shadow-md"
          />
        ) : svgDataUrl ? (
          <img
            src={svgDataUrl}
            alt={design.summary || 'Generated vector design'}
            referrerPolicy="no-referrer"
            className="max-h-[480px] w-auto max-w-full rounded-xl shadow-md"
          />
        ) : (
          <p className="py-6 text-xs text-[#7B8EAD]">No visual artwork returned.</p>
        )}
      </div>

      {/* Style & Aspect Ratio Quick Switcher for AI Generated Images */}
      {onRegenerate && (isGeneratedAi || !isPhotoEdit) && (design.originalPrompt || design.summary) && (
        <div className="flex flex-col gap-2 border-t border-[#0B1B3B]/8 bg-[#F8FBFF] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-[#0B1426]">
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {IMAGE_STYLE_PRESETS.map((preset) => {
              const active = selectedStyle === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={isRegenerating}
                  onClick={() => void triggerRegenerate(preset.id)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-semibold transition-all whitespace-nowrap ${
                    active
                      ? 'bg-[#1D4ED8] text-white shadow-sm'
                      : 'border border-[#0B1B3B]/10 bg-white text-[#4A5D80] hover:border-[#2563EB]/40 hover:text-[#1D4ED8] dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {IMAGE_ASPECT_RATIOS.map((r) => {
              const active = selectedRatio === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  disabled={isRegenerating}
                  onClick={() => void triggerRegenerate(selectedStyle, r.id)}
                  className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                    active
                      ? 'bg-[#0B1B3B] text-white dark:bg-sky-500/30 dark:text-sky-100'
                      : 'bg-white text-[#4A5D80] border border-[#0B1B3B]/10 hover:text-[#1D4ED8] dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300'
                  }`}
                >
                  {r.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Enhanced prompt drawer */}
      {design.enhancedPrompt && (
        <div className="border-t border-[#0B1B3B]/8 px-3.5 py-2 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowPrompt((v) => !v)}
            className="flex w-full items-center justify-between text-[11px] font-semibold text-[#4A5D80] hover:text-[#1D4ED8] dark:text-slate-400 dark:hover:text-sky-300"
          >
            <span>Art-directed prompt used {typeof design.seed === 'number' ? `(seed #${design.seed})` : ''}</span>
            {showPrompt ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {showPrompt && (
            <div className="mt-1.5 flex items-start justify-between gap-2 rounded-lg bg-[#F4F8FD] p-2.5 text-[11px] leading-relaxed text-[#1E3156] dark:bg-white/[0.04] dark:text-slate-300">
              <span>{design.enhancedPrompt}</span>
              <CopyCodeButton
                text={design.enhancedPrompt}
                label="Copy"
                copiedLabel="Copied"
                ariaLabel="Copy enhanced image prompt"
                className="shrink-0"
              />
            </div>
          )}
        </div>
      )}

      {/* Inline live canvas studio editor controls for BOTH AI-generated and uploaded photos */}
      {isRaster && showControls && (
        <div className="border-t border-[#0B1B3B]/8 p-4 space-y-4 bg-white dark:border-slate-800 dark:bg-[#0E1729]">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {(
              [
                ['brightness', 'Brightness', 0.4, 1.8, 0.05],
                ['contrast', 'Contrast', 0.4, 2.0, 0.05],
                ['saturation', 'Saturation', 0, 2.2, 0.05],
                ['blur', 'Blur', 0, 10, 0.5],
                ['vignette', 'Vignette', 0, 0.85, 0.05],
                ['tintOpacity', 'Tint', 0, 0.6, 0.05],
                ['framePadding', 'Frame', 0, 96, 4],
                ['borderRadius', 'Corners', 0, 48, 2],
                ['hueRotate', 'Hue', -180, 180, 5],
              ] as const
            ).map(([key, label, min, max, step]) => (
              <label key={key} className="flex flex-col gap-1 text-[11px] font-medium text-[#4A5D80] dark:text-slate-300">
                <span className="flex justify-between">
                  <span>{label}</span>
                  <span className="font-mono tabular-nums">{edits[key]}</span>
                </span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={edits[key]}
                  onChange={(e) => setEdits((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                  className="accent-[#1D4ED8]"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={edits.headline}
              onChange={(e) => setEdits((prev) => ({ ...prev, headline: e.target.value }))}
              placeholder="Overlay headline (optional)"
              className="h-9 rounded-lg border border-[#0B1B3B]/12 bg-[#F6F9FD] px-3 text-xs text-[#0B1B3B] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
            />
            <input
              type="text"
              value={edits.subheadline}
              onChange={(e) => setEdits((prev) => ({ ...prev, subheadline: e.target.value }))}
              placeholder="Subheadline (optional)"
              className="h-9 rounded-lg border border-[#0B1B3B]/12 bg-[#F6F9FD] px-3 text-xs text-[#0B1B3B] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={edits.textPosition}
                onChange={(e) =>
                  setEdits((prev) => ({
                    ...prev,
                    textPosition: e.target.value as ImageEditRecipe['textPosition'],
                  }))
                }
                aria-label="Text position"
                className="h-8 rounded-lg border border-[#0B1B3B]/12 bg-[#F6F9FD] pl-2.5 pr-7 text-xs font-medium text-[#0B1B3B] focus:border-[#1D4ED8] focus:outline-none dark:border-slate-700 dark:bg-[#101C31] dark:text-white"
              >
                <option value="none">No text overlay</option>
                <option value="bottom">Text bottom</option>
                <option value="top">Text top</option>
                <option value="center">Text center</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  setEdits((prev) => ({ ...prev, rotation: (prev.rotation + 90) % 360 }))
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#0B1B3B]/12 px-2.5 text-xs font-medium text-[#0B1B3B] hover:bg-[#EDF3FB] dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Rotate
              </button>
              <button
                type="button"
                onClick={() =>
                  setEdits((prev) => ({ ...prev, flipHorizontal: !prev.flipHorizontal }))
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#0B1B3B]/12 px-2.5 text-xs font-medium text-[#0B1B3B] hover:bg-[#EDF3FB] dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <FlipHorizontal className="h-3.5 w-3.5" />
                Flip
              </button>
            </div>

            <button
              type="button"
              onClick={() => setEdits(initialEdits)}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#4A5D80] hover:bg-[#EDF3FB] hover:text-[#0B1B3B] dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>
      )}

      {/* Optional SVG source viewer */}
      {!isRaster && showCode && cleanSvg && (
        <div className="border-t border-[#0B1B3B]/8 bg-[#0B1424] p-4 dark:border-slate-800">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[11px] text-slate-400">SVG Source</span>
            <CopyCodeButton
              text={cleanSvg}
              label="Copy SVG"
              copiedLabel="Copied!"
              ariaLabel="Copy SVG source code"
              className="min-w-[88px] text-[11px]"
            />
          </div>
          <pre className="max-h-56 overflow-auto font-mono text-[11px] leading-relaxed text-blue-100">
            <code>{cleanSvg}</code>
          </pre>
        </div>
      )}
    </div>
  );
};
