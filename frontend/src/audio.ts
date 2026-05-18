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

// ---------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------
let webAudio: HTMLAudioElement | null = null;
let webObjectUrl: string | null = null;
let nativePlayer: any = null;
let nativeFileCounter = 0;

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
      audio.volume = 1.0;
      await audio.play();
    } catch (e: any) {
      console.warn("Web audio play failed:", e?.message || e);
    }
    return;
  }

  // Native — write base64 to a temp .mp3 file and play with expo-audio
  try {
    const FileSystem: any = await import("expo-file-system");
    const { createAudioPlayer, setAudioModeAsync } = await import("expo-audio");

    // Make sure playback works in silent mode
    try {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false } as any);
    } catch {}

    const dir =
      FileSystem.cacheDirectory ||
      FileSystem.documentDirectory ||
      FileSystem.Paths?.cache?.uri ||
      "";
    if (!dir) throw new Error("No FileSystem dir");
    nativeFileCounter += 1;
    const path = `${dir}nightingale_${Date.now()}_${nativeFileCounter}.mp3`;
    await FileSystem.writeAsStringAsync(path, b64, {
      encoding: FileSystem.EncodingType?.Base64 ?? "base64",
    });

    try {
      nativePlayer?.remove?.();
    } catch {}
    nativePlayer = createAudioPlayer({ uri: path });
    nativePlayer.volume = 1.0;
    nativePlayer.play();
  } catch (e: any) {
    console.warn("Native audio play failed:", e?.message || e);
  }
}
