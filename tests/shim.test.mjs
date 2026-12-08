import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { root } from './helpers.mjs'

// Runs the real helpers/shim/xfreerdp3 in dry-run mode: it prints the argv
// and the fd lines the real client would get, the password as ***.
function shim(args, stdin = '') {
  const run = spawnSync('/bin/bash', ['helpers/shim/xfreerdp3', ...args], {
    cwd: root, encoding: 'utf8', input: stdin, env: { ...process.env, SHIM_DRY_RUN: '1' }
  })
  return { code: run.status, lines: run.stdout.replace(/\n$/, '').split('\n'), out: run.stdout }
}

// What omarchy-windows-vm launch pipes in (4.6), trimmed.
const PIPED = '/u:chaves\n/p:s3cret\n/v:127.0.0.1:3389\n/title:Windows VM - Omarchy\n/scale:140\n'

test('the shim adds auto-reconnect to what the launcher pipes in, on an fd', () => {
  const r = shim(['/args-from:stdin'], PIPED)
  assert.equal(r.code, 0)
  assert.deepEqual(r.lines, [
    'argv /args-from:fd:3',
    'fd /u:chaves', 'fd /p:***', 'fd /v:127.0.0.1:3389', 'fd /title:Windows VM - Omarchy', 'fd /scale:140',
    'fd /auto-reconnect', 'fd /auto-reconnect-max-retries:5'
  ])
  assert.ok(!r.out.includes('s3cret'))
})

test('the shim keeps a last line with no newline', () => {
  const r = shim(['/args-from:stdin'], '/u:a\n/p:b\n/v:127.0.0.1:3389')
  assert.equal(r.lines[3], 'fd /v:127.0.0.1:3389')
})

test('the shim adds nothing when the launcher already asks for auto-reconnect', () => {
  const r = shim(['/args-from:stdin'], PIPED + '/auto-reconnect\n')
  assert.deepEqual(r.lines.filter(l => l.includes('auto-reconnect')), ['fd /auto-reconnect'])
})

test('the shim passes any other call through untouched', () => {
  assert.deepEqual(shim(['/version']).lines, ['argv /version'])
  assert.deepEqual(shim(['/args-from:fd:3']).lines, ['argv /args-from:fd:3'])
  assert.deepEqual(shim(['/args-from:stdin', '/v:x']).lines, ['argv /args-from:stdin', 'argv /v:x'])
})
