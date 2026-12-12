import { describe, it, expect } from 'vitest';
import {
  parseOneBasedRanges,
  stripCStyleComments,
  applyPrediffFilters,
} from './prediffFilters';
import { areTextsEqual } from './textNormalizer';

describe('prediffFilters', () => {
  it('parses and merges 1-based range specifications safely', () => {
    expect(parseOneBasedRanges('1-3, 5, 4, 10-8')).toEqual([
      { start: 1, end: 5 },
      { start: 8, end: 10 },
    ]);
    expect(parseOneBasedRanges('0, -1, abc, ')).toEqual([]);
    expect(parseOneBasedRanges(undefined)).toEqual([]);
  });

  it('strips C-style single and block comments while preserving string literals (e.g. URLs)', () => {
    const code = [
      'const url = "https://example.com/a/*not-comment*/"; // trailing comment',
      '/* block',
      '   comment */',
      'const x = 42;',
    ].join('\n');

    const stripped = stripCStyleComments(code);
    expect(stripped).toContain('"https://example.com/a/*not-comment*/"');
    expect(stripped).not.toContain('trailing comment');
    expect(stripped).not.toContain('block');
    expect(stripped).toContain('const x = 42;');
  });

  it('ignores leading line numbers (IgnoreLeadingLineNumbers)', () => {
    const a = '0010 LET A = 1\n0020 PRINT A';
    const b = '0100 LET A = 1\n0200 PRINT A';
    expect(
      applyPrediffFilters(a, { ignoreLeadingLineNumbers: true })
    ).toBe(
      applyPrediffFilters(b, { ignoreLeadingLineNumbers: true })
    );
  });

  it('ignores fixed character column ranges (IgnoreColumns)', () => {
    const a = '2026-12-12 INFO  User logged in';
    const b = '2025-01-01 INFO  User logged in';
    expect(applyPrediffFilters(a, { ignoreColumnsSpec: '1-10' })).toBe(' INFO  User logged in');
    expect(applyPrediffFilters(a, { ignoreColumnsSpec: '1-10' })).toBe(
      applyPrediffFilters(b, { ignoreColumnsSpec: '1-10' })
    );
  });

  it('ignores specified CSV and TSV fields (IgnoreFieldsComma / IgnoreFieldsTab)', () => {
    const csvA = '1,Alice,2026-12-12,admin';
    const csvB = '99,Alice,2025-01-01,admin';
    expect(applyPrediffFilters(csvA, { ignoreFieldsCommaSpec: '1,3' })).toBe('Alice,admin');
    expect(applyPrediffFilters(csvA, { ignoreFieldsCommaSpec: '1,3' })).toBe(
      applyPrediffFilters(csvB, { ignoreFieldsCommaSpec: '1,3' })
    );

    const tsvA = '10\tTokyo\t2026-12-12';
    const tsvB = '10\tTokyo\t2025-01-01';
    expect(applyPrediffFilters(tsvA, { ignoreFieldsTabSpec: '3' })).toBe(
      applyPrediffFilters(tsvB, { ignoreFieldsTabSpec: '3' })
    );
  });

  it('applies regex replace rules (PrediffLineFilter) and safely ignores invalid regexes', () => {
    const logA = 'id=550e8400-e29b-41d4-a716-446655440000 status=ok';
    const logB = 'id=123e4567-e89b-12d3-a456-426614174000 status=ok';
    const rules = [
      { enabled: true, pattern: '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', replacement: '<UUID>' },
      { enabled: true, pattern: '[invalid-regex', replacement: '' },
      { enabled: false, pattern: 'status=ok', replacement: 'DISABLED' },
    ];

    expect(applyPrediffFilters(logA, { regexReplaceRules: rules })).toBe('id=<UUID> status=ok');
    expect(applyPrediffFilters(logA, { regexReplaceRules: rules })).toBe(
      applyPrediffFilters(logB, { regexReplaceRules: rules })
    );
  });

  it('composes cleanly with areTextsEqual without breaking CRLF/LF normalization', () => {
    const a = 'const a = 1; // v1\r\n';
    const b = 'const a = 1; // v2\n';
    const filteredA = applyPrediffFilters(a, { ignoreCommentsC: true });
    const filteredB = applyPrediffFilters(b, { ignoreCommentsC: true });
    expect(
      areTextsEqual(filteredA, filteredB, {
        ignoreLineEndings: true,
        ignoreLeadingTrailingWhitespace: true,
      })
    ).toBe(true);
  });
});
