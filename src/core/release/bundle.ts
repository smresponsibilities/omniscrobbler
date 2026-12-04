import { createHash } from 'node:crypto';
import ts from 'typescript';
import { forbiddenExtensionPath } from './archive.ts';
import type {
  AuditResult,
  CompilerException,
  ReleaseEntry,
  ReleaseIssue,
  ReleaseIssueCode,
} from './release-contract';

function noncharacter(point: number): boolean {
  return point <= 0x10ffff && ((point >= 0xfdd0 && point <= 0xfdef) || (point & 0xffff) >= 0xfffe);
}

function containsNoncharacter(text: string): boolean {
  for (const char of text) {
    if (noncharacter(char.codePointAt(0) ?? 0)) return true;
  }
  // Decode escaped BMP and supplementary scalar forms, including surrogate pairs.
  const decoded = text.replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})/gi, (raw, wide, short) => {
    const point = Number.parseInt(wide ?? short, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : raw;
  });
  for (const char of decoded) {
    if (noncharacter(char.codePointAt(0) ?? 0)) return true;
  }
  return false;
}

function member(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
    return node.argumentExpression.text;
  return undefined;
}

function literalLocal(node: ts.Node | undefined): boolean {
  return (
    node !== undefined &&
    ts.isStringLiteralLike(node) &&
    /^(?:\.{1,2}\/|\/(?!\/))/.test(node.text) &&
    !node.text.includes('\\')
  );
}

function scanScript(path: string, text: string, issues: Set<ReleaseIssueCode>): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const sinks: string[] = [];
  function walk(node: ts.Node) {
    const key = member(node);
    if (key === 'innerHTML' || key === 'outerHTML' || key === 'insertAdjacentHTML') {
      const parent = node.parent;
      if (
        parent &&
        ts.isBinaryExpression(parent) &&
        parent.left === node &&
        parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      ) {
        const statement = parent.parent;
        sinks.push(
          statement && ts.isExpressionStatement(statement)
            ? statement.getText(source)
            : parent.getText(source),
        );
      } else {
        // Conservatively reject unclassified references, including method aliases.
        sinks.push(node.getText(source));
      }
    }
    if (
      (ts.isIdentifier(node) && ['eval', 'Function'].includes(node.text)) ||
      key === 'eval' ||
      key === 'Function'
    )
      issues.add('dynamic-code');
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      !literalLocal(node.moduleSpecifier)
    )
      issues.add('remote-code');
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && !literalLocal(node.arguments[0]))
        issues.add('remote-code');
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'importScripts' &&
        !node.arguments.every(literalLocal)
      )
        issues.add('remote-code');
      if (
        ts.isIdentifier(node.expression) &&
        ['setTimeout', 'setInterval'].includes(node.expression.text) &&
        node.arguments[0] &&
        ts.isStringLiteralLike(node.arguments[0])
      )
        issues.add('dynamic-code');
    }
    ts.forEachChild(node, walk);
  }
  walk(source);
  return sinks;
}

export function auditBundle(
  entries: readonly ReleaseEntry[],
  exceptions: readonly CompilerException[],
): AuditResult {
  const issues: ReleaseIssue[] = [];
  const reviewerNotes: string[] = [];
  const seen = new Set<string>();
  const matched = new Set<CompilerException>();
  for (const entry of entries) {
    const codes = new Set<ReleaseIssueCode>();
    const path = entry.path;
    if (
      forbiddenExtensionPath(path) ||
      seen.has(path.toLowerCase()) ||
      (entry.mode & 0o170000) !== 0o100000
    )
      codes.add('forbidden-file');
    seen.add(path.toLowerCase());
    // Binary assets are not decoded as text. Unknown formats fail closed.
    const binary = /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf)$/i.test(path);
    if (!binary) {
      let text: string | undefined;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes);
      } catch {
        codes.add('invalid-utf8');
      }
      if (text !== undefined) {
        if (containsNoncharacter(text)) codes.add('noncharacter');
        if (/sourceMappingURL\s*=/i.test(text)) codes.add('forbidden-file');
        if (/\{@html\b/.test(text)) codes.add('html-sink');
        if (/\.(?:html?|svg)$/i.test(path)) {
          if (
            /<script\b(?![^>]*\bsrc\s*=)[^>]*>/i.test(text) ||
            /<script\b[^>]*\bsrc\s*=\s*["']?\s*(?:[a-z][\w+.-]*:|\/\/)/i.test(text) ||
            /\bon[a-z]+\s*=|javascript\s*:/i.test(text)
          )
            codes.add('remote-code');
        }
        if (/\.(?:m?js|cjs)$/i.test(path)) {
          const sinks = scanScript(path, text, codes);
          const candidates = exceptions.filter((exception) => exception.path === path);
          if (sinks.length > 0) {
            const exception = candidates.length === 1 ? candidates[0] : undefined;
            if (
              exception &&
              exception.occurrences > 0 &&
              exception.sha256 === createHash('sha256').update(entry.bytes).digest('hex') &&
              sinks.length === exception.occurrences &&
              sinks.every((sink) => sink === exception.expression)
            ) {
              matched.add(exception);
              reviewerNotes.push(
                path + ': exact reviewed compiler HTML expression; SHA-256 ' + exception.sha256,
              );
            } else {
              codes.add('html-sink');
            }
          }
        }
        if (!/\.(?:m?js|cjs|html?|svg|css|json|txt|md|xml)$/i.test(path))
          codes.add('forbidden-file');
      }
    }
    for (const code of codes) issues.push({ code, path });
  }
  for (const exception of exceptions) {
    if (!matched.has(exception)) issues.push({ code: 'html-sink', path: exception.path });
  }
  return { issues, reviewerNotes };
}
