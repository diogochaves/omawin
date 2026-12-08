import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { root } from './helpers.mjs'

// Runs the real helpers/connect.sh in dry-run mode: it prints the argument
// lines xfreerdp3 would get on its file descriptor, with the password as ***,
// and starts nothing. The login and the krb5 config live in a temp folder.
function connect(credentials, { scale = '1', krb5 = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omawin-connect-'))
  const creds = path.join(dir, 'credentials')
  if (credentials !== null) fs.writeFileSync(creds, credentials, { mode: 0o600 })
  const krb5File = path.join(dir, 'windows', 'krb5.conf')
  if (krb5) {
    fs.mkdirSync(path.dirname(krb5File))
    fs.writeFileSync(krb5File, 'kept\n')
  }
  const run = spawnSync('/bin/bash', ['helpers/connect.sh'], {
    cwd: root, encoding: 'utf8', env: {
      ...process.env,
      CREDENTIALS_FILE: creds, KRB5_FILE: krb5File, HYPR_SCALE: scale, CONNECT_DRY_RUN: '1'
    }
  })
  const krb5Text = fs.existsSync(krb5File) ? fs.readFileSync(krb5File, 'utf8') : null
  fs.rmSync(dir, { recursive: true, force: true })
  return { code: run.status, lines: run.stdout.replace(/\n$/, '').split('\n'), out: run.stdout, krb5Text }
}

const LOGIN = 'USERNAME=chaves\nPASSWORD=s3cret=pass\n'

// launch_windows()'s RDP_ARGS in omarchy-windows-vm (4.6), in its order.
const FLAGS = [
  '/v:127.0.0.1:3389', '-grab-keyboard', '/sound', '/microphone', '/clipboard',
  '/cert:ignore', '/title:Windows VM - Omarchy', '/dynamic-resolution', '/gfx:AVC444',
  '/floatbar:sticky:off,default:visible,show:fullscreen'
]

test('connect sends the launcher\'s flags with the saved login', () => {
  const r = connect(LOGIN)
  assert.equal(r.code, 0)
  assert.deepEqual(r.lines, ['/u:chaves', '/p:***', ...FLAGS])
})

test('connect never prints the password, even one with an = in it', () => {
  const r = connect(LOGIN)
  assert.ok(!r.out.includes('s3cret'))
})

test('connect scales like the launcher: 140 from 130 %, 180 from 170 %', () => {
  assert.equal(connect(LOGIN, { scale: '1.25' }).lines.at(-1), FLAGS.at(-1))
  assert.equal(connect(LOGIN, { scale: '1.3' }).lines.at(-1), '/scale:140')
  assert.equal(connect(LOGIN, { scale: '1.6' }).lines.at(-1), '/scale:140')
  assert.equal(connect(LOGIN, { scale: '2' }).lines.at(-1), '/scale:180')
  assert.equal(connect(LOGIN, { scale: 'garbage' }).lines.at(-1), FLAGS.at(-1))
})

test('connect refuses without a saved login, and never tries the image defaults', () => {
  for (const creds of [null, '', 'USERNAME=chaves\n', 'PASSWORD=x\n']) {
    const r = connect(creds)
    assert.equal(r.code, 1, JSON.stringify(creds))
    assert.match(r.out, /No saved Windows login/)
    assert.ok(!r.out.includes('/u:'))
  }
})

test('connect writes the launcher\'s krb5.conf only when it is missing', () => {
  assert.equal(connect(LOGIN).krb5Text, 'kept\n')
  assert.equal(connect(LOGIN, { krb5: false }).krb5Text,
    '[libdefaults]\n  dns_lookup_kdc = false\n  dns_lookup_realm = false\n')
})
