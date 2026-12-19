import { RULES, VERSION, type Severity } from './rules.js';
import { artifactUri, type Report } from './report.js';
import type { diffUnicode } from './unicode/index.js';

export const formatJson = (value: unknown) => JSON.stringify(value, null, 2);

export function formatText(report: Report) {
  const lines = [];
  if ('changes' in report) {
    const diff = report as ReturnType<typeof diffUnicode>;
    lines.push('Invisible changes · ' + diff.introduced.length + ' introduced');
    for (const c of diff.changes)
      lines.push('  ' + c.codePoint + '  +' + c.added + '  -' + c.removed + '  =' + c.preserved);
  }
  for (const f of report.findings)
    lines.push(
      f.severity.toUpperCase() +
        ' ' +
        f.path +
        ':' +
        f.line +
        ':' +
        f.column +
        ' ' +
        f.ruleId +
        ' · ' +
        f.message,
    );
  lines.push(
    report.findings.length +
      (report.findings.length === 1 ? ' finding · ' : ' findings · ') +
      report.preserved +
      ' preserved · ' +
      report.notice,
  );
  return lines.join('\n');
}

const levels: Record<Severity, string> = { high: 'error', medium: 'warning', low: 'note', info: 'note' };

export function formatSarif(report: Report) {
  const ids = [...new Set(report.findings.map((f) => f.ruleId))].sort();
  const rules = ids.map((id) => {
    const rule = RULES[id];
    return {
      id,
      shortDescription: { text: rule.title },
      fullDescription: { text: rule.explanation },
      helpUri: rule.reference,
      defaultConfiguration: { level: levels[rule.severity] },
    };
  });
  const results = report.findings.map((f) => ({
    ruleId: f.ruleId,
    ruleIndex: ids.indexOf(f.ruleId),
    level: levels[f.severity],
    message: { text: f.message },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: artifactUri(f) },
          region: { startLine: f.line, startColumn: f.column },
        },
      },
    ],
  }));
  return formatJson({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: { driver: { name: 'cloneveil', semanticVersion: VERSION, rules } },
        columnKind: 'utf16CodeUnits',
        results,
        properties: { notice: report.notice },
      },
    ],
  });
}
