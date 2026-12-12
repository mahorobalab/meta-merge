/**
 * Pure built-in Editor Script transformations (WinMerge EDITOR_SCRIPT equivalents).
 * Works identically across Web, Tauri Desktop, and VS Code Webview with zero external dependencies.
 */

export type EditorScriptId =
  | 'sortAscending'
  | 'sortDescending'
  | 'removeDuplicates'
  | 'countDuplicates'
  | 'makeUpper'
  | 'makeLower'
  | 'insertDatetime'
  | 'prettifyJson'
  | 'prettifyJsonSorted'
  | 'unescapeJavaProperties';

export interface EditorScriptResult {
  ok: boolean;
  text: string;
  error?: string;
}

function detectLineEnding(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function splitLinesPreservingEol(text: string): { lines: string[]; eol: '\r\n' | '\n'; hadTrailingEol: boolean } {
  const eol = detectLineEnding(text);
  const hadTrailingEol = text.endsWith('\n');
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (hadTrailingEol && lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return { lines, eol, hadTrailingEol };
}

function joinLinesPreservingEol(lines: string[], eol: '\r\n' | '\n', hadTrailingEol: boolean): string {
  if (lines.length === 0) return '';
  return lines.join(eol) + (hadTrailingEol ? eol : '');
}

export function sortLinesAscending(text: string): string {
  const { lines, eol, hadTrailingEol } = splitLinesPreservingEol(text);
  const sorted = [...lines].sort((a, b) => a.localeCompare(b));
  return joinLinesPreservingEol(sorted, eol, hadTrailingEol);
}

export function sortLinesDescending(text: string): string {
  const { lines, eol, hadTrailingEol } = splitLinesPreservingEol(text);
  const sorted = [...lines].sort((a, b) => b.localeCompare(a));
  return joinLinesPreservingEol(sorted, eol, hadTrailingEol);
}

export function removeDuplicateLines(text: string): string {
  const { lines, eol, hadTrailingEol } = splitLinesPreservingEol(text);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const line of lines) {
    if (!seen.has(line)) {
      seen.add(line);
      unique.push(line);
    }
  }
  return joinLinesPreservingEol(unique, eol, hadTrailingEol);
}

export function countDuplicateLines(text: string): string {
  const { lines, eol, hadTrailingEol } = splitLinesPreservingEol(text);
  const counts = new Map<string, number>();
  for (const line of lines) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const output: string[] = [];
  for (const [line, count] of counts.entries()) {
    output.push(`${count}\t${line}`);
  }
  return joinLinesPreservingEol(output, eol, hadTrailingEol);
}

function sortJsonValueRecursively(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValueRecursively);
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
      sorted[key] = sortJsonValueRecursively(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function prettifyJsonText(text: string, sortKeys: boolean = false): EditorScriptResult {
  try {
    const parsed = JSON.parse(text);
    const target = sortKeys ? sortJsonValueRecursively(parsed) : parsed;
    return { ok: true, text: JSON.stringify(target, null, 2) };
  } catch (err: any) {
    return { ok: false, text, error: err?.message || 'Invalid JSON' };
  }
}

/**
 * Decodes \uXXXX Unicode escape sequences (Java .properties / JSON escaped text).
 */
export function unescapeJavaPropertiesText(text: string): string {
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

export function runEditorScript(
  scriptId: EditorScriptId,
  text: string,
  now: Date = new Date()
): EditorScriptResult {
  switch (scriptId) {
    case 'sortAscending':
      return { ok: true, text: sortLinesAscending(text) };
    case 'sortDescending':
      return { ok: true, text: sortLinesDescending(text) };
    case 'removeDuplicates':
      return { ok: true, text: removeDuplicateLines(text) };
    case 'countDuplicates':
      return { ok: true, text: countDuplicateLines(text) };
    case 'makeUpper':
      return { ok: true, text: text.toUpperCase() };
    case 'makeLower':
      return { ok: true, text: text.toLowerCase() };
    case 'insertDatetime':
      return { ok: true, text: now.toISOString() };
    case 'prettifyJson':
      return prettifyJsonText(text, false);
    case 'prettifyJsonSorted':
      return prettifyJsonText(text, true);
    case 'unescapeJavaProperties':
      return { ok: true, text: unescapeJavaPropertiesText(text) };
  }
}
