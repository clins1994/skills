'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { startMockSite } = require('./test_site.cjs')

function findChrome() {
  if (process.env.TEST_CHROME && fs.existsSync(process.env.TEST_CHROME)) return process.env.TEST_CHROME
  const base = path.join(process.env.HOME || '', '.cache/ms-playwright')
  if (!fs.existsSync(base)) return undefined
  const dirs = fs.readdirSync(base)
    .filter(n => /^chromium(-\d+)?$/.test(n) || /^chromium_headless_shell-\d+$/.test(n))
    .sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()))
  for (const d of dirs) {
    const root = path.join(base, d)
    for (const sub of fs.readdirSync(root)) {
      for (const bin of ['chrome', 'chrome-headless-shell']) {
        const candidate = path.join(root, sub, bin)
        if (fs.existsSync(candidate)) return candidate
      }
    }
  }
  return undefined
}
const CHROME = findChrome()
if (CHROME) process.env.TEST_CHROME = CHROME

const pickupProfile = {
  name: '山田 太郎', kana: 'ヤマダ タロウ', postal: '1000005',
  address: '東京都千代田区丸の内1丁目1-1 テストビル101',
  phone: '09012345678', email: 'test@example.com'
}
const destProfile = {
  name: 'テスト ホテル', kana: 'テスト ホテル', postal: '1000004',
  address: '東京都千代田区大手町1丁目1-1 テストホテル',
  phone: '09012345678', email: 'test@example.com'
}
const profiles = { home: pickupProfile, trip1: destProfile }
const loadProfile = alias => {
  if (!profiles[alias]) throw Error('missing fixture')
  return profiles[alias]
}
const PII = /山田|太郎|ヤマダ|タロウ|09012345678|test@example\.com|テストビル|テストホテル/

async function withSite(t) {
  const oldHome = process.env.HOME
  const oldOrigin = process.env.YAMATO_ORIGIN
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'yamato-test-'))
  fs.mkdirSync(path.join(temp, '.config/yamato'), { recursive: true, mode: 0o700 })
  process.env.HOME = temp
  const site = await startMockSite()
  process.env.YAMATO_ORIGIN = site.origin
  const pickup = require('./pickup.cjs')
  t.after(() => {
    site.server.close()
    process.env.HOME = oldHome
    if (oldOrigin === undefined) delete process.env.YAMATO_ORIGIN
    else process.env.YAMATO_ORIGIN = oldOrigin
    fs.rmSync(temp, { recursive: true, force: true })
  })
  return { ...site, temp, pickup }
}

function standardArgs(extra = []) {
  return ['pickup', '--service', 'standard', '--pickup', 'home', '--dest', 'trip1',
    '--pickup-date', '2026-12-26', '--pickup-window', '13時まで',
    '--delivery-date', '2026-12-29', '--delivery-window', '午前中',
    '--item', 'スノーボード', '--cover', ...extra]
}

test('address and profile rules stay strict and private', () => {
  const p = require('./pickup.cjs')
  assert.deepEqual(p.splitAddress('東京都千代田区丸の内1丁目1-1 テストビル101',
    '東京都千代田区丸の内１丁目', { townBase: '東京都千代田区丸の内', choice: '１丁目' }),
    { street: '1-1', building: 'テストビル101' })
  assert.throws(() => p.streetParts('1-2-3'), /ambiguous/)
  assert.deepEqual(p.streetParts('1-1'), { banchi: '1', gou: '1' })
  assert.deepEqual(p.splitAddress('〒100-0004 東京都千代田区大手町1丁目1-1 テストホテル',
    '東京都千代田区大手町'),
    { street: '1丁目1-1', building: 'テストホテル' })
  assert.throws(() => p.splitAddress('東京都千代田区丸の内1丁目1-1', '大阪府大阪市'),
    /does not match/)
  assert.deepEqual(p.parseName('Test 太郎'), { last: 'Ｔｅｓｔ', first: '太郎' })
  assert.throws(() => p.parseName('山田'), /family and given/)
  assert.throws(() => p.parseKana('やまだ たろう'), /katakana/)
  assert.equal(p.optionDateISO('2026年12月26日(土)'), '2026-12-26')
  assert.deepEqual(p.profileMissing('home', { ...pickupProfile, kana: '', email: '' }, 'standard', 'pickup'),
    ['kana', 'email'])
  assert.deepEqual(p.profileMissing('trip1', destProfile, 'standard', 'dest'), [])
  assert.deepEqual(p.profileMissing('home', pickupProfile, 'standard', 'pickup'), [])
  assert.throws(() => p.configFromArgs(['--service', 'standard', '--pickup', 'home', '--dest', 'trip1']),
    /pickup date/)
  assert.throws(() => p.configFromArgs(['--service', 'hotel', '--pickup', 'home', '--dest', 'trip1',
    '--pickup-date', '2026-12-26', '--pickup-window', '13時まで', '--use-date', '2026-12-29']),
    /return date/)
  assert.throws(() => p.configFromArgs(['--service', 'resort', '--pickup', 'home', '--dest', 'trip1',
    '--pickup-date', '2026-12-26', '--pickup-window', '13時まで', '--use-date', '2026-12-29']),
    /oneway or roundtrip/)
  const cfg = p.configFromArgs(standardArgs().slice(1))
  assert.equal(cfg.cover, true)
  const clean = p.extractReviewConfig(cfg)
  assert(!PII.test(JSON.stringify(clean)))
})

