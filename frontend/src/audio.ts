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

// ----- Native iOS / Android audio session helpers -----
// `allowsRecording: true` on iOS = playAndRecord category, which routes audio
// to the EARPIECE (not the loudspeaker) by default. We must switch the session
// back to playback mode before TTS plays.
export async function setNativeRecordingMode() {
  if (Platform.OS === "web") return;
  try {
    const { setAudioModeAsync } = await import("expo-audio");
    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: false,
    } as any);
  } catch (e) {
    console.warn("setNativeRecordingMode failed", e);
  }
}

export async function setNativePlaybackMode() {
  if (Platform.OS === "web") return;
  try {
    const { setAudioModeAsync } = await import("expo-audio");
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: false,
    } as any);
  } catch (e) {
    console.warn("setNativePlaybackMode failed", e);
  }
}

// ----- Playback -----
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

  // Native — force playback mode (speaker), write base64 to a temp .mp3, play
  try {
    await setNativePlaybackMode();
    const FileSystem: any = await import("expo-file-system/legacy");
    const { createAudioPlayer } = await import("expo-audio");

    const dir =
      FileSystem.cacheDirectory ||
      FileSystem.documentDirectory ||
      "";
    if (!dir) throw new Error("No FileSystem dir");
    nativeFileCounter += 1;
    const path = `${dir}nightingale_${Date.now()}_${nativeFileCounter}.mp3`;
    await FileSystem.writeAsStringAsync(path, b64, {
      encoding: FileSystem.EncodingType?.Base64 ?? "base64",
    });

    // CRITICAL: Release the previous player BEFORE creating a new one.
    // expo-audio holds an iOS audio session per player; failing to release
    // causes recording to silently fail after a few turns.
    try {
      if (nativePlayer) {
        try { nativePlayer.pause?.(); } catch {}
        try { nativePlayer.remove?.(); } catch {}
      }
    } catch {}
    nativePlayer = null;

    const player = createAudioPlayer({ uri: path });
    nativePlayer = player;
    player.volume = 1.0;
    player.play();

    // Auto-release the player when playback finishes so the audio session
    // is freed before the next record attempt.
    try {
      const off = player.addListener?.("playbackStatusUpdate", (s: any) => {
        if (s?.didJustFinish) {
          try { off?.remove?.(); } catch {}
          try { player.remove?.(); } catch {}
          if (nativePlayer === player) nativePlayer = null;
        }
      });
    } catch {}
  } catch (e: any) {
    console.warn("Native audio play failed:", e?.message || e);
  }
}

// Public helper — call this before starting a fresh recording to make sure
// any lingering native audio player has fully released the iOS audio session.
export async function releaseAudioPlayer() {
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
    } catch {}
    return;
  }
  try {
    if (nativePlayer) {
      try { nativePlayer.pause?.(); } catch {}
      try { nativePlayer.remove?.(); } catch {}
    }
    nativePlayer = null;
  } catch {}
}
