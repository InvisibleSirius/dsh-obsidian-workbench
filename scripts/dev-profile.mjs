#!/usr/bin/env node
/**
 * obsidian-dev 隔离开发 Profile 生命周期（detached 启动，进程组独立，
 * 不受调用方 shell 重置影响；生产 profile 绝不触碰）。
 * 用法：node scripts/dev-profile.mjs {start|stop|status|log}
 */
import { spawn, spawnSync } from 'node:child_process'
import { openSync, closeSync, readFileSync, existsSync, rmSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// 支持环境覆盖：DSH_PROFILE / DSH_PORT / DSH_HOST / DSH_HOME（verify profile、发布脚本复用）。
// DSH_HOME 设置时全部路径落在其下，绝不读写 ~/.dsh。
const PROFILE = process.env.DSH_PROFILE || 'obsidian-dev'
const HOST = process.env.DSH_HOST || '127.0.0.1'
const PORT = Number(process.env.DSH_PORT || 3180)
const DSH_ROOT = process.env.DSH_HOME || join(homedir(), '.dsh')
const LOG = join(DSH_ROOT, PROFILE + '.log')
const PID_FILE = join(DSH_ROOT, PROFILE + '.pid')
const URL = 'http://' + HOST + ':' + PORT + '/'

function readPid() {
  if (!existsSync(PID_FILE)) return null
  const raw = readFileSync(PID_FILE, 'utf8').trim()
  const pid = Number(raw)
  return Number.isFinite(pid) && pid > 0 ? pid : null
}

function alive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function httpCode(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) })
    return res.status
  } catch {
    return 0
  }
}

function portHolders() {
  const out = spawnSync('lsof', ['-ti', 'tcp:' + PORT], { encoding: 'utf8' })
  return (out.stdout || '').trim().split(/\s+/).filter(Boolean).map(Number).filter((n) => n !== process.pid)
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

const cmd = process.argv[2] ?? 'status'
if (cmd === 'start') {
  const pid = readPid()
  if (alive(pid)) {
    console.log(PROFILE + ' already running (pid ' + pid + ')')
    process.exit(0)
  }
  rmSync(PID_FILE, { force: true })
  // 端口已被无人认领的旧进程占用：清掉再起，避免新进程 EADDRINUSE 自杀
  if ((await httpCode(URL)) > 0) {
    const holders = portHolders()
    if (holders.length) {
      console.log(PROFILE + ': port ' + PORT + ' held by orphan pids ' + holders.join(',') + ' — cleaning up')
      for (const h of holders) {
        try { process.kill(h, 'SIGTERM') } catch { /* ignore */ }
      }
      await sleep(1500)
      for (const h of holders) {
        if (alive(h)) {
          try { process.kill(h, 'SIGKILL') } catch { /* ignore */ }
        }
      }
      await sleep(500)
    }
  }
  const logFd = openSync(LOG, 'a')
  const child = spawn('dsh', ['--profile', PROFILE, '--host', HOST, '--port', String(PORT)], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env },
  })
  closeSync(logFd)
  if (!child.pid) {
    console.error('spawn failed')
    process.exit(1)
  }
  appendFileSync(PID_FILE, String(child.pid) + '\n')
  child.unref()
  for (let i = 0; i < 15; i += 1) {
    const code = await httpCode(URL)
    if (code > 0) {
      console.log(PROFILE + ' started (pid ' + child.pid + ') ' + URL)
      process.exit(0)
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  console.error(PROFILE + ' did not come up; see ' + LOG)
  process.exit(1)
} else if (cmd === 'stop') {
  const pid = readPid()
  if (alive(pid)) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      /* ignore */
    }
    // 等待进程真正退出并释放端口，避免 stop 后立刻 start 的端口竞态
    for (let i = 0; i < 50; i += 1) {
      if (!alive(pid)) break
      await new Promise((r) => setTimeout(r, 100))
    }
    if (alive(pid)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* ignore */
      }
      for (let i = 0; i < 20; i += 1) {
        if (!alive(pid)) break
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    console.log(PROFILE + ' stopped (pid ' + pid + ')')
  } else {
    console.log(PROFILE + ' not running')
  }
  rmSync(PID_FILE, { force: true })
} else if (cmd === 'status') {
  const pid = readPid()
  if (alive(pid)) {
    const code = await httpCode(URL)
    console.log(PROFILE + ' running (pid ' + pid + ') http -> ' + code)
  } else {
    console.log(PROFILE + ' not running')
  }
} else if (cmd === 'log') {
  if (existsSync(LOG)) {
    const lines = readFileSync(LOG, 'utf8').split('\n')
    process.stdout.write(lines.slice(-40).join('\n') + '\n')
  }
} else {
  console.error('usage: node scripts/dev-profile.mjs {start|stop|status|log}')
  process.exit(2)
}
