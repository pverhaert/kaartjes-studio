export interface AudioRecordingResult {
  audioBase64: string;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
}

export interface AudioRecorderError {
  code:
    | 'UNSUPPORTED'
    | 'PERMISSION_DENIED'
    | 'NO_DEVICE'
    | 'RECORDING_FAILED'
    | 'EMPTY_RECORDING'
    | 'TOO_LARGE'
    | 'CANCELLED';
  message: string;
}

export const MAX_AUDIO_DURATION_MS = 60_000;
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB decoded limit per SPECS.md §5.5

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
  'audio/wav',
] as const;

/**
 * Picks the best supported MIME type for MediaRecorder in the current WebView.
 * Never uses browser Web Speech API — recording bytes go straight to Rust Gemini transcription.
 */
export function selectSupportedAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  return PREFERRED_MIME_TYPES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

/**
 * Normalizes a MediaRecorder MIME type (stripping `;codecs=...`) for Gemini inlineData.
 */
export function normalizeAudioMimeType(rawMimeType: string | undefined): string {
  const trimmed = (rawMimeType ?? '').trim().toLowerCase();
  if (!trimmed) {
    return 'audio/webm';
  }
  const base = trimmed.split(';')[0]?.trim();
  return base || 'audio/webm';
}

/**
 * Converts a Blob into a base64 string without the `data:...;base64,` prefix.
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(createAudioError('RECORDING_FAILED', 'De spraakopname kon niet worden gelezen.'));
        return;
      }
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => {
      reject(createAudioError('RECORDING_FAILED', 'De spraakopname kon niet worden omgezet.'));
    };
    reader.readAsDataURL(blob);
  });
}

function createAudioError(code: AudioRecorderError['code'], message: string): AudioRecorderError {
  return { code, message };
}

export function isAudioRecorderError(error: unknown): error is AudioRecorderError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'message' in error &&
    typeof (error as AudioRecorderError).message === 'string'
  );
}

export function mapMediaErrorToDutch(error: unknown): AudioRecorderError {
  if (isAudioRecorderError(error)) {
    return error;
  }

  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return createAudioError(
      'PERMISSION_DENIED',
      'Microfoontoegang geweigerd. Sta de microfoon toe in je Windows- of app-instellingen, of typ je bericht.',
    );
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return createAudioError(
      'NO_DEVICE',
      'Geen microfoon gevonden. Sluit een microfoon aan of typ je bericht.',
    );
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return createAudioError(
      'RECORDING_FAILED',
      'De microfoon is al in gebruik door een andere app. Sluit die app en probeer opnieuw.',
    );
  }
  return createAudioError(
    'RECORDING_FAILED',
    'Spraakopname starten mislukt. Controleer je microfoon of typ je bericht.',
  );
}

export function isAudioRecordingSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

/**
 * In-app microphone recorder using MediaRecorder.
 * Returns raw base64 audio bytes + MIME type for the Rust Gemini `transcribe_audio` command.
 */
