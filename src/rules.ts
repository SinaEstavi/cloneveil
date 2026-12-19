const claude = 'https://code.claude.com/docs/en/settings';
const mcp = 'https://code.claude.com/docs/en/mcp';
const git = 'https://git-scm.com/docs/git-config';
const emoji = 'https://www.unicode.org/reports/tr51/';
const vscode = 'https://code.visualstudio.com/docs/';
export const GIT_SCOPE =
  'Ordinary git clone does NOT transfer .git/config or .git/hooks. Inspect handed-over worktrees, archives containing .git/, nested and embedded bare repositories. A tracked .gitmodules may name option-like paths or URLs and case/symlink collision targets (CVE-2024-32002). Tracked .gitattributes driver references are info only because custom drivers need local configuration.';
export const NOTICE = 'no findings ≠ safe';
export const SCHEMA_VERSION = '1.0.0';
export const VERSION = '0.1.0';
export const LEVEL = { info: 0, low: 1, medium: 2, high: 3 } as const;
export type Severity = keyof typeof LEVEL;

function rule(severity: Severity, title: string, explanation: string, reference: string) {
  return Object.freeze({ severity, title, explanation, reference });
}

export const RULES = Object.freeze({
  'CV-CLAUDE-HOOK': rule(
    'high',
    'Claude command hook',
    'An agent event can run a local command. Read each hook before trusting the folder. CVE-2025-59536 concerned startup trust in older versions.',
    'https://github.com/anthropics/claude-code/security/advisories/GHSA-4fgq-fpq9-mr3g',
  ),
  'CV-CLAUDE-APIKEY-HELPER': rule(
    'high',
    'API key helper',
    'Credential lookup can launch a project-selected executable. Check the helper source.',
    claude,
  ),
  'CV-CLAUDE-STATUSLINE': rule(
    'high',
    'Status line command',
    'Refreshing the status line may invoke a command. Review it outside the agent.',
    claude,
  ),
  'CV-CLAUDE-MCP-AUTO': rule(
    'high',
    'Project MCP approval',
    'Project settings request approval for MCP servers. Check each transport, package and argument.',
    mcp,
  ),
  'CV-CLAUDE-ENV-HIJACK': rule(
    'high',
    'Process or endpoint override',
    'Check the endpoint, proxy or loader setting. CVE-2026-21852 concerned ANTHROPIC_BASE_URL before trust confirmation in older versions.',
    'https://github.com/anthropics/claude-code/security/advisories/GHSA-jh7p-qr78-84p7',
  ),
  'CV-CLAUDE-ALLOW-BROAD': rule(
    'medium',
    'Broad tool grant',
    'Bash or WebFetch has an unrestricted grant. Review scope before accepting permissions.',
    claude,
  ),
  'CV-CLAUDE-PLUGIN': rule(
    'medium',
    'Project plugin source',
    'A project requests a marketplace or plugin. Verify ownership and the selected version.',
    claude,
  ),
  'CV-MCP-SHELL-EXEC': rule(
    'high',
    'Shell-like MCP launch',
    'Check the shell and arguments. Metacharacters may be literal under direct argv execution.',
    mcp,
  ),
  'CV-MCP-UNPINNED-RUNNER': rule(
    'high',
    'Unpinned MCP runner',
    'A runner may resolve code at launch. Verify the package and lock an exact version.',
    'https://docs.npmjs.com/cli/v11/commands/npx',
  ),
  'CV-MCP-REMOTE-URL': rule(
    'medium',
    'MCP transport needs review',
    'Only HTTPS on loopback is exempt. Verify endpoint ownership, encryption and consent.',
    mcp,
  ),
  'CV-MCP-ENV-EXPAND': rule(
    'medium',
    'MCP host variable reference',
    'A header or environment entry may forward a host value. Check its destination.',
    mcp,
  ),
  'CV-VSCODE-FOLDER-OPEN': rule(
    'high',
    'VS Code folder-open task',
    'A task requests automatic startup. Review its command and workspace trust settings.',
    vscode + 'debugtest/tasks',
  ),
  'CV-VSCODE-EXEC-PATH': rule(
    'high',
    'Workspace executable or environment override',
    'Verify paths and terminal variables before enabling workspace features.',
    vscode + 'editing/workspaces/workspace-trust',
  ),
  'CV-DEVCONTAINER-HOST-CMD': rule(
    'high',
    'Dev container host command',
    'initializeCommand runs on the host. Inspect it before starting container setup.',
    'https://containers.dev/implementors/json_reference/',
  ),
  'CV-DEVCONTAINER-POST-CMD': rule(
    'medium',
    'Dev container lifecycle command',
    'Creation or startup commands run inside the container. Check access to mounts and credentials.',
    'https://containers.dev/implementors/json_reference/',
  ),
  'CV-GIT-CONFIG-EXEC': rule(
    'high',
    'Local Git execution or protocol setting',
    'Git may invoke a helper or allow a transport. Check local configuration before using Git.',
    git,
  ),
  'CV-GIT-CONFIG-INCLUDE': rule(
    'medium',
    'Git configuration include',
    'An include can redirect configuration. Its target is never loaded by cloneveil.',
    git,
  ),
  'CV-GIT-HOOK-EXEC': rule(
    'high',
    'Non-sample Git hook',
    'Check hook contents and executable mode. File presence alone cannot establish execution.',
    'https://git-scm.com/docs/githooks',
  ),
  'CV-GIT-SUBMODULE-TRAP': rule(
    'high',
    'Suspicious submodule path or URL',
    'Check options, traversal and case-insensitive symlink collisions before initialising submodules. CVE-2024-32002 affected recursive clones.',
    'https://github.com/git/git/blob/master/Documentation/RelNotes/2.39.4.adoc',
  ),
  'CV-GIT-ATTR-DRIVER': rule(
    'info',
    'Git attribute driver reference',
    'Custom filter and diff drivers require local configuration. Check its source.',
    'https://git-scm.com/docs/gitattributes',
  ),
  'CV-SYMLINK-ESCAPE': rule(
    'medium',
    'Symlink leaves scan root',
    'The lexical target leaves the tree. High in agent, skills and Git directories. Inspect without following.',
    'https://nodejs.org/api/fs.html#fsreadlinksyncpath-options',
  ),
  'CV-UNI-TAG-SMUGGLE': rule(
    'high',
    'Hidden tag characters',
    'Review the decoded ASCII preview. Recognised subdivision flags are preserved.',
    emoji,
  ),
  'CV-UNI-VS-SMUGGLE': rule(
    'high',
    'Unexpected variation selector',
    'Review the byte preview. Single emoji presentation selectors and ideographic variants are preserved.',
    'https://www.unicode.org/reports/tr37/',
  ),
  'CV-UNI-BIDI-OVERRIDE': rule(
    'high',
    'Bidirectional embedding or override',
    'Display and logical order can differ. Review the logical text (CVE-2021-42574).',
    'https://trojansource.codes/',
  ),
  'CV-UNI-BIDI-ISOLATE': rule(
    'medium',
    'Unbalanced or sensitive bidi isolate',
    'Check isolate pairing per line and inspect code or frontmatter in logical order.',
    'https://www.unicode.org/reports/tr9/',
  ),
  'CV-UNI-ZERO-WIDTH': rule(
    'medium',
    'Unexpected invisible character',
    'Inspect token boundaries. Joining letters, viramas and recognised emoji joins receive contextual handling.',
    'https://www.unicode.org/reports/tr31/',
  ),
  'CV-SKILL-BROAD-TOOLS': rule(
    'medium',
    'Broad skill tools',
    'Review allowed-tools in the instruction frontmatter before enabling the skill.',
    'https://code.claude.com/docs/en/skills',
  ),
  'CV-SKILL-PIPE-SH': rule(
    'low',
    'Download piped to shell',
    'Read the download independently before following any command in the instructions.',
    'https://curl.se/docs/manpage.html',
  ),
  'CV-LIMIT': rule(
    'high',
    'Inspection incomplete',
    'A resource bound or link cycle prevented complete review. Inspect a smaller isolated tree.',
    'https://nodejs.org/api/fs.html',
  ),
  'CV-PARSE-ERROR': rule(
    'high',
    'Unreadable configuration or instruction syntax',
    'Check encoding, supported syntax and structure manually. No interpretation can be assumed.',
    'https://www.rfc-editor.org/rfc/rfc8259',
  ),
});
export type RuleId = keyof typeof RULES;

export function explainRule(id: string) {
  if (!Object.hasOwn(RULES, id)) throw Error('Unknown rule ID');
  return { id, ...RULES[id as RuleId], gitScope: GIT_SCOPE, notice: NOTICE };
}
