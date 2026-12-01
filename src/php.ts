const OPENERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSERS = new Set([')', ']', '}']);

export function stripComments(source: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\'' || ch === '"') {
      const end = skipString(source, i);
      out.push(source.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const end = indexOrEnd(source, '\n', i);
      out.push(blank(source.slice(i, end)));
      i = end;
      continue;
    }
    if (ch === '#' && source[i + 1] === '[') {
      // Attribute, not a comment - keep it.
      out.push(ch);
      i++;
      continue;
    }
    if (ch === '#') {
      const end = indexOrEnd(source, '\n', i);
      out.push(blank(source.slice(i, end)));
      i = end;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2);
      const end = close === -1 ? source.length : close + 2;
      out.push(blank(source.slice(i, end)));
      i = end;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

function indexOrEnd(source: string, needle: string, from: number): number {
  const at = source.indexOf(needle, from);
  return at === -1 ? source.length : at;
}

export function skipString(source: string, start: number): number {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2;
      continue;
    }
    if (source[i] === quote) {
      return i + 1;
    }
    i++;
  }
  return source.length;
}

export function matchBracket(source: string, start: number): number {
  const open = source[start];
  const close = OPENERS[open];
  if (!close) {
    return -1;
  }
  const stack: string[] = [close];
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\'' || ch === '"') {
      i = skipString(source, i);
      continue;
    }
    if (OPENERS[ch]) {
      stack.push(OPENERS[ch]);
      i++;
      continue;
    }
    if (CLOSERS.has(ch)) {
      if (stack[stack.length - 1] !== ch) {
        return -1;
      }
      stack.pop();
      if (stack.length === 0) {
        return i;
      }
      i++;
      continue;
    }
    i++;
  }
  return -1;
}

export function splitArgs(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\'' || ch === '"') {
      const end = skipString(text, i);
      current += text.slice(i, end);
      i = end;
      continue;
    }
    if (OPENERS[ch]) {
      depth++;
    } else if (CLOSERS.has(ch)) {
      depth--;
    } else if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      i++;
      continue;
    }
    current += ch;
    i++;
  }
  if (current.trim() !== '') {
    parts.push(current.trim());
  }
  return parts;
}

export function splitStatements(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\'' || ch === '"') {
      const end = skipString(text, i);
      current += text.slice(i, end);
      i = end;
      continue;
    }
    if (OPENERS[ch]) {
      depth++;
    } else if (CLOSERS.has(ch)) {
      depth--;
    } else if (ch === ';' && depth === 0) {
      if (current.trim() !== '') {
        parts.push(current.trim());
      }
      current = '';
      i++;
      continue;
    }
    current += ch;
    i++;
  }
  if (current.trim() !== '') {
    parts.push(current.trim());
  }
  return parts;
}

export interface Call {
  name: string;
  args: string[];
}

export function parseChain(text: string, from: number): Call[] {
  const calls: Call[] = [];
  let i = from;
  while (i < text.length) {
    const arrow = text.indexOf('->', i);
    if (arrow === -1) {
      break;
    }
    const nameMatch = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(arrow + 2));
    if (!nameMatch) {
      break;
    }
    const name = nameMatch[1];
    let cursor = arrow + 2 + nameMatch[0].length;
    const rest = text.slice(cursor);
    const parenMatch = /^\s*\(/.exec(rest);
    let args: string[] = [];
    if (parenMatch) {
      const openAt = cursor + parenMatch[0].length - 1;
      const closeAt = matchBracket(text, openAt);
      if (closeAt === -1) {
        break;
      }
      args = splitArgs(text.slice(openAt + 1, closeAt));
      cursor = closeAt + 1;
    }
    calls.push({ name, args });
    i = cursor;
  }
  return calls;
}

export function isStringLiteral(arg: string): boolean {
  const trimmed = arg.trim();
  return trimmed.length >= 2
    && (trimmed[0] === '\'' || trimmed[0] === '"')
    && skipString(trimmed, 0) === trimmed.length;
}

export function stringValue(arg: string | undefined): string | undefined {
  if (arg === undefined) {
    return undefined;
  }
  const trimmed = stripNamedArg(arg).trim();
  if (!isStringLiteral(trimmed)) {
    return undefined;
  }
  const quote = trimmed[0];
  const body = trimmed.slice(1, -1);
  if (quote === '\'') {
    return body.replace(/\\(['\\])/g, '$1');
  }
  return body
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\(["\\$])/g, '$1');
}

export function stripNamedArg(arg: string): string {
  const match = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*:(?!:)\s*/.exec(arg);
  return match ? arg.slice(match[0].length) : arg;
}

export function namedArg(args: string[], name: string): string | undefined {
  const prefix = new RegExp(`^\\s*${name}\\s*:(?!:)\\s*`);
  for (const arg of args) {
    if (prefix.test(arg)) {
      return arg.replace(prefix, '');
    }
  }
  return undefined;
}

export function argAt(args: string[], position: number, name?: string): string | undefined {
  const positional = args.filter((arg) => !/^\s*[A-Za-z_][A-Za-z0-9_]*\s*:(?!:)/.test(arg));
  const value = positional[position];
  if (value !== undefined) {
    return value;
  }
  return name ? namedArg(args, name) : undefined;
}

export function arrayValues(arg: string | undefined): string[] {
  if (arg === undefined) {
    return [];
  }
  const trimmed = stripNamedArg(arg).trim();
  let inner = trimmed;
  if (trimmed.startsWith('[')) {
    const close = matchBracket(trimmed, 0);
    inner = close === -1 ? trimmed.slice(1) : trimmed.slice(1, close);
  } else if (/^array\s*\(/.test(trimmed)) {
    const openAt = trimmed.indexOf('(');
    const close = matchBracket(trimmed, openAt);
    inner = close === -1 ? trimmed.slice(openAt + 1) : trimmed.slice(openAt + 1, close);
  } else {
    const single = stringValue(trimmed);
    return single === undefined ? [] : [single];
  }
  return splitArgs(inner)
    .map((value) => stringValue(value) ?? constantName(value))
    .filter((value): value is string => value !== undefined);
}

function constantName(value: string): string | undefined {
  const match = /([A-Za-z_][A-Za-z0-9_]*)(?:->value)?\s*$/.exec(value.trim());
  if (!match) {
    return undefined;
  }
  return /^[A-Za-z_][A-Za-z0-9_:\\]*(?:->value)?$/.test(value.trim()) ? match[1] : undefined;
}
