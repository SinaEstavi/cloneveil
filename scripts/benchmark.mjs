// Development benchmark only. The scanner never creates a fixture.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, cpus } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { scanDir } from 'cloneveil';

const fixture = {
  'AGENTS.md': 'Review می‌خواهم and 👩‍💻.\n'.repeat(32),
  '.mcp.json': '{"mcpServers":{"docs":{"command":"npx","args":["-y","docs@1.2.3"]}}}',
  '.gitattributes': '* text=auto\n',
  'README.md': 'Documentation\n'.repeat(32),
};
const root = mkdtempSync(join(tmpdir(), 'cloneveil-bench-'));
try {
  for (let i = 0; i < 250; i++) {
    const dir = join(root, String(i));
    mkdirSync(dir);
    for (const [name, text] of Object.entries(fixture)) writeFileSync(join(dir, name), text);
  }
  const sample = scanDir(root);
  assert.deepEqual(
    [sample.files, sample.scanned, sample.preserved, sample.findings.length],
    [1000, 750, 16000, 0],
  );
  const timings = [];
  for (let i = 0; i < 21; i++) {
    const start = performance.now();
    const report = scanDir(root);
    timings.push(performance.now() - start);
    assert.deepEqual(report, sample);
  }
  timings.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      node: process.version,
      cpu: cpus()[0]?.model,
      os: process.platform,
      arch: process.arch,
      files: sample.files,
      scanned: sample.scanned,
      runs: timings.length,
      medianMs: +timings[10].toFixed(3),
      p95Ms: +timings[19].toFixed(3),
    }),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