test('unavailable windows expose enabled alternatives without creating a review', { skip: !CHROME }, async t => {
  const { pickup, temp, state } = await withSite(t)
  const args = standardArgs()
  args[args.indexOf('13時まで')] = '午前中'
  await assert.rejects(pickup.commandPrepare(args, { loadProfile }), error => {
    assert.equal(error.message, 'live option unavailable: pickup_windows')
    assert.deepEqual(error.liveOptions.pickup_windows,
      ['指定なし', '13時まで', '14時から16時まで', '16時から18時まで', '17時から18時30分まで'])
    assert(!PII.test(JSON.stringify(error.liveOptions)))
    return true
  })
  assert.equal(state.booked, 0)
  assert(!fs.existsSync(path.join(temp, '.config/yamato/snow.review.json')))
})

test('prepare and approve work offline, once, with a lock and no private data leak', { skip: !CHROME }, async t => {
  const { pickup, temp, state } = await withSite(t)
  const prepared = await pickup.commandPrepare(standardArgs(), { loadProfile })
  assert.equal(prepared.ok, true)
  assert.equal(prepared.review_required, true)
  assert.match(prepared.review_token, /^[0-9a-f]{24}$/)
  assert(!PII.test(JSON.stringify(prepared.summary)))
  assert.deepEqual(Object.keys(prepared.summary.live_options),
    ['pickup_dates', 'pickup_windows', 'delivery_dates', 'delivery_windows'])
  assert(prepared.summary.live_options.delivery_dates.includes('2026年12月29日(火)'))
  const reviewFile = path.join(temp, '.config/yamato/snow.review.json')
  assert.equal(fs.statSync(reviewFile).mode & 0o777, 0o600)
  const raw = fs.readFileSync(reviewFile, 'utf8')
  assert(!PII.test(raw))
  assert.equal(state.booked, 0)
  assert(!fs.existsSync(path.join(temp, '.config/yamato/snow.pending')))

  const approved = await pickup.commandApprove(['pickup', prepared.review_token], { loadProfile })
  assert.equal(approved.ok, true)
  assert.equal(approved.submitted, true)
  assert.equal(approved.status, 'receipt observed')
  assert.equal(approved.pending, true)
  assert.equal(state.booked, 1)
  assert.equal(state.booking.shukaKibouYmd, '20261226')
  assert.equal(state.booking.shukaKibouTime, '11800')
  assert.equal(state.booking.deliveryDate, '20261229')
  assert.equal(state.booking.deliveryTime, '20100')
  assert.equal(state.booking.hinmei1, 'スノーボード')
  assert.equal(state.booking.shukaComment, 'スノーボードカバーを1枚お持ちください。')
  assert(!PII.test(JSON.stringify(approved)))
  assert(fs.existsSync(path.join(temp, '.config/yamato/snow.pending')))
  assert(!fs.existsSync(reviewFile))

  await assert.rejects(pickup.commandPrepare(standardArgs(), { loadProfile }), /pending reconciliation/)
  await assert.rejects(pickup.commandApprove(['pickup', prepared.review_token], { loadProfile }), /pending reconciliation/)

  const clear = spawnSync('python3', ['-B', path.join(__dirname, 'bridge.py'), 'clear', 'confirmed'],
    { env: { ...process.env, HOME: temp }, encoding: 'utf8' })
  assert.equal(clear.status, 0)
  assert(!fs.existsSync(path.join(temp, '.config/yamato/snow.pending')))
})

