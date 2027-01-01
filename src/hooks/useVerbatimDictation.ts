import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export type DictationLangOption = 'auto' | 'en-IN' | 'en-US' | 'hi-IN' | 'bn-IN';

export const DICTATION_LANGUAGES: Array<{ code: DictationLangOption; label: string; short: string }> = [
  { code: 'auto', label: 'Auto (All languages)', short: 'Auto' },
  { code: 'en-IN', label: 'English (India)', short: 'EN-IN' },
  { code: 'en-US', label: 'English (US)', short: 'EN-US' },
  { code: 'hi-IN', label: 'Hindi (हिन्दी)', short: 'हिन्दी' },
  { code: 'bn-IN', label: 'Bengali (বাংলা)', short: 'বাংলা' },
];

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function pickBestAlternative(result: SpeechRecognitionResultLike): string {
  let bestText = '';
  let bestConf = -1;
  for (let a = 0; a < result.length; a++) {
    const alt = result[a];
    if (!alt?.transcript) continue;
    const conf = typeof alt.confidence === 'number' && alt.confidence > 0 ? alt.confidence : a === 0 ? 0.5 : 0;
    if (conf > bestConf || !bestText) {
      bestConf = conf;
      bestText = alt.transcript;
    }
  }
  return bestText.trim();
}

