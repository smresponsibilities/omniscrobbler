/**
 * Conservative structural checks, not a complete proof of linear regex execution.
 * Repeated groups containing quantifiers or alternatives are rejected; optional
 * groups remain legal. Escapes and character classes are parsed separately.
 */
export function safeRegex(source: string, flags: string): boolean {
  if (source.length > 200 || /[^gimsu]/.test(flags)) return false;
  type Group = { quantified: boolean; alternative: boolean };
  const stack: Group[] = [{ quantified: false, alternative: false }];
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (char === '\\') {
      if (!inClass && /[1-9k]/.test(source[i + 1] ?? '')) return false;
      i++;
      continue;
    }
    if (inClass) {
      if (char === ']') inClass = false;
      continue;
    }
    if (char === '[') {
      inClass = true;
      continue;
    }
    if (char === '(') {
      if (source[i + 1] === '?') {
        if (source.slice(i, i + 3) === '(?:') i += 2;
        else return false;
      }
      stack.push({ quantified: false, alternative: false });
      continue;
    }
    const group = stack.at(-1)!;
    if (char === '|') group.alternative = true;
    if (char === '*' || char === '+' || char === '?' || char === '{') group.quantified = true;
    if (char === ')') {
      if (stack.length === 1) return false;
      const closed = stack.pop()!;
      const next = source.slice(i + 1);
      const repeats = /^[*+]|\{\d+(?:,\d*)?\}/.test(next);
      if (repeats && (closed.quantified || closed.alternative)) return false;
      const parent = stack.at(-1)!;
      parent.quantified ||= closed.quantified || repeats || next.startsWith('?');
      parent.alternative ||= closed.alternative;
    }
  }
  return stack.length === 1 && !inClass;
}
