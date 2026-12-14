import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildQueue,
  cleanAnswer,
  compareSpelling,
  emptyStat,
  lettersOnly,
  normalizeSpokenSpelling,
  parseWordList,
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
  type SpeechRecognitionLike,
} from './lib/speech';
import './App.css';

const STORAGE_KEY = 'spelling-bee-pwa-v3';

interface StoredState {
  words: string[];
  stats: StatsMap;
  sessionSize: number;
  speedRate: number;
}

function loadStored(): StoredState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredState>;
      if (Array.isArray(parsed.words) && parsed.words.length) {
        return {
          words: parsed.words,
          stats: parsed.stats ?? {},
          sessionSize: parsed.sessionSize ?? 10,
          speedRate: parsed.speedRate ?? 0.9,
        };
      }
    }
  } catch {
    /* fall through */
  }
  return { words: SCHOOL_WORDS, stats: {}, sessionSize: 10, speedRate: 0.9 };
}

type Screen = 'home' | 'practice' | 'done';
type ListenTarget = 'practice' | 'test' | null;

const SPEEDS = [
  { label: 'Slow', rate: 0.68 },
  { label: 'Normal', rate: 0.9 },
  { label: 'Fast', rate: 1.08 },
];

export default function App() {
  const initial = useMemo(() => loadStored(), []);
  const [words, setWords] = useState<string[]>(initial.words);
  const [stats, setStats] = useState<StatsMap>(initial.stats);
  const [sessionSize, setSessionSize] = useState(initial.sessionSize);
  const [speedRate, setSpeedRate] = useState(initial.speedRate);

  const [screen, setScreen] = useState<Screen>('home');
  const [queue, setQueue] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [rawHeard, setRawHeard] = useState('');
  const [hintUsed, setHintUsed] = useState(false);
  const [checked, setChecked] = useState<LetterComparison | null>(null);
  const [answeredPrompts, setAnsweredPrompts] = useState(0);
  const [promptSeq, setPromptSeq] = useState(0);
  const [firstTryCorrect, setFirstTryCorrect] = useState(0);
  const [missedThisSession, setMissedThisSession] = useState<string[]>([]);
  const [message, setMessage] = useState('');

  const [testRaw, setTestRaw] = useState('');
  const [testLetters, setTestLetters] = useState('');
  const [importText, setImportText] = useState('');
  const [parentMsg, setParentMsg] = useState('');

  const [listening, setListening] = useState(false);
  const [listenTarget, setListenTarget] = useState<ListenTarget>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const requeuedRef = useRef<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [voiceSupported] = useState(() => recognitionSupported());
  // On an iPad/iPhone still running in a Safari tab, explain how to install it.
  const [showInstallHint, setShowInstallHint] = useState(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches === true || nav.standalone === true;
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
  const currentWord = queue[index] ?? '';

  function dismissInstallHint() {
    setShowInstallHint(false);
    try {
      localStorage.setItem('spelling-bee-install-hint', 'dismissed');
    } catch {
      /* storage unavailable */
    }
  }

  // Persist everything locally on the iPad.
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ words, stats, sessionSize, speedRate } satisfies StoredState),
      );
      // Retire earlier keys so old lists or practice data cannot reappear.
      localStorage.removeItem('spelling-bee-pwa-v1');
      localStorage.removeItem('spelling-bee-pwa-v2');
    } catch {
      /* storage unavailable */
    }
  }, [words, stats, sessionSize, speedRate]);

  // Load English voices so speechSynthesis can pick one on the iPad.
  useEffect(() => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      const onVoices = () => window.speechSynthesis.getVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', onVoices);
      return () => window.speechSynthesis.removeEventListener?.('voiceschanged', onVoices);
    }
  }, []);

  useEffect(() => () => {
    stopListening();
    stopSpeaking();
  }, []);

  const masteredCount = words.filter((w) => (stats[lettersOnly(w)]?.streak ?? 0) >= 3).length;
  const reviewCount = words.filter((w) => {
    const s = stats[lettersOnly(w)];
    return s && s.attempts > 0 && s.streak === 0;
  }).length;
  const seenCount = words.filter((w) => (stats[lettersOnly(w)]?.attempts ?? 0) > 0).length;

  function stopListening() {
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
    recRef.current = null;
    setListening(false);
    setListenTarget(null);
  }

  function startListening(target: Exclude<ListenTarget, null>) {
    if (listening) {
      stopListening();
      return;
    }
    stopSpeaking();
    setMessage('');
    if (target === 'practice') {
      setRawHeard('');
      setAnswer('');
    } else {
      setTestRaw('');
      setTestLetters('');
    }

    const rec = createRecognition(
      (raw) => {
        if (target === 'test') {
          setTestRaw(raw);
          setTestLetters(normalizeSpokenSpelling(raw));
        } else {
          setRawHeard(raw);
          setAnswer(normalizeSpokenSpelling(raw));
        }
      },
      (msg) => {
        setMessage(msg);
        setListening(false);
        setListenTarget(null);
        recRef.current = null;
      },
      () => {
        setListening(false);
        setListenTarget(null);
        recRef.current = null;
      },
    );
    if (!rec) {
      setMessage(
        'Este navegador no ofrece reconocimiento de voz integrado. En el iPad puedes tocar el micrófono del teclado cuando el campo de respuesta esté activo, o escribir las letras.',
      );
      return;
    }
    recRef.current = rec;
    setListening(true);
    setListenTarget(target);
    try {
      rec.start();
    } catch {
      setListening(false);
      setListenTarget(null);
      recRef.current = null;
      setMessage('No se pudo iniciar el micrófono. Toca el botón otra vez o escribe tu respuesta.');
    }
  }

  function resetPrompt() {
    setAnswer('');
    setRawHeard('');
    setHintUsed(false);
    setChecked(null);
  }

  function startPractice(list: string[]) {
    if (!list.length) return;
    stopListening();
    requeuedRef.current = new Set();
    setQueue(list);
    setIndex(0);
    setAnsweredPrompts(0);
    setFirstTryCorrect(0);
    setMissedThisSession([]);
    resetPrompt();
    setScreen('practice');
    setPromptSeq((n) => n + 1);
  }

  function startNewSession() {
    startPractice(buildQueue(words, stats, sessionSize));
  }

  // Announce each new word. This runs after the tap on "Start", which
  // satisfies Safari's user-gesture requirements for audio.
  useEffect(() => {
    if (screen !== 'practice' || !currentWord) return;
    const t = window.setTimeout(() => speak(currentWord, speedRate), 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, promptSeq]);

  function checkAnswer() {
    if (!currentWord || !cleanAnswer(answer) || checked) return;
    stopListening();
    const comparison = compareSpelling(currentWord, answer);
    setChecked(comparison);
    setAnsweredPrompts((n) => n + 1);
    if (comparison.ok && !hintUsed) setFirstTryCorrect((n) => n + 1);

    const key = lettersOnly(currentWord);
    setStats((prev) => {
      const old = prev[key] ?? emptyStat();
      return {
        ...prev,
        [key]: {
          attempts: old.attempts + 1,
          correct: old.correct + (comparison.ok ? 1 : 0),
          streak: comparison.ok ? old.streak + 1 : 0,
          lastWrong: !comparison.ok,
          lastSeen: new Date().toISOString(),
        },
      };
    });

    if (!comparison.ok) {
      setMissedThisSession((prev) => (prev.includes(currentWord) ? prev : [...prev, currentWord]));
      const alreadyLater = queue.slice(index + 1).includes(currentWord);
      if (!alreadyLater && !requeuedRef.current.has(key)) {
        requeuedRef.current.add(key);
        setQueue((prev) => [...prev, currentWord]);
      }
    }
  }

  function nextWord() {
    stopListening();
    stopSpeaking();
    if (index + 1 < queue.length) {
      setIndex(index + 1);
      resetPrompt();
      setPromptSeq((n) => n + 1);
    } else {
      setScreen('done');
    }
  }

  function goHome() {
    stopListening();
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
      const merged = parseWordList([...words, ...parsed].join('\n'));
      setWords(merged);
      setParentMsg(`Palabras agregadas. Ahora hay ${merged.length} en total.`);
    }
    setImportText('');
  }

  async function importFile(file: File) {
    try {
      const text = await file.text();
      const parsed = parseWordList(text);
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
    const payload = JSON.stringify({ words, stats, exportedAt: new Date().toISOString() }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spelling-bee-progress.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  const maskedHint = currentWord
    ? `${currentWord.slice(0, 1)}${'·'.repeat(Math.max(0, lettersOnly(currentWord).length - 1))}`
    : '';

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
        {screen !== 'home' && (
          <button type="button" className="ghost-btn" onClick={goHome}>⌂ Home</button>
        )}
      </header>

      {message && (
        <div className="notice" role="alert">
          <span>{message}</span>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setMessage('')}>×</button>
        </div>
      )}

      {showInstallHint && (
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
              Escucha la palabra en inglés, deletéala en voz alta y revisa lo que la app entendió
              antes de comprobar tu respuesta.
            </p>
            <div className="hero-stats" aria-label="Tu progreso">
              <div><strong>{words.length}</strong><span>words</span></div>
              <div><strong>{seenCount}</strong><span>practiced</span></div>
              <div><strong>{masteredCount}</strong><span>mastered ⭐</span></div>
              <div><strong>{reviewCount}</strong><span>to review</span></div>
            </div>
          </section>

          <section className="card setup-card">
            <h2>Start practice</h2>
            <p className="card-help">¿Cuántas palabras quieres practicar?</p>
            <div className="chip-row" role="group" aria-label="Cantidad de palabras">
              {[5, 10, 15, 20].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={sessionSize === n ? 'chip active' : 'chip'}
                  onClick={() => setSessionSize(n)}
                >
                  {n} words
                </button>
              ))}
            </div>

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

            <button type="button" className="primary-btn big" onClick={startNewSession} disabled={!words.length}>
              ▶ Start {Math.min(sessionSize, words.length)} words
            </button>
            {reviewCount > 0 && (
              <button
                type="button"
                className="secondary-btn"
                onClick={() => startPractice(buildQueue(words, stats, Math.min(sessionSize, reviewCount + 5)))}
              >
                🔁 Practice my review words first
              </button>
            )}
          </section>

          <section className="card voice-test-card">
            <h2>🎤 Voice test <span className="mini-note">prueba rápida en este iPad</span></h2>
            <p className="card-help">
              {voiceSupported
                ? 'Toca el micrófono y deletrea el alfabeto en inglés: “A, B, C, D…” después algunas palabras. Mira si las letras se entienden bien.'
                : 'Safari en este iPad no activó el reconocimiento integrado. Toca el campo de abajo, abre el teclado y usa su micrófono de dictado.'}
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
              <button type="button" className="secondary-btn" onClick={() => speak('Spelling bee practice. Your word is elephant.', speedRate)}>
                🔊 Test English voice
              </button>
            </div>
            {listening && listenTarget === 'test' && <p className="listening-note" aria-live="polite">Listening… spell the letters now.</p>}
            <label className="field-label" htmlFor="test-input">Lo que entendió (puedes corregirlo)</label>
            <input
              id="test-input"
              className="answer-input test-input"
              value={testLetters}
              onChange={(e) => setTestLetters(cleanAnswer(e.target.value))}
              placeholder="A B C …"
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
              <button type="button" className="ghost-btn" onClick={() => { setWords(SCHOOL_WORDS); setParentMsg(`${SCHOOL_WORDS.length} school words restored.`); }}>
                Restore school list
              </button>
              <button type="button" className="ghost-btn" onClick={exportData}>Export progress (.json)</button>
              <button
                type="button"
                className="ghost-btn danger"
                onClick={() => {
                  if (window.confirm('¿Borrar todo el progreso guardado en este iPad?')) {
                    setStats({});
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
            <span>Word {Math.min(index + 1, queue.length)} of {queue.length}</span>
            <span className="score-pill">⭐ First try: {firstTryCorrect}/{Math.max(answeredPrompts, 0)}</span>
          </div>
          <div className="progress-track" aria-hidden="true">
            <div className="progress-fill" style={{ width: `${queue.length ? ((index + (checked ? 1 : 0)) / queue.length) * 100 : 0}%` }} />
          </div>

          {!checked ? (
            <section className="card practice-card">
              <div className="mascot" aria-hidden="true">🐝</div>
              <h1 className="prompt-title">Listen and spell!</h1>
              <p className="prompt-sub">Escucha la palabra y deletéala en voz alta.</p>

              <div className="listen-actions">
                <button type="button" className="speaker-btn" onClick={() => speak(currentWord, speedRate)}>
                  🔊 Hear the word
                </button>
                <button type="button" className="speaker-btn alt" onClick={() => speak(currentWord, Math.max(0.5, speedRate * 0.68))}>
                  🐢 Hear it slowly
                </button>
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
                <p className="listening-note" aria-live="polite">Listening… say each letter clearly, with little pauses.</p>
              )}
              {rawHeard && <p className="raw-heard">I heard: <span lang="en">{rawHeard}</span></p>}

              <label className="field-label" htmlFor="answer-input">
                Is this your spelling? <span>Revisa y corrige antes de comprobar.</span>
              </label>
              <input
                id="answer-input"
                className="answer-input"
                value={answer}
                onChange={(e) => setAnswer(cleanAnswer(e.target.value))}
                placeholder="C A T"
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
                  disabled={!answer}
                  onClick={() => spellAloud(answer, Math.max(0.55, speedRate * 0.8))}
                >
                  ▶ Hear my spelling
                </button>
                <button type="button" className="ghost-btn" disabled={!answer && !rawHeard} onClick={() => { setAnswer(''); setRawHeard(''); }}>
                  Erase
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => { setHintUsed(true); setMessage(`Hint: the word starts with “${maskedHint}”.`); }}
                  disabled={hintUsed}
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
              <div className="feedback-icon" aria-hidden="true">{checked.ok ? '🎉' : '🐝'}</div>
              <h1 className="prompt-title">
                {checked.ok ? (hintUsed ? 'You got it!' : 'Great job! ⭐') : 'Good try! Let’s look at it.'}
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
                            row.answer === '·'
                              ? 'letter-box missing'
                              : row.ok
                                ? 'letter-box good'
                                : 'letter-box bad'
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
                <button type="button" className="speaker-btn" onClick={() => speak(currentWord, speedRate)}>🔊 Hear the word</button>
                <button type="button" className="speaker-btn alt" onClick={() => spellAloud(currentWord, 0.68)}>🔤 Hear letter by letter</button>
              </div>

              <button type="button" className="primary-btn big" onClick={nextWord}>
                {index + 1 < queue.length ? 'Next word →' : 'See my results ⭐'}
              </button>
              {!checked.ok && <p className="again-note">Esta palabra volverá más tarde en esta sesión. ¡Sin prisa!</p>}
            </section>
          )}
        </main>
      )}

      {screen === 'done' && (
        <main className="done-wrap">
          <section className="card done-card">
            <div className="done-bee" aria-hidden="true">🏆</div>
            <h1>Great practice!</h1>
            <p className="done-score">
              ⭐ {firstTryCorrect} first-try correct
              <span> out of {answeredPrompts} {answeredPrompts === 1 ? 'word' : 'words'} checked</span>
            </p>

            {missedThisSession.length > 0 ? (
              <>
                <h2>Words to practice again</h2>
                <div className="missed-list">
                  {missedThisSession.map((w) => (
                    <div key={w} className="missed-item">
                      <span lang="en">{w}</span>
                      <button type="button" aria-label={`Escuchar ${w}`} onClick={() => speak(w, speedRate)}>🔊</button>
                    </div>
                  ))}
                </div>
                <button type="button" className="primary-btn big" onClick={() => startPractice([...missedThisSession])}>
                  🔁 Practice these words now
                </button>
              </>
            ) : (
              <p className="done-perfect">¡No hubo errores en esta sesión! 🎉</p>
            )}

            <div className="done-actions">
              <button type="button" className="secondary-btn" onClick={startNewSession}>New session</button>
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
