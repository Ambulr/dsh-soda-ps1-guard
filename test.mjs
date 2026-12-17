// 端到端自测：造几个 .ps1，走一遍 pre-execute 钩子，看 BOM 补得对不对。
//
// 跑法：node test.mjs
// 覆盖：无 BOM + 中文 → 补；纯 ASCII → 不动；已有 BOM → 不动；
//       引号路径 / 相对路径 / 不存在 / 超大文件；同一条命令里多个脚本。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pluginUrl = pathToFileURL(path.join(here, 'index.js')).href;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

let failures = 0;
function check(name, ok, detail) {
  if (ok) {
    console.log(`  PASS ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function hasBom(file) {
  const buf = fs.readFileSync(file);
  return buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
}

async function main() {
  const { apply } = await import(pluginUrl);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps1-guard-'));
  const cnDir = path.join(tmp, '中文目录 带空格');
  fs.mkdirSync(cnDir, { recursive: true });

  const cnScript = path.join(cnDir, '下载.ps1');
  fs.writeFileSync(cnScript, "$out = 'Z:\\work\\临时'\nWrite-Host $out\n", 'utf8');

  const asciiScript = path.join(tmp, 'plain.ps1');
  fs.writeFileSync(asciiScript, 'Write-Host hello\n', 'utf8');

  const bomScript = path.join(tmp, 'hasbom.ps1');
  fs.writeFileSync(bomScript, Buffer.concat([BOM, Buffer.from('Write-Host 中文\n', 'utf8')]));

  const bigScript = path.join(tmp, 'big.ps1');
  fs.writeFileSync(bigScript, 'Write-Host ' + '中'.repeat(8000) + '\n', 'utf8');

  const notices = [];
  const agent = {
    id: 'test-session',
    status: 'running',
    inject(m) { notices.push(m.content[0].text); },
    followup(m) { notices.push(m.content[0].text); },
  };

  const handlers = new Map();
  const ctx = {
    on(name, fn) { handlers.set(name, fn); },
    logger: { info() {} },
  };
  apply(ctx, { enabled: true, notify: true, maxBytes: 16 * 1024 });

  const pre = (command, extra = {}) => handlers.get('tools/pre-execute')(
    { name: 'pwsh', callId: 'c-' + Math.random(), arguments: { command, workdir: tmp }, agent, ...extra },
    () => Promise.resolve({ kind: 'allow' }),
  );

  console.log('\n[场景] 无 BOM + 中文路径的脚本');
  pre(`& "${cnScript}"`);
  check('被补上 BOM', hasBom(cnScript));
  check('补完内容没丢', fs.readFileSync(cnScript, 'utf8').includes('Z:\\work\\临时'));
  check('会话里说了', notices.some((t) => t.includes('编码守卫')), JSON.stringify(notices));

  console.log('\n[场景] 纯 ASCII 脚本');
  const before = fs.readFileSync(asciiScript);
  pre(`& "${asciiScript}"`);
  check('没被改（不需要 BOM）', Buffer.compare(before, fs.readFileSync(asciiScript)) === 0);

  console.log('\n[场景] 已经有 BOM');
  const bomBefore = fs.readFileSync(bomScript);
  pre(`& "${bomScript}"`);
  check('没重复加 BOM', Buffer.compare(bomBefore, fs.readFileSync(bomScript)) === 0);
  check('文件仍只有一个 BOM', fs.readFileSync(bomScript)[3] !== 0xef);

  console.log('\n[场景] 超过 maxBytes 的大文件');
  const bigBefore = fs.readFileSync(bigScript);
  pre(`& "${bigScript}"`);
  check('跳过不处理', Buffer.compare(bigBefore, fs.readFileSync(bigScript)) === 0);

  console.log('\n[场景] 相对路径 + powershell -File');
  const relDir = path.join(tmp, 'rel');
  fs.mkdirSync(relDir, { recursive: true });
  const relScript = path.join(relDir, '任务.ps1');
  fs.writeFileSync(relScript, "Write-Host '相对路径'\n", 'utf8');
  pre(`powershell -NoProfile -File "rel/任务.ps1"`);
  check('相对路径也认出来', hasBom(relScript));

  console.log('\n[场景] 命令里没有 .ps1');
  const countBefore = notices.length;
  pre('Get-ChildItem .\\src');
  check('不动作、不叨叨', notices.length === countBefore);

  console.log('\n[场景] 不存在的脚本');
  pre(`& "${path.join(tmp, 'nope.ps1')}"`);
  check('不抛错、不提示', notices.length === countBefore);

  console.log('\n[场景] 一条命令里两个脚本');
  const a = path.join(tmp, 'a.ps1');
  const b = path.join(tmp, 'b.ps1');
  fs.writeFileSync(a, 'Write-Host 甲\n', 'utf8');
  fs.writeFileSync(b, 'Write-Host 乙\n', 'utf8');
  pre(`& "${a}"; & "${b}"`);
  check('两个都补了', hasBom(a) && hasBom(b));

  console.log('\n[场景] session cwd 与 arguments.workdir 不同（同名脚本）');
  const cwdA = path.join(tmp, 'cwdA');
  const cwdB = path.join(tmp, 'cwdB');
  fs.mkdirSync(cwdA, { recursive: true });
  fs.mkdirSync(cwdB, { recursive: true });
  fs.writeFileSync(path.join(cwdA, 'x.ps1'), 'Write-Host 甲\n', 'utf8');
  fs.writeFileSync(path.join(cwdB, 'x.ps1'), 'Write-Host 乙\n', 'utf8');
  handlers.get('tools/pre-execute')(
    { name: 'pwsh', callId: 'c-workdir', arguments: { command: '.\\x.ps1', workdir: cwdB }, agent: { id: 's', status: 'running', session: { header: { cwd: cwdA } }, inject() {} } },
    () => Promise.resolve({ kind: 'allow' }),
  );
  check('只改 workdir 下的脚本', hasBom(path.join(cwdB, 'x.ps1')));
  check('session cwd 下同名脚本没被动', !hasBom(path.join(cwdA, 'x.ps1')));

  console.log('\n[场景] UTF-16 带 BOM 的 .ps1');
  const u16 = path.join(tmp, 'u16.ps1');
  fs.writeFileSync(u16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Write-Host 中文\r\n', 'utf16le')]));
  const u16Before = fs.readFileSync(u16);
  pre(`& "${u16}"`);
  check('UTF-16 BOM 文件不被再加 UTF-8 BOM', Buffer.compare(u16Before, fs.readFileSync(u16)) === 0);

  console.log('\n[场景] apply_patch 里的 .ps1 不该被提前改');
  const patchScript = path.join(tmp, 'patchme.ps1');
  fs.writeFileSync(patchScript, 'Write-Host 甲\n', 'utf8');
  handlers.get('tools/pre-execute')(
    { name: 'apply_patch', callId: 'c-patch', arguments: { input: `*** Begin Patch\n*** Update File: ${patchScript}\n@@\n-Write-Host 甲\n+Write-Host 乙\n*** End Patch` }, agent },
    () => Promise.resolve({ kind: 'allow' }),
  );
  check('apply_patch 不触发编码守卫', !hasBom(patchScript));

  console.log('\n[场景] 只提到文件名（Get-Content）不处理');
  const mentioned = path.join(tmp, '说明.ps1');
  fs.writeFileSync(mentioned, 'Write-Host 说明\n', 'utf8');
  pre('Get-Content .\\说明.ps1');
  check('Get-Content 不触发', !hasBom(mentioned));

  console.log('\n[场景] terminal_send 里的脚本');
  const termScript = path.join(tmp, 'term.ps1');
  fs.writeFileSync(termScript, 'Write-Host 终端\n', 'utf8');
  handlers.get('tools/pre-execute')(
    { name: 'terminal_send', callId: 'c-term', arguments: { text: `& "${termScript}"` }, agent: { id: 's', status: 'running', session: { header: { cwd: tmp } }, inject() {} } },
    () => Promise.resolve({ kind: 'allow' }),
  );
  check('terminal_send 也识别', hasBom(termScript));

  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  console.log(`\n${failures === 0 ? '全部通过' : failures + ' 项失败'}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
