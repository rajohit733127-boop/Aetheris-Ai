import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Upload, X, AlertCircle, RefreshCw } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { extractUpiFromQrText, type ParsedUpiPayload } from '../utils/upi';

interface QrScannerModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onDetected: (result: ParsedUpiPayload, rawText: string) => void;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  title = 'Scan UPI QR Code',
  subtitle = 'Point your camera at a UPI QR code or upload a QR image from your gallery.',
  onClose,
  onDetected,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [decodingImage, setDecodingImage] = useState(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleQrPayload = useCallback(
    (rawData: string) => {
      const parsed = extractUpiFromQrText(rawData);
      if (!parsed) {
        setErrorMessage('QR code detected, but it does not contain a valid UPI ID.');
        return false;
      }
      stopCamera();
      onDetected(parsed, rawData);
      onClose();
      return true;
    },
    [onClose, onDetected, stopCamera],
  );

  const startCamera = useCallback(async () => {
    stopCamera();
    setErrorMessage(null);
    setCameraState('starting');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setErrorMessage('Live camera scanning is unavailable on this browser. Please upload a QR image instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 640 },
          height: { ideal: 640 },
        },
        audio: false,
      });
      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true'); // Essential for iOS Safari inline playback
      await video.play();
      setCameraState('active');

      const scanFrame = () => {
        const v = videoRef.current;
        const c = canvasRef.current;
        if (!v || !c || !streamRef.current) return;
        if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(v, 0, 0, c.width, c.height);
            const imageData = ctx.getImageData(0, 0, c.width, c.height);
            const code = jsQR(imageData.data, imageData.width, imageData.height, {
              inversionAttempts: 'dontInvert',
            });
            if (code?.data) {
              const matched = handleQrPayload(code.data);
              if (matched) return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };

      rafRef.current = requestAnimationFrame(scanFrame);
    } catch (err) {
      stopCamera();
      setCameraState('error');
      const msg = err instanceof Error ? err.message : '';
      if (/permission|denied|notallowed/i.test(msg)) {
        setErrorMessage('Camera permission was blocked. Allow camera access in your browser settings or upload a QR image.');
      } else {
        setErrorMessage('Could not access camera. You can upload a QR image from your device instead.');
      }
    }
  }, [handleQrPayload, stopCamera]);

  useEffect(() => {
    if (open) {
      void startCamera();
    } else {
      stopCamera();
      setCameraState('idle');
      setErrorMessage(null);
    }
    return () => {
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setDecodingImage(true);
    setErrorMessage(null);
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not read image file.'));
        el.src = url;
      });
      const maxDim = 1000;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas unavailable.');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!code?.data) {
        setErrorMessage('No UPI QR code was found in that image. Try a clearer crop of the QR.');
        return;
      }
      handleQrPayload(code.data);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to scan that image.');
    } finally {
      URL.revokeObjectURL(url);
      setDecodingImage(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="qr-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#030712]/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            key="qr-dialog"
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-md rounded-t-3xl border border-[#0B1B3B]/10 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-5 dark:border-white/12 dark:bg-[#0B1325]"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#0B1B3B]/15 sm:hidden dark:bg-white/20" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1B3B] dark:text-white">
                  {title}
                </h3>
                <p className="mt-0.5 text-xs text-[#4A5D80] dark:text-slate-400">
                  {subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close QR scanner"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#0B1B3B]/10 text-[#4A5D80] hover:bg-[#EDF3FB] dark:border-white/12 dark:text-slate-300 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative mt-4 aspect-square w-full overflow-hidden rounded-2xl border border-[#0B1B3B]/12 bg-[#050914]">
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                className={`h-full w-full object-cover transition-opacity duration-200 ${
                  cameraState === 'active' ? 'opacity-100' : 'opacity-0'
                }`}
              />
              <canvas ref={canvasRef} className="hidden" />

              {cameraState === 'active' && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-56 w-56 rounded-2xl border-2 border-sky-400/90 shadow-[0_0_0_9999px_rgba(3,7,18,0.48)]" />
                </div>
              )}

              {cameraState === 'starting' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
                  <Camera className="h-7 w-7 text-sky-400" />
                  <span>Starting camera...</span>
                </div>
              )}

              {cameraState === 'error' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <AlertCircle className="h-8 w-8 text-amber-400" />
                  <p className="text-xs leading-relaxed text-slate-200">
                    {errorMessage || 'Camera could not be started.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-white/12 px-4 text-xs font-semibold text-white hover:bg-white/20"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Camera
                  </button>
                </div>
              )}
            </div>

            {errorMessage && cameraState !== 'error' && (
              <p className="mt-3 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/35 dark:text-amber-200">
                {errorMessage}
              </p>
            )}

            <div className="mt-3.5 flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => void handleFileUpload(e)}
              />
              <button
                type="button"
                disabled={decodingImage}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-4 text-xs font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-60"
              >
                <Upload className="h-4 w-4" />
                {decodingImage ? 'Reading QR...' : 'Upload QR Image'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-11 items-center justify-center rounded-xl border border-[#0B1B3B]/12 px-4 text-xs font-semibold text-[#314466] hover:bg-[#F3F7FD] dark:border-white/12 dark:text-slate-200 dark:hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
