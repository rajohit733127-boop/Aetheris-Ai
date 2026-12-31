export const UPI_HANDLE_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/;
export const UTR_REGEX = /^\d{12}$/;

export function isValidUpiId(value: string): boolean {
  return UPI_HANDLE_REGEX.test(value.trim());
}

export function buildUpiDeepLink(params: {
  upiId: string;
  payeeName: string;
  amountInr: number;
  note: string;
}): string {
  const cleanId = params.upiId.trim();
  if (!isValidUpiId(cleanId)) return '';
  const query = new URLSearchParams({
    pa: cleanId,
    pn: (params.payeeName || 'Aetheris AI').trim().slice(0, 60),
    am: String(Math.max(1, Math.round(params.amountInr))),
    cu: 'INR',
    tn: params.note.trim().slice(0, 80),
  });
  return `upi://pay?${query.toString()}`;
}

export interface ParsedUpiPayload {
  upiId: string;
  payeeName?: string;
  amountInr?: number;
}

export function extractUpiFromQrText(rawText: string): ParsedUpiPayload | null {
  const text = (rawText || '').trim();
  if (!text) return null;

  if (/^upi:\/\/pay\?/i.test(text)) {
    try {
      const normalized = text.replace(/^upi:\/\/pay\?/i, 'https://example.invalid/?');
      const parsed = new URL(normalized);
      const pa = (parsed.searchParams.get('pa') || '').trim();
      if (!isValidUpiId(pa)) return null;
      const pn = (parsed.searchParams.get('pn') || '').trim() || undefined;
      const amNum = Number(parsed.searchParams.get('am') || '');
      return {
        upiId: pa,
        payeeName: pn,
        amountInr: Number.isFinite(amNum) && amNum > 0 ? amNum : undefined,
      };
    } catch {
      return null;
    }
  }

  if (isValidUpiId(text)) {
    return { upiId: text };
  }

  return null;
}

export async function compressImageToDataUrl(
  file: File,
  options: { maxWidth?: number; maxHeight?: number; quality?: number } = {},
): Promise<string> {
  if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
    throw new Error('Please choose a PNG, JPG, or WebP image.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Image is too large. Please select an image under 12 MB.');
  }

  const maxWidth = options.maxWidth ?? 1280;
  const maxHeight = options.maxHeight ?? 1600;
  const quality = options.quality ?? 0.84;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is not supported on this device.');

    // Paint solid white backdrop so transparent PNG QR codes stay readable everywhere
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length > 1_600_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.68);
    }
    if (dataUrl.length > 2_000_000) {
      throw new Error('Compressed image is still too large. Please upload a smaller screenshot.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
