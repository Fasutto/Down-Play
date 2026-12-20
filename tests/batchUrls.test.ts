import test from 'node:test';
import assert from 'node:assert/strict';
import { extractBatchUrls, deriveFallbackTitleFromUrl } from '../src/features/analyzer/domain/batchUrls.ts';

test('extractBatchUrls handles single URL cleanly', () => {
  const result = extractBatchUrls('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.deepEqual(result, ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
});

test('extractBatchUrls parses multiline paste, ignores comments, strips punctuation, and deduplicates', () => {
  const raw = `
    # My queue
    https://www.youtube.com/watch?v=aaa111,
    not-a-url ftp://example.com/file

    (https://youtu.be/bbb222)
    https://www.youtube.com/watch?v=aaa111
    https://vimeo.com/123456;
  `;
  const result = extractBatchUrls(raw);
  assert.deepEqual(result, [
    'https://www.youtube.com/watch?v=aaa111',
    'https://youtu.be/bbb222',
    'https://vimeo.com/123456',
  ]);
});

test('deriveFallbackTitleFromUrl extracts readable identifier', () => {
  assert.equal(deriveFallbackTitleFromUrl('https://www.youtube.com/watch?v=abc123'), 'Video abc123');
  assert.equal(deriveFallbackTitleFromUrl('https://example.com/my-cool_clip'), 'my cool clip');
});
