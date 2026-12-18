import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVttCues,
  findActiveVttCues,
  hexToRgba,
  formatSubtitleLanguageName,
  loadSavedSubtitleState,
  saveSubtitleState
} from '../src/features/player/domain/subtitleStyle.ts';

describe('subtitleStyle utilities', () => {
  it('parses VTT cues and strips inline tags', () => {
    const vtt = [
      'WEBVTT',
      'Kind: captions',
      '',
      '00:00:01.000 --> 00:00:03.500',
      '<c>Hello</c> <i>world</i>',
      '',
      '01:02.250 --> 01:05.000',
      'Second line'
    ].join('\n');
    const cues = parseVttCues(vtt);
    assert.equal(cues.length, 2);
    assert.deepEqual(cues[0], { start: 1, end: 3.5, text: 'Hello world' });
    assert.deepEqual(cues[1], { start: 62.25, end: 65, text: 'Second line' });
  });

  it('converts hex and opacity percentage to rgba', () => {
    assert.equal(hexToRgba('#000000', 75), 'rgba(0, 0, 0, 0.75)');
    assert.equal(hexToRgba('#ffffff', 100), 'rgba(255, 255, 255, 1)');
  });

  it('formats subtitle language codes into readable names with -orig suffix', () => {
    assert.equal(formatSubtitleLanguageName('en', 'en'), 'English');
    assert.equal(formatSubtitleLanguageName('ko', 'en'), 'Korean');
    assert.equal(formatSubtitleLanguageName('es', 'es'), 'Español');
    assert.equal(formatSubtitleLanguageName('en-orig', 'en'), 'English (auto-generated)');
    assert.equal(formatSubtitleLanguageName('ko-orig', 'es'), 'Coreano (automático)');
    assert.match(formatSubtitleLanguageName('pt-BR', 'en'), /Portuguese/i);
  });

  it('saves and loads persisted subtitle on/off state and preferred language', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v); }
    };
    assert.deepEqual(loadSavedSubtitleState(storage), { enabled: true, preferredLang: '' });
    saveSubtitleState({ enabled: false, preferredLang: 'es' }, storage);
    assert.deepEqual(loadSavedSubtitleState(storage), { enabled: false, preferredLang: 'es' });
  });

  it('findActiveVttCues uses binary search including overlapping cues', () => {
    const cues = parseVttCues([
      'WEBVTT',
      '',
      '00:00:10.000 --> 00:00:14.000',
      'Line B',
      '',
      '00:00:02.000 --> 00:00:06.000',
      'Line A',
      '',
      '00:00:12.000 --> 00:00:15.000',
      'Line C'
    ].join('\n'));
    assert.deepEqual(findActiveVttCues(cues, 1.0), []);
    assert.deepEqual(findActiveVttCues(cues, 4.0).map((c) => c.text), ['Line A']);
    assert.deepEqual(findActiveVttCues(cues, 13.0).map((c) => c.text), ['Line B', 'Line C']);
    assert.deepEqual(findActiveVttCues(cues, 20.0), []);
  });
});
