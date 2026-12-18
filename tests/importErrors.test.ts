import test from 'node:test';
import assert from 'node:assert/strict';
import { translations } from '../src/shared/i18n/translations.ts';
import { extractRawErrorMessage, localizeImportError } from '../src/features/playlist-import/domain/importErrors.ts';

test('localizeImportError maps Amazon and URL validation codes to English and Spanish', () => {
  const enErrors = translations.en.importModal.errors;
  const esErrors = translations.es.importModal.errors;

  assert.equal(
    localizeImportError('ERR_AMAZON_EMPTY_PLAYLIST', enErrors, enErrors.genericImport),
    enErrors.ERR_AMAZON_EMPTY_PLAYLIST
  );
  assert.ok(!enErrors.ERR_AMAZON_EMPTY_PLAYLIST.includes('pistas públicas'));

  assert.equal(
    localizeImportError('ERR_AMAZON_EMPTY_PLAYLIST', esErrors, esErrors.genericImport),
    esErrors.ERR_AMAZON_EMPTY_PLAYLIST
  );
  assert.ok(esErrors.ERR_AMAZON_EMPTY_PLAYLIST.includes('pistas públicas'));

  assert.equal(
    localizeImportError('ERR_IMPORT_URL_HTTPS_ONLY', enErrors, enErrors.genericImport),
    enErrors.ERR_IMPORT_URL_HTTPS_ONLY
  );
  assert.equal(
    localizeImportError('ERR_IMPORT_URL_HTTPS_ONLY', esErrors, esErrors.genericImport),
    esErrors.ERR_IMPORT_URL_HTTPS_ONLY
  );
});

test('localizeImportError preserves detail suffix for prefixed error codes and handles fallbacks', () => {
  const enErrors = translations.en.importModal.errors;

  assert.equal(
    localizeImportError('ERR_AMAZON_WEBVIEW_INIT: access denied', enErrors, enErrors.genericImport),
    `${enErrors.ERR_AMAZON_WEBVIEW_INIT} (access denied)`
  );
  assert.equal(
    localizeImportError('ERR_GENERIC_IMPORT', enErrors, enErrors.genericImport),
    enErrors.genericImport
  );
  assert.equal(
    localizeImportError('', enErrors, enErrors.genericImport),
    enErrors.genericImport
  );
  assert.equal(
    localizeImportError('Network timeout from custom server', enErrors, enErrors.genericImport),
    'Network timeout from custom server'
  );
});

test('extractRawErrorMessage handles Error objects, strings, and empty values', () => {
  assert.equal(extractRawErrorMessage('  ERR_AMAZON_TIMEOUT  ', 'ERR_GENERIC_IMPORT'), 'ERR_AMAZON_TIMEOUT');
  assert.equal(
    extractRawErrorMessage(new Error('ERR_AMAZON_AUTH_REQUIRED'), 'ERR_GENERIC_IMPORT'),
    'ERR_AMAZON_AUTH_REQUIRED'
  );
  assert.equal(extractRawErrorMessage(null, 'ERR_GENERIC_IMPORT'), 'ERR_GENERIC_IMPORT');
  assert.equal(extractRawErrorMessage('   ', 'ERR_GENERIC_PARSE'), 'ERR_GENERIC_PARSE');
});
