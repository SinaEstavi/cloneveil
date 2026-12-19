import { NOTICE, RULES, SCHEMA_VERSION, type RuleId, type Severity } from './rules.js';

export function escapeForTerminal(value: string): string {
  return value.replace(/[\\\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (c) =>
    c === '\\' ? '\\\\' : '\\u{' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') + '}',
  );
}

export interface Finding {
  path: string;
  ruleId: RuleId;
  severity: Severity;
  line: number;
  column: number;
  message: string;
}

export interface Report {
  schemaVersion: typeof SCHEMA_VERSION;
  notice: string;
  findings: Finding[];
  preserved: number;
}

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortFindings(findings: Finding[]) {
  return findings.sort(
    (a, b) =>
      compare(a.path, b.path) || a.line - b.line || a.column - b.column || compare(a.ruleId, b.ruleId),
  );
}

// Preserve the exact URI for SARIF without exposing untrusted raw characters.
const originalPaths = new WeakMap<Finding, string>();
export function artifactUri(f: Finding) {
  return (originalPaths.get(f) ?? f.path).toWellFormed().split('/').map(encodeURIComponent).join('/');
}

export class Review {
  private original = '';
  private outputSize = 0;
  findings: Finding[] = [];
  preserved = 0;
  path = '';
  full = false;

  at(path: string) {
    this.original = path;
    this.path = escapeForTerminal(path);
  }

  flag(ruleId: RuleId, line = 1, column = 1, detail = '', severity = RULES[ruleId].severity) {
    if (this.full) return;
    this.outputSize += this.path.length + detail.length;
    if (this.findings.length >= 4096 || this.outputSize > 4_194_304) {
      ruleId = 'CV-LIMIT';
      severity = 'high';
      detail = 'finding budget';
      this.full = true;
    }
    const message = RULES[ruleId].title + (detail ? ' · ' + escapeForTerminal(detail) : '');
    const finding = { path: this.path, line, column, ruleId, severity, message };
    originalPaths.set(finding, this.original);
    this.findings.push(finding);
  }

  finish(): Report {
    sortFindings(this.findings);
    return {
      schemaVersion: SCHEMA_VERSION,
      notice: NOTICE,
      findings: this.findings,
      preserved: this.preserved,
    };
  }
}
