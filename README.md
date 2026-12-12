# dsh-ps1-guard

**English** | [中文](README.zh.md)

A DeepSeek Harness plugin that prepends a UTF-8 BOM to `.ps1` scripts right before they run, so Windows PowerShell 5.1 stops mangling non-ASCII paths.

## The problem

The `write` tool produces BOM-less UTF-8. When Windows PowerShell 5.1 runs such a file with `-File`, it decodes it using the system ANSI code page (GBK on a Chinese Windows). A script that writes to `D:\data\临时\out` silently writes to `D:\data\涓存椂\out` instead — no error, wrong location, "the files vanished".

This is not hypothetical. It cost us twice: once on a batch of downloaded fragments, once on an application installer whose payload ended up in a mojibake directory while the tool happily reported success.

## What it does

It hooks `tools/pre-execute`. Before a command runs, it:

1. extracts every `.ps1` path from the command text — quoted, bare, relative or absolute;
2. inspects each file:

| file state | action |
|---|---|
| no BOM + contains non-ASCII bytes | prepend `EF BB BF` |
| pure ASCII | left alone (ASCII decodes identically under GBK) |
| already has a BOM | left alone |
| larger than `maxBytes` | left alone |

Three bytes added, nothing removed. PowerShell, git and every editor accept it.

When a file is actually modified, the agent gets a short notice naming it.

One deliberate restriction: the guard patches the *execution boundary* only. It does not touch the `write` tool — that is DSH itself, and every upgrade would overwrite the patch.

## Install

```bash
dsh plugin install <this-repo>
```

Or install the bundle through the plugin manager (`install_bundle`).

It is a Host plugin — restart DSH after installing or updating.

## Config

Set in `cordis.patch.yml` / the plugin settings:

| key | default | meaning |
|---|---|---|
| `enabled` | `true` | master switch |
| `notify` | `true` | tell the session when a BOM was added |
| `maxBytes` | `1048576` | scripts larger than this are skipped |

## Self-test

```
node test.mjs
```

Eight scenarios: BOM-less non-ASCII gets a BOM / pure ASCII untouched / existing BOM not doubled / oversized skipped / relative path via `powershell -File` / no `.ps1` in the command / missing file / two scripts in one command.

## Boundaries

- **`.ps1` only.** `.bat` / `.cmd` are ANSI by design — a leading BOM makes cmd try to execute it as a command, so those need a different approach.
- Any command text containing a `.ps1` path is inspected, not just execution — `Get-Content x.ps1` triggers it too. A BOM is harmless, but the file will show one diff in git.
- It guards what you run through DSH's tool layer. Scripts launched from a scheduled task, a shortcut or a shell you opened yourself are outside its reach.

## License

MIT

## Other projects by the author

- [dsh-soda-todo-nag](https://github.com/Ambulr/dsh-soda-todo-nag) — todo discipline guard for long agent tasks
- [dsh-soda-auto-wake](https://github.com/Ambulr/dsh-soda-auto-wake) — per-session idle auto-wake
- [dsh-soda-download-radar](https://github.com/Ambulr/dsh-soda-download-radar) — download progress and speed radar
- [dsh-soda-market-radar](https://github.com/Ambulr/dsh-soda-market-radar) — GitHub and plugin-market change monitor
- [dsh-soda-price-radar](https://github.com/Ambulr/dsh-soda-price-radar) — multi-platform price comparison skill
- [dsh-soda-restore](https://github.com/Ambulr/dsh-soda-restore) — memory audit, session archive, project star map
- [dsh-soda-authoring](https://github.com/Ambulr/dsh-soda-authoring) — plugin and skill authoring handbook
- [dsh-soda-github-upload](https://github.com/Ambulr/dsh-soda-github-upload) — safe GitHub publishing workflow
