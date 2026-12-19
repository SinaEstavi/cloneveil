# cloneveil 0.1.0 · public facts

Local verification on 19 December 2026. Source and tests are the evidence for
this build. No hosted run, GitHub SARIF upload or public release is implied.

| Check | Result | Reproduce |
| --- | --- | --- |
| Runtime | ESM, Node ≥22.13.0, zero runtime dependencies, MIT | Inspect `package.json` and `LICENSE` |
| Local gates | 81 passed, 0 failed, 0 skipped on each of Node 22.23.5, 24.24.0 and 26.7.0, macOS arm64 | `npm run typecheck && npm test && npm run demo` |
| Rule coverage | 30 IDs, each with a positive and negative case | `tests/rules.test.mjs` |
| Benign fixture tree | 27 files, zero findings of any severity | `tests/fixtures.mjs` |
| Hostile fixture tree | All 30 rule IDs, repeatable ordering and output | `tests/rules.test.mjs` |
| Demo | 5 repository findings, 1 introduced payload, 2 accepted invisible characters | `node --permission --allow-fs-read=./dist dist/cli.js demo` |
| Output | JSON 1.0.0 and SARIF 2.1.0, tested rule indices, levels and relative URIs | `tests/cli.test.mjs` |
| Unicode | 17.0.0 property ranges, runtime RGI emoji joins, Unicode License v3 | `scripts/gen-unicode-tables.mjs` and `docs/UNICODE-LICENSE.txt` |
| Limits | 5,000 files, 1 MiB per candidate by default, 32 directory levels, JSON depth 64 | `tests/limits.test.mjs` |
| Benchmark | 31.025 ms median, 41.723 ms p95 on Apple M5 Max, Node 26.7.0 | `node scripts/benchmark.mjs` |

The benchmark times 21 warm, synchronous directory scans after one warm-up.
It creates 250 directories, inventories 1,000 files, reads 750 candidates and
checks 16,000 accepted invisible points. It uses nearest-rank p95. The timer
excludes setup, startup, result assertions and teardown. This is one local
observation. It cannot predict throughput on a different tree.

## Rule inventory

Default totals are 18 high, 10 medium, 1 low and 1 informational. The escape
rule escalates to high for candidate files (including root-level instructions)
and review directories. Escapes involving case or Unicode normalisation ambiguity,
link cycles and expansion limits also receive high severity.

| Rule | Default | Review surface |
| --- | --- | --- |
| `CV-CLAUDE-HOOK` | high | [Claude command hook](https://github.com/anthropics/claude-code/security/advisories/GHSA-4fgq-fpq9-mr3g) |
| `CV-CLAUDE-APIKEY-HELPER` | high | [API key, AWS and OpenTelemetry helpers](https://code.claude.com/docs/en/settings) |
| `CV-CLAUDE-STATUSLINE` | high | [Status line command](https://code.claude.com/docs/en/settings) |
| `CV-CLAUDE-MCP-AUTO` | high | [Project MCP approval](https://code.claude.com/docs/en/mcp) |
| `CV-CLAUDE-ENV-HIJACK` | high | [Process or endpoint override](https://github.com/anthropics/claude-code/security/advisories/GHSA-jh7p-qr78-84p7) |
| `CV-CLAUDE-ALLOW-BROAD` | medium | [Broad tool grant](https://code.claude.com/docs/en/settings) |
| `CV-CLAUDE-PLUGIN` | medium | [Project plugin source](https://code.claude.com/docs/en/settings) |
| `CV-MCP-SHELL-EXEC` | high | [Shell-like MCP launch](https://code.claude.com/docs/en/mcp) |
| `CV-MCP-UNPINNED-RUNNER` | high | [Unpinned MCP runner](https://docs.npmjs.com/cli/v11/commands/npx) |
| `CV-MCP-REMOTE-URL` | medium | [MCP transport needs review](https://code.claude.com/docs/en/mcp) |
| `CV-MCP-ENV-EXPAND` | medium | [MCP host variable reference](https://code.claude.com/docs/en/mcp) |
| `CV-VSCODE-FOLDER-OPEN` | high | [VS Code folder-open task](https://code.visualstudio.com/docs/debugtest/tasks) |
| `CV-VSCODE-EXEC-PATH` | high | [Workspace executable or environment override](https://code.visualstudio.com/docs/editing/workspaces/workspace-trust) |
| `CV-DEVCONTAINER-HOST-CMD` | high | [Dev container host command](https://containers.dev/implementors/json_reference/) |
| `CV-DEVCONTAINER-POST-CMD` | medium | [Dev container lifecycle command](https://containers.dev/implementors/json_reference/) |
| `CV-GIT-CONFIG-EXEC` | high | [Local Git execution or protocol setting](https://git-scm.com/docs/git-config) |
| `CV-GIT-CONFIG-INCLUDE` | medium | [Git configuration include](https://git-scm.com/docs/git-config) |
| `CV-GIT-HOOK-EXEC` | high | [Non-sample Git hook](https://git-scm.com/docs/githooks) |
| `CV-GIT-SUBMODULE-TRAP` | high | [Suspicious submodule path or URL](https://github.com/git/git/blob/master/Documentation/RelNotes/2.39.4.adoc) |
| `CV-GIT-ATTR-DRIVER` | info | [Git attribute driver reference](https://git-scm.com/docs/gitattributes) |
| `CV-SYMLINK-ESCAPE` | medium | [Symlink leaves scan root](https://nodejs.org/api/fs.html#fsreadlinksyncpath-options) |
| `CV-UNI-TAG-SMUGGLE` | high | [Hidden tag characters](https://www.unicode.org/reports/tr51/) |
| `CV-UNI-VS-SMUGGLE` | high | [Unexpected variation selector](https://www.unicode.org/reports/tr37/) |
| `CV-UNI-BIDI-OVERRIDE` | high | [Bidirectional embedding or override](https://trojansource.codes/) |
| `CV-UNI-BIDI-ISOLATE` | medium | [Unbalanced or sensitive bidi isolate](https://www.unicode.org/reports/tr9/) |
| `CV-UNI-ZERO-WIDTH` | medium | [Unexpected invisible character](https://www.unicode.org/reports/tr31/) |
| `CV-SKILL-BROAD-TOOLS` | medium | [Broad skill tools](https://code.claude.com/docs/en/skills) |
| `CV-SKILL-PIPE-SH` | low | [Download piped to shell](https://curl.se/docs/manpage.html) |
| `CV-LIMIT` | high | [Inspection incomplete](https://nodejs.org/api/fs.html) |
| `CV-PARSE-ERROR` | high | [Unreadable configuration or instruction syntax](https://www.rfc-editor.org/rfc/rfc8259) |

## Scope of claims

**no findings ≠ safe**. A finding identifies a review surface. It cannot
establish intent, actual command execution, exploitability or installed client
versions. The corpus is synthetic. No detection-rate or false-positive-rate
estimate follows from it. There has been no independent audit in this build.

The scanner reads a static local tree and never launches Git or a command.
It cannot reverse clone-time effects. An ordinary `git clone` does NOT transfer
`.git/config` or `.git/hooks`. Archives, handed-over worktrees and embedded
repositories can carry local metadata. Tracked submodule definitions and
attribute driver references need separate interpretation. A custom attribute
driver requires local configuration.

The four historical references in the [threat model](../README.md) provide
context. The scanner performs no online lookup, secret scanning, software
composition analysis, automatic remediation, or remote reporting.
