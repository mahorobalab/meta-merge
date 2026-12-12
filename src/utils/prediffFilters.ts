/**
 * Pure built-in Pre-diff (PREDIFF) filters (WinMerge PREDIFF plugin equivalents).
 * Transforms text prior to comparison without mutating original files.
 */

export interface RegexReplaceRule {
  enabled: boolean;
  pattern: string;
  replacement: string;
}

export interface PrediffFilterOptions {
  /** Strip C / C++ / JS / TS / PHP comments (// and /* ... *\/) while preserving string literals */
  ignoreCommentsC?: boolean;
  /** Strip leading line numbers on each line (e.g. "0010 PRINT ...") */
  ignoreLeadingLineNumbers?: boolean;
  /** 1-based character column ranges to ignore (e.g. "1-10, 20") */
  ignoreColumnsSpec?: string;
  /** 1-based CSV field indices/ranges to ignore (e.g. "1, 4-5") */
  ignoreFieldsCommaSpec?: string;
  /** 1-based TSV field indices/ranges to ignore (e.g. "2") */
  ignoreFieldsTabSpec?: string;
  /** Regex line replacement rules (PrediffLineFilter equivalent) */
  regexReplaceRules?: RegexReplaceRule[];
}

export interface IndexRange {
  start: number; // 1-based inclusive
  end: number;   // 1-based inclusive
}

/**
 * Parses a 1-based range specification like "1-5, 8, 12-10" into sorted, non-overlapping ranges.
 * Invalid tokens are safely ignored.
 */
export function parseOneBasedRanges(spec?: string): IndexRange[] {
  if (!spec || !spec.trim()) return [];
  const rawRanges: IndexRange[] = [];

  for (const token of spec.split(/[,;\s]+/)) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    const dashMatch = /^(\d+)-(\d+)$/.exec(trimmed);
    if (dashMatch) {
      const a = Number(dashMatch[1]);
      const b = Number(dashMatch[2]);
      if (a >= 1 && b >= 1) {
        rawRanges.push({ start: Math.min(a, b), end: Math.max(a, b) });
      }
      continue;
    }

    const singleMatch = /^(\d+)$/.exec(trimmed);
    if (singleMatch) {
      const n = Number(singleMatch[1]);
      if (n >= 1) {
        rawRanges.push({ start: n, end: n });
      }
    }
  }

  rawRanges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: IndexRange[] = [];
  for (const r of rawRanges) {
    const prev = merged[merged.length - 1];
    if (prev && r.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

/**
 * Strips C-style comments (//... and /*...*\/) while preserving string literals ("..." and '...').
 */
export function stripCStyleComments(text: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        out += ch;
      }
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        if (ch === '\n' || ch === '\r') {
          out += ch;
        }
        i++;
      }
      continue;
    }

    if (inSingle) {
      out += ch;
      if (ch === '\\' && i + 1 < text.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '\\' && i + 1 < text.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      out += ch;
      i++;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      out += ch;
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

function stripColumnsFromLine(line: string, ranges: IndexRange[]): string {
  if (ranges.length === 0 || line.length === 0) return line;
  let out = '';
  for (let idx = 0; idx < line.length; idx++) {
    const col = idx + 1;
    const ignored = ranges.some((r) => col >= r.start && col <= r.end);
    if (!ignored) {
      out += line[idx];
    }
  }
  return out;
}

function stripFieldsFromLine(line: string, delimiter: string, ranges: IndexRange[]): string {
  if (ranges.length === 0 || line.length === 0) return line;
  const fields = line.split(delimiter);
  const kept = fields.filter((_, idx) => {
    const fieldNum = idx + 1;
    return !ranges.some((r) => fieldNum >= r.start && fieldNum <= r.end);
  });
  return kept.join(delimiter);
}

/**
 * Applies all enabled Pre-diff filters in a deterministic, safe order.
 */
export function applyPrediffFilters(text: string, options: PrediffFilterOptions = {}): string {
  if (!text) return text;

  let result = text;

  // 1. Strip C-style comments (multi-line aware)
  if (options.ignoreCommentsC) {
    result = stripCStyleComments(result);
  }

  const colRanges = parseOneBasedRanges(options.ignoreColumnsSpec);
  const csvRanges = parseOneBasedRanges(options.ignoreFieldsCommaSpec);
  const tsvRanges = parseOneBasedRanges(options.ignoreFieldsTabSpec);

  const compiledRules: Array<{ regex: RegExp; replacement: string }> = [];
  if (options.regexReplaceRules && options.regexReplaceRules.length > 0) {
    for (const rule of options.regexReplaceRules) {
      if (!rule.enabled || !rule.pattern) continue;
      try {
        compiledRules.push({
          regex: new RegExp(rule.pattern, 'g'),
          replacement: rule.replacement ?? '',
        });
      } catch {
        // Safely ignore invalid user regex patterns
      }
    }
  }

  const needsLinePass =
    Boolean(options.ignoreLeadingLineNumbers) ||
    colRanges.length > 0 ||
    csvRanges.length > 0 ||
    tsvRanges.length > 0 ||
    compiledRules.length > 0;

  if (!needsLinePass) {
    return result;
  }

  const lines = result.split('\n');
  const transformed = lines.map((rawLine) => {
    const hasCR = rawLine.endsWith('\r');
    let line = hasCR ? rawLine.slice(0, -1) : rawLine;

    if (options.ignoreLeadingLineNumbers) {
      line = line.replace(/^\s*\d+[ \t]*/, '');
    }

    if (colRanges.length > 0) {
      line = stripColumnsFromLine(line, colRanges);
    }

    if (csvRanges.length > 0) {
      line = stripFieldsFromLine(line, ',', csvRanges);
    }

    if (tsvRanges.length > 0) {
      line = stripFieldsFromLine(line, '\t', tsvRanges);
    }

    for (const { regex, replacement } of compiledRules) {
      line = line.replace(regex, replacement);
    }

    return hasCR ? `${line}\r` : line;
  });

  return transformed.join('\n');
}
