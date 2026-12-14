/* Browser speech helpers: speechSynthesis for pronunciation and
   SpeechRecognition / webkitSpeechRecognition for listening. */

export interface RecognitionResultEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    [index: number]: { transcript: string };
  }>;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: RecognitionResultEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type RecognitionConstructor = new () => SpeechRecognitionLike;

export function getRecognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as RecognitionConstructor | undefined;
  return ctor ?? null;
}

export function recognitionSupported(): boolean {
  return getRecognitionConstructor() !== null;
}

export function createRecognition(onResult: (raw: string) => void, onError: (msg: string) => void, onEnd: () => void): SpeechRecognitionLike | null {
  const Ctor = getRecognitionConstructor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  // SpeechRecognitionEvent.results is a cumulative snapshot for the current
  // recognition session. Rebuild the transcript from that snapshot by index
  // instead of appending every event: appending is what made one answer
  // appear two or three times.
  const finalsByIndex = new Map<number, string>();
  const interimsByIndex = new Map<number, string>();
  rec.onresult = (event) => {
    for (const index of [...finalsByIndex.keys()]) {
      if (index >= event.results.length) finalsByIndex.delete(index);
    }
    for (const index of [...interimsByIndex.keys()]) {
      if (index >= event.results.length) interimsByIndex.delete(index);
    }
    for (let i = 0; i < event.results.length; i++) {
      const result = event.results[i];
      const text = (result[0]?.transcript ?? '').trim();
      if (result.isFinal) {
        finalsByIndex.set(i, text);
        interimsByIndex.delete(i);
      } else {
        interimsByIndex.set(i, text);
      }
    }
    const finalText = [...finalsByIndex.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text)
      .filter(Boolean)
      .join(' ');
    const interimText = [...interimsByIndex.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, text]) => text)
      .filter(Boolean)
      .join(' ');
    onResult([finalText, interimText].filter(Boolean).join(' ').trim());
  };
  rec.onerror = (event) => {
    const code = event.error ?? 'unknown';
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      onError('El navegador no dio permiso para usar el micrófono. Revisa el permiso de Safari o usa el dictado del teclado del iPad.');
    } else if (code === 'audio-capture') {
      onError('No se encontró un micrófono disponible en este dispositivo.');
    } else if (code === 'network') {
      onError('El reconocimiento de Safari necesita conexión a internet. Puedes seguir escribiendo tu respuesta.');
    } else if (code !== 'aborted' && code !== 'no-speech') {
      onError('No pude escuchar bien esa vez. Inténtalo otra vez o escribe tu respuesta abajo.');
    }
  };
  rec.onend = onEnd;
  return rec;
}

/** Estado de la voz en la plataforma. */
export type VoiceStatus = 'ok' | 'no-voices' | 'unsupported';

export function voiceStatus(): VoiceStatus {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return 'unsupported';
  try {
    return (window.speechSynthesis.getVoices?.() ?? []).length > 0 ? 'ok' : 'no-voices';
  } catch {
    return 'unsupported';
  }
}

function pickEnglishVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices?.() ?? [];
  if (!voices.length) return null;
  return (
    voices.find((v) => /^en[-_]US/i.test(v.lang) && /samantha|aria|google us/i.test(v.name)) ??
    voices.find((v) => /^en[-_]US/i.test(v.lang)) ??
    voices.find((v) => /^en/i.test(v.lang)) ??
    voices[0]
  );
}

// Keep the utterance alive: browsers can garbage-collect it mid-speech and
// fall silent when nothing else references it.
let activeUtterance: SpeechSynthesisUtterance | null = null;
// Invalidates utterances scheduled before a cancel(), so stopping speech and
// immediately starting the microphone cannot resurrect the old utterance.
let speakGeneration = 0;

/**
 * Speak English text. Returns false when the platform has no voices, which is
 * the common case on Linux without espeak-ng/speech-dispatcher and in some
 * Firefox builds.
 */
export function speak(text: string, rate = 0.92): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) return false;
  const synth = window.speechSynthesis;
  const voice = pickEnglishVoice();
  if (!voice) return false;

  try {
    if (synth.speaking || synth.pending) synth.cancel();
    if (synth.paused) synth.resume();
    const generation = ++speakGeneration;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = voice.lang || 'en-US';
    utterance.rate = Math.min(1.4, Math.max(0.5, rate));
    utterance.pitch = 1;
    utterance.volume = 1;
    utterance.voice = voice;
    activeUtterance = utterance;
    // Firefox can drop an utterance queued in the same tick as cancel().
    window.setTimeout(() => {
      if (generation !== speakGeneration) return;
      try {
        synth.speak(utterance);
      } catch {
        /* ignore */
      }
    }, 30);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  speakGeneration++;
  const hadActiveUtterance = activeUtterance !== null;
  try {
    if (hadActiveUtterance || window.speechSynthesis?.speaking || window.speechSynthesis?.pending) {
      window.speechSynthesis?.cancel();
    }
  } catch {
    /* ignore */
  }
  activeUtterance = null;
}

export function spellAloud(word: string, rate = 0.72): boolean {
  const letters = word.replace(/[^A-Za-z]/g, '').toUpperCase().split('');
  if (!letters.length) return false;
  return speak(letters.join('. '), rate);
}
