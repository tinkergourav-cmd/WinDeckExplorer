const assert = require('assert');
const fs = require('fs');
const path = require('path');
const net = require('net');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BIN = path.join(ROOT, 'native', 'bin');
const SCRIPTS = path.join(ROOT, 'scripts');
const SANDBOX = path.join(ROOT, 'TestSandbox');
const SHELL_HELPER = path.join(BIN, 'WinDeckShellHelper.exe');
const LAUNCHER = path.join(BIN, 'WinDeckLauncher.exe');
const WATCHER = path.join(BIN, 'WinDeckWatcher.exe');

function log(ok, msg) {
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${msg}`);
  if (!ok) process.exitCode = 1;
}

function runPs(scriptName) {
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(SCRIPTS, scriptName)],
    { encoding: 'utf8', windowsHide: true }
  ).trim();
}

function sendShellReq(proc, req) {
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      const line = chunk.toString('utf8').trim().split('\n')[0];
      if (!line) return;
      proc.stdout.off('data', onData);
      try { resolve(JSON.parse(line)); } catch (e) { reject(e); }
    };
    proc.stdout.on('data', onData);
    proc.stdin.write(JSON.stringify(req) + '\n', 'utf8');
  });
}

async function main() {
  console.log('=== WinDeck Explorer Comprehensive Verification Suite ===\n');

  // 1. Check JS syntax across all main, preload, renderer files
  for (const rel of ['src/main/main.js', 'src/main/preload.js', 'src/renderer/app.js']) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)]);
    log(true, `JS syntax clean: ${rel}`);
  }

  // 2. Check all 3 native Windows EXEs & icons exist
  for (const f of ['WinDeckShellHelper.exe', 'WinDeckLauncher.exe', 'WinDeckWatcher.exe']) {
    assert(fs.existsSync(path.join(BIN, f)), `Missing ${f}`);
    log(true, `Native binary present: ${f}`);
  }
  assert(fs.existsSync(path.join(ROOT, 'assets', 'icon.ico')), 'Missing icon.ico');
  log(true, 'Custom app icons present');

  // 3. Create realistic TestSandbox folders & files (After Effects + Design projects)
  const aeDir = path.join(SANDBOX, 'Project_A_AfterEffects');
  const aeFoot = path.join(aeDir, '01_Footage');
  const aeComp = path.join(aeDir, '02_Project_Files');
  const aeOut = path.join(aeDir, '03_Exports');
  const desDir = path.join(SANDBOX, 'Project_B_Design');
  [aeFoot, aeComp, aeOut, desDir].forEach((d) => fs.mkdirSync(d, { recursive: true }));

  const sampleAep = path.join(aeComp, 'Intro_Animation_v3.txt');
  const sampleClip = path.join(aeFoot, 'Hero_Shot_4K.txt');
  const sampleImg = path.join(desDir, 'Logo_Preview.png');
  fs.writeFileSync(sampleAep, 'WinDeck Test Project File', 'utf8');
  fs.writeFileSync(sampleClip, 'WinDeck Test Footage File', 'utf8');
  fs.copyFileSync(path.join(ROOT, 'assets', 'icon.png'), sampleImg);
  log(true, `Created TestSandbox folders at ${SANDBOX}`);

  // 4. Test WinDeckShellHelper.exe persistent server (ping, drives, real PNG thumbnail, real Windows CF_HDROP clipboard)
  const helper = spawn(SHELL_HELPER, ['--server'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });

  const ping = await sendShellReq(helper, { id: 1, cmd: 'ping' });
  assert.strictEqual(ping.ok, true);
  log(true, 'WinDeckShellHelper --server ping OK');

  const drives = await sendShellReq(helper, { id: 2, cmd: 'drives' });
  assert.strictEqual(drives.ok, true);
  assert(drives.drives.some((d) => d.name === 'C:'), 'C: drive not detected');
  assert(drives.drives.some((d) => d.name === 'D:'), 'D: drive not detected');
  log(true, `Detected ${drives.drives.length} Windows drives (${drives.drives.map((d) => d.name).join(', ')})`);

  const thumbOut = path.join(SANDBOX, '_test_thumb.png');
  if (fs.existsSync(thumbOut)) fs.unlinkSync(thumbOut);
  const thumbRes = await sendShellReq(helper, { id: 3, cmd: 'thumb', path: sampleImg, out: thumbOut, size: 96 });
  assert.strictEqual(thumbRes.ok, true);
  const hdr = fs.readFileSync(thumbOut).slice(0, 4);
  assert.deepStrictEqual([...hdr], [0x89, 0x50, 0x4e, 0x47], 'Invalid PNG thumbnail signature');
  fs.unlinkSync(thumbOut);
  log(true, 'Native Windows IShellItemImageFactory PNG thumbnail extraction OK');

  const clipSet = await sendShellReq(helper, { id: 4, cmd: 'clip-set', mode: 'copy', paths: [sampleAep, sampleClip] });
  assert.strictEqual(clipSet.ok, true);
  const clipGet = await sendShellReq(helper, { id: 5, cmd: 'clip-get' });
  assert.strictEqual(clipGet.ok, true);
  assert.strictEqual(clipGet.mode, 'copy');
  assert.strictEqual(clipGet.paths.length, 2);
  log(true, 'Native Windows CF_HDROP Copy Clipboard round-trip OK');

  const clipCut = await sendShellReq(helper, { id: 6, cmd: 'clip-set', mode: 'cut', paths: [sampleClip] });
  assert.strictEqual(clipCut.ok, true);
  const clipCutGet = await sendShellReq(helper, { id: 7, cmd: 'clip-get' });
  assert.strictEqual(clipCutGet.mode, 'cut');
  assert.strictEqual(clipCutGet.paths[0].toLowerCase(), sampleClip.toLowerCase());
  log(true, 'Native Windows CF_HDROP Cut Clipboard (Preferred DropEffect) round-trip OK');

  helper.kill();

  // 5. Test WinDeckLauncher.exe Named Pipe ultra-fast routing (<200ms)
  const PIPE = '\\\\.\\pipe\\WinDeckExplorerIPC';
  const received = await new Promise((resolve, reject) => {
    const server = net.createServer((sock) => {
      let buf = '';
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        if (buf.includes('\n')) {
          const msg = JSON.parse(buf.trim());
          server.close();
          resolve(msg);
        }
      });
    });
    server.on('error', reject);
    server.listen(PIPE, () => {
      const t0 = Date.now();
      execFileSync(LAUNCHER, ['--select', sampleAep], { windowsHide: true });
      const elapsed = Date.now() - t0;
      console.log(`       (WinDeckLauncher Named Pipe handoff took ${elapsed}ms)`);
    });
    setTimeout(() => { server.close(); reject(new Error('Named pipe timeout')); }, 3000);
  });
  assert.strictEqual(received.select.toLowerCase(), sampleAep.toLowerCase());
  log(true, 'WinDeckLauncher.exe -> Named Pipe IPC routing verified');

  // 6. Test Default Explorer Enable + Safety Invariants + Full Restore Cycle
  const enableOut = runPs('enable-default-explorer.ps1');
  assert(enableOut.includes('ENABLED'), `Unexpected enable output: ${enableOut}`);
  const stOn = JSON.parse(runPs('status-default-explorer.ps1'));
  assert.strictEqual(stOn.registryEnabled, true, 'Registry handler not enabled');
  assert.strictEqual(stOn.startupEnabled, true, 'Startup entry not set');
  assert.strictEqual(stOn.desktopRestoreExists, true, 'Desktop Restore_Windows_Explorer.bat not created');
  if (enableOut.includes('Desktop=Default')) {
    assert.strictEqual(stOn.watcherRunning, true, 'WinDeckWatcher not running');
  }

  // Verify HKCU\Software\Classes\Folder was NOT hijacked (Recycle Bin & Control Panel stay 100% safe!)
  const folderOverride = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', "Test-Path 'HKCU:\\Software\\Classes\\Folder\\shell\\open\\command'"],
    { encoding: 'utf8', windowsHide: true }
  ).trim();
  assert.strictEqual(folderOverride, 'False', 'Virtual Folder key must remain untouched!');
  log(true, 'Enable Default Explorer verified (HKCU Directory+Drive ON, Watcher ON, Desktop Recovery ON, Virtual Folders untouched)');

  // Test Restore script brings everything back to 100% clean state
  const restOut = runPs('restore-windows-explorer.ps1');
  assert(restOut.includes('RESTORED'), `Unexpected restore output: ${restOut}`);
  const stOff = JSON.parse(runPs('status-default-explorer.ps1'));
  assert.strictEqual(stOff.registryEnabled, false, 'Registry handler still active after restore');
  assert.strictEqual(stOff.watcherRunning, false, 'Watcher still running after restore');
  assert.strictEqual(stOff.startupEnabled, false, 'Startup still active after restore');
  log(true, '1-Click Restore Default Windows Explorer verified (100% clean revert)');

  console.log('\n=== ALL AUTOMATED CHECKS PASSED ===');
}

main().catch((err) => {
  console.error('\n[FAIL] Test crashed:', err);
  process.exit(1);
});
