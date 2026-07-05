import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import test from 'node:test';

const execFileAsync = promisify(execFile);

async function runCli(args) {
  const { stdout } = await execFileAsync(process.execPath, ['src/cli.js', ...args], {
    windowsHide: true,
    timeout: 10000,
  });
  return stdout.trim();
}

test('version output stays in sync with package.json', async () => {
  const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
  const output = await runCli(['--version']);

  assert.equal(output, packageJson.version);
});

test('json output redacts hostname by default', async () => {
  const output = await runCli(['--profile', 'test/fixtures/profile.json', '--json', '--top', '1']);
  const parsed = JSON.parse(output);

  assert.equal(parsed.hardware.os.hostname, '[redacted]');
  assert.equal(parsed.options.showHostname, false);
});

test('json output can include hostname when requested', async () => {
  const output = await runCli(['--profile', 'test/fixtures/profile.json', '--json', '--show-hostname', '--top', '1']);
  const parsed = JSON.parse(output);

  assert.equal(parsed.hardware.os.hostname, 'private-workstation');
  assert.equal(parsed.options.showHostname, true);
});
