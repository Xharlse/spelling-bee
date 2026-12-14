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
  let finals = '';
  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result[0]?.transcript ?? '';
      if (result.isFinal) finals += `${text} `;
      else interim += text;
    }
    onResult(`${finals}${interim}`.trim());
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

export function speak(text: string, rate = 0.92): boolean {
  if (!('speechSynthesis' in window) || !text.trim()) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = Math.min(1.4, Math.max(0.5, rate));
    utterance.pitch = 1;
    const voice = pickEnglishVoice();
    if (voice) utterance.voice = voice;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* ignore */
  }
}

export function spellAloud(word: string, rate = 0.72): boolean {
  const letters = word.replace(/[^A-Za-z]/g, '').toUpperCase().split('');
  if (!letters.length) return false;
  return speak(letters.join('. '), rate);
}
