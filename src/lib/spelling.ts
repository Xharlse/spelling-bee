/** Keep only the letters used for spelling comparisons. */
export function lettersOnly(value: string): string {
  return value.toLowerCase().replace(/[^a-z]/g, '');
}

export function cleanAnswer(value: string): string {
  return lettersOnly(value).toUpperCase();
}

export function letterTiles(word: string): string[] {
  return lettersOnly(word).toUpperCase().split('');
}

/** Remove duplicates (by letters only) while preserving first-seen order. */
export function uniqueWords(words: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const word of words) {
    const key = lettersOnly(word);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(word);
  }
  return result;
}

export function parseWordList(input: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  const matches = input.match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  for (const raw of matches) {
    const word = raw.replace(/^'+|'+$/g, '').replace(/-+$/g, '');
    if (word.length < 2 || word.length > 28) continue;
    const key = lettersOnly(word);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words.slice(0, 600);
}

export function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** A fully shuffled, duplicate-free queue containing every word once. */
export function shuffledUniqueWords(words: string[]): string[] {
  return shuffle(uniqueWords(words));
}

export interface WordStat {
  attempts: number;
  correct: number;
  streak: number;
  lastWrong: boolean;
  lastSeen: string | null;
}

export type StatsMap = Record<string, WordStat>;

export const emptyStat = (): WordStat => ({
  attempts: 0,
  correct: 0,
  streak: 0,
  lastWrong: false,
  lastSeen: null,
});

/** Short list used by older tests and small ad-hoc sessions: misses first. */
export function buildQueue(words: string[], stats: StatsMap, count: number): string[] {
  const misses = shuffle(words.filter((w) => {
    const s = stats[lettersOnly(w)];
    return s && s.attempts > 0 && s.streak === 0;
  }));
  const fresh = shuffle(words.filter((w) => !stats[lettersOnly(w)] || stats[lettersOnly(w)].attempts === 0));
  const learning = shuffle(words.filter((w) => {
    const s = stats[lettersOnly(w)];
    return s && s.attempts > 0 && s.streak > 0 && s.streak < 3;
  }));
  const mastered = shuffle(words.filter((w) => (stats[lettersOnly(w)]?.streak ?? 0) >= 3));
  const ordered = [...misses, ...fresh, ...learning, ...mastered];
  return ordered.slice(0, Math.max(1, Math.min(count, ordered.length || 1)));
}

/**
 * Order words so the ones needing the most work come first:
 * last-answer-wrong and low streaks first, then lowest historical accuracy,
 * then most attempts, then the order in which they appeared in the session.
 */
export function sortWordsForReview(
  words: string[],
  stats: StatsMap,
  shownOrder?: ReadonlyMap<string, number>,
): string[] {
  const list = uniqueWords(words);
  const orderOf = (word: string) =>
    shownOrder?.get(lettersOnly(word)) ?? list.indexOf(word);
  return list.sort((a, b) => {
    const sa = stats[lettersOnly(a)];
    const sb = stats[lettersOnly(b)];
    const wrongA = sa?.lastWrong ? 0 : 1;
    const wrongB = sb?.lastWrong ? 0 : 1;
    if (wrongA !== wrongB) return wrongA - wrongB;

    const streakA = sa?.streak ?? 0;
    const streakB = sb?.streak ?? 0;
    if (streakA !== streakB) return streakA - streakB;

    const accuracyA = sa && sa.attempts > 0 ? sa.correct / sa.attempts : 1;
    const accuracyB = sb && sb.attempts > 0 ? sb.correct / sb.attempts : 1;
    if (accuracyA !== accuracyB) return accuracyA - accuracyB;

    const attemptsA = sa?.attempts ?? 0;
    const attemptsB = sb?.attempts ?? 0;
    if (attemptsA !== attemptsB) return attemptsB - attemptsA;

    return orderOf(a) - orderOf(b);
  });
}

/** Global review list: every attempted word that is not yet mastered. */
export function buildGlobalReviewWords(words: string[], stats: StatsMap): string[] {
  const due = uniqueWords(words).filter((w) => {
    const s = stats[lettersOnly(w)];
    return s && s.attempts > 0 && (s.lastWrong || s.streak === 0);
  });
  return sortWordsForReview(due, stats);
}

export interface LetterComparison {
  expected: string;
  answer: string;
  ok: boolean;
  rows: { expected: string; answer: string; ok: boolean }[];
}

export function compareSpelling(expectedWord: string, answer: string): LetterComparison {
  const expected = lettersOnly(expectedWord);
  const clean = lettersOnly(answer);
  const max = Math.max(expected.length, clean.length);
  const rows = Array.from({ length: max }, (_, i) => ({
    expected: expected[i] ?? '·',
    answer: clean[i] ?? '·',
    ok: expected[i] !== undefined && expected[i] === clean[i],
  }));
  return { expected, answer: clean, ok: expected === clean, rows };
}

/* ------------------------------------------------------------------ */
/* Spoken spelling                                                     */
/* ------------------------------------------------------------------ */

const LETTER_NAMES: Record<string, string> = {
  a: 'A', ay: 'A', aye: 'A',
  b: 'B', bee: 'B', be: 'B',
  c: 'C', cee: 'C', sea: 'C', see: 'C',
  d: 'D', dee: 'D',
  e: 'E', ee: 'E',
  f: 'F', ef: 'F', eff: 'F',
  g: 'G', gee: 'G',
  h: 'H', aitch: 'H', aych: 'H', haitch: 'H', ache: 'H',
  i: 'I', eye: 'I',
  j: 'J', jay: 'J',
  k: 'K', kay: 'K',
  l: 'L', el: 'L', ell: 'L',
  m: 'M', em: 'M',
  n: 'N', en: 'N',
  o: 'O', oh: 'O', owe: 'O',
  p: 'P', pee: 'P',
  q: 'Q', cue: 'Q', queue: 'Q',
  r: 'R', ar: 'R', are: 'R',
  s: 'S', ess: 'S', es: 'S',
  t: 'T', tee: 'T', tea: 'T',
  u: 'U', you: 'U', yu: 'U',
  v: 'V', vee: 'V',
  w: 'W',
  x: 'X', ex: 'X', eks: 'X',
  y: 'Y', why: 'Y', wye: 'Y',
  z: 'Z', zee: 'Z', zed: 'Z',
};

/** Words children say around the letters ("capital C", "A as in apple"). */
const FILLERS = new Set([
  'capital', 'uppercase', 'lowercase', 'letter', 'letters', 'as', 'in', 'like',
  'and', 'um', 'uh', 'uhh', 'the', 'is', 'word', 'now', 'ok', 'okay', 'next',
  'then', 'so', 'hmm',
]);

function tokenizeSpoken(text: string): string[] {
  return text.toLowerCase().replace(/'/g, '').match(/[a-z]+/g) ?? [];
}

/**
 * Turn spoken tokens into letters and any unrecognized word tokens.
 * Handles "double u" (W), "double l" (LL), "double bee" (BB), letter names
 * and single letters.
 */
function tokensToLetters(tokens: string[]): { letters: string[]; words: string[] } {
  const letters: string[] = [];
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    if (token === 'double' && i + 1 < tokens.length) {
      const next = tokens[i + 1];
      if (next === 'u' || next === 'you') {
        letters.push('W');
        i++;
        continue;
      }
      const nextLetter = next.length === 1 ? next.toUpperCase() : LETTER_NAMES[next];
      if (nextLetter) {
        letters.push(nextLetter, nextLetter);
        i++;
        continue;
      }
    }

    if (FILLERS.has(token)) continue;
    if (token.length === 1) {
      letters.push(token.toUpperCase());
      continue;
    }
    const named = LETTER_NAMES[token];
    if (named) {
      letters.push(named);
      continue;
    }
    words.push(token);
  }
  return { letters, words };
}

function removeSequence(tokens: string[], sequence: string[]): { tokens: string[]; removed: number } {
  let result = [...tokens];
  let removed = 0;
  if (!sequence.length) return { tokens: result, removed };
  for (;;) {
    let index = -1;
    outer: for (let i = 0; i + sequence.length <= result.length; i++) {
      for (let j = 0; j < sequence.length; j++) {
        if (result[i + j] !== sequence[j]) continue outer;
      }
      index = i;
      break;
    }
    if (index < 0) break;
    result = [...result.slice(0, index), ...result.slice(index + sequence.length)];
    removed++;
  }
  return { tokens: result, removed };
}

function undoRepeatedSequence(letters: string[]): string[] {
  let result = [...letters];
  for (;;) {
    // Only collapse a substantial repeated spelling. Short repeats such as
    // "LL" or "OO" are legitimate double letters, not recognizer echoes.
    if (result.length < 6 || result.length % 2 !== 0) return result;
    const half = result.length / 2;
    const first = result.slice(0, half).join('');
    const second = result.slice(half).join('');
    if (first !== second) return result;
    result = result.slice(0, half);
  }
}

export type VoiceFormat = 'word-letters-word' | 'partial-wrapper' | 'letters' | 'none';

export interface SpellingBeeVoiceParse {
  extractedSpelling: string;
  /** True when at least one spelled letter was heard. */
  isValidFormat: boolean;
  /** True when the child only said the word (or its wrapper) and never spelled. */
  heardWordOnly: boolean;
  format: VoiceFormat;
  wrappersRemoved: number;
  errors: string[];
}

/**
 * Parse the official Spelling Bee speaking format:
 *
 *   "answer, A, N, S, W, E, R, answer"
 *
 * The expected word is removed as a wrapper wherever the recognizer places
 * it, an accidentally repeated spelling is collapsed once, and the remaining
 * letters are returned. Wrong letters are deliberately preserved: the parser
 * interprets speech, it does not correct the answer.
 */
export function parseSpellingBeeVoice(transcript: string, expectedWord: string): SpellingBeeVoiceParse {
  const expectedTokens = tokenizeSpoken(expectedWord);
  const rawTokens = tokenizeSpoken(transcript);
  const errors: string[] = [];

  const stripped = removeSequence(rawTokens, expectedTokens);
  const tokens = stripped.tokens;
  const wrappersRemoved = stripped.removed;

  const { letters: rawLetters, words } = tokensToLetters(tokens);
  const letters = undoRepeatedSequence(rawLetters);
  const extractedSpelling = letters.join('');

  if (!extractedSpelling) {
    const heardWordOnly = wrappersRemoved > 0 || words.length > 0;
    if (heardWordOnly) {
      errors.push('Escuché la palabra, pero no el deletreo letra por letra.');
    } else {
      errors.push('No reconocí letras en lo que dijiste.');
    }
    return {
      extractedSpelling: '',
      isValidFormat: false,
      heardWordOnly,
      format: 'none',
      wrappersRemoved,
      errors,
    };
  }

  const format: VoiceFormat =
    wrappersRemoved >= 2 ? 'word-letters-word' : wrappersRemoved === 1 ? 'partial-wrapper' : 'letters';

  if (words.length && expectedTokens.length) {
    errors.push(`Ignoré estas palabras sueltas: ${[...new Set(words)].join(', ')}.`);
  }

  return {
    extractedSpelling,
    isValidFormat: true,
    heardWordOnly: false,
    format,
    wrappersRemoved,
    errors,
  };
}

/**
 * Convert any speech transcript into spelling letters (used by Voice test).
 * Letter names become letters, the official wrapper word is dropped when it
 * can be identified, and a lone spoken word is kept whole.
 */
export function normalizeSpokenSpelling(transcript: string): string {
  const parsed = parseSpellingBeeVoice(transcript, '');
  if (parsed.extractedSpelling) return parsed.extractedSpelling;
  const { words } = tokensToLetters(tokenizeSpoken(transcript));
  return words.join('').toUpperCase();
}
