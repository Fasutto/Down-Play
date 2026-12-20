import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampUiZoom,
  DEFAULT_UI_ZOOM,
  MAX_UI_ZOOM,
  MIN_UI_ZOOM,
  stepUiZoom,
} from '../src/shared/lib/uiZoom.ts';

test('clampUiZoom clamps bounds and handles invalid values', () => {
  assert.equal(clampUiZoom(Number.NaN), DEFAULT_UI_ZOOM);
  assert.equal(clampUiZoom(Number.POSITIVE_INFINITY), DEFAULT_UI_ZOOM);
  assert.equal(clampUiZoom(0.2), MIN_UI_ZOOM);
  assert.equal(clampUiZoom(3.5), MAX_UI_ZOOM);
  assert.equal(clampUiZoom(1.256), 1.26);
});

test('stepUiZoom increments/decrements without floating-point drift', () => {
  let z = DEFAULT_UI_ZOOM;
  z = stepUiZoom(z, 1);
  assert.equal(z, 1.1);
  z = stepUiZoom(z, 1);
  assert.equal(z, 1.2);
  z = stepUiZoom(z, 1);
  assert.equal(z, 1.3);
  z = stepUiZoom(z, -1);
  assert.equal(z, 1.2);
  assert.equal(stepUiZoom(MIN_UI_ZOOM, -1), MIN_UI_ZOOM);
  assert.equal(stepUiZoom(MAX_UI_ZOOM, 1), MAX_UI_ZOOM);
});
