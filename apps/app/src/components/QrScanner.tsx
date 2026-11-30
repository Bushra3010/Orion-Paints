'use client';

import { useEffect, useRef, useState } from 'react';

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };

/**
 * Rear-camera QR reader. Uses the browser's BarcodeDetector where it exists (Chrome on Android, so also the
 * Play Store TWA) and falls back to jsQR elsewhere. Calls onCode once per distinct code; the parent decides
 * what to do next. The camera is released as soon as the component unmounts.
 */
export function QrScanner({ onCode, paused }: { onCode: (code: string) => void; paused?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const last = useRef('');
  const pausedRef = useRef(paused);
  const onCodeRef = useRef(onCode);
  useEffect(() => { pausedRef.current = paused; if (!paused) last.current = ''; }, [paused]);
  useEffect(() => { onCodeRef.current = onCode; }, [onCode]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser cannot open the camera. Type the serial printed under the QR instead.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      } catch {
        setError('Camera permission was refused. Allow camera access for this app, or type the serial instead.');
        return;
      }
      if (stopped || !video.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.current.srcObject = stream;
      await video.current.play().catch(() => undefined);
      setReady(true);

      let detector: Detector | null = null;
      const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
      if (BD) {
        try { detector = new BD({ formats: ['qr_code'] }); } catch { detector = null; }
      }
      const jsQR = detector ? null : (await import('jsqr')).default;

      const tick = async () => {
        if (stopped) return;
        const v = video.current;
        if (v && !pausedRef.current && v.readyState >= 2 && v.videoWidth) {
          let code: string | null = null;
          try {
            if (detector) {
              code = (await detector.detect(v))[0]?.rawValue ?? null;
            } else if (jsQR && ctx) {
              // Downscale for speed; QR stickers are large in frame at counter distance.
              const scale = Math.min(1, 640 / v.videoWidth);
              canvas.width = Math.round(v.videoWidth * scale);
              canvas.height = Math.round(v.videoHeight * scale);
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
            }
          } catch { /* a bad frame; try the next one */ }
          if (code && code !== last.current) {
            last.current = code;
            navigator.vibrate?.(60);
            onCodeRef.current(code.trim());
          }
        }
        timer = setTimeout(tick, 180);
      };
      tick();
    }
    start();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="relative aspect-square w-full overflow-hidden rounded-3xl bg-black">
      <video ref={video} playsInline muted className="h-full w-full object-cover" aria-label="Camera preview for QR scanning" />
      {ready && !error && (
        <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="h-3/5 w-3/5 rounded-3xl border-4 border-mango/90 shadow-[0_0_0_9999px_rgba(10,25,47,0.45)]" />
        </div>
      )}
      {!ready && !error && <div className="absolute inset-0 grid place-items-center text-white/70">Opening camera…</div>}
      {error && <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white">{error}</div>}
      {paused && ready && <div className="absolute inset-0 grid place-items-center bg-navy/60 font-semibold text-white">Checking coupon…</div>}
    </div>
  );
}
