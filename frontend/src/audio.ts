// Cross-platform helpers to read audio file URI → base64 and to play base64 mp3.
import { Platform } from "react-native";

export async function uriToBase64(uri: string): Promise<string> {
  // Works for both web blob: URIs and native file:// URIs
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
  // Native iOS/Android records m4a by default via expo-audio HIGH_QUALITY.
  // Web uses MediaRecorder → webm/opus.
  return Platform.OS === "web" ? "webm" : "m4a";
}

// Play base64 mp3 on both web + native.
let nativePlayer: any = null;

export async function playBase64Mp3(b64: string): Promise<void> {
  if (!b64) return;
  if (Platform.OS === "web") {
    const audio = new Audio("data:audio/mp3;base64," + b64);
    await audio.play().catch(() => {});
    return;
  }
  try {
    const { createAudioPlayer } = await import("expo-audio");
    // Stop previous player
    try {
      nativePlayer?.remove?.();
    } catch {}
    nativePlayer = createAudioPlayer({ uri: "data:audio/mp3;base64," + b64 });
    nativePlayer.play();
  } catch (e) {
    console.warn("Native audio play failed", e);
  }
}
