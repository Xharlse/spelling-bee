import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecognition } from './speech.ts';

class FakeRecognition {
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  onresult: ((event: never) => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start(): void {}
  stop(): void {}
  abort(): void {}
}

(globalThis as unknown as { window: unknown }).window = { SpeechRecognition: FakeRecognition };

type FakeResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };

function result(isFinal: boolean, transcript: string): FakeResult {
  const value = [{ transcript }] as unknown as FakeResult;
  value.isFinal = isFinal;
  return value;
}

test('cumulative recognition snapshots are not appended twice', () => {
  const heard: string[] = [];
  const rec = createRecognition(
    (raw) => heard.push(raw),
    () => assert.fail('unexpected recognition error'),
    () => {},
  );
  assert.ok(rec);

  const events = [
    { resultIndex: 0, results: [result(false, 'answer A')] },
    { resultIndex: 0, results: [result(true, 'answer A'), result(false, 'N')] },
    { resultIndex: 1, results: [result(true, 'answer A'), result(true, 'N'), result(false, 'S')] },
    {
      resultIndex: 2,
      results: [result(true, 'answer A'), result(true, 'N'), result(true, 'S W E R answer')],
    },
  ];
  for (const event of events) rec.onresult?.(event as never);

  assert.deepEqual(heard, [
    'answer A',
    'answer A N',
    'answer A N S',
    'answer A N S W E R answer',
  ]);
});
