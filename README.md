# cloneveil

Inspect a repository **before** you open it in an editor or coding agent.
Review hidden text changes without stripping Persian half-spaces, Indic joins or emoji.

Node ≥22.13.0 · MIT · 30 rules · zero runtime dependencies · offline · read-only

## What can arrive in a checkout?

An ordinary `git clone` does NOT transfer `.git/config` or `.git/hooks`.
It creates local configuration and can install local hook templates.
A handed-over working directory, tarball or zip can already contain both.
Nested working trees and embedded bare repositories deserve the same review.
See [Git clone](https://git-scm.com/docs/git-clone) and
[Git hooks](https://git-scm.com/book/en/v2/Customizing-Git-Git-Hooks).

Tracked files are a separate trust boundary. They can request a command on folder
open, point an MCP launcher at an unpinned package, override a proxy, or change
what a reviewer sees. Whether a setting takes effect depends on the client,
its version, permissions and trust state.

- `.gitmodules` travels with the tree. Review option-like URLs or paths,
  traversal, and symlink targets that collide on case-insensitive filesystems.
  [CVE-2024-32002](https://github.com/git/git/blob/master/Documentation/RelNotes/2.39.4.adoc)
  affected recursive clones. A scan after cloning cannot undo a clone-time action.
- Tracked `.gitattributes` can name a custom filter or diff driver. These references
  are `info` because execution needs a [locally configured driver](https://git-scm.com/docs/gitattributes).
- Historical Claude Code advisories cover
  [startup trust, CVE-2025-59536](https://github.com/anthropics/claude-code/security/advisories/GHSA-4fgq-fpq9-mr3g)
  and [endpoint overrides, CVE-2026-21852](https://github.com/anthropics/claude-code/security/advisories/GHSA-jh7p-qr78-84p7).
  [CVE-2021-42574](https://trojansource.codes/) describes misleading bidirectional display.
  Rule matches do not establish exposure to a particular CVE.

> **no findings ≠ safe**. Use a current Git client, keep submodules uninitialised,
> and scan a stationary, isolated copy from a trusted directory. Never install
> dependencies or launch an agent in the target to perform this check.

## Start here

Build once in a trusted copy of **cloneveil**. A fresh development install needs
the locked compiler and Node types available from npm or cache. The built CLI
and library need only Node.

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.js demo
node dist/cli.js scan --fail-on medium -- /path/to/untrusted-checkout
```

With the package binary on your trusted PATH, use the following commands.
The demo needs no fixture directory and writes nothing.

```text
cloneveil scan [dir] [--format text|json|sarif] [--fail-on high|medium|low] [--max-files N] [--max-file-bytes N]
cloneveil text <file|-> [--format text|json] [--fail-on high|medium|low]
cloneveil diff <before> <after> [--format text|json] [--fail-on high|medium|low]
cloneveil explain <RULE-ID>
cloneveil demo [--format text|json]
cloneveil --help [--json]
cloneveil --version
```

Defaults are `.`, `text` and `high`. Use `--` before paths beginning with a dash.
`text -` reads stdin. Exit **0** means below threshold or an informational command,
**1** means at least one finding at or above threshold, **2** means invalid usage,
I/O failure or malformed UTF-8 in `text` or `diff`. During a tree scan, undecodable
candidate files and malformed configurations produce a high `CV-PARSE-ERROR`.
An incomplete scan produces high `CV-LIMIT`. Review both before proceeding.

### Exact demo output

```text
cloneveil 0.1.0 · in memory
HIGH .claude/settings.json:1:30 CV-CLAUDE-HOOK · Claude command hook
HIGH .gitmodules:2:1 CV-GIT-SUBMODULE-TRAP · Suspicious submodule path or URL
HIGH .mcp.json:1:27 CV-MCP-UNPINNED-RUNNER · Unpinned MCP runner
HIGH .vscode/tasks.json:1:26 CV-VSCODE-FOLDER-OPEN · VS Code folder-open task
HIGH AGENTS.md:1:8 CV-UNI-BIDI-OVERRIDE · Bidirectional embedding or override · U+202E
5 findings · 0 preserved · no findings ≠ safe

Invisible changes · 1 introduced
  U+200C  +0  -0  =1
  U+FE0F  +0  -0  =1
  U+E0048  +1  -0  =0
  U+E0049  +1  -0  =0
HIGH note.txt:1:13 CV-UNI-TAG-SMUGGLE · Hidden tag characters · U+E0048 × 2 · HI
1 finding · 2 preserved · no findings ≠ safe
```

## What gets inspected

| Surface | Paths and signals |
| --- | --- |
| Claude Code | `.claude/settings.json` and `settings.local.json`. Hooks, API key, AWS and OpenTelemetry helpers, status lines, approvals, environment overrides, permissions and plugins. |
| MCP | `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.gemini/settings.json`, `.codex/config.toml`. Shell syntax, runners, host variables and endpoints. Only HTTPS on loopback is exempt from the endpoint rule. |
| VS Code | `.vscode/tasks.json` folder-open tasks and `.vscode/settings.json` executable paths or terminal environments. |
| Dev containers | `.devcontainer/devcontainer.json`, named variants and `.devcontainer.json`. Host initialisation is high. Container lifecycle commands are medium. |
| Git and links | `config`, `config.worktree`, includes, non-sample hooks, submodules, attributes and symlink escapes. Bare roots are recognised by a `.git` suffix or `HEAD` alongside `config`, `objects` or `refs`. |
| Instructions | `CLAUDE.md`, `CLAUDE.local.md`, `.claude/commands/**/*.md`, `.claude/agents/**/*.md`, `AGENTS.md`, `GEMINI.md`, `SKILL.md`, `.cursorrules`, `.cursor/rules/**` and `.github/copilot-instructions.md`. Unicode, broad skill tools and download-to-shell examples. |

Paths are matched recursively. `@path` imports inside `CLAUDE.md` are not followed automatically.
Other regular files count towards the file budget. Their contents are skipped
unless a matching symlink points to them. Use `text` for arbitrary UTF-8. The
[rule inventory](docs/public-facts-sheet.md) links to primary references.
Run `cloneveil explain CV-DEVCONTAINER-HOST-CMD` for a review prompt.

## Read a diff

`changes` is a multiset comparison. For each invisible code point, `+` means added,
`-` removed and `=` retained. The report-level `preserved` counts accepted points
in the after text. `introduced` holds newly suspicious occurrences and drives the
exit code. Matching uses the rule and character or full payload, independent of
line movement. Moving an identical finding can therefore go unreported.
Review the ordinary text diff alongside this one.

- Persian `می‌خواهم` and `کتاب‌ها` retain their ZWNJ. Arabic-script, Syriac,
  N’Ko and Mandaic letters, combining marks, Indic viramas and recognised emoji
  joins receive contextual handling. These script heuristics do not establish linguistic validity.
- English, Welsh and Scottish emoji subdivision flags are preserved. A single
  VS15/VS16 after an emoji base or a supplementary selector after a unified
  ideograph is accepted. Other selector runs and tag payloads get an escaped
  preview of up to 64 bytes. No IVS registry lookup occurs.
- Direction marks and balanced same-line prose isolates are preserved.
  Overrides, embeddings and misplaced isolates are reported. Code span and
  frontmatter recognition is deliberately limited.

Treat all previews and paths as untrusted data. Keep reports private.
Output escapes terminal controls and direction controls. It omits command
bodies and environment values. A decoded preview may itself contain sensitive data.

## Library and automation

```js
import { scanDir, scanText, diffText, formatSarif } from 'cloneveil';
import { scanUnicode, diffUnicode, escapeForTerminal, UNICODE_VERSION } from 'cloneveil/unicode';

const review = scanDir('/path/to/checkout', { maxFiles: 5000 });
const sarif = formatSarif(review);
const settings = scanText('{"git.path":"./tool"}', '.vscode/settings.json');
const delta = diffText('می‌خواهم', 'می‌خواهم\u202E');
```

ESM functions are synchronous. `scanText(text, path?)` applies path-specific
rules and defaults to Unicode review. `diffText` aliases `diffUnicode`.
The root also exports `RULES`, `explainRule`, `formatText`, `formatJson` and
`SCHEMA_VERSION`. Formatters return strings. JSON schema version `1.0.0`
orders findings by escaped path, line, column and rule ID. Positions start at
one and columns count UTF-16 code units. Scan SARIF uses version 2.1.0, relative
artifact URIs and error/warning/note levels for
[GitHub Code Scanning](https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/sarif-support-for-code-scanning).
Uploading is a separate action. See [agents.json](agents.json) and [SKILL.md](SKILL.md).

## Boundaries

- Default budgets are 5,000 files/links and 1,048,576 bytes per candidate.
  Maximum overrides are 100,000 and 16 MiB. Direct text inputs are bounded to
  16 MiB each. Traversal stops below depth 32, JSON depth is capped at 64, and
  additional limits bound inventory, tokens, lines, findings and total bytes.
- Symlinks are resolved against the scan inventory using `lstat` and `readlink`.
  For linked files and directories, the scanner applies the link path's rules
  to inventoried regular files, opening them only by their original paths.
  It checks both slash styles and considers case and NFC variants on lookup misses.
  Missing or incomplete candidate targets produce high `CV-LIMIT`. Link cycles
  and expansion limits also trigger high `CV-SYMLINK-ESCAPE` because containment
  could not be established. Git includes and external worktree pointers are never
  followed. Use a fixed snapshot. Concurrent replacement of parent directories,
  mount points and hard-link provenance are outside this model.
- JSONC supports comments and trailing commas. Duplicate keys fail closed.
  Codex TOML supports ordinary tables, dotted keys, single-line strings, booleans,
  decimal integers, arrays and inline tables. Git INI supports quoted subsections
  and continuations. Unsupported syntax may be flagged. These checks do not
  implement every client schema, shell, Markdown or YAML dialect.
- No subprocesses, network, telemetry, automatic fixes, secret detection,
  dependency analysis, package lookups, model calls or continuous monitoring.
  An archive must already have been extracted in isolation. The scanner cannot
  assess prior execution, user-level settings or attacker intent.

## Reproduce the checks

```sh
npm run typecheck && npm test && npm run demo
node scripts/benchmark.mjs
```

On an Apple M5 Max, macOS arm64, Node 26.7.0, one local run measured **31.025 ms
median, 41.723 ms p95** over 21 warm scans after one warm-up. The development
benchmark creates 250 temporary directories with 1,000 files, reads 750 matching
files, and verifies 16,000 preserved points and zero findings per run. It times
`scanDir` only. Startup, fixture creation and removal are excluded. Disk and
cache conditions vary.

To regenerate the [Unicode 17.0 tables](src/unicode/tables.ts) offline, use Node
26.7.0 with ICU 78.3 and run `node scripts/gen-unicode-tables.mjs`. Property ranges
are pinned. Recognised emoji ZWJ sequences use the running Node engine’s Unicode
data, so newer sequences can differ between Node releases.
[Unicode License v3](docs/UNICODE-LICENSE.txt) applies to Unicode data.
The code is [MIT licensed](LICENSE).

---

## Companion Lab, Browser Tool & Podcast

![cloneveil architecture blueprint](docs/architecture-blueprint.webp)

- **7-Asset Engineering Hub (deck, video, quiz, flashcards & study guide):** [sinaestavi.com/lab/cloneveil/](https://sinaestavi.com/lab/cloneveil/)
- **Zero-Backend Browser Tool (offline invisible-Unicode diff, `connect-src 'none'`):** [sinaestavi.com/lab/tools/unicode-diff/](https://sinaestavi.com/lab/tools/unicode-diff/)
- **Podcast Deep Dive:** [English Episode #5](https://sinaestavi.com/podcast/pre-flight-untrusted-repo-quarantine/) · [Persian Episode #4](https://sinaestavi.com/fa/podcast/pre-flight-untrusted-repo-quarantine/)

*by Sina Estavi · [sinaestavi.com](https://sinaestavi.com/)*
