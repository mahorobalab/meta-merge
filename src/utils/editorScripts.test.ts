import { describe, it, expect } from 'vitest';
import {
  sortLinesAscending,
  sortLinesDescending,
  removeDuplicateLines,
  countDuplicateLines,
  prettifyJsonText,
  unescapeJavaPropertiesText,
  runEditorScript,
} from './editorScripts';

describe('editorScripts', () => {
  it('sorts lines ascending and descending while preserving line endings and trailing newline', () => {
    expect(sortLinesAscending('c\na\nb\n')).toBe('a\nb\nc\n');
    expect(sortLinesDescending('a\r\nc\r\nb\r\n')).toBe('c\r\nb\r\na\r\n');
    expect(sortLinesAscending('b\na')).toBe('a\nb');
    expect(sortLinesAscending('')).toBe('');
  });

  it('removes and counts duplicate lines preserving first-seen order', () => {
    expect(removeDuplicateLines('b\na\nb\nc\na\n')).toBe('b\na\nc\n');
    expect(countDuplicateLines('apple\nbanana\napple\n')).toBe('2\tapple\n1\tbanana\n');
  });

  it('transforms case and inserts ISO datetime', () => {
    expect(runEditorScript('makeUpper', 'Hello MetaMerge').text).toBe('HELLO METAMERGE');
    expect(runEditorScript('makeLower', 'Hello MetaMerge').text).toBe('hello metamerge');
    const fixedDate = new Date('2026-12-12T10:00:00.000Z');
    expect(runEditorScript('insertDatetime', '', fixedDate).text).toBe('2026-12-12T10:00:00.000Z');
  });

  it('prettifies JSON with optional recursive key sorting and reports invalid JSON cleanly', () => {
    const raw = '{"b":1,"a":{"z":2,"y":3}}';
    const pretty = prettifyJsonText(raw, false);
    expect(pretty.ok).toBe(true);
    expect(pretty.text).toBe('{\n  "b": 1,\n  "a": {\n    "z": 2,\n    "y": 3\n  }\n}');

    const sorted = prettifyJsonText(raw, true);
    expect(sorted.ok).toBe(true);
    expect(sorted.text).toBe('{\n  "a": {\n    "y": 3,\n    "z": 2\n  },\n  "b": 1\n}');

    const invalid = prettifyJsonText('{broken', true);
    expect(invalid.ok).toBe(false);
    expect(invalid.text).toBe('{broken');
    expect(invalid.error).toBeTruthy();
  });

  it('unescapes Java properties \\uXXXX sequences without breaking normal text', () => {
    expect(unescapeJavaPropertiesText('greeting=\\u3053\\u3093\\u306b\\u3061\\u306f!')).toBe('greeting=こんにちは!');
    expect(unescapeJavaPropertiesText('plain=abc')).toBe('plain=abc');
  });
});
