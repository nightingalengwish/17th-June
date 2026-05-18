// Cross-platform helpers to read audio file URI → base64 and play base64 mp3.
import { Platform } from "react-native";

export async function uriToBase64(uri: string): Promise<string> {
  const resp = await fetch(uri);
  const blob = await resp.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function audioFormatForPlatform(): string {
  return Platform.OS === "web" ? "webm" : "m4a";
}

// Keep a reference so we can stop the previous clip cleanly.
let webAudio: HTMLAudioElement | null = null;
let webObjectUrl: string | null = null;
let nativePlayer: any = null;

function b64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const len = bin.length;
  const arr = new Uint8Array(len);
  for (let i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

export async function playBase64Mp3(b64: string): Promise<void> {
  if (!b64) return;

  if (Platform.OS === "web") {
    try {
      // Stop any previous playback
      if (webAudio) {
        try { webAudio.pause(); } catch {}
        webAudio = null;
      }
      if (webObjectUrl) {
        try { URL.revokeObjectURL(webObjectUrl); } catch {}
        webObjectUrl = null;
      }
      const blob = b64ToBlob(b64, "audio/mpeg");
      webObjectUrl = URL.createObjectURL(blob);
      const audio = new Audio(webObjectUrl);
      webAudio = audio;
      await audio.play();
    } catch (e: any) {
      // Most likely autoplay-policy blocked. Surface a console warning so we can debug.
      console.warn("Web audio play failed:", e?.message || e);
    }
    return;
  }

  // Native — try expo-audio
  try {
    const { createAudioPlayer } = await import("expo-audio");
    try {
      nativePlayer?.remove?.();
    } catch {}
    nativePlayer = createAudioPlayer({ uri: "data:audio/mp3;base64," + b64 });
    nativePlayer.play();
  } catch (e: any) {
    console.warn("Native audio play failed:", e?.message || e);
  }
}
