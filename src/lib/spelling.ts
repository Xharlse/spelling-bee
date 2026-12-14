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

/** Keep only the letters used for spelling comparisons. */
export function lettersOnly(value: string): string {
  return value.toLowerCase().replace(/[^a-z]/g, '');
}

export function cleanAnswer(value: string): string {
  return lettersOnly(value).toUpperCase();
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

const LETTER_NAMES: Record<string, string> = {
  a: 'A', ay: 'A', aye: 'A',
  b: 'B', bee: 'B', be: 'B',
  c: 'C', cee: 'C', see: 'C', sea: 'C',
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
  w: 'W', why: 'Y',
  x: 'X', ex: 'X', eks: 'X',
  y: 'Y', wye: 'Y',
  z: 'Z', zee: 'Z', zed: 'Z',
};

/** Words children say around the letters ("capital C", "A as in apple"). */
const FILLERS = new Set([
  'capital', 'uppercase', 'lowercase', 'letter', 'letters', 'as', 'in', 'like',
  'and', 'um', 'uh', 'uhh', 'the', 'is', 'word', 'now', 'ok', 'okay', 'next',
  'then', 'so', 'hmm',
]);

/**
 * Convert a speech transcript into spelling letters.
 * - Letter names become letters: "see ay tee" -> CAT
 * - "double u" -> W, "double l" -> LL
 * - Filler phrases are ignored: "capital C, A, T" -> CAT
 * - When no letter name is present, the spoken word is kept: "elephant" -> ELEPHANT
 */
export function normalizeSpokenSpelling(transcript: string): string {
  const prepared = transcript
    .toLowerCase()
    .replace(/[*_~]/g, ' ')
    .replace(/\bdouble[\s-]+(?:you|u)\b/g, ' w ')
    .replace(/\bdouble[\s-]+([a-z]+)\b/g, ' $1 $1 ')
    .replace(/'/g, '');
  const rawTokens = prepared.match(/[a-z]+/g) ?? [];
  const tokens = rawTokens.filter((token) => !FILLERS.has(token));
  if (!tokens.length) return '';

  const mapped = tokens.map((token) => (token.length === 1 ? token.toUpperCase() : LETTER_NAMES[token]));
  const hasLetters = mapped.some(Boolean);
  if (!hasLetters) {
    // The child said the whole word rather than spelling it.
    return tokens.join('').toUpperCase();
  }
  return mapped.filter(Boolean).join('').toUpperCase();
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

export function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Build a practice queue: recent misses first, then new words, then words
 * still being learned.
 */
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

export function letterTiles(word: string): string[] {
  return lettersOnly(word).toUpperCase().split('');
}
