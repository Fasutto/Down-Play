import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomThemeCssVars,
  DEFAULT_CUSTOM_THEME,
  getNextTheme,
  hsvToRgb,
  isLightHexColor,
  normalizeHexColor,
  normalizeThemeMode,
  parseHexInput,
  resolveTheme,
  rgbToHexColor,
  rgbToHsv,
  sanitizeCustomTheme,
} from '../src/shared/lib/theme.ts';

test('getNextTheme cycles light -> icecream -> dark -> oled -> midnight -> forest -> amethyst -> custom -> system -> light', () => {
  assert.equal(getNextTheme('light'), 'icecream');
  assert.equal(getNextTheme('icecream'), 'dark');
  assert.equal(getNextTheme('dark'), 'oled');
  assert.equal(getNextTheme('oled'), 'midnight');
  assert.equal(getNextTheme('midnight'), 'forest');
  assert.equal(getNextTheme('forest'), 'amethyst');
  assert.equal(getNextTheme('amethyst'), 'custom');
  assert.equal(getNextTheme('custom'), 'system');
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
  assert.equal(resolveTheme('custom', false), 'custom');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});

test('normalizeThemeMode preserves valid modes and migrates unknown values to system', () => {
  assert.equal(normalizeThemeMode('light'), 'light');
  assert.equal(normalizeThemeMode('icecream'), 'icecream');
  assert.equal(normalizeThemeMode('dark'), 'dark');
  assert.equal(normalizeThemeMode('oled'), 'oled');
  assert.equal(normalizeThemeMode('midnight'), 'midnight');
  assert.equal(normalizeThemeMode('forest'), 'forest');
  assert.equal(normalizeThemeMode('amethyst'), 'amethyst');
  assert.equal(normalizeThemeMode('custom'), 'custom');
  assert.equal(normalizeThemeMode('system'), 'system');
  assert.equal(normalizeThemeMode(undefined), 'system');
  assert.equal(normalizeThemeMode('unknown'), 'system');
});

test('normalizeHexColor and sanitizeCustomTheme validate and expand hex colors', () => {
  assert.equal(normalizeHexColor('#AbC', '#000000'), '#aabbcc');
  assert.equal(normalizeHexColor(' #112233 ', '#000000'), '#112233');
  assert.equal(normalizeHexColor('red', '#123456'), '#123456');

  assert.deepEqual(sanitizeCustomTheme(null), DEFAULT_CUSTOM_THEME);
  assert.deepEqual(
    sanitizeCustomTheme({ bgApp: '#fff', bgSurface: 'bad', textPrimary: '#111', accent: '#0af' }),
    {
      bgApp: '#ffffff',
      bgSurface: DEFAULT_CUSTOM_THEME.bgSurface,
      textPrimary: '#111111',
      accent: '#00aaff',
    }
  );
});

test('isLightHexColor and buildCustomThemeCssVars handle dark and light custom palettes', () => {
  assert.equal(isLightHexColor('#12131f'), false);
  assert.equal(isLightHexColor('#eef6fb'), true);

  const darkVars = buildCustomThemeCssVars(DEFAULT_CUSTOM_THEME);
  assert.equal(darkVars['--bg-app'], DEFAULT_CUSTOM_THEME.bgApp);
  assert.equal(darkVars['--bg-card'], DEFAULT_CUSTOM_THEME.bgSurface);
  assert.equal(darkVars['--text-primary'], DEFAULT_CUSTOM_THEME.textPrimary);
  assert.equal(darkVars['--accent-pink'], DEFAULT_CUSTOM_THEME.accent);

  const lightVars = buildCustomThemeCssVars({
    bgApp: '#eef6fb',
    bgSurface: '#ffffff',
    textPrimary: '#0f172a',
    accent: '#0284c7',
  });
  assert.equal(lightVars['--bg-app'], '#eef6fb');
  assert.equal(lightVars['--bg-card'], '#ffffff');
  assert.equal(lightVars['--text-primary'], '#0f172a');
  assert.equal(lightVars['--accent-pink'], '#0284c7');
});

test('parseHexInput, rgbToHexColor, rgbToHsv, and hsvToRgb round-trip accurately', () => {
  assert.equal(parseHexInput('f97316'), '#f97316');
  assert.equal(parseHexInput('#0aF'), '#00aaff');
  assert.equal(parseHexInput('not-a-color'), null);

  assert.equal(rgbToHexColor(249, 115, 22), '#f97316');
  assert.equal(rgbToHexColor(300, -10, 128), '#ff0080');

  const hsv = rgbToHsv(249, 115, 22);
  const back = hsvToRgb(hsv.h, hsv.s, hsv.v);
  assert.ok(Math.abs(back.r - 249) <= 1);
  assert.ok(Math.abs(back.g - 115) <= 1);
  assert.ok(Math.abs(back.b - 22) <= 1);
});