export class InAppAudioRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private autoStopTimer: ReturnType<typeof setTimeout> | null = null;
  private stopResolve: ((result: AudioRecordingResult) => void) | null = null;
  private stopReject: ((error: AudioRecorderError) => void) | null = null;
  private cancelled = false;
  private maxDurationReached = false;
  private onAutoStop: ((result: AudioRecordingResult) => void) | null = null;
  private onAutoError: ((error: AudioRecorderError) => void) | null = null;

  get isRecording(): boolean {
    return this.mediaRecorder !== null && this.mediaRecorder.state === 'recording';
  }

  async start(options?: {
    maxDurationMs?: number;
    onAutoStop?: (result: AudioRecordingResult) => void;
    onAutoError?: (error: AudioRecorderError) => void;
  }): Promise<void> {
    if (this.isRecording) {
      return;
    }

    if (!isAudioRecordingSupported()) {
      throw createAudioError(
        'UNSUPPORTED',
        'Spraakopname wordt op dit systeem niet ondersteund. Typ je bericht gewoon in het tekstveld.',
      );
    }

    this.cleanupResources();
    this.chunks = [];
    this.cancelled = false;
    this.maxDurationReached = false;
    this.onAutoStop = options?.onAutoStop ?? null;
    this.onAutoError = options?.onAutoError ?? null;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      throw mapMediaErrorToDutch(err);
    }

    const mimeType = selectSupportedAudioMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (err) {
      stream.getTracks().forEach((track) => track.stop());
      throw mapMediaErrorToDutch(err);
    }

    this.stream = stream;
    this.mediaRecorder = recorder;
    this.startedAt = Date.now();

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };

    recorder.onerror = () => {
      const error = createAudioError(
        'RECORDING_FAILED',
        'Er ging iets mis tijdens de spraakopname. Probeer het opnieuw.',
      );
      this.handleFinalizeError(error);
    };

    recorder.onstop = () => {
      void this.handleStop();
    };

    recorder.start(250);

    const maxDurationMs = Math.min(
      options?.maxDurationMs ?? MAX_AUDIO_DURATION_MS,
      MAX_AUDIO_DURATION_MS,
    );
    this.autoStopTimer = setTimeout(() => {
      if (this.isRecording) {
        this.maxDurationReached = true;
        this.mediaRecorder?.stop();
      }
    }, maxDurationMs);
  }

  stop(): Promise<AudioRecordingResult> {
    if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
      return Promise.reject(
        createAudioError('EMPTY_RECORDING', 'Er is geen actieve spraakopname om te stoppen.'),
      );
    }

    return new Promise((resolve, reject) => {
      this.stopResolve = resolve;
      this.stopReject = reject;
      this.clearTimer();
      try {
        this.mediaRecorder?.stop();
      } catch (err) {
        this.handleFinalizeError(mapMediaErrorToDutch(err));
      }
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.clearTimer();
    const reject = this.stopReject;
    this.stopResolve = null;
    this.stopReject = null;
    this.onAutoStop = null;
    this.onAutoError = null;

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // Ignore stop errors during cancel
      }
    }
    this.cleanupResources();
    if (reject) {
      reject(createAudioError('CANCELLED', 'Spraakopname geannuleerd.'));
    }
  }

  private async handleStop(): Promise<void> {
    this.clearTimer();
    const durationMs = Math.max(0, Date.now() - this.startedAt);
    const mimeType = normalizeAudioMimeType(this.mediaRecorder?.mimeType || this.chunks[0]?.type);
    const chunks = this.chunks;
    const wasCancelled = this.cancelled;
    const wasAutoStop = this.maxDurationReached && !this.stopResolve;
    const resolve = this.stopResolve;
    const reject = this.stopReject;
    const onAutoStop = this.onAutoStop;
    const onAutoError = this.onAutoError;

    this.stopResolve = null;
    this.stopReject = null;
    this.onAutoStop = null;
    this.onAutoError = null;
    this.cleanupResources();

    if (wasCancelled) {
      return;
    }

    const blob = new Blob(chunks, { type: mimeType });
    if (blob.size === 0) {
      const error = createAudioError(
        'EMPTY_RECORDING',
        'De spraakopname was leeg. Spreek iets langer in en probeer opnieuw.',
      );
      if (reject) {
        reject(error);
      } else if (wasAutoStop) {
        onAutoError?.(error);
      }
      return;
    }

    if (blob.size > MAX_AUDIO_BYTES) {
      const error = createAudioError(
        'TOO_LARGE',
        'De spraakopname is te groot (max. 10 MB). Maak een kortere opname.',
      );
      if (reject) {
        reject(error);
      } else if (wasAutoStop) {
        onAutoError?.(error);
      }
      return;
    }

    try {
      const audioBase64 = await blobToBase64(blob);
      const result: AudioRecordingResult = {
        audioBase64,
        mimeType,
        durationMs,
        sizeBytes: blob.size,
      };
      if (resolve) {
        resolve(result);
      } else if (wasAutoStop) {
        onAutoStop?.(result);
      }
    } catch (err) {
      const error = mapMediaErrorToDutch(err);
      if (reject) {
        reject(error);
      } else if (wasAutoStop) {
        onAutoError?.(error);
      }
    }
  }

  private handleFinalizeError(error: AudioRecorderError): void {
    this.clearTimer();
    const reject = this.stopReject;
    const onAutoError = this.onAutoError;
    this.stopResolve = null;
    this.stopReject = null;
    this.onAutoStop = null;
    this.onAutoError = null;
    this.cleanupResources();
    if (reject) {
      reject(error);
    } else {
      onAutoError?.(error);
    }
  }

  private clearTimer(): void {
    if (this.autoStopTimer !== null) {
      clearTimeout(this.autoStopTimer);
      this.autoStopTimer = null;
    }
  }

  private cleanupResources(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    this.mediaRecorder = null;
    this.chunks = [];
  }
}

export function formatRecordingDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
