#!/usr/bin/env node
import { DEFAULTS, readInput } from './files.js';
import { formatJson, formatSarif, formatText } from './format.js';
import { GIT_SCOPE, LEVEL, NOTICE, SCHEMA_VERSION, VERSION, explainRule } from './rules.js';
import { scanDir, scanMemory } from './scan.js';
import { diffUnicode, escapeForTerminal, scanUnicode } from './unicode/index.js';
import { Limit } from './config.js';
import { Review, type Report } from './report.js';

const commands = {
  scan: 'scan [dir] [--format text|json|sarif] [--fail-on high|medium|low] [--max-files N] [--max-file-bytes N]',
  text: 'text <file|-> [--format text|json] [--fail-on high|medium|low]',
  diff: 'diff <before> <after> [--format text|json] [--fail-on high|medium|low]',
  explain: 'explain <RULE-ID>',
  demo: 'demo [--format text|json]',
  help: '--help [--json]',
  version: '--version',
};
const manifest = {
  name: 'cloneveil',
  version: VERSION,
  schemaVersion: SCHEMA_VERSION,
  commands,
  defaults: { directory: '.', format: 'text', failOn: 'high', ...DEFAULTS },
  exitCodes: {
    0: 'below threshold or informational command',
    1: 'at or above threshold',
    2: 'usage or input error',
  },
  offline: true,
  readOnly: true,
  subprocesses: false,
  notice: NOTICE,
};

function usage(): never {
  throw Error('Invalid arguments. See cloneveil --help');
}
function print(text: string) {
  process.stdout.write(text + '\n');
}

function demo(json: boolean) {
  const scan = scanMemory({
    '.claude/settings.json': '{"hooks":{"Stop":[{"hooks":[{"command":"example"}]}]}}',
    '.mcp.json': '{"mcpServers":{"example":{"command":"npx","args":["-y","example"]}}}',
    '.vscode/tasks.json': '{"tasks":[{"runOptions":{"runOn":"folderOpen"}}]}',
    '.gitmodules': '[submodule "example"]\npath = ../example',
    'AGENTS.md': 'Review \u202ethis',
  });
  const original = 'می‌خواهم ❤\ufe0f';
  const diff = diffUnicode(original, original + ' \u{e0048}\u{e0049}', 'note.txt');
  print(
    json
      ? formatJson({ schemaVersion: SCHEMA_VERSION, notice: NOTICE, scan, diff })
      : ['cloneveil ' + VERSION + ' · in memory', formatText(scan), '', formatText(diff)].join('\n'),
  );
}

function main(argv: string[]) {
  const [cmd, ...args] = argv;
  if (cmd === '--version' && !args.length) {
    print(VERSION);
    return 0;
  }
  if (cmd === '--help') {
    if (args.length === 1 && args[0] === '--json') print(formatJson(manifest));
    else if (args.length) usage();
    else
      print(
        [
          'cloneveil ' + VERSION + ' · offline repository pre-flight and invisible text review',
          '',
          ...Object.values(commands).map((s) => '  cloneveil ' + s),
          '',
          'Defaults · . · text · high · 5000 files · 1048576 bytes/file',
          'Exit 0 below threshold, 1 findings at threshold or above, 2 usage or input error',
          NOTICE,
        ].join('\n'),
      );
    return 0;
  }
  if (cmd === 'explain' && args.length === 1) {
    const rule = explainRule(args[0]!);
    print(
      [
        rule.id + ' · ' + rule.severity + ' · ' + rule.title,
        rule.explanation,
        rule.reference,
        '',
        GIT_SCOPE,
        NOTICE,
      ].join('\n'),
    );
    return 0;
  }
  if (!cmd || !['scan', 'diff', 'text', 'demo'].includes(cmd)) usage();
  const files: string[] = [];
  const flags = new Map<string, string>();
  let positional = false;
  for (let i = 0; i < args.length; i++) {
    const k = args[i]!;
    if (!positional && k === '--') {
      positional = true;
      continue;
    }
    if (positional || !k.startsWith('-') || k === '-') {
      files.push(k);
      continue;
    }
    const value = args[++i];
    if (!value || flags.has(k)) usage();
    if (k === '--format') {
      if (!(value === 'text' || value === 'json' || (cmd === 'scan' && value === 'sarif'))) usage();
    } else if (k === '--fail-on' && cmd !== 'demo') {
      if (!['high', 'medium', 'low'].includes(value)) usage();
    } else if (cmd === 'scan' && ['--max-files', '--max-file-bytes'].includes(k)) {
      if (!/^[1-9]\d*$/.test(value)) usage();
    } else usage();
    flags.set(k, value);
  }
  const format = flags.get('--format') ?? 'text';
  const threshold = LEVEL[(flags.get('--fail-on') ?? 'high') as keyof typeof LEVEL];
  let report: Report;
  try {
    if (cmd === 'demo' && files.length === 0) {
      demo(format === 'json');
      return 0;
    } else if (cmd === 'scan' && files.length <= 1) {
      report = scanDir(files[0], {
        maxFiles: Number(flags.get('--max-files') ?? DEFAULTS.maxFiles),
        maxFileBytes: Number(flags.get('--max-file-bytes') ?? DEFAULTS.maxFileBytes),
      });
    } else if (cmd === 'text' && files.length === 1) {
      const path = files[0]!;
      report = scanUnicode(readInput(path === '-' ? null : path), path);
    } else if (cmd === 'diff' && files.length === 2) {
      const [before, after] = files as [string, string];
      report = diffUnicode(readInput(before), readInput(after), after);
    } else usage();
  } catch (e) {
    if (!(e instanceof Limit)) throw e;
    const review = new Review();
    review.at(files.join(' → '));
    review.flag('CV-LIMIT', 1, 1, e.message);
    report = review.finish();
  }
  print(
    format === 'json'
      ? formatJson(report)
      : format === 'sarif'
        ? formatSarif(report)
        : formatText(report),
  );
  return report.findings.some((f) => LEVEL[f.severity] >= threshold) ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  const message = e instanceof Error ? e.message : 'Input error';
  process.stderr.write('cloneveil · ' + escapeForTerminal(message) + '\n');
  process.exitCode = 2;
}
