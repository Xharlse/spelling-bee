import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildGlobalReviewWords,
  cleanAnswer,
  compareSpelling,
  emptyStat,
  lettersOnly,
  normalizeSpokenSpelling,
  parseSpellingBeeVoice,
  parseWordList,
  shuffledUniqueWords,
  sortWordsForReview,
  uniqueWords,
  type LetterComparison,
  type StatsMap,
} from './lib/spelling';
import { SCHOOL_WORDS } from './lib/wordlist';
import {
  createRecognition,
  recognitionSupported,
  speak,
  spellAloud,
  stopSpeaking,
  voiceStatus,
  type SpeechRecognitionLike,
  type VoiceStatus,
} from './lib/speech';
import './App.css';

const STORAGE_KEY = 'spelling-bee-pwa-v5';
const LEGACY_KEYS = ['spelling-bee-pwa-v1', 'spelling-bee-pwa-v2', 'spelling-bee-pwa-v3', 'spelling-bee-pwa-v4'];

interface StoredState {
  words: string[];
  stats: StatsMap;
  speedRate: number;
}

function loadStored(): StoredState {
  for (const key of [STORAGE_KEY, ...LEGACY_KEYS]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<StoredState>;
      if (Array.isArray(parsed.words) && parsed.words.length) {
        return {
          words: uniqueWords(parsed.words),
          stats: parsed.stats ?? {},
          speedRate: typeof parsed.speedRate === 'number' ? parsed.speedRate : 0.9,
        };
      }
    } catch {
      /* try the next key */
    }
  }
  return { words: SCHOOL_WORDS, stats: {}, speedRate: 0.9 };
}

type Screen = 'home' | 'practice' | 'done';
type Phase = 'main' | 'review';
type Outcome = 'first' | 'hint' | 'wrong';
type ListenTarget = 'practice' | 'test' | null;

const SPEEDS = [
  { label: 'Slow', rate: 0.68 },
  { label: 'Normal', rate: 0.9 },
  { label: 'Fast', rate: 1.08 },
];

function countOutcome(map: ReadonlyMap<string, Outcome>, outcome: Outcome): number {
  let count = 0;
  for (const value of map.values()) if (value === outcome) count++;
  return count;
}

