import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { helper } from './helpers.mjs'

// A fake /proc and /sys with one QEMU in a docker scope, and a sparse data.img
// with a known amount written to it.
function box(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omawin-usage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const scope = '/system.slice/docker-' + 'ab'.repeat(32) + '.scope'
  fs.mkdirSync(path.join(dir, 'proc/4242'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'proc/4242/cgroup'), '0::' + scope + '\n')
  // The shape of a real container's /proc/<qemu>/net/dev, eth0's rx running
  // into its colon as a large count does.
  fs.mkdirSync(path.join(dir, 'proc/4242/net'))
  fs.writeFileSync(path.join(dir, 'proc/4242/net/dev'),
    'Inter-|   Receive                                                |  Transmit\n' +
    ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n' +
    '    lo:   39680     256    0    0    0     0          0         0    39680     256    0    0    0     0       0          0\n' +
    '  eth0:12967839199  162017    0    0    0     0          0         0 11101446  110513    0    0    0     0       0          0\n' +
    'docker: 9489202  109975    0    0    0     0          0       116 967722952  160535    0    4    0     0       0          0\n')
  const cgroup = path.join(dir, 'sys/fs/cgroup' + scope)
  fs.mkdirSync(cgroup, { recursive: true })
  fs.writeFileSync(path.join(cgroup, 'cpu.stat'),
    'usage_usec 8123456789\nuser_usec 7000000000\nsystem_usec 1123456789\n')
  // 64 GiB apparent, 1 MiB actually written.
  const image = path.join(dir, 'data.img')
  fs.writeFileSync(image, '')
  fs.truncateSync(image, 64 * 1024 ** 3)
  const fd = fs.openSync(image, 'r+')
  fs.writeSync(fd, Buffer.alloc(1024 * 1024, 1), 0, 1024 * 1024, 0)
  fs.closeSync(fd)
  return {
    dir, cgroup,
    env: { PROC_ROOT: path.join(dir, 'proc'), SYS_ROOT: path.join(dir, 'sys'), DATA_IMAGE: image }
  }
}

test('usage reads CPU time and the disk really used', t => {
  const { env } = box(t)
  const result = helper('usage.sh', ['4242'], env)
  assert.equal(result.status, 0, result.err)
  const fields = Object.fromEntries(result.out.split(' ').map(pair => pair.split('=')))
  assert.equal(fields.cpu, '8123456789')
  assert.equal(fields.rx, '12967839199')
  assert.equal(fields.tx, '11101446')
  // At least the MiB written; far less than the 64 GiB it claims to be.
  assert.ok(Number(fields.used) >= 1024 * 1024, fields.used)
  assert.ok(Number(fields.used) < 64 * 1024 * 1024, fields.used)
})

test('without a pid, or with one that is not a container, only the disk is read', t => {
  const { dir, env } = box(t)
  assert.match(helper('usage.sh', [], env).out, /^cpu= used=[0-9]+ rx= tx=$/)
  fs.writeFileSync(path.join(dir, 'proc/4242/cgroup'), '0::/user.slice/user-1000.slice\n')
  assert.match(helper('usage.sh', ['4242'], env).out, /^cpu= used=[0-9]+ rx= tx=$/)
  // A pid that has gone away, and no image: every key still printed, empty.
  assert.equal(helper('usage.sh', ['9999'], { ...env, DATA_IMAGE: path.join(dir, 'nope') }).out,
    'cpu= used= rx= tx=')
})

test('readings that are not numbers are dropped, and a bad pid is refused', t => {
  const { dir, cgroup, env } = box(t)
  fs.writeFileSync(path.join(cgroup, 'cpu.stat'), 'usage_usec -1\n')
  assert.match(helper('usage.sh', ['4242'], env).out, /^cpu= used=[0-9]+ rx=12967839199 tx=11101446$/)
  fs.writeFileSync(path.join(dir, 'proc/4242/net/dev'), '  eth0: -5 0 0 0 0 0 0 0 x 0\n')
  assert.match(helper('usage.sh', ['4242'], env).out, /^cpu= used=[0-9]+ rx= tx=$/)
  const bad = helper('usage.sh', ['../1'], env)
  assert.equal(bad.status, 2)
  assert.match(bad.err, /usage: usage\.sh \[PID\]/)
})
