export function cameraErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Accès caméra/micro refusé. Autorise la caméra dans les réglages puis réessaie.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Aucune caméra détectée sur cet appareil.';
  if (name === 'NotReadableError') return 'Caméra déjà utilisée par une autre application.';
  if (name === 'TypeError' || !navigator.mediaDevices) return 'Caméra indisponible : il faut une connexion HTTPS (ou localhost).';
  return 'Impossible d’activer la caméra.';
}

export async function acquireCameraStream({ audio = true, width = 640, height = 480 }: { audio?: boolean; width?: number; height?: number } = {}): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('unsupported'), { name: 'TypeError' });
  const video: MediaTrackConstraints = { facingMode: { ideal: 'environment' }, width: { ideal: width }, height: { ideal: height } };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio });
  } catch (err) {
    const name = (err as { name?: string })?.name;
    // Fallback to video-only when no microphone is available.
    if (audio && (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError')) {
      return await navigator.mediaDevices.getUserMedia({ video, audio: false });
    }
    throw err;
  }
}

export function pickVideoMime(): string {
  const candidates = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'];
  if (typeof MediaRecorder === 'undefined') return '';
  return candidates.find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || '';
}

export interface ChunkStreamer {
  stop: () => void;
}

/**
 * Streams near-live video to the GM by producing short, standalone WebM/MP4 clips every `intervalMs`.
 * Each clip is playable on its own (unlike raw MediaRecorder timeslice chunks).
 */
export function startChunkedStream(mediaStream: MediaStream, onChunk: (blob: Blob, seq: number, mime: string) => void, intervalMs = 2200): ChunkStreamer {
  let stopped = false;
  let seq = 0;
  let recorder: MediaRecorder | null = null;
  let timer: number | null = null;
  const mime = pickVideoMime();

  function cycle() {
    if (stopped || typeof MediaRecorder === 'undefined') return;
    const chunks: Blob[] = [];
    try {
      recorder = mime ? new MediaRecorder(mediaStream, { mimeType: mime, videoBitsPerSecond: 450_000 }) : new MediaRecorder(mediaStream);
    } catch {
      stopped = true;
      return;
    }
    const current = recorder;
    current.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    current.onstop = () => {
      if (stopped) return;
      if (chunks.length) {
        const type = (current.mimeType || mime || 'video/webm').split(';')[0];
        try { onChunk(new Blob(chunks, { type: current.mimeType || mime || 'video/webm' }), seq++, type); } catch { /* ignore */ }
      }
      cycle();
    };
    current.onerror = () => { if (timer) window.clearTimeout(timer); };
    try { current.start(); } catch { stopped = true; return; }
    timer = window.setTimeout(() => {
      try { if (current.state !== 'inactive') current.stop(); } catch { /* ignore */ }
    }, intervalMs);
  }
  cycle();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer) window.clearTimeout(timer);
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
    },
  };
}

export function stopStreamTracks(stream: MediaStream | null | undefined) {
  if (!stream) return;
  try { stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
}

export function newStreamId(): string {
  try { return crypto.randomUUID(); } catch { return `s-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`; }
}
