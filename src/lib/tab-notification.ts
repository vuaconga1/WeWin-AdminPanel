"use client";

const ALERT_TITLE = "🔴 Bạn có thông báo mới";
const CHIME_GAP_MS = 1_500;

// One audio context per document, including across soft navigation.
let audio: AudioContext | undefined;
function prepareAudio() {
  try {
    if (!audio || audio.state === "closed") audio = new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
  } catch {
    // Browser autoplay settings must never prevent the visual notification.
  }
}

function chime(userId: string) {
  if (!audio) prepareAudio();
  const context = audio;
  if (context?.state !== "running") return;
  const key = `wewin:notice-chime:${userId}`;
  const play = () => {
    if (context.state !== "running") return;
    try {
      const now = Date.now();
      if (now - Number(localStorage.getItem(key)) < CHIME_GAP_MS) return;
      localStorage.setItem(key, String(now));
    } catch {
      // Private browsing may disable shared storage.
    }
    const start = context.currentTime;
    const gain = context.createGain();
    gain.connect(context.destination);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.13, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.72);
    const tone = context.createOscillator();
    tone.frequency.value = 1174.66;
    tone.connect(gain);
    tone.start(start);
    tone.stop(start + 0.75);
    tone.onended = () => gain.disconnect();
  };
  // Tabs may receive the same push at the same instant.
  if (navigator.locks) void navigator.locks.request(key, play).catch(() => {});
  else play();
}

export function installTabNotification(userId: string) {
  let originalTitle: string | undefined;
  let timer: number | undefined;
  let lastSound = 0;

  function restore() {
    window.clearTimeout(timer);
    if (originalTitle !== undefined && document.title === ALERT_TITLE) {
      document.title = originalTitle;
    }
    originalTitle = undefined;
  }

  function onReturn() {
    if (!document.hidden && document.hasFocus()) restore();
    else window.clearTimeout(timer);
  }

  function onInteraction() {
    prepareAudio();
    restore();
  }

  window.addEventListener("pointerdown", onInteraction, true);
  window.addEventListener("keydown", onInteraction, true);
  window.addEventListener("click", prepareAudio, true);
  window.addEventListener("focus", onReturn);
  window.addEventListener("blur", onReturn);
  document.addEventListener("visibilitychange", onReturn);

  return {
    show() {
      if (document.title !== ALERT_TITLE) originalTitle = document.title;
      document.title = ALERT_TITLE;
      window.clearTimeout(timer);
      if (!document.hidden && document.hasFocus()) timer = window.setTimeout(restore, 8_000);
      const now = Date.now();
      if (now - lastSound >= CHIME_GAP_MS) {
        lastSound = now;
        chime(userId);
      }
    },
    dispose() {
      restore();
      window.removeEventListener("pointerdown", onInteraction, true);
      window.removeEventListener("keydown", onInteraction, true);
      window.removeEventListener("click", prepareAudio, true);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("blur", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    },
  };
}
