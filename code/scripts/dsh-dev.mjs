import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { spawn, spawnSync } from 'node:child_process';

const { values } = parseArgs({ options: {
  link: { type: 'boolean', default: false },
  check: { type: 'boolean', default: false },
  'desktop-path': { type: 'string' },
} });
if (process.platform !== 'win32') throw new Error('This launcher targets the verified Windows desktop installation.');
if (values.check && values.link) throw new Error('--check and --link cannot be combined.');
const root = fileURLToPath(new URL('../', import.meta.url));
const home = path.join(root, '.dsh-dev');
const userData = path.join(home, 'electron-data');
const desktop = values['desktop-path'] || path.join(process.env.LOCALAPPDATA, 'Programs/DeepSeek Harness/DeepSeek Harness.exe');
// Same entry and arguments as the installed runtime/cli/bin/dsh.cmd wrapper.
// No shell interpolation and no PowerShell execution-policy changes are needed.
const cli = path.join(path.dirname(desktop), 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
if (!existsSync(desktop) || !existsSync(path.join(path.dirname(desktop), 'resources/app.asar'))) {
  throw new Error('Installed DSH Desktop required; use --desktop-path to select an existing installation.');
}
for (const file of ['lib/index.js', 'lib/client.js']) {
  if (!existsSync(path.join(root, file))) throw new Error('Plugin outputs missing. Run npm.cmd run build first.');
}
const env = { ...process.env, DSH_HOME: home };
delete env.ELECTRON_RUN_AS_NODE;
function runCli(args, inherit = false) {
  const result = spawnSync(desktop, ['--expose-internals', cli, ...args], {
    cwd: root, env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true,
    encoding: 'utf8', stdio: inherit ? 'inherit' : 'pipe',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Bundled DSH CLI failed (exit ${result.status}).`);
  return result.stdout?.trim();
}
const version = runCli(['--version']);
if (version !== '0.2.2-rc.1') throw new Error(`Expected DSH 0.2.2-rc.1; received ${version}.`);
const initialized = existsSync(path.join(home, 'profiles/desktop/package.json'));
console.log(`DSH version: ${version}\nIsolated development home: ${home}\nDesktop profile initialized: ${initialized}`);
if (!values.check) {
  if (values.link) {
    if (!initialized) throw new Error('Start without --link first; complete welcome using Set up later, then rerun with --link.');
    runCli(['plugin', '--profile', 'desktop', 'add', root], true);
  }
  mkdirSync(userData, { recursive: true });
  const child = spawn(desktop, [`--user-data-dir=${userData}`], {
    // This is the user-facing application, not a hidden background helper.
    cwd: root, env, windowsHide: false, detached: true, stdio: 'ignore',
  });
  child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  child.unref();
  console.log('Requested isolated desktop launch/focus; verify the window before claiming UI success.');
  console.log('No existing account or model key is copied. Finish welcome with Set up later, then use --link if needed.');
  console.log('After building/linking: quit THIS test instance via Application > Quit, then run this launcher again. Do not quit your daily instance.');
}
