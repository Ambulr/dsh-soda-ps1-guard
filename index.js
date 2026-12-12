/**
 * dsh-ps1-guard — 脚本编码守卫（Host 半）
 *
 * 解决的问题：`write` 工具写出来的 `.ps1` 是无 BOM 的 UTF-8；Windows PowerShell 5.1
 * 用 `-File` 执行时按系统 ANSI（GBK）解码，脚本里的中文路径变成「涓存椂」这种乱码目录，
 * 而且不报错 —— 文件被静默写到错的地方。2026-12-05 踩过一次，2026-12-08 又踩一次。
 *
 * 怎么挡：挂 `tools/pre-execute`，从命令里认出 `.ps1` 文件路径；执行前检查文件头，
 * 不是 `EF BB BF` 且内容含非 ASCII 字节 → 补 BOM 再放行。纯 ASCII 的不动（GBK 读也一样），
 * 已经有 BOM 的也不动。只加 3 个字节，PowerShell / git / 编辑器都认。
 *
 * 为什么不改 write 工具：那是 DSH 本体，升级会覆盖。这里只是在「执行」这个唯一出口前补一刀。
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const DEFAULTS = {
  enabled: true,
  notify: true,
  maxBytes: 1024 * 1024,
};

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

export const name = 'dsh-ps1-guard';
export const inject = [];

export function apply(ctx, config) {
  const cfg = normalize(config);
  if (!cfg.enabled) return;
  ctx.on('tools/pre-execute', (exec, next) => {
    let changed = [];
    try {
      changed = guard(exec, cfg);
    } catch {}
    try {
      if (changed.length) ctx.logger?.info?.(`[ps1-guard] 补 BOM：${changed.join(', ')}`);
    } catch {}
    if (changed.length && cfg.notify) notifyAgent(exec, changed);
    return next();
  });
}

function normalize(config) {
  const raw = config && typeof config === 'object' ? config : {};
  const maxBytes = Number(raw.maxBytes);
  return {
    enabled: raw.enabled !== false,
    notify: raw.notify !== false,
    maxBytes: Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULTS.maxBytes,
  };
}

/* ------------------------------------------------------------------ */
/* 从命令里认出 .ps1                                                    */
/* ------------------------------------------------------------------ */

function agentCwd(exec) {
  try {
    const session = exec?.agent?.session;
    const candidates = [
      session?.header?.cwd,
      session?.meta?.cwd,
      session?.cwd,
      exec?.arguments?.workdir,
      exec?.agent?.workingDirectory,
    ];
    for (const value of candidates) {
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  } catch {}
  return null;
}

function commandOf(exec) {
  const args = exec?.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
  if (typeof args.command === 'string') return args.command;
  if (typeof args.cmd === 'string') return args.cmd;
  if (typeof args.input === 'string') return args.input;
  return '';
}

/**
 * 命令里出现的所有 .ps1 绝对路径（去重）。
 * 覆盖两种写法：引号里的（可以有空格）和裸写的（绝对 / 相对）。
 */
function collectScripts(command, cwd) {
  const found = [];
  const add = (raw) => {
    const cleaned = String(raw || '').trim();
    if (!cleaned) return;
    const abs = path.isAbsolute(cleaned) ? cleaned : path.resolve(cwd, cleaned);
    if (!found.includes(abs)) found.push(abs);
  };
  for (const m of command.matchAll(/["']([^"'\r\n]*?\.ps1)["']/gi)) add(m[1]);
  for (const m of command.matchAll(
    /(?:^|[\s=(])([A-Za-z]:[\\/][^"'\s|;&()]*?\.ps1|\.{1,2}[\\/][^"'\s|;&()]*?\.ps1|[\w.\-/\\]+?\.ps1)(?=$|[\s"')|;&])/gi,
  )) {
    add(m[1]);
  }
  return found;
}

/* ------------------------------------------------------------------ */
/* 补 BOM                                                              */
/* ------------------------------------------------------------------ */

function hasBom(buf) {
  return buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
}

function hasNonAscii(buf) {
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] > 0x7f) return true;
  }
  return false;
}

/** 返回 'fixed' / 'bom' / 'ascii' / null（不处理）。 */
function inspectScript(file, maxBytes) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  if (!st.isFile() || st.size === 0 || st.size > maxBytes) return null;
  const buf = fs.readFileSync(file);
  if (hasBom(buf)) return 'bom';
  if (!hasNonAscii(buf)) return 'ascii';
  fs.writeFileSync(file, Buffer.concat([BOM, buf]));
  return 'fixed';
}

/** 返回补过 BOM 的文件名（只给真改过的）。 */
function guard(exec, cfg) {
  if (!exec || typeof exec.name !== 'string') return [];
  const command = commandOf(exec);
  if (!command) return [];
  const cwd = agentCwd(exec) || process.cwd();
  const scripts = collectScripts(command, cwd);
  if (!scripts.length) return [];
  const changed = [];
  for (const file of scripts) {
    try {
      if (inspectScript(file, cfg.maxBytes) === 'fixed') changed.push(path.basename(file));
    } catch {}
  }
  return changed;
}

/* ------------------------------------------------------------------ */
/* 会话提示                                                            */
/* ------------------------------------------------------------------ */

function createUserMessage(text) {
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: 'ps1-guard',
      form: 'notice',
      summary: '编码守卫',
    },
  });
}

function notifyAgent(exec, files) {
  const agent = exec?.agent;
  if (!agent || typeof agent.inject !== 'function') return;
  const text = [
    `【编码守卫】${files.join('、')} 没有 BOM 但含非 ASCII 字符，已自动补上 BOM 再执行。`,
    'PowerShell 5.1 否则会按 GBK 解码，中文路径会变成「涓存椂」这种乱码目录。',
  ].join('\n');
  try {
    agent.inject(createUserMessage(text));
  } catch {}
}
