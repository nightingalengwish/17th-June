// Voice Activity Detection helpers.
// - Web path: Web Audio API AnalyserNode + MediaRecorder (most accurate)
// - Native path: expo-audio recorder metering polling
import { Platform } from "react-native";

export type VadEvents = {
  onSpeechStart?: () => void;
  onSpeechEnd?: (audioB64: string, format: string) => void;
  onLevel?: (rms: number) => void;
  onError?: (msg: string) => void;
};

export type VadOptions = {
  silenceMs?: number; // how long of silence to consider "end of utterance"
  minSpeechMs?: number; // ignore very short blips
  speechThreshold?: number; // 0..1 normalised RMS on web; on native we map metering
};

export class WebVAD {
  private stream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private rafId: number | null = null;
  private speaking = false;
  private speechStartedAt = 0;
  private silenceStartedAt = 0;
  private listening = false;
  private opts: Required<VadOptions>;
  private events: VadEvents;

  constructor(events: VadEvents, opts: VadOptions = {}) {
    this.events = events;
    this.opts = {
      silenceMs: opts.silenceMs ?? 1200,
      minSpeechMs: opts.minSpeechMs ?? 400,
      speechThreshold: opts.speechThreshold ?? 0.04,
    };
  }

  async start() {
    if (this.listening) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      this.stream = stream;
      // Audio analyser
      const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
      const ctx: AudioContext = new Ctx();
      this.audioCtx = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      this.analyser = analyser;

      // MediaRecorder collecting audio chunks continuously
      const mimes = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const mime = mimes.find((m) => (window as any).MediaRecorder?.isTypeSupported?.(m)) || "";
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      this.mediaRecorder = rec;
      this.chunks = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) this.chunks.push(ev.data);
      };
      rec.start(100); // 100ms timeslices so we always have data
      this.listening = true;
      this.tick();
    } catch (e: any) {
      this.events.onError?.(e?.message || "Mic start failed");
    }
  }

  private tick = () => {
    if (!this.listening || !this.analyser) return;
    const a = this.analyser;
    const buf = new Uint8Array(a.fftSize);
    a.getByteTimeDomainData(buf);
    // Compute RMS in [0..1]
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    this.events.onLevel?.(rms);

    const now = performance.now();
    if (rms > this.opts.speechThreshold) {
      this.silenceStartedAt = 0;
      if (!this.speaking) {
        this.speaking = true;
        this.speechStartedAt = now;
        this.chunks = []; // reset chunks so the clip starts fresh
        this.events.onSpeechStart?.();
      }
    } else if (this.speaking) {
      if (!this.silenceStartedAt) this.silenceStartedAt = now;
      const speechDur = now - this.speechStartedAt;
      const silenceDur = now - this.silenceStartedAt;
      if (silenceDur > this.opts.silenceMs && speechDur > this.opts.minSpeechMs) {
        // Utterance ended → flush
        this.flush();
      }
    }
    this.rafId = requestAnimationFrame(this.tick);
  };

  private async flush() {
    if (!this.speaking) return;
    this.speaking = false;
    this.silenceStartedAt = 0;
    // Pause briefly to avoid capturing AI's audio: stop recorder, then immediately restart
    const rec = this.mediaRecorder;
    if (!rec) return;
    const blob: Blob = await new Promise((resolve) => {
      rec.onstop = () => {
        const b = new Blob(this.chunks.slice(), { type: this.chunks[0]?.type || "audio/webm" });
        resolve(b);
      };
      rec.stop();
    });
    this.chunks = [];
    const b64 = await blobToBase64(blob);
    this.events.onSpeechEnd?.(b64, "webm");
    // restart recorder in case caller wants to keep listening
    try {
      const stream = this.stream;
      if (stream && this.listening) {
        const mime = rec.mimeType || "";
        const newRec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        this.mediaRecorder = newRec;
        newRec.ondataavailable = (ev) => {
          if (ev.data.size > 0) this.chunks.push(ev.data);
        };
        newRec.start(100);
      }
    } catch (e) {
      console.warn("VAD restart failed", e);
    }
  }

  pause() {
    // Stop polling and recording but keep the stream alive for fast resume
    this.listening = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    try {
      this.mediaRecorder?.stop();
    } catch {}
    this.chunks = [];
    this.speaking = false;
  }

  async resume() {
    if (!this.stream) return this.start();
    this.listening = true;
    try {
      const mime = this.mediaRecorder?.mimeType || "";
      const rec = mime ? new MediaRecorder(this.stream, { mimeType: mime }) : new MediaRecorder(this.stream);
      this.mediaRecorder = rec;
      this.chunks = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) this.chunks.push(ev.data);
      };
      rec.start(100);
      this.tick();
    } catch (e: any) {
      this.events.onError?.(e?.message || "VAD resume failed");
    }
  }

  stop() {
    this.listening = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    try { this.mediaRecorder?.stop(); } catch {}
    try { this.stream?.getTracks().forEach((t) => t.stop()); } catch {}
    try { this.audioCtx?.close(); } catch {}
    this.mediaRecorder = null;
    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
    this.chunks = [];
    this.speaking = false;
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => {
      const res = r.result as string;
      const i = res.indexOf(",");
      resolve(i >= 0 ? res.slice(i + 1) : res);
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Re-export utilities so callers don't need to know the platform
export function isHandsFreeSupported(): boolean {
  return Platform.OS === "web" && typeof (window as any).MediaRecorder !== "undefined";
}
