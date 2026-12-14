import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGlobalReviewWords,
  buildQueue,
  cleanAnswer,
  compareSpelling,
  lettersOnly,
  normalizeSpokenSpelling,
  parseSpellingBeeVoice,
  parseWordList,
  shuffledUniqueWords,
  sortWordsForReview,
} from './spelling.ts';
import { SCHOOL_WORDS } from './wordlist.ts';

test('letter names become letters', () => {
  assert.equal(normalizeSpokenSpelling('see ay tee'), 'CAT');
  assert.equal(normalizeSpokenSpelling('E L E P H A N T'), 'ELEPHANT');
  assert.equal(normalizeSpokenSpelling('bee eye see why see ell ee'), 'BICYCLE');
  assert.equal(normalizeSpokenSpelling('aych ee ell ell oh'), 'HELLO');
  assert.equal(normalizeSpokenSpelling('zed ee bee ar ay'), 'ZEBRA');
});

test('double letters and fillers', () => {
  assert.equal(normalizeSpokenSpelling('double u'), 'W');
  assert.equal(normalizeSpokenSpelling('double you'), 'W');
  assert.equal(normalizeSpokenSpelling('double l'), 'LL');
  assert.equal(normalizeSpokenSpelling('capital c a t'), 'CAT');
  assert.equal(normalizeSpokenSpelling('A as in apple, P, P, L, E'), 'APPLE');
});

test('a whole spoken word is kept as a word', () => {
  assert.equal(normalizeSpokenSpelling('elephant'), 'ELEPHANT');
  assert.equal(normalizeSpokenSpelling('the word is elephant'), 'ELEPHANT');
});

test('answers keep only letters', () => {
  assert.equal(cleanAnswer(' c a t! '), 'CAT');
  assert.deepEqual(compareSpelling('cat', 'c a t').rows.map((r) => r.ok), [true, true, true]);
  assert.equal(compareSpelling('cat', 'caz').ok, false);
});

test('word list import dedupes and ignores junk', () => {
  assert.deepEqual(parseWordList('apple, Banana\napple 123 strawberry!'), ['apple', 'Banana', 'strawberry']);
});

test('queue puts recent misses before mastered words', () => {
  const stats = {
    cat: { attempts: 2, correct: 1, streak: 0, lastWrong: true, lastSeen: null },
    dog: { attempts: 3, correct: 3, streak: 4, lastWrong: false, lastSeen: null },
  };
  assert.deepEqual(buildQueue(['cat', 'dog', 'fish'], stats, 2).slice(0, 1), ['cat']);
});

test('official format is word, letters, word', () => {
  const parsed = parseSpellingBeeVoice('answer, A, N, S, W, E, R, answer', 'answer');
  assert.equal(parsed.extractedSpelling, 'ANSWER');
  assert.equal(parsed.isValidFormat, true);
  assert.equal(parsed.format, 'word-letters-word');
  assert.equal(parsed.heardWordOnly, false);
});

test('letters alone and a missing final word are still usable', () => {
  assert.equal(parseSpellingBeeVoice('A N S W E R', 'answer').extractedSpelling, 'ANSWER');
  assert.equal(parseSpellingBeeVoice('answer A N S W E R', 'answer').format, 'partial-wrapper');
});

test('saying only the word is not a spelling attempt', () => {
  const parsed = parseSpellingBeeVoice('answer answer', 'answer');
  assert.equal(parsed.extractedSpelling, '');
  assert.equal(parsed.isValidFormat, false);
  assert.equal(parsed.heardWordOnly, true);
});

test('wrong letters are preserved, not auto-corrected', () => {
  assert.equal(
    parseSpellingBeeVoice('answer, A, N, X, W, E, R, answer', 'answer').extractedSpelling,
    'ANXWER',
  );
});

test('double letters work inside the official format', () => {
  assert.equal(
    parseSpellingBeeVoice('balloons, B, A, double L, O, O, N, S, balloons', 'balloons').extractedSpelling,
    'BALLOONS',
  );
  assert.equal(parseSpellingBeeVoice('answer, A, N, S, double-u, E, R, answer', 'answer').extractedSpelling, 'ANSWER');
});

test('a repeated recognition sequence collapses to one spelling', () => {
  const parsed = parseSpellingBeeVoice(
    'answer A N S W E R answer answer A N S W E R answer',
    'answer',
  );
  assert.equal(parsed.extractedSpelling, 'ANSWER');
});

test('multi-word entries use the whole phrase as the wrapper', () => {
  assert.equal(
    parseSpellingBeeVoice('Pacific Ocean, P A C I F I C O C E A N, Pacific Ocean', 'Pacific Ocean')
      .extractedSpelling,
    'PACIFICOCEAN',
  );
});

test('random queue contains every unique word exactly once', () => {
  const queue = shuffledUniqueWords(['cat', 'dog', 'cat', 'fish']);
  assert.equal(queue.length, 3);
  assert.deepEqual([...queue].sort(), ['cat', 'dog', 'fish']);
});

test('review ordering puts wrong and weak words first', () => {
  const stats = {
    cat: { attempts: 4, correct: 4, streak: 4, lastWrong: false, lastSeen: null },
    dog: { attempts: 4, correct: 1, streak: 0, lastWrong: true, lastSeen: null },
    fish: { attempts: 2, correct: 1, streak: 1, lastWrong: false, lastSeen: null },
  };
  assert.equal(sortWordsForReview(['cat', 'fish', 'dog'], stats)[0], 'dog');
  assert.deepEqual(buildGlobalReviewWords(['cat', 'fish', 'dog'], stats), ['dog']);
});

test('school list has 270 entries, no duplicates, alphabetical', () => {
  assert.equal(SCHOOL_WORDS.length, 270);
  const keys = SCHOOL_WORDS.map(lettersOnly);
  assert.equal(new Set(keys).size, keys.length);
  for (let i = 1; i < keys.length; i++) {
    assert.ok(keys[i] > keys[i - 1], `out of order at entry ${i + 1}: ${SCHOOL_WORDS[i]}`);
  }
  assert.deepEqual(
    SCHOOL_WORDS.filter((w) => w.includes(' ')),
    ['credit card', 'iced tea', 'Pacific Ocean', 'question mark'],
  );
});

test('multi-word entries compare by letters', () => {
  assert.equal(compareSpelling('credit card', 'creditcard').ok, true);
  assert.equal(compareSpelling('Pacific Ocean', 'pacificocean').ok, true);
  assert.equal(compareSpelling('iced tea', 'icetea').ok, false);
});
