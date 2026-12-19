import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextTheme,
  normalizeThemeMode,
  resolveTheme,
} from '../src/shared/lib/theme.ts';

test('getNextTheme cycles light -> icecream -> dark -> oled -> midnight -> forest -> amethyst -> system -> light', () => {
  assert.equal(getNextTheme('light'), 'icecream');
  assert.equal(getNextTheme('icecream'), 'dark');
  assert.equal(getNextTheme('dark'), 'oled');
  assert.equal(getNextTheme('oled'), 'midnight');
  assert.equal(getNextTheme('midnight'), 'forest');
  assert.equal(getNextTheme('forest'), 'amethyst');
  assert.equal(getNextTheme('amethyst'), 'system');
  assert.equal(getNextTheme('system'), 'light');
});

test('resolveTheme maps explicit themes and resolves system via prefersDark', () => {
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('icecream', false), 'icecream');
  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('oled', false), 'oled');
  assert.equal(resolveTheme('midnight', false), 'midnight');
  assert.equal(resolveTheme('forest', false), 'forest');
  assert.equal(resolveTheme('amethyst', false), 'amethyst');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});

test('normalizeThemeMode preserves valid modes and migrates legacy/unknown values to system', () => {
  assert.equal(normalizeThemeMode('light'), 'light');
  assert.equal(normalizeThemeMode('icecream'), 'icecream');
  assert.equal(normalizeThemeMode('dark'), 'dark');
  assert.equal(normalizeThemeMode('oled'), 'oled');
  assert.equal(normalizeThemeMode('midnight'), 'midnight');
  assert.equal(normalizeThemeMode('forest'), 'forest');
  assert.equal(normalizeThemeMode('amethyst'), 'amethyst');
  assert.equal(normalizeThemeMode('system'), 'system');
  assert.equal(normalizeThemeMode(undefined), 'system');
  assert.equal(normalizeThemeMode('custom'), 'system');
  assert.equal(normalizeThemeMode('unknown'), 'system');
});
