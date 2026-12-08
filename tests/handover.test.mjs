import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { root } from './helpers.mjs'

// A fake /proc: each process is { pid, uid, argv, comm, ppid, start }.
function fakeProc(processes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omawin-handover-'))
  for (const p of processes) {
    const d = path.join(dir, String(p.pid))
    fs.mkdirSync(d)
    fs.writeFileSync(path.join(d, 'cmdline'), p.argv.map(a => a + '\0').join(''))
    fs.writeFileSync(path.join(d, 'comm'), p.comm + '\n')
    fs.writeFileSync(path.join(d, 'status'), `Name:\t${p.comm}\nUid:\t${p.uid}\t${p.uid}\t${p.uid}\t${p.uid}\n`)
    // pid (comm) state ppid ... with starttime as field 22.
    const fields = ['S', String(p.ppid), ...Array(17).fill('0'), String(p.start), '0']
    fs.writeFileSync(path.join(d, 'stat'), `${p.pid} (${p.comm}) ${fields.join(' ')}\n`)
  }
  return dir
}

function handover(processes) {
  const dir = fakeProc(processes)
  try {
    return execFileSync('/bin/bash', ['helpers/handover.sh'], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, PROC_ROOT: dir, HANDOVER_UID: '1000', HANDOVER_DRY_RUN: '1' }
    }).trim().split('\n')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const launcher = (pid, extra = [], uid = 1000) =>
  ({ pid, uid, comm: 'omarchy-windows', ppid: 1, start: 100, argv: ['bash', '/usr/bin/omarchy-windows-vm', 'launch', ...extra] })
const client = (pid, ppid, uid = 1000) =>
  ({ pid, uid, comm: 'xfreerdp3', ppid, start: 200 + pid, argv: ['xfreerdp3', '/args-from:stdin'] })

test('a waiting menu launcher gets its window closed and does the stop', () => {
  assert.deepEqual(handover([launcher(10), client(11, 10)]), ['would-signal 11', 'handed-over 10'])
})

test('a launcher with -k or --keep-alive is not waiting to stop anything', () => {
  assert.deepEqual(handover([launcher(10, ['-k']), client(11, 10)]), ['none'])
  assert.deepEqual(handover([launcher(10, ['--keep-alive']), client(11, 10)]), ['none'])
})

test('a launcher with no RDP window yet is left alone', () => {
  assert.deepEqual(handover([launcher(10)]), ['none'])
})

test('an RDP client that is not the launcher\'s child is not touched', () => {
  assert.deepEqual(handover([launcher(10), client(11, 99)]), ['none'])
})

test('another user\'s launcher and client are not touched', () => {
  assert.deepEqual(handover([launcher(10, [], 1001), client(11, 10, 1001)]), ['none'])
})

test('a shell that only mentions the launcher in its text is not one', () => {
  const editor = { pid: 20, uid: 1000, comm: 'bash', ppid: 1, start: 5, argv: ['bash', '-c', 'omarchy-windows-vm launch'] }
  assert.deepEqual(handover([editor, client(21, 20)]), ['none'])
})

test('the Omarchy CLI path to the script counts too', () => {
  const viaShare = { ...launcher(10), argv: ['bash', '/usr/share/omarchy/bin/omarchy-windows-vm', 'launch'] }
  assert.deepEqual(handover([viaShare, client(11, 10)]), ['would-signal 11', 'handed-over 10'])
})
