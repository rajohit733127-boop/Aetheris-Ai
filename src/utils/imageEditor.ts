export interface ImageEditRecipe {
  brightness: number;
  contrast: number;
  saturation: number;
  grayscale: number;
  sepia: number;
  hueRotate: number;
  blur: number;
  vignette: number;
  tintColor: string;
  tintOpacity: number;
  borderRadius: number;
  framePadding: number;
  backgroundColor: string;
  gradientFrom: string;
  gradientTo: string;
  headline: string;
  subheadline: string;
  badge: string;
  textColor: string;
  textPosition: 'top' | 'center' | 'bottom' | 'none';
  flipHorizontal: boolean;
  rotation: number;
}

export interface ImageDesignPayload {
  action: 'edit_photo' | 'vector_design';
  summary: string;
  sourceImageDataUrl?: string;
  edits?: ImageEditRecipe;
  svg?: string;
  width?: number;
  height?: number;
  model?: string;
}

export const DEFAULT_IMAGE_EDITS: ImageEditRecipe = {
  brightness: 1,
  contrast: 1,
  saturation: 1,
  grayscale: 0,
  sepia: 0,
  hueRotate: 0,
  blur: 0,
  vignette: 0,
  tintColor: '#0B1B3B',
  tintOpacity: 0,
  borderRadius: 0,
  framePadding: 0,
  backgroundColor: '#0B1B3B',
  gradientFrom: '#0B1B3B',
  gradientTo: '#1D4ED8',
  headline: '',
  subheadline: '',
  badge: '',
  textColor: '#FFFFFF',
  textPosition: 'none',
  flipHorizontal: false,
  rotation: 0,
};

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function sanitizeHexColor(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed) || /^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function sanitizeOverlayText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

export function normalizeEditRecipe(raw: Partial<Record<string, unknown>> | null | undefined): ImageEditRecipe {
  const src = raw && typeof raw === 'object' ? raw : {};
  const allowedPos = new Set(['top', 'center', 'bottom', 'none']);
  const textPosition =
    typeof src.textPosition === 'string' && allowedPos.has(src.textPosition)
      ? (src.textPosition as ImageEditRecipe['textPosition'])
      : DEFAULT_IMAGE_EDITS.textPosition;

  const rawRot = Number(src.rotation);
  const rotation = [0, 90, 180, 270].includes(rawRot) ? rawRot : 0;

  return {
    brightness: clamp(src.brightness, 0.3, 1.9, DEFAULT_IMAGE_EDITS.brightness),
    contrast: clamp(src.contrast, 0.3, 2.1, DEFAULT_IMAGE_EDITS.contrast),
    saturation: clamp(src.saturation, 0, 2.4, DEFAULT_IMAGE_EDITS.saturation),
    grayscale: clamp(src.grayscale, 0, 1, DEFAULT_IMAGE_EDITS.grayscale),
    sepia: clamp(src.sepia, 0, 1, DEFAULT_IMAGE_EDITS.sepia),
    hueRotate: clamp(src.hueRotate, -180, 180, DEFAULT_IMAGE_EDITS.hueRotate),
    blur: clamp(src.blur, 0, 12, DEFAULT_IMAGE_EDITS.blur),
    vignette: clamp(src.vignette, 0, 0.85, DEFAULT_IMAGE_EDITS.vignette),
    tintColor: sanitizeHexColor(src.tintColor, DEFAULT_IMAGE_EDITS.tintColor),
    tintOpacity: clamp(src.tintOpacity, 0, 0.65, DEFAULT_IMAGE_EDITS.tintOpacity),
    borderRadius: clamp(src.borderRadius, 0, 64, DEFAULT_IMAGE_EDITS.borderRadius),
    framePadding: clamp(src.framePadding, 0, 120, DEFAULT_IMAGE_EDITS.framePadding),
    backgroundColor: sanitizeHexColor(src.backgroundColor, DEFAULT_IMAGE_EDITS.backgroundColor),
    gradientFrom: sanitizeHexColor(src.gradientFrom, DEFAULT_IMAGE_EDITS.gradientFrom),
    gradientTo: sanitizeHexColor(src.gradientTo, DEFAULT_IMAGE_EDITS.gradientTo),
    headline: sanitizeOverlayText(src.headline, 72),
    subheadline: sanitizeOverlayText(src.subheadline, 120),
    badge: sanitizeOverlayText(src.badge, 32),
    textColor: sanitizeHexColor(src.textColor, DEFAULT_IMAGE_EDITS.textColor),
    textPosition,
    flipHorizontal: Boolean(src.flipHorizontal),
    rotation,
  };
}

export function buildCssFilterString(edits: ImageEditRecipe): string {
  const parts = [
    `brightness(${edits.brightness.toFixed(2)})`,
    `contrast(${edits.contrast.toFixed(2)})`,
    `saturate(${edits.saturation.toFixed(2)})`,
  ];
  if (edits.grayscale > 0) parts.push(`grayscale(${edits.grayscale.toFixed(2)})`);
  if (edits.sepia > 0) parts.push(`sepia(${edits.sepia.toFixed(2)})`);
  if (edits.hueRotate !== 0) parts.push(`hue-rotate(${Math.round(edits.hueRotate)}deg)`);
  if (edits.blur > 0) parts.push(`blur(${edits.blur.toFixed(1)}px)`);
  return parts.join(' ');
}

