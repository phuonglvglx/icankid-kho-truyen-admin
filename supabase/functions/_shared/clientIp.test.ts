import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clientIpKey, ipToLimitKey, parseClientIpConfig } from './clientIp.ts'

const headers = (h: Record<string, string>) => new Headers(h)

test('ipToLimitKey: IPv4 công cộng hợp lệ; chuỗi lạ, có cổng, số 0 đầu mơ hồ bị từ chối', () => {
  assert.equal(ipToLimitKey('203.0.113.7'), 'v4:203.0.113.7')
  assert.equal(ipToLimitKey('  8.8.8.8  '), 'v4:8.8.8.8')
  for (const bad of ['', ' ', 'abc', '1.2.3', '1.2.3.4.5', '256.1.1.1', '1.2.3.4:80', '01.2.3.4', '1.2.3.04', '-1.2.3.4', '1.2.3.4/24', '1.2.3.4, 5.6.7.8', '0x7f.0.0.1', '8.8.8.8;', 'x'.repeat(100)]) {
    assert.equal(ipToLimitKey(bad), null, JSON.stringify(bad))
  }
})

test('ipToLimitKey: địa chỉ nội bộ / loopback / link-local / CGNAT / multicast không được tin làm nguồn', () => {
  for (const reserved of ['0.0.0.0', '10.1.2.3', '127.0.0.1', '169.254.1.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '100.127.255.255', '224.0.0.1', '255.255.255.255', '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1']) {
    assert.equal(ipToLimitKey(reserved), null, reserved)
  }
  for (const publicIp of ['172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '169.253.0.1', '192.167.0.1']) {
    assert.notEqual(ipToLimitKey(publicIp), null, publicIp)
  }
})

test('ipToLimitKey: IPv6 chuẩn hóa về /64; các cách viết khác nhau của cùng địa chỉ cho cùng khóa; IPv4 nhúng coi như IPv4', () => {
  const key = ipToLimitKey('2001:db8:aaaa:1::1')
  assert.equal(key, 'v6:2001:db8:aaaa:1')
  for (const same of ['2001:0db8:aaaa:0001:0000:0000:0000:0001', '2001:DB8:AAAA:1:0:0:0:1', '2001:db8:aaaa:1:1234:5678:9abc:def0', '2001:db8:aaaa:1::']) {
    assert.equal(ipToLimitKey(same), key, same)
  }
  assert.notEqual(ipToLimitKey('2001:db8:aaaa:2::1'), key)
  assert.equal(ipToLimitKey('::ffff:203.0.113.7'), 'v4:203.0.113.7')
  assert.equal(ipToLimitKey('::ffff:cb00:7107'), 'v4:203.0.113.7')
})

test('ipToLimitKey: IPv6 sai cú pháp bị từ chối', () => {
  for (const bad of [':::', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1::2::3', 'g::1', '2001:db8::1%eth0', '[2001:db8::1]', '12345::1', ':1:2:3:4:5:6:7', '1:2:3:4:5:6:7:', '2001:db8::1.2.3', '2001:db8::256.1.1.1']) {
    assert.equal(ipToLimitKey(bad), null, bad)
  }
})

test('parseClientIpConfig: chỉ chấp nhận cú pháp tường minh; trống = không tin header nào', () => {
  assert.deepEqual(parseClientIpConfig('cf-connecting-ip'), { config: { header: 'cf-connecting-ip', fromRight: 1 }, problem: null })
  assert.deepEqual(parseClientIpConfig(' X-Real-IP '), { config: { header: 'x-real-ip', fromRight: 1 }, problem: null })
  assert.deepEqual(parseClientIpConfig('x-forwarded-for:2'), { config: { header: 'x-forwarded-for', fromRight: 2 }, problem: null })
  assert.deepEqual(parseClientIpConfig(''), { config: null, problem: null })
  assert.deepEqual(parseClientIpConfig(undefined), { config: null, problem: null })
  assert.deepEqual(parseClientIpConfig(null), { config: null, problem: null })
  for (const bad of ['x-forwarded-for', 'x-forwarded-for:', 'x-forwarded-for:0', 'x-forwarded-for:-1', 'x-forwarded-for:11', 'x-forwarded-for:first', 'forwarded', 'x-client-ip', 'true-client-ip', 'host', '*']) {
    assert.deepEqual(parseClientIpConfig(bad), { config: null, problem: 'client_ip_header_invalid' }, bad)
  }
})

test('clientIpKey: không cấu hình → luôn null dù client gửi gì', () => {
  const sent: Record<string, string>[] = [{}, { 'cf-connecting-ip': '8.8.8.8' }, { 'x-real-ip': '8.8.8.8' }, { 'x-forwarded-for': '8.8.8.8' }]
  for (const h of sent) {
    assert.equal(clientIpKey(headers(h), null), null)
  }
})

test('clientIpKey: chỉ đọc đúng header được cấu hình', () => {
  const cf = parseClientIpConfig('cf-connecting-ip').config
  assert.equal(clientIpKey(headers({ 'cf-connecting-ip': '8.8.8.8', 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }), cf), 'v4:8.8.8.8')
  assert.equal(clientIpKey(headers({ 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }), cf), null, 'thiếu header đã cấu hình → null (KHÔNG quay sang header khác)')
  const real = parseClientIpConfig('x-real-ip').config
  assert.equal(clientIpKey(headers({ 'cf-connecting-ip': '8.8.8.8' }), real), null)
})

test('clientIpKey: x-forwarded-for:N — phần tử đầu (client tự khai) không bao giờ được dùng khi N tính từ phải', () => {
  const last = parseClientIpConfig('x-forwarded-for:1').config
  assert.equal(clientIpKey(headers({ 'x-forwarded-for': '9.9.9.9' }), last), 'v4:9.9.9.9')
  assert.equal(clientIpKey(headers({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 9.9.9.9' }), last), 'v4:9.9.9.9')
  assert.equal(clientIpKey(headers({ 'x-forwarded-for': '1.1.1.1,9.9.9.9' }), last), 'v4:9.9.9.9')
  assert.equal(clientIpKey(headers({ 'x-forwarded-for': '1.1.1.1, 9.9.9.9, ' }), last), null, 'phần tử cuối rỗng → không dùng được')
  const third = parseClientIpConfig('x-forwarded-for:3').config
  assert.equal(clientIpKey(headers({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2, 3.3.3.3, 9.9.9.9' }), third), 'v4:2.2.2.2')
  assert.equal(clientIpKey(headers({ 'x-forwarded-for': '2.2.2.2, 9.9.9.9' }), third), null)
})
