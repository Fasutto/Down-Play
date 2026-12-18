import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextTheme,
  normalizeThemeMode,
  resolveTheme,
} from '../src/shared/lib/theme.ts';

test('getNextTheme cycles light -> dark -> system -> light', () => {
  assert.equal(getNextTheme('light'), 'dark');
  assert.equal(getNextTheme('dark'), 'system');
  assert.equal(getNextTheme('system'), 'light');
});

test('resolveTheme maps explicit light/dark and resolves system via prefersDark', () => {
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});

test('normalizeThemeMode preserves valid modes and migrates legacy/unknown values to system', () => {
  assert.equal(normalizeThemeMode('light'), 'light');
  assert.equal(normalizeThemeMode('dark'), 'dark');
  assert.equal(normalizeThemeMode('system'), 'system');
  assert.equal(normalizeThemeMode(undefined), 'system');
  assert.equal(normalizeThemeMode('custom'), 'system');
  assert.equal(normalizeThemeMode('unknown'), 'system');
});