export function detectImageIntent(
  prompt: string,
  hasImage: boolean,
): 'edit_photo' | 'vector_design' | null {
  const text = prompt.trim().toLowerCase();
  if (!text) return null;

  const vectorExplicit =
    /\b(generate|create|draw|design|make|build|illustrate|sketch|render)\s+(?:an?\s+|the\s+|me\s+an?\s+)?(?:[a-z0-9-]+\s+){0,3}(image|picture|photo|logo|icon|banner|poster|graphic|illustration|diagram|infographic|avatar|thumbnail|cover|flyer|card|mockup|wallpaper|svg|vector)\b/i.test(
      text,
    );

  const editExplicit =
    /\b(redesign|edit|restyle|recolor|enhance|retouch|remake|transform|beautify|upgrade|polish|sharpen|brighten|darken|blur|flip|rotate|vignette|filter|color\s*grade|turn\s+this\s+into|make\s+this|add\s+(a\s+)?(title|headline|text|caption|border|frame|badge|gradient|overlay))\b/i.test(
      text,
    );

  if (hasImage) {
    if (/\b(logo|svg|vector\s+version|flat\s+illustration|redraw\s+as|turn\s+into\s+an?\s+(svg|vector|icon|diagram|poster))\b/i.test(text)) {
      return 'vector_design';
    }
    if (editExplicit || /\b(redesigned\s+version|this\s+(image|picture|photo|graphic|banner|poster|screenshot))\b/i.test(text)) {
      return 'edit_photo';
    }
    if (vectorExplicit) return 'edit_photo';
    return null;
  }

  if (vectorExplicit || /\b(redesign|design)\s+(an?\s+|my\s+)?(poster|banner|logo|flyer|thumbnail|cover|card|infographic|diagram|ui\s+mockup)\b/i.test(text)) {
    return 'vector_design';
  }

  return null;
}

export function extractSvgFromText(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const fenced = raw.match(/```(?:svg|xml|html)?\s*(<svg[\s\S]*?<\/svg>)\s*```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const inline = raw.match(/(<svg[\s\S]*?<\/svg>)/i);
  if (inline && inline[1]) return inline[1].trim();
  return null;
}

export function sanitizeSvg(rawSvg: string): string {
  let svg = rawSvg.trim();
  // Remove XML declarations / doctypes
  svg = svg.replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '').trim();

  // Strip dangerous elements completely
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '');
  svg = svg.replace(/<iframe[\s\S]*?<\/iframe>/gi, '');
  svg = svg.replace(/<object[\s\S]*?<\/object>/gi, '');
  svg = svg.replace(/<embed[\s\S]*?\/?>/gi, '');
  svg = svg.replace(/<script[^>]*\/?>/gi, '');

  // Strip inline event handlers (onClick, onload, onerror, etc.)
  svg = svg.replace(/\s+on[a-zA-Z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Strip javascript: / data:text/html URLs and external hrefs on <image>
  svg = svg.replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');
  svg = svg.replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*https?:[^"]*"|'\s*https?:[^']*')/gi, '');
  svg = svg.replace(/\s+(?:xlink:)?href\s*=\s*(?:"\s*data:text\/html[^"]*"|'\s*data:text\/html[^']*')/gi, '');

  // Strip CSS @import / javascript: expressions inside <style>
  svg = svg.replace(/url\(\s*['"]?\s*(?:https?:|javascript:)[^)]*\)/gi, 'none');
  svg = svg.replace(/@import[^;]*;/gi, '');

  // Ensure root <svg> has xmlns and viewBox
  const openTagMatch = svg.match(/^<svg\b([^>]*)>/i);
  if (!openTagMatch) return '';
  let attrs = openTagMatch[1] || '';
  if (!/\bxmlns\s*=/i.test(attrs)) {
    attrs += ' xmlns="http://www.w3.org/2000/svg"';
  }
  if (!/\bviewBox\s*=/i.test(attrs)) {
    const wMatch = attrs.match(/\bwidth\s*=\s*["']?(\d+)/i);
    const hMatch = attrs.match(/\bheight\s*=\s*["']?(\d+)/i);
    const w = wMatch ? wMatch[1] : '1024';
    const h = hMatch ? hMatch[1] : '768';
    attrs += ` viewBox="0 0 ${w} ${h}"`;
  }
  svg = svg.replace(/^<svg\b[^>]*>/i, `<svg${attrs}>`);

  return svg;
}

export function svgToDataUrl(svg: string): string {
  const clean = sanitizeSvg(svg);
  if (!clean) return '';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`;
}

export function parseSvgDimensions(svg: string): { width: number; height: number } {
  const vb = svg.match(/\bviewBox\s*=\s*["']?\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/i);
  if (vb) {
    const w = Math.max(64, Math.min(2400, Math.round(Number(vb[1]) || 1024)));
    const h = Math.max(64, Math.min(2400, Math.round(Number(vb[2]) || 768)));
    return { width: w, height: h };
  }
  const wMatch = svg.match(/\bwidth\s*=\s*["']?(\d+)/i);
  const hMatch = svg.match(/\bheight\s*=\s*["']?(\d+)/i);
  const w = Math.max(64, Math.min(2400, Number(wMatch?.[1] || 1024)));
  const h = Math.max(64, Math.min(2400, Number(hMatch?.[1] || 768)));
  return { width: w, height: h };
}
