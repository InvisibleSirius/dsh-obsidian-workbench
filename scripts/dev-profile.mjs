#!/usr/bin/env node
/**
 * obsidian-dev 隔离开发 Profile 生命周期（detached 启动，进程组独立，
 * 不受调用方 shell 重置影响；生产 profile 绝不触碰）。
 * 用法：node scripts/dev-profile.mjs {start|stop|status|log}
 */
import { spawn } from 'node:child_process'
import { openSync, closeSync, readFileSync, existsSync, rmSync, appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const PROFILE = 'obsidian-dev'
const HOST = '127.0.0.1'
const PORT = 3180
const LOG = join(homedir(), '.dsh', 'obsidian-dev.log')
const PID_FILE = join(homedir(), '.dsh', 'obsidian-dev.pid')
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

const cmd = process.argv[2] ?? 'status'
if (cmd === 'start') {
  const pid = readPid()
  if (alive(pid)) {
    console.log('obsidian-dev already running (pid ' + pid + ')')
    process.exit(0)
  }
  rmSync(PID_FILE, { force: true })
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
      console.log('obsidian-dev started (pid ' + child.pid + ') ' + URL)
      process.exit(0)
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  console.error('obsidian-dev did not come up; see ' + LOG)
  process.exit(1)
} else if (cmd === 'stop') {
  const pid = readPid()
  if (alive(pid)) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      /* ignore */
    }
    console.log('obsidian-dev stopped (pid ' + pid + ')')
  } else {
    console.log('obsidian-dev not running')
  }
  rmSync(PID_FILE, { force: true })
} else if (cmd === 'status') {
  const pid = readPid()
  if (alive(pid)) {
    const code = await httpCode(URL)
    console.log('obsidian-dev running (pid ' + pid + ') http -> ' + code)
  } else {
    console.log('obsidian-dev not running')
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
