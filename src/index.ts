export { scanDir, scanText, type ScanOptions } from './scan.js';
export { diffUnicode as diffText } from './unicode/index.js';
export { explainRule, RULES, SCHEMA_VERSION, type Severity, type RuleId } from './rules.js';
export { formatText, formatJson, formatSarif } from './format.js';
export type { Finding, Report } from './report.js';