export default function App() {
  const initial = useMemo(() => loadStored(), []);
  const [words, setWords] = useState<string[]>(initial.words);
  const [stats, setStats] = useState<StatsMap>(initial.stats);
  const [speedRate, setSpeedRate] = useState(initial.speedRate);

  const [screen, setScreen] = useState<Screen>('home');
  const [phase, setPhase] = useState<Phase>('main');
  const [queue, setQueue] = useState<string[]>([]);
  const [index, setIndex] = useState(0);

  // Per-session accounting. A word is "shown" the moment it is presented,
  // which is deliberately separate from whether it gets answered.
  const [mainShownKeys, setMainShownKeys] = useState<Set<string>>(new Set());
  const [mainOutcomes, setMainOutcomes] = useState<Map<string, Outcome>>(new Map());
  const [skippedMainKeys, setSkippedMainKeys] = useState<Set<string>>(new Set());
  const [reviewShownKeys, setReviewShownKeys] = useState<Set<string>>(new Set());
  const [reviewOutcomes, setReviewOutcomes] = useState<Map<string, Outcome>>(new Map());
  const [skippedReviewKeys, setSkippedReviewKeys] = useState<Set<string>>(new Set());
  const [latestOutcomes, setLatestOutcomes] = useState<Map<string, Outcome>>(new Map());
  const [stopped, setStopped] = useState(false);
  const [shownOrder, setShownOrder] = useState<Map<string, number>>(new Map());
  const shownOrderRef = useRef<Map<string, number>>(new Map());
  const nextShownOrderRef = useRef(0);

  const [answer, setAnswer] = useState('');
  const [rawHeard, setRawHeard] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [hintUsed, setHintUsed] = useState(false);
  const [checked, setChecked] = useState<LetterComparison | null>(null);
  const [message, setMessage] = useState('');

  const [testRaw, setTestRaw] = useState('');
  const [testLetters, setTestLetters] = useState('');
  const [importText, setImportText] = useState('');
  const [parentMsg, setParentMsg] = useState('');

  const [listening, setListening] = useState(false);
  const [listenTarget, setListenTarget] = useState<ListenTarget>(null);
  const [voiceSupported] = useState(() => recognitionSupported());
  const [voiceState, setVoiceState] = useState<VoiceStatus>(() => voiceStatus());

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const listenTargetRef = useRef<ListenTarget>(null);
  const rawRef = useRef('');
  const currentWordRef = useRef('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const listWords = useMemo(() => uniqueWords(words), [words]);
  const currentWord = queue[index] ?? '';
  const isReviewPhase = phase === 'review';

  useEffect(() => {
    currentWordRef.current = currentWord;
  }, [currentWord]);

  // Persist locally and retire older storage keys from earlier versions.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ words, stats, speedRate } satisfies StoredState));
      for (const key of LEGACY_KEYS) localStorage.removeItem(key);
    } catch {
      /* storage unavailable */
    }
  }, [words, stats, speedRate]);

  // Track whether this browser/device actually has English voices.
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const refresh = () => setVoiceState(voiceStatus());
    refresh();
    const synth = window.speechSynthesis;
    synth.addEventListener?.('voiceschanged', refresh);
    const timers = [400, 1200, 3000].map((ms) => window.setTimeout(refresh, ms));
    return () => {
      synth.removeEventListener?.('voiceschanged', refresh);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  useEffect(
    () => () => {
      try {
        recRef.current?.abort();
      } catch {
        /* already stopped */
      }
      stopSpeaking();
    },
    [],
  );

  const masteredCount = listWords.filter((w) => (stats[lettersOnly(w)]?.streak ?? 0) >= 3).length;
  const globalReviewCount = listWords.filter((w) => {
    const s = stats[lettersOnly(w)];
    return s && s.attempts > 0 && (s.lastWrong || s.streak === 0);
  }).length;
  const seenCount = listWords.filter((w) => (stats[lettersOnly(w)]?.attempts ?? 0) > 0).length;
  const globalReviewWords = useMemo(
    () => buildGlobalReviewWords(listWords, stats),
    [listWords, stats],
  );

  const phaseTotalCount = isReviewPhase ? queue.length : listWords.length;
  const phaseShownCount = isReviewPhase ? reviewShownKeys.size : mainShownKeys.size;
  const phaseOutcomes = isReviewPhase ? reviewOutcomes : mainOutcomes;
  const phaseFirstCount = countOutcome(phaseOutcomes, 'first');
  const phaseHintCount = countOutcome(phaseOutcomes, 'hint');
  const phaseWrongCount = countOutcome(phaseOutcomes, 'wrong');
  const phaseSkippedCount = isReviewPhase ? skippedReviewKeys.size : skippedMainKeys.size;
  const phaseRemainingCount = Math.max(0, phaseTotalCount - phaseShownCount);

  const priorityWords = useMemo(() => {
    const wrong = listWords.filter((w) => latestOutcomes.get(lettersOnly(w)) === 'wrong');
    return sortWordsForReview(wrong, stats, shownOrder);
  }, [listWords, latestOutcomes, stats, shownOrder]);

  const skippedWords = useMemo(() => {
    const skipped = new Set([...skippedMainKeys, ...skippedReviewKeys]);
    return listWords
      .filter((w) => skipped.has(lettersOnly(w)))
      .sort(
        (a, b) =>
          (shownOrder.get(lettersOnly(a)) ?? 0) -
          (shownOrder.get(lettersOnly(b)) ?? 0),
      );
  }, [listWords, skippedMainKeys, skippedReviewKeys, shownOrder]);

  function trySpeak(text: string, rate = speedRate): boolean {
    if (!text) return false;
    const ok = speak(text, rate);
    if (!ok) {
      setMessage(
        voiceState === 'unsupported'
          ? 'Este navegador no tiene síntesis de voz. La palabra no se puede escuchar aquí; usa Safari en el iPad o escribe las letras.'
          : voiceState === 'no-voices'
            ? 'Este dispositivo o navegador no tiene voces en inglés activas. En Linux instala espeak-ng o speech-dispatcher; en el iPad revisa las voces en Ajustes.'
            : 'No se pudo reproducir la voz en este navegador.',
      );
    }
    return ok;
  }

  function voiceNoticeFor(raw: string, word: string): string {
    if (!raw.trim()) return '';
    const parsed = parseSpellingBeeVoice(raw, word);
    if (parsed.extractedSpelling) {
      return parsed.format === 'word-letters-word'
        ? 'Se escuchó: palabra → letras → palabra. Revisa tu deletreo.'
        : 'Se escucharon letras. Revisa tu deletreo antes de comprobar.';
    }
    if (parsed.heardWordOnly) {
      return 'Escuché la palabra completa, pero no el deletreo. Di la palabra, luego cada letra, y repite la palabra al final.';
    }
    return 'No reconocí letras claras. Inténtalo otra vez o escribe tu respuesta abajo.';
  }

  function stopListening(notify = false) {
    const rec = recRef.current;
    const target = listenTargetRef.current;
    recRef.current = null;
    listenTargetRef.current = null;
    setListening(false);
    setListenTarget(null);
    if (notify && target === 'practice') {
      setVoiceNotice(voiceNoticeFor(rawRef.current, currentWordRef.current));
    }
    try {
      rec?.stop();
    } catch {
      /* already stopped */
    }
  }

  function startListening(target: Exclude<ListenTarget, null>) {
    if (listening) {
      stopListening(true);
      return;
    }
    stopSpeaking();
    setMessage('');

    if (target === 'practice') {
      rawRef.current = '';
      setRawHeard('');
      setAnswer('');
      setVoiceNotice('');
    } else {
      setTestRaw('');
      setTestLetters('');
    }

    let rec: SpeechRecognitionLike | null = null;
    rec = createRecognition(
      (raw) => {
        rawRef.current = raw;
        if (target === 'test') {
          setTestRaw(raw);
          setTestLetters(normalizeSpokenSpelling(raw));
          return;
        }
        setRawHeard(raw);
        const parsed = parseSpellingBeeVoice(raw, currentWordRef.current);
        setAnswer(parsed.extractedSpelling);
      },
      (msg) => {
        if (recRef.current !== rec) return;
        recRef.current = null;
        listenTargetRef.current = null;
        setListening(false);
        setListenTarget(null);
        setMessage(msg);
      },
      () => {
        if (recRef.current !== rec) return;
        recRef.current = null;
        listenTargetRef.current = null;
        setListening(false);
        setListenTarget(null);
        if (target === 'practice') {
          setVoiceNotice(voiceNoticeFor(rawRef.current, currentWordRef.current));
        }
      },
    );

    if (!rec) {
      setMessage(
        'Este navegador no ofrece reconocimiento de voz integrado. En el iPad puedes tocar el micrófono del teclado cuando el campo de respuesta esté activo, o escribir las letras.',
      );
      return;
    }
    recRef.current = rec;
    listenTargetRef.current = target;
    setListening(true);
    setListenTarget(target);
    try {
      rec.start();
    } catch {
      recRef.current = null;
      listenTargetRef.current = null;
      setListening(false);
      setListenTarget(null);
      setMessage('No se pudo iniciar el micrófono. Toca el botón otra vez o escribe tu respuesta.');
    }
  }

  function resetPrompt() {
    setAnswer('');
    setRawHeard('');
    rawRef.current = '';
    setVoiceNotice('');
    setHintUsed(false);
    setChecked(null);
  }

  function rememberShownOrder(word: string) {
    const key = lettersOnly(word);
    if (!shownOrderRef.current.has(key)) {
      shownOrderRef.current.set(key, nextShownOrderRef.current);
      nextShownOrderRef.current++;
      setShownOrder(new Map(shownOrderRef.current));
    }
  }

  function markShown(word: string, review: boolean) {
    if (!word) return;
    rememberShownOrder(word);
    const key = lettersOnly(word);
    if (review) {
      setReviewShownKeys((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    } else {
      setMainShownKeys((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    }
  }

  function clearSessionState() {
    shownOrderRef.current = new Map();
    nextShownOrderRef.current = 0;
    setShownOrder(new Map());
    setMainShownKeys(new Set());
    setMainOutcomes(new Map());
    setSkippedMainKeys(new Set());
    setReviewShownKeys(new Set());
    setReviewOutcomes(new Map());
    setSkippedReviewKeys(new Set());
    setLatestOutcomes(new Map());
    setStopped(false);
  }

  function startMainPractice() {
    const shuffled = shuffledUniqueWords(listWords);
    if (!shuffled.length) return;
    stopListening(false);
    stopSpeaking();
    clearSessionState();

    const first = shuffled[0];
    rememberShownOrder(first);
    setPhase('main');
    setQueue(shuffled);
    setIndex(0);
    setMainShownKeys(new Set([lettersOnly(first)]));
    resetPrompt();
    setScreen('practice');
    // Speak inside the tap so Safari/Firefox accept the audio gesture.
    trySpeak(first, speedRate);
  }

  function startReviewSession(wordsToReview: string[]) {
    const list = uniqueWords(wordsToReview);
    if (!list.length) return;
    stopListening(false);
    stopSpeaking();
    for (const word of list) rememberShownOrder(word);

    setPhase('review');
    setQueue(list);
    setIndex(0);
    setReviewShownKeys(new Set([lettersOnly(list[0])]));
    setReviewOutcomes(new Map());
    setSkippedReviewKeys(new Set());
    setStopped(false);
    resetPrompt();
    setScreen('practice');
    trySpeak(list[0], speedRate);
  }

  function updateGlobalStat(word: string, correct: boolean) {
    const key = lettersOnly(word);
    setStats((prev) => {
      const old = prev[key] ?? emptyStat();
      return {
        ...prev,
        [key]: {
          attempts: old.attempts + 1,
          correct: old.correct + (correct ? 1 : 0),
          streak: correct ? old.streak + 1 : 0,
          lastWrong: !correct,
          lastSeen: new Date().toISOString(),
        },
      };
    });
  }

  function recordOutcome(word: string, outcome: Outcome) {
    const key = lettersOnly(word);
    setLatestOutcomes((prev) => new Map(prev).set(key, outcome));
    if (phase === 'review') {
      setReviewOutcomes((prev) => new Map(prev).set(key, outcome));
    } else {
      setMainOutcomes((prev) => new Map(prev).set(key, outcome));
    }
  }

  function checkAnswer() {
    if (!currentWord || checked || !cleanAnswer(answer)) return;
    stopListening(false);
    const comparison = compareSpelling(currentWord, answer);
    const outcome: Outcome = !comparison.ok ? 'wrong' : hintUsed ? 'hint' : 'first';
    setChecked(comparison);
    recordOutcome(currentWord, outcome);
    updateGlobalStat(currentWord, comparison.ok);
  }

  function nextWord() {
    stopListening(false);
    stopSpeaking();
    resetPrompt();

    if (index + 1 < queue.length) {
      const upcoming = queue[index + 1];
      setIndex(index + 1);
      markShown(upcoming, isReviewPhase);
      trySpeak(upcoming, speedRate);
      return;
    }

    if (!isReviewPhase) {
      const wrongWords = listWords.filter((w) => mainOutcomes.get(lettersOnly(w)) === 'wrong');
      if (wrongWords.length) {
        startReviewSession(sortWordsForReview(wrongWords, stats, shownOrderRef.current));
        return;
      }
    }

    setStopped(false);
    setScreen('done');
  }

  function stopPractice() {
    stopListening(false);
    stopSpeaking();
    if (currentWord && !checked) {
      const key = lettersOnly(currentWord);
      if (isReviewPhase) {
        setSkippedReviewKeys((prev) => new Set(prev).add(key));
      } else {
        setSkippedMainKeys((prev) => new Set(prev).add(key));
      }
    }
    setStopped(true);
    setScreen('done');
  }

  function goHome() {
    stopListening(false);
    stopSpeaking();
    setScreen('home');
  }

  function importWords(mode: 'replace' | 'append') {
    const parsed = parseWordList(importText);
    if (!parsed.length) {
      setParentMsg('No encontré palabras válidas. Pega una palabra por línea, separadas por comas o espacios.');
      return;
    }
    if (mode === 'replace') {
      setWords(parsed);
      setParentMsg(`Lista reemplazada: ${parsed.length} palabras.`);
    } else {
      const merged = uniqueWords([...listWords, ...parsed]);
      setWords(merged);
      setParentMsg(`Palabras agregadas. Ahora hay ${merged.length} en total.`);
    }
    setImportText('');
  }

  async function importFile(file: File) {
    try {
      const parsed = parseWordList(await file.text());
      if (!parsed.length) {
        setParentMsg('Ese archivo no contiene palabras reconocibles.');
        return;
      }
      setWords(parsed);
      setParentMsg(`Archivo cargado: ${parsed.length} palabras.`);
    } catch {
      setParentMsg('No se pudo leer el archivo.');
    }
  }

  function exportData() {
    const payload = JSON.stringify({ words: listWords, stats, exportedAt: new Date().toISOString() }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spelling-bee-progress.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  const currentOutcome: Outcome | null = !checked
    ? null
    : !checked.ok
      ? 'wrong'
      : hintUsed
        ? 'hint'
        : 'first';

  const maskedHint = currentWord
    ? `${currentWord.slice(0, 1)}${'·'.repeat(Math.max(0, lettersOnly(currentWord).length - 1))}`
    : '';

  const nextButtonLabel = (() => {
    if (index + 1 < queue.length) return 'Next word →';
    if (!isReviewPhase && countOutcome(mainOutcomes, 'wrong') > 0) return 'Start review 🔁';
    return 'See my results ⭐';
  })();

  const [showInstallHint, setShowInstallHint] = useState(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches === true || nav.standalone === true;
    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let dismissed = false;
    try {
      dismissed = localStorage.getItem('spelling-bee-install-hint') === 'dismissed';
    } catch {
      /* storage unavailable */
    }
    return isIOS && !standalone && !dismissed;
  });

  function dismissInstallHint() {
    setShowInstallHint(false);
    try {
      localStorage.setItem('spelling-bee-install-hint', 'dismissed');
    } catch {
      /* storage unavailable */
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="bee-badge" aria-hidden="true">🐝</span>
          <div>
            <strong>Spelling Bee</strong>
            <span>3rd grade · Colegio Regional Bilingüe</span>
          </div>
        </div>
        {screen === 'practice' && (
          <button type="button" className="stop-btn" onClick={stopPractice}>⏹ Stop practice</button>
        )}
        {screen === 'done' && (
          <button type="button" className="ghost-btn" onClick={goHome}>⌂ Home</button>
        )}
      </header>

      {message && (
        <div className="notice" role="alert">
          <span>{message}</span>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setMessage('')}>×</button>
        </div>
      )}

      {showInstallHint && screen === 'home' && (
        <div className="install-hint">
          <span className="install-icon" aria-hidden="true">⎋</span>
          <div>
            <strong>Add it to the home screen</strong>
            <p>
              Toca <b>Compartir</b> en Safari y elige <b>Añadir a pantalla de inicio</b>.
              Después ábrela desde el icono: se verá a pantalla completa, como una app.
            </p>
          </div>
          <button type="button" aria-label="Ocultar esta sugerencia" onClick={dismissInstallHint}>×</button>
        </div>
      )}

      {screen === 'home' && (
        <main className="home-grid">
          <section className="hero card">
            <div className="hero-bee" aria-hidden="true">🐝</div>
            <h1>Listen. Spell. Shine.</h1>
            <p>
              Escucha la palabra, di la palabra, deletéala letra por letra y vuelve a decirla.
              La app revisa lo que entendió antes de comprobar tu respuesta.
            </p>
            <div className="hero-stats" aria-label="Tu progreso">
              <div><strong>{listWords.length}</strong><span>words in list</span></div>
              <div><strong>{seenCount}</strong><span>practiced</span></div>
              <div><strong>{masteredCount}</strong><span>mastered ⭐</span></div>
              <div><strong>{globalReviewCount}</strong><span>to review</span></div>
            </div>
          </section>

          <section className="card setup-card">
            <h2>Start practice</h2>
            <p className="card-help">
              Todas las palabras, en orden aleatorio y sin repetir. Puedes detener la práctica cuando quieras.
            </p>

            <p className="card-help">Velocidad de la voz</p>
            <div className="chip-row" role="group" aria-label="Velocidad de voz">
              {SPEEDS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  className={speedRate === s.rate ? 'chip active' : 'chip'}
                  onClick={() => setSpeedRate(s.rate)}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <button type="button" className="primary-btn big" onClick={startMainPractice} disabled={!listWords.length}>
              ▶ Start practice · {listWords.length} words
            </button>

            {globalReviewWords.length > 0 && (
              <button type="button" className="secondary-btn" onClick={() => startReviewSession(globalReviewWords)}>
                🔁 Practice my review words first ({globalReviewWords.length})
              </button>
            )}

            {voiceState === 'no-voices' && (
              <p className="voice-warning" role="status">
                🔊 No hay voces en inglés activas en este navegador/dispositivo. En Firefox sobre Linux instala
                <b> espeak-ng</b> o <b>speech-dispatcher</b>; en el iPad la voz de Safari ya viene incluida.
              </p>
            )}
            {voiceState === 'unsupported' && (
              <p className="voice-warning" role="status">
                🔊 Este navegador no ofrece síntesis de voz. En el iPad usa Safari para escuchar las palabras.
              </p>
            )}
            {!voiceSupported && (
              <p className="voice-warning" role="status">
                🎤 Este navegador no tiene reconocimiento de voz integrado. En el iPad, toca el micrófono del
                teclado sobre el campo de respuesta o escribe las letras.
              </p>
            )}
          </section>

          <section className="card voice-test-card">
            <h2>🎤 Voice test <span className="mini-note">prueba rápida en este iPad</span></h2>
            <p className="card-help">
              Prueba el formato completo: “answer, A, N, S, W, E, R, answer”.
              Revisa si se entiende una sola vez y si las letras quedan bien.
            </p>
            <div className="voice-test-actions">
              <button
                type="button"
                className={listening && listenTarget === 'test' ? 'mic-btn listening' : 'mic-btn'}
                onClick={() => startListening('test')}
                aria-pressed={listening && listenTarget === 'test'}
              >
                {listening && listenTarget === 'test' ? '■ Stop' : '🎤 Tap & spell'}
              </button>
              <button type="button" className="secondary-btn" onClick={() => trySpeak('Spelling bee practice. Your word is elephant.', speedRate)}>
                🔊 Test English voice
              </button>
            </div>
            {listening && listenTarget === 'test' && (
              <p className="listening-note" aria-live="polite">Listening… di la palabra, deletrea y repítela.</p>
            )}
            <label className="field-label" htmlFor="test-input">Lo que entendió (puedes corregirlo)</label>
            <input
              id="test-input"
              className="answer-input test-input"
              value={testLetters}
              onChange={(e) => setTestLetters(cleanAnswer(e.target.value))}
              placeholder="A N S W E R"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
            />
            {testRaw && <p className="raw-heard">Heard: <span lang="en">{testRaw}</span></p>}
          </section>

          <details className="card parent-card">
            <summary>👨‍👩‍👧 Parent tools — words & progress</summary>
            <p className="card-help">
              Pega la lista de la escuela (una palabra por línea, separadas por comas o espacios) o carga un archivo .txt/.csv.
              El progreso se guarda solo en este iPad.
            </p>
            <textarea
              className="word-textarea"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'elephant\nbecause\nWednesday\n…'}
              rows={5}
              aria-label="Pegar lista de palabras"
            />
            <div className="parent-actions">
              <button type="button" className="secondary-btn" onClick={() => importWords('replace')}>Replace list</button>
              <button type="button" className="secondary-btn" onClick={() => importWords('append')}>Add to current list</button>
              <button type="button" className="secondary-btn" onClick={() => fileRef.current?.click()}>Open .txt / .csv file</button>
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.csv,.text/plain"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importFile(f);
                  e.target.value = '';
                }}
              />
            </div>
            <div className="parent-actions">
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  setWords(SCHOOL_WORDS);
                  setParentMsg(`${SCHOOL_WORDS.length} school words restored.`);
                }}
              >
                Restore school list
              </button>
              <button type="button" className="ghost-btn" onClick={exportData}>Export progress (.json)</button>
              <button
                type="button"
                className="ghost-btn danger"
                onClick={() => {
                  if (window.confirm('¿Borrar todo el progreso guardado en este iPad?')) {
                    setStats({});
                    clearSessionState();
                    setQueue([]);
                    setIndex(0);
                    setPhase('main');
                    setParentMsg('Progress cleared.');
                  }
                }}
              >
                Reset progress
              </button>
            </div>
            {parentMsg && <p className="parent-msg" role="status">{parentMsg}</p>}
            <p className="privacy-note">
              La app no guarda audios. El reconocimiento de Safari puede usar un servicio del navegador y necesitar internet;
              el progreso y la lista permanecen en este dispositivo.
            </p>
          </details>
        </main>
      )}

      {screen === 'practice' && (
        <main className="practice-wrap">
          <div className="practice-top">
            <span>
              {isReviewPhase ? 'Review' : 'Word'} {Math.min(index + 1, Math.max(phaseTotalCount, 1))} of {phaseTotalCount}
            </span>
            <span className="score-pill">⭐ First try: {phaseFirstCount}/{phaseOutcomes.size}</span>
            <button type="button" className="stop-btn" onClick={stopPractice}>⏹ Stop</button>
          </div>

          <div className="session-counters" aria-label="Contadores de la práctica">
            <span className="counter-chip neutral">👁 Shown {phaseShownCount}/{phaseTotalCount}</span>
            <span className="counter-chip good">✅ First try {phaseFirstCount}</span>
            <span className="counter-chip hint">💡 With hint {phaseHintCount}</span>
            <span className="counter-chip bad">❌ Wrong {phaseWrongCount}</span>
            <span className="counter-chip review">🔁 Still to review {priorityWords.length}</span>
            <span className="counter-chip skipped">⏳ Skipped {phaseSkippedCount}</span>
            <span className="counter-chip neutral">Remaining {phaseRemainingCount}</span>
          </div>

          <div className="progress-track" aria-hidden="true">
            <div
              className="progress-fill"
              style={{ width: `${phaseTotalCount ? (phaseShownCount / phaseTotalCount) * 100 : 0}%` }}
            />
          </div>

          {!checked ? (
            <section className="card practice-card">
              {isReviewPhase && <p className="phase-banner">🔁 Review time — estas palabras necesitan otro intento</p>}
              <div className="mascot" aria-hidden="true">🐝</div>
              <h1 className="prompt-title">Listen and spell!</h1>
              <p className="prompt-sub">Escucha la palabra. Después di: palabra → letras → palabra.</p>

              {voiceState !== 'ok' && (
                <p className="voice-warning" role="status">
                  🔊 Este navegador no tiene una voz en inglés activa, así que no se escuchará la palabra aquí.
                </p>
              )}

              <div className="listen-actions">
                <button type="button" className="speaker-btn" onClick={() => trySpeak(currentWord, speedRate)}>
                  🔊 Hear the word
                </button>
                <button type="button" className="speaker-btn alt" onClick={() => trySpeak(currentWord, Math.max(0.5, speedRate * 0.68))}>
                  🐢 Hear it slowly
                </button>
              </div>

              <div className="format-example" aria-label="Formato para deletrear">
                <span>🗣️ word</span><span aria-hidden="true">→</span><span>A · B · C</span><span aria-hidden="true">→</span><span>word 🐝</span>
              </div>

              <button
                type="button"
                className={listening && listenTarget === 'practice' ? 'mic-btn huge listening' : 'mic-btn huge'}
                onClick={() => startListening('practice')}
                aria-pressed={listening && listenTarget === 'practice'}
              >
                {listening && listenTarget === 'practice' ? '■ I finished spelling' : '🎤 Tap and spell it'}
              </button>

              {listening && listenTarget === 'practice' && (
                <p className="listening-note" aria-live="polite">
                  Listening… di la palabra, deletrea cada letra y repite la palabra.
                </p>
              )}
              {rawHeard && <p className="raw-heard">I heard: <span lang="en">{rawHeard}</span></p>}
              {voiceNotice && <p className="voice-notice" role="status">{voiceNotice}</p>}

              <label className="field-label" htmlFor="answer-input">
                Is this your spelling? <span>Revisa y corrige antes de comprobar.</span>
              </label>
              <input
                id="answer-input"
                className="answer-input"
                value={answer}
                onChange={(e) => setAnswer(cleanAnswer(e.target.value))}
                placeholder="A N S W E R"
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                maxLength={32}
              />

              <div className="answer-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={!cleanAnswer(answer)}
                  onClick={() => {
                    if (!spellAloud(answer, Math.max(0.55, speedRate * 0.8))) trySpeak(answer, speedRate);
                  }}
                >
                  ▶ Hear my spelling
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={!answer && !rawHeard}
                  onClick={() => {
                    setAnswer('');
                    setRawHeard('');
                    rawRef.current = '';
                    setVoiceNotice('');
                  }}
                >
                  Erase
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={hintUsed}
                  onClick={() => {
                    setHintUsed(true);
                    setMessage(`Hint: the word starts with “${maskedHint}”.`);
                  }}
                >
                  💡 First-letter hint
                </button>
              </div>

              <button type="button" className="primary-btn big" disabled={!cleanAnswer(answer)} onClick={checkAnswer}>
                ✓ Check my spelling
              </button>

              {!voiceSupported && (
                <p className="dictation-tip">
                  Tip: con el campo activo, toca el micrófono del teclado del iPad para dictar las letras.
                </p>
              )}
            </section>
          ) : (
            <section className={`card practice-card feedback ${checked.ok ? 'is-correct' : 'is-wrong'}`}>
              {isReviewPhase && <p className="phase-banner">🔁 Review time</p>}
              <div className="feedback-icon" aria-hidden="true">{checked.ok ? '🎉' : '🐝'}</div>
              <h1 className="prompt-title">
                {currentOutcome === 'first'
                  ? 'Great job! ⭐'
                  : currentOutcome === 'hint'
                    ? 'You got it! 💡'
                    : 'Good try! Let’s look at it.'}
              </h1>
              <p className="correct-word-label">The word is</p>
              <p className="correct-word" lang="en">{currentWord}</p>

              <div className="compare-scroll">
                <div className="compare-table" role="table" aria-label="Comparación de letras">
                  <div className="compare-row" role="row">
                    <span className="compare-label" role="rowheader">Tu deletreo</span>
                    <div className="letter-row" role="row">
                      {checked.rows.map((row, i) => (
                        <span
                          key={i}
                          role="cell"
                          className={
                            row.answer === '·' ? 'letter-box missing' : row.ok ? 'letter-box good' : 'letter-box bad'
                          }
                        >
                          {row.answer === '·' ? '–' : row.answer.toUpperCase()}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="compare-row" role="row">
                    <span className="compare-label" role="rowheader">Correcto</span>
                    <div className="letter-row" role="row">
                      {checked.rows.map((row, i) => (
                        <span key={i} role="cell" className="letter-box right">
                          {row.expected === '·' ? '–' : row.expected.toUpperCase()}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              <p className="compare-legend">
                <span className="legend-good">bien</span>
                <span className="legend-bad">letra distinta</span>
                <span className="legend-missing">te faltó</span>
              </p>

              <div className="listen-actions">
                <button type="button" className="speaker-btn" onClick={() => trySpeak(currentWord, speedRate)}>🔊 Hear the word</button>
                <button type="button" className="speaker-btn alt" onClick={() => spellAloud(currentWord, 0.68)}>🔤 Hear letter by letter</button>
              </div>

              <button type="button" className="primary-btn big" onClick={nextWord}>{nextButtonLabel}</button>
              {!checked.ok && (
                <p className="again-note">
                  {isReviewPhase
                    ? 'Seguirá en tu lista de repaso.'
                    : 'Esta palabra irá primero al repaso final. Sin prisa.'}
                </p>
              )}
            </section>
          )}
        </main>
      )}

      {screen === 'done' && (
        <main className="done-wrap">
          <section className="card done-card">
            <div className="done-bee" aria-hidden="true">{stopped ? '🐝' : '🏆'}</div>
            <h1>{stopped ? 'Practice stopped' : 'Great practice!'}</h1>
            <p className="done-score">
              ⭐ {countOutcome(mainOutcomes, 'first')} first-try correct
              <span>
                {mainOutcomes.size} {mainOutcomes.size === 1 ? 'word' : 'words'} checked in the main practice
              </span>
            </p>

            {mainShownKeys.size > 0 && (
              <>
                <h2>Main practice</h2>
                <div className="summary-grid">
                  <div><strong>{mainShownKeys.size}/{listWords.length}</strong><span>shown</span></div>
                  <div><strong>{mainOutcomes.size}</strong><span>answered</span></div>
                  <div><strong>{countOutcome(mainOutcomes, 'first')}</strong><span>first try ⭐</span></div>
                  <div><strong>{countOutcome(mainOutcomes, 'hint')}</strong><span>with hint 💡</span></div>
                  <div><strong>{countOutcome(mainOutcomes, 'wrong')}</strong><span>wrong ❌</span></div>
                  <div><strong>{skippedMainKeys.size}</strong><span>not answered</span></div>
                  {stopped && <div><strong>{Math.max(0, listWords.length - mainShownKeys.size)}</strong><span>remaining</span></div>}
                </div>
              </>
            )}

            {reviewShownKeys.size > 0 && (
              <>
                <h2>Review practice</h2>
                <div className="summary-grid">
                  <div><strong>{reviewShownKeys.size}/{queue.length}</strong><span>shown</span></div>
                  <div><strong>{reviewOutcomes.size}</strong><span>answered</span></div>
                  <div><strong>{countOutcome(reviewOutcomes, 'first') + countOutcome(reviewOutcomes, 'hint')}</strong><span>correct now</span></div>
                  <div><strong>{countOutcome(reviewOutcomes, 'wrong')}</strong><span>still wrong</span></div>
                  <div><strong>{skippedReviewKeys.size}</strong><span>not answered</span></div>
                </div>
              </>
            )}

            {priorityWords.length > 0 ? (
              <>
                <h2>Practice these first 🔁</h2>
                <div className="missed-list">
                  {priorityWords.slice(0, 50).map((w) => (
                    <div key={lettersOnly(w)} className="missed-item">
                      <span lang="en">{w}</span>
                      <button type="button" aria-label={`Escuchar ${w}`} onClick={() => trySpeak(w, speedRate)}>🔊</button>
                    </div>
                  ))}
                </div>
                {priorityWords.length > 50 && (
                  <p className="again-note">…y {priorityWords.length - 50} palabras más en la lista de repaso.</p>
                )}
                <button type="button" className="primary-btn big" onClick={() => startReviewSession(priorityWords)}>
                  🔁 Practice these words now
                </button>
              </>
            ) : (
              !stopped && <p className="done-perfect">¡No quedaron palabras por repasar! 🎉</p>
            )}

            {skippedWords.length > 0 && (
              <>
                <h2>Not answered yet</h2>
                <div className="skipped-list">
                  {skippedWords.map((w) => (
                    <span key={lettersOnly(w)} className="skipped-chip" lang="en">{w}</span>
                  ))}
                </div>
              </>
            )}

            <div className="done-actions">
              <button type="button" className="secondary-btn" onClick={startMainPractice}>New session</button>
              <button type="button" className="ghost-btn" onClick={goHome}>⌂ Home</button>
            </div>
          </section>
        </main>
      )}

      <footer className="footer-note">
        Hecha para practicar en el iPad · Sin cuentas · Tu progreso se guarda en este dispositivo
      </footer>
    </div>
  );
}