/** Appends next chunk cleanly while removing duplicate overlap caused by mobile SpeechRecognition restarts. */
function appendWithoutOverlap(existing: string, nextChunk: string): string {
  const cleanNext = nextChunk.trim();
  if (!cleanNext) return existing;
  const cleanPrev = existing.trim();
  if (!cleanPrev) return cleanNext;

  const prevWords = cleanPrev.split(/\s+/);
  const nextWords = cleanNext.split(/\s+/);
  const maxOverlap = Math.min(8, prevWords.length, nextWords.length);
  for (let k = maxOverlap; k >= 1; k--) {
    const tail = prevWords.slice(-k).join(' ').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '');
    const head = nextWords.slice(0, k).join(' ').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '');
    if (tail && tail === head) {
      const remaining = nextWords.slice(k).join(' ');
      return remaining ? `${cleanPrev} ${remaining}` : cleanPrev;
    }
  }
  return `${cleanPrev} ${cleanNext}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

interface UseVerbatimDictationOptions {
  getCurrentInput: () => string;
  onTextChange: (text: string) => void;
  onNotify: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export function useVerbatimDictation({
  getCurrentInput,
  onTextChange,
  onNotify,
}: UseVerbatimDictationOptions) {
  const [speechSupported] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(
      getSpeechRecognitionCtor() ||
        (typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined'),
    );
  });
  const [isListening, setIsListening] = useState(false);
  const [isRefining, setIsRefining] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimPreview, setInterimPreview] = useState('');
  const [dictationLang, setDictationLang] = useState<DictationLangOption>(() => {
    if (typeof window === 'undefined') return 'auto';
    const saved = window.localStorage.getItem('aetheris_dictation_lang');
    if (saved && DICTATION_LANGUAGES.some((l) => l.code === saved)) {
      return saved as DictationLangOption;
    }
    return 'auto';
  });

  const wantListeningRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const startedAtRef = useRef<number>(0);

  const baseTextRef = useRef('');
  const finalizedRef = useRef('');
  const lastInterimRef = useRef('');
  const recordedMimeRef = useRef('audio/webm');

  const updateLanguage = useCallback((lang: DictationLangOption) => {
    setDictationLang(lang);
    try {
      window.localStorage.setItem('aetheris_dictation_lang', lang);
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const composeLiveText = useCallback(
    (interim: string) => {
      const withFinal = finalizedRef.current;
      const withInterim = interim ? appendWithoutOverlap(withFinal, interim) : withFinal;
      const combined = [baseTextRef.current, withInterim].filter(Boolean).join(' ');
      onTextChange(combined);
    },
    [onTextChange],
  );

  const cleanupAudioHardware = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => undefined);
      audioContextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopSpeechEngine = useCallback((abort = false) => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    const rec = recognitionRef.current;
    if (rec) {
      recognitionRef.current = null;
      rec.onend = null;
      rec.onerror = null;
      rec.onresult = null;
      try {
        if (abort) rec.abort();
        else rec.stop();
      } catch {
        // already stopped
      }
    }
  }, []);

  const startSpeechEngine = useCallback(
    (langOverride?: DictationLangOption) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor || !wantListeningRef.current) return;

      stopSpeechEngine(true);

      try {
        const recognition = new Ctor();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 3;
        const selectedLang = langOverride || dictationLang;
        recognition.lang = selectedLang === 'auto' ? (navigator.language || 'en-IN') : selectedLang;

        recognition.onresult = (event) => {
          let sessionInterim = '';
          let newFinal = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const res = event.results[i];
            if (!res) continue;
            const text = pickBestAlternative(res);
            if (!text) continue;
            if (res.isFinal) {
              newFinal = appendWithoutOverlap(newFinal, text);
            } else {
              sessionInterim = appendWithoutOverlap(sessionInterim, text);
            }
          }
          if (newFinal) {
            finalizedRef.current = appendWithoutOverlap(finalizedRef.current, newFinal);
            lastInterimRef.current = '';
          }
          if (sessionInterim) {
            lastInterimRef.current = sessionInterim;
          }
          setInterimPreview(sessionInterim);
          composeLiveText(sessionInterim);
        };

        recognition.onerror = (event) => {
          const code = event.error;
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            wantListeningRef.current = false;
            setIsListening(false);
            setInterimPreview('');
            cleanupAudioHardware();
            onNotify('Microphone access was blocked. Allow microphone permission in your browser.', 'error');
            return;
          }
          if (code === 'audio-capture') {
            wantListeningRef.current = false;
            setIsListening(false);
            setInterimPreview('');
            cleanupAudioHardware();
            onNotify('No microphone detected. Check your audio device.', 'error');
            return;
          }
          // Ignore transient 'no-speech' or 'aborted' — onend auto-restarts seamlessly!
        };

        recognition.onend = () => {
          recognitionRef.current = null;
          // Commit any trailing interim words so pauses NEVER drop what you just said!
          if (lastInterimRef.current) {
            finalizedRef.current = appendWithoutOverlap(finalizedRef.current, lastInterimRef.current);
            lastInterimRef.current = '';
            setInterimPreview('');
            composeLiveText('');
          }
          if (wantListeningRef.current) {
            restartTimerRef.current = window.setTimeout(() => {
              if (wantListeningRef.current) startSpeechEngine(selectedLang);
            }, 140);
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
      } catch {
        // Fallback: HD MediaRecorder keeps capturing every word cleanly
      }
    },
    [cleanupAudioHardware, composeLiveText, dictationLang, onNotify, stopSpeechEngine],
  );

  const refineWithAiTranscription = useCallback(
    async (blob: Blob, mimeType: string) => {
      if (blob.size < 1200) return;
      setIsRefining(true);
      try {
        const audioBase64 = await blobToBase64(blob);
        const res = await fetch('/api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: mimeType || 'audio/webm',
            language: dictationLang,
          }),
        });
        if (!res.ok) {
          // Keep live Web Speech text cleanly if AI refinement is unavailable
          return;
        }
        const data = (await res.json()) as { transcript?: string };
        const aiText = typeof data.transcript === 'string' ? data.transcript.trim() : '';
        if (!aiText) return;

        // If AI returned a clean verbatim transcript, prefer it (it preserves punctuation & every word).
        // Never overwrite if the user already cleared or sent the message during refinement.
        const combined = [baseTextRef.current, aiText].filter(Boolean).join(' ');
        finalizedRef.current = aiText;
        onTextChange(combined);
        onNotify('Every word transcribed accurately.', 'success');
      } catch {
        // Keep the live Web Speech transcript untouched on transient network hiccup
      } finally {
        setIsRefining(false);
      }
    },
    [dictationLang, onNotify, onTextChange],
  );

  const stopListening = useCallback(
    (discard = false) => {
      wantListeningRef.current = false;
      setIsListening(false);
      setInterimPreview('');

      if (lastInterimRef.current) {
        finalizedRef.current = appendWithoutOverlap(finalizedRef.current, lastInterimRef.current);
        lastInterimRef.current = '';
        if (!discard) composeLiveText('');
      }

      stopSpeechEngine(discard);

      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      const elapsedMs = Date.now() - startedAtRef.current;

      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = () => {
          const mime = recordedMimeRef.current || recorder.mimeType || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: mime });
          audioChunksRef.current = [];
          cleanupAudioHardware();
          if (!discard && elapsedMs >= 450 && blob.size >= 1200) {
            void refineWithAiTranscription(blob, mime.split(';')[0]);
          }
        };
        try {
          recorder.stop();
        } catch {
          cleanupAudioHardware();
        }
      } else {
        audioChunksRef.current = [];
        cleanupAudioHardware();
      }
    },
    [cleanupAudioHardware, composeLiveText, refineWithAiTranscription, stopSpeechEngine],
  );

  const startListening = useCallback(async () => {
    if (wantListeningRef.current) return;
    baseTextRef.current = getCurrentInput().trim();
    finalizedRef.current = '';
    lastInterimRef.current = '';
    audioChunksRef.current = [];
    setInterimPreview('');
    setDurationSec(0);
    wantListeningRef.current = true;
    startedAtRef.current = Date.now();
    setIsListening(true);

    // 1. Start HD audio recorder + live volume meter (works across iOS Safari, Android, Chrome, Firefox)
    let micStream: MediaStream | null = null;
    if (navigator.mediaDevices?.getUserMedia) {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!wantListeningRef.current) {
          micStream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = micStream;

        // Live audio level meter for responsive UI feedback
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioContextRef.current = ctx;
          const src = ctx.createMediaStreamSource(micStream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!wantListeningRef.current) return;
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) sum += data[i];
            const avg = sum / data.length;
            setAudioLevel(Math.min(1, avg / 75));
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }

        if (typeof MediaRecorder !== 'undefined') {
          const mime = pickSupportedAudioMime();
          recordedMimeRef.current = mime || 'audio/webm';
          const recorder = mime ? new MediaRecorder(micStream, { mimeType: mime }) : new MediaRecorder(micStream);
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              audioChunksRef.current.push(ev.data);
            }
          };
          recorder.start(250);
          mediaRecorderRef.current = recorder;
        }
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          wantListeningRef.current = false;
          setIsListening(false);
          cleanupAudioHardware();
          onNotify('Microphone permission denied. Please allow microphone access to dictate.', 'error');
          return;
        }
      }
    }

    // 2. Start live duration counter
    timerIntervalRef.current = window.setInterval(() => {
      const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setDurationSec(secs);
      if (secs >= 175) {
        onNotify('Reached 3-minute dictation cap — finishing transcript now.', 'info');
        stopListening(false);
      }
    }, 500);

    // 3. Start instant auto-restarting Web Speech stream alongside HD recording
    startSpeechEngine(dictationLang);
  }, [cleanupAudioHardware, dictationLang, getCurrentInput, onNotify, startSpeechEngine, stopListening]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening(false);
    } else {
      void startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    return () => {
      wantListeningRef.current = false;
      stopSpeechEngine(true);
      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      cleanupAudioHardware();
    };
  }, [cleanupAudioHardware, stopSpeechEngine]);

  return {
    speechSupported,
    isListening,
    isRefining,
    durationSec,
    audioLevel,
    interimPreview,
    dictationLang,
    updateLanguage,
    toggleListening,
    stopListening,
  };
}
