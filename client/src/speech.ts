const CHILD_VOICE_RE = /\b(ana|maisie)\b/i;
const APPLE_FRIENDLY_FEMALE_RE = /\b(ava|zoe|nicky)\b/i;
const MS_NATURAL_FEMALE_RE = /\b(jenny|aria|emma|michelle|sara|libby|sonia|natasha)\b/i;
const GOOD_FEMALE_RE = /\b(google us english|samantha|karen|moira|tessa|victoria|kathy|zira|hazel|susan|catherine)\b/i;
const PENALIZED_VOICE_RE =
  /\b(david|mark|guy|george|daniel|fred|alex|ralph|reed|rocko|eddy|flo|sandy|shelley|grandpa|junior|albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox)\b/i;

function scoreEnglishVoice(v: SpeechSynthesisVoice): number {
  const name = v.name || '';
  let score = 0;

  if (CHILD_VOICE_RE.test(name)) {
    score += 100;
  } else if (APPLE_FRIENDLY_FEMALE_RE.test(name)) {
    score += 90;
  } else if (MS_NATURAL_FEMALE_RE.test(name)) {
    score += 85;
  } else if (/google us english/i.test(name)) {
    score += 75;
  } else if (GOOD_FEMALE_RE.test(name)) {
    score += 65;
  }

  if (/\b(natural|enhanced|premium)\b/i.test(name)) {
    score += 15;
  }

  if (/^en[-_]US$/i.test(v.lang)) {
    score += 8;
  } else if (/^en[-_](AU|GB)$/i.test(v.lang)) {
    score += 5;
  }

  if (PENALIZED_VOICE_RE.test(name)) {
    score -= 80;
  }

  return score;
}

export function pickCuteEnglishVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const englishVoices = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  if (englishVoices.length === 0) return null;

  let best: SpeechSynthesisVoice = englishVoices[0];
  let bestScore = scoreEnglishVoice(best);

  for (let i = 1; i < englishVoices.length; i++) {
    const candidate = englishVoices[i];
    const s = scoreEnglishVoice(candidate);
    if (s > bestScore) {
      best = candidate;
      bestScore = s;
    }
  }

  return best;
}

let cachedVoice: SpeechSynthesisVoice | null = null;
let voicesListenerRegistered = false;

function refreshVoiceCache(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) {
    cachedVoice = pickCuteEnglishVoice(voices);
  }
  return cachedVoice;
}

function getCachedVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  if (!voicesListenerRegistered && typeof window.speechSynthesis.addEventListener === 'function') {
    voicesListenerRegistered = true;
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      refreshVoiceCache();
    });
  }
  return refreshVoiceCache() ?? cachedVoice;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshVoiceCache();
  if (typeof window.speechSynthesis.addEventListener === 'function') {
    voicesListenerRegistered = true;
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      refreshVoiceCache();
    });
  }
}

function speakWithBrowserFallback(trimmed: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(trimmed);
  const voice = getCachedVoice();
  if (voice) {
    utter.voice = voice;
  }
  utter.lang = voice?.lang || 'en-US';
  utter.rate = 0.9;
  utter.pitch = 1.0;
  window.speechSynthesis.speak(utter);
}

let sharedAudio: HTMLAudioElement | null = null;
let playSeq = 0;

export function speakEnglish(text: string): void {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  if (!trimmed || typeof window === 'undefined') return;

  const seq = ++playSeq;
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }

  if (typeof Audio === 'undefined') {
    speakWithBrowserFallback(trimmed);
    return;
  }

  if (!sharedAudio) {
    sharedAudio = new Audio();
  }
  const audio = sharedAudio;
  audio.onerror = null;
  audio.pause();
  audio.preload = 'auto';
  audio.playbackRate = 1.0;
  audio.src = `/api/kid/tts?text=${encodeURIComponent(trimmed)}`;

  audio.onerror = () => {
    if (seq === playSeq) {
      speakWithBrowserFallback(trimmed);
    }
  };

  try {
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        if (seq !== playSeq) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        speakWithBrowserFallback(trimmed);
      });
    }
  } catch {
    if (seq === playSeq) {
      speakWithBrowserFallback(trimmed);
    }
  }
}