test('changed review, expired review and wrong token cannot submit', { skip: !CHROME }, async t => {
  const { pickup, temp, state } = await withSite(t)
  const reviewFile = path.join(temp, '.config/yamato/snow.review.json')

  let prepared = await pickup.commandPrepare(standardArgs(), { loadProfile })
  state.tamper = true
  await assert.rejects(pickup.commandApprove(['pickup', prepared.review_token], { loadProfile }), /review state changed/)
  assert.equal(state.booked, 0)
  assert(!fs.existsSync(path.join(temp, '.config/yamato/snow.pending')))
  assert(!fs.existsSync(reviewFile))
  state.tamper = false

  prepared = await pickup.commandPrepare(standardArgs(), { loadProfile })
  const record = JSON.parse(fs.readFileSync(reviewFile, 'utf8'))
  record.expiresAt = Date.now() - 1
  fs.writeFileSync(reviewFile, JSON.stringify(record), { mode: 0o600 })
  await assert.rejects(pickup.commandApprove(['pickup', prepared.review_token], { loadProfile }), /expired/)
  assert.equal(state.booked, 0)

  prepared = await pickup.commandPrepare(standardArgs(), { loadProfile })
  await assert.rejects(pickup.commandApprove(['pickup', '0'.repeat(24)], { loadProfile }), /token mismatch/)
  assert.equal(state.booked, 0)
  assert(!fs.existsSync(reviewFile))
})

test('leisure hotel and resort flows reach review', { skip: !CHROME }, async t => {
  const { pickup, state } = await withSite(t)
  const hotel = ['pickup', '--service', 'hotel', '--pickup', 'home', '--dest', 'trip1',
    '--pickup-date', '2026-12-26', '--pickup-window', '13時まで', '--use-date', '2026-12-29',
    '--return-date', '2027-01-05', '--return-arrival-date', '2027-01-06', '--item', 'スノーボード', '--cover']
  const h = await pickup.commandPrepare(hotel, { loadProfile })
  assert.equal(state.review.shukaShiyobiYmd, '20261229')
  assert.equal(state.review.fukuroHassoYmd, '20270105')
  assert.equal(state.review.fukuroKibouYmd, '20270106')
  assert.equal(state.review.fukuroKibouTime, '20000')
  assert.equal(h.summary.service, 'hotel')
  assert.equal(h.summary.return_date, '2027-01-05')
  assert(h.summary.live_options.return_arrival_dates.includes('2027年1月6日(水)'))
  assert(!PII.test(JSON.stringify(h)))

  const resort = ['pickup', '--service', 'resort', '--pickup', 'home', '--dest', 'trip1',
    '--pickup-date', '2026-12-26', '--pickup-window', '13時まで', '--use-date', '2026-12-29',
    '--oneway', '--item', 'スノーボード']
  const r = await pickup.commandPrepare(resort, { loadProfile })
  assert.equal(state.review.shukaShiyobiYmd, '20261229')
  assert.equal(state.review.shukaComment, '')
  assert.equal(state.review.fukuroHassoYmd, undefined)
  assert.equal(r.summary.service, 'resort')
  assert.equal(r.summary.resort_trip, 'oneway')
  assert(!PII.test(JSON.stringify(r)))
})

test('private lock excludes a concurrent operation', () => {
  const oldHome = process.env.HOME
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'yamato-lock-'))
  try {
    process.env.HOME = temp
    const run = (...args) => spawnSync('python3', ['-B', path.join(__dirname, 'bridge.py'), ...args],
      { env: { ...process.env, HOME: temp }, encoding: 'utf8' })
    assert.equal(run('lock', 'pickup').status, 0)
    assert.notEqual(run('lock', 'cancel').status, 0)
    assert.equal(run('clear', 'confirmed').status, 0)
    assert.equal(run('lock', 'cancel').status, 0)
  } finally {
    process.env.HOME = oldHome
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('optional live smoke checks the guest entry page without contact data', {
  skip: process.env.YAMATO_LIVE !== '1' || !CHROME
}, async () => {
  const { browser, page } = await require('./pickup.cjs').launchPage()
  try {
    await page.goto('https://shuka.kuronekoyamato.co.jp/shuka_req/TopAction_doInit.action',
      { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.getByText('通常の荷物を送る', { exact: false }).first().waitFor({ timeout: 10000 })
  } finally {
    await browser.close()
  }
})
