import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildQueue,
  cleanAnswer,
  compareSpelling,
  lettersOnly,
  normalizeSpokenSpelling,
  parseWordList,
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
