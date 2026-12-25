// Live Yamato pickup automation. Only fixed status strings and nonprivate terms leave.
'use strict'
const { spawnSync } = require('node:child_process')
const { createHash, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function origin() {
  const fixture = process.env.YAMATO_ORIGIN
  if (!fixture) return 'https://shuka.kuronekoyamato.co.jp'
  if (require.main === module || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(fixture)) {
    throw new Blocked('invalid test site')
  }
  return fixture
}
function topUrl() { return origin() + '/shuka_req/TopAction_doInit.action' }
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const FLOW_TITLES = {
  standard: '通常の荷物を送る',
  hotel: '宿泊施設に送る',
  resort: 'スキー場に送る'
}
const FLOW_BUTTONS = {
  standard: '通常の荷物を送る',
  hotel: '宿泊施設に送る',
  resort: 'スキー場に送る'
}

class Blocked extends Error {}

function privateRoot() {
  const dir = path.join(os.homedir(), '.config/yamato')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(dir)
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new Blocked('private directory')
  }
  return dir
}

function reviewPath() { return path.join(privateRoot(), 'snow.review.json') }
function pendingPath() { return path.join(privateRoot(), 'snow.pending') }

function bridge(action, alias) {
  const result = spawnSync('python3', ['-B', path.join(__dirname, 'bridge.py'), action, alias],
    { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'ignore', 'pipe', 'pipe'] })
  if (result.status !== 0) throw new Blocked('private operation failed')
  return result.output[3]
}

function readProfile(alias) {
  const raw = bridge('read', alias)
  if (!raw || typeof raw !== 'string') throw new Blocked('profile unavailable')
  return JSON.parse(raw)
}

function hasPending() {
  return fs.existsSync(pendingPath())
}

function norm(s) {
  return String(s || '').normalize('NFKC').replace(/[\s\u3000]+/g, ' ').trim()
}

function compact(s) {
  return norm(s).replace(/\s+/g, '')
}

function splitPair(full, label) {
  const parts = norm(full).split(' ').filter(Boolean)
  if (parts.length !== 2) throw new Blocked(label + ' must have family and given name separated by a space')
  return { last: parts[0], first: parts[1] }
}

function parseName(full) {
  const { last, first } = splitPair(full, 'name')
  // Yamato requires full-width name fields, including Latin letters.
  const wide = value => value.replace(/[!-~]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
  return { last: wide(last), first: wide(first) }
}
function parseKana(full) {
  const parts = splitPair(full, 'kana')
  if (!/^[ァ-ヶー・]+$/.test(parts.last) || !/^[ァ-ヶー・]+$/.test(parts.first)) {
    throw new Blocked('kana must be katakana')
  }
  return parts
}

function validPhone(value) {
  return /^0[0-9]{9,10}$/.test(String(value || '').replace(/[ ()-]/g, '').normalize('NFKC'))
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim())
}

function profileMissing(alias, profile, service, role) {
  const missing = []
  for (const key of ['name', 'postal', 'address', 'phone']) {
    if (!profile[key]) missing.push(key)
  }
  if (role === 'pickup') {
    if (!profile.kana) missing.push('kana')
    if (!profile.email) missing.push('email')
  }
  if (profile.name) {
    try { parseName(profile.name) } catch { missing.push('name_format') }
  }
  if (role === 'pickup') {
    if (profile.kana) { try { parseKana(profile.kana) } catch { missing.push('kana_format') } }
    if (profile.email && !validEmail(profile.email)) missing.push('email_format')
  }
  if (profile.phone && !validPhone(profile.phone)) missing.push('phone_format')
  if (profile.postal && !/^[0-9]{7}$/.test(String(profile.postal).replace(/[^0-9]/g, ''))) missing.push('postal_format')
  if (role === 'dest' && service !== 'standard') {
    // The leisure address forms only need the facility address; the receiver needs a name.
    for (const optional of ['phone']) {
      if (profile[optional] && !validPhone(profile[optional])) missing.push('phone_format')
    }
  }
  return [...new Set(missing)]
}

function stripFx(text, prefix) {
  let i = 0, j = 0
  while (i < text.length && j < prefix.length) {
    if (/\s/.test(text[i])) { i++; continue }
    if (/\s/.test(prefix[j])) { j++; continue }
    if (text[i] !== prefix[j]) return null
    i++; j++
  }
  if (j !== prefix.length) return null
  return text.slice(i).replace(/^[\s、,]+/, '').trim()
}

function splitAddress(address, townFull, { townBase = townFull, choice = '' } = {}) {
  let original = norm(address).replace(/^〒?\s*[0-9]{3}-?[0-9]{4}\s*/, '')
  if (!original) throw new Blocked('address required')
  const full = norm(townFull)
  const base = norm(townBase)
  let tail = full ? stripFx(original, full) : null
  if (tail === null) {
    const rest = base ? stripFx(original, base) : null
    if (rest === null) throw new Blocked('address does not match selected town')
    tail = rest
    const chome = compact(choice).match(/^(\d+)丁目$/)
    if (chome) {
      const m1 = tail.match(new RegExp('^\\s*' + chome[1] + '丁目\\s*'))
      const m2 = tail.match(new RegExp('^\\s*' + chome[1] + '[-－ー−]\\s*'))
      if (m1) tail = tail.slice(m1[0].length)
      else if (m2) tail = tail.slice(m2[0].length)
      else throw new Blocked('address does not match selected town')
    } else if (choice) {
      throw new Blocked('address does not match selected town')
    }
  }
  tail = norm(tail).replace(/^[、,\-－ー−\s]+/, '').trim()
  if (!tail) throw new Blocked('address street required')
  let street = tail
  let building = ''
  const spaced = tail.match(/^(\S+)\s+(.+)$/)
  if (spaced) {
    street = spaced[1]
    building = spaced[2].trim()
  } else {
    const m = tail.match(/^([0-9０-９][0-9０-９丁目番地号\-－ー−]*)(.*)$/)
    if (m && m[1] && m[2]) {
      street = m[1]
      building = m[2].trim()
    }
  }
  if (!street) throw new Blocked('address street required')
  return { street, building }
}
function streetParts(street) {
  const tokens = norm(street).match(/[0-9]+/g)
  if (!tokens || !tokens.length) return { banchi: norm(street), gou: '' }
  if (tokens.length > 2) throw new Blocked('ambiguous street numbers')
  if (tokens.length === 1) return { banchi: tokens[0], gou: '' }
  return { banchi: tokens[0], gou: tokens[1] }
}

function parseDateValue(value) {
  const m = String(value || '').trim().match(/^(\d{4})-?(\d{2})-?(\d{2})$/)
  if (!m) return ''
  return m[1] + m[2] + m[3]
}

function optionDateISO(text) {
  const m = norm(text).match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
  if (!m) return ''
  return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0')
}

function findChrome() {
  const names = []
  if (process.env.YAMATO_CHROME) names.push(process.env.YAMATO_CHROME)
  if (process.env.TEST_CHROME) names.push(process.env.TEST_CHROME)
  try {
    const playwright = require('playwright')
    if (playwright.chromium && typeof playwright.chromium.executablePath === 'function') {
      names.push(playwright.chromium.executablePath())
    }
  } catch {}
  const base = path.join(os.homedir(), '.cache/ms-playwright')
  if (fs.existsSync(base)) {
    const versions = fs.readdirSync(base)
      .filter(name => /^(chromium|chromium_headless_shell)-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()))
    for (const dir of versions.sort((a, b) => Number(a.startsWith('chromium_headless')) - Number(b.startsWith('chromium_headless')))) {
      const root = path.join(base, dir)
      for (const sub of fs.readdirSync(root)) {
        for (const bin of ['chrome', 'chrome-headless-shell']) {
          const candidate = path.join(root, sub, bin)
          if (fs.existsSync(candidate)) names.push(candidate)
        }
      }
    }
  }
  for (const candidate of names) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {}
  }
  return undefined
}

async function launchPage({ headless = true } = {}) {
  const { chromium } = require('playwright')
  const executablePath = findChrome()
  const browser = await chromium.launch({
    executablePath,
    headless: process.env.YAMATO_HEADED ? false : headless
  })
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    viewport: { width: 1280, height: 900 },
    acceptDownloads: false,
    serviceWorkers: 'block',
    extraHTTPHeaders: { 'Accept-Language': 'ja-JP,ja;q=0.9' }
  })
  const allowed = origin()
  await context.route('**/*', route => {
    const target = new URL(route.request().url())
    const identity = !process.env.YAMATO_ORIGIN &&
      target.origin === 'https://id.kuronekoyamato.co.jp'
    return target.origin === allowed || identity ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  return { browser, context, page }
}

async function clickAndSettle(page, locator) {
  await locator.click()
  await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {})
  await page.waitForTimeout(200)
}

async function chooseSelect(page, selector, wanted, label, observed) {
  const select = page.locator(selector).first()
  await select.waitFor({ state: 'visible', timeout: 10000 })
  const options = await select.locator('option').evaluateAll(opts =>
    opts.map(o => ({ value: o.value, text: (o.textContent || '').trim(), disabled: o.matches(':disabled') || o.closest('select').matches(':disabled') })))
  const usable = options.filter(o => o.value && !o.disabled)
  if (observed && label) observed[label] = usable.map(o => o.text)
  const wantedCompact = compact(wanted)
  let chosen = null
  for (const option of usable) {
    if (String(option.value) === String(wanted).replace(/-/g, '')) { chosen = option; break }
    if (optionDateISO(option.text) && optionDateISO(option.text) === String(wanted)) { chosen = option; break }
    if (compact(option.text) === wantedCompact) { chosen = option; break }
  }
  if (!chosen) {
    const error = new Blocked('live option unavailable: ' + label)
    error.liveOptions = observed
    throw error
  }
  await select.selectOption(chosen.value)
  await page.waitForTimeout(100)
  return chosen
}

async function waitAddressResult(page) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    if (!page.isClosed()) {
      if (page.url().includes('doSearchEnd')) {
        const ready = await page.locator('input[name=banchi], input[name=address3]').count().catch(() => 0)
        if (ready) return null
      }
      const frame = page.frames().find(f => f.url().includes('SearchAddressAction'))
      if (frame) return frame
    }
    await page.waitForTimeout(150)
  }
  throw new Blocked('address search timeout')
}

async function chooseAddressIframe(page, frame, address) {
  const links = frame.locator('a:visible')
  const count = await links.count()
  if (!count) throw new Blocked('address search returned no choices')
  const choices = []
  for (let i = 0; i < count; i++) choices.push({ index: i, text: norm(await links.nth(i).innerText()) })
  const compactAddress = compact(address)
  let match = null
  const direct = choices.filter(c => c.text && compactAddress.includes(compact(c.text)))
  if (direct.length === 1) match = direct[0]
  else if (direct.length > 1) match = direct.sort((a, b) => b.text.length - a.text.length)[0]
  if (!match) {
    const body = compact(await frame.locator('body').innerText().catch(() => ''))
    for (const c of choices) {
      const chome = compact(c.text).match(/^(\d+)丁目$/)
      if (!chome) continue
      const baseMatch = compactAddress.match(/^(.+?)(\d+)[-－ー−]/)
      if (baseMatch && body.includes(compact(baseMatch[1] + chome[1] + '丁目'))) { match = c; break }
      if (compactAddress.includes(compact(baseMatch ? baseMatch[1] : '') + chome[1] + '丁目')) { match = c; break }
    }
  }
  if (!match && choices.length === 1) match = choices[0]
  if (!match) throw new Blocked('address choice ambiguous; store the address with the 丁目')
  await links.nth(match.index).click()
  await page.waitForURL(/doSearchEnd/, { timeout: 12000 }).catch(() => {})
  await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {})
  await page.waitForFunction(() => document.querySelector('input[name=banchi], input[name=address3]'), null, { timeout: 12000 })
  return match.text
}

async function searchAddress(page, postal, address) {
  await page.fill('#zipcd', String(postal).replace(/[^0-9]/g, ''))
  await page.click('#addrSearch')
  const frame = await waitAddressResult(page)
  let choice = ''
  if (frame) {
    choice = await chooseAddressIframe(page, frame, address)
  } else {
    await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {})
    await page.waitForTimeout(200)
  }
  return { choice }
}

async function fillPickupNameAndAddress(page, profile, { kind = 'home', includeEmail = true }) {
  const name = parseName(profile.name)
  const kana = parseKana(profile.kana)
  await page.fill('#inputLastName', name.last)
  await page.fill('#inputFirstName', name.first)
  await page.fill('#inputLastNameKana', kana.last)
  await page.fill('#inputFirstNameKana', kana.first)
  if (await page.locator('input[name=shukaOukagaiFlg]').count()) {
    const label = kind === 'other' ? 'label[for=shukaOukagaiFlg_2]' : 'label[for=shukaOukagaiFlg_1]'
    await page.locator(label).click()
  }
  const { choice } = await searchAddress(page, profile.postal, profile.address)
  const townFull = await page.locator('input[name=dispaddress]').count()
    ? await page.inputValue('input[name=dispaddress]')
    : (await page.inputValue('input[name=address1]').catch(() => '')) +
      (await page.inputValue('input[name=address2]').catch(() => '')) +
      (await page.inputValue('input[name=address3]').catch(() => ''))
  const townBase = (await page.inputValue('input[name=address1]').catch(() => '')) +
    (await page.inputValue('input[name=address2]').catch(() => ''))
  const parts = splitAddress(profile.address, townFull, { townBase, choice })
  const { banchi, gou } = streetParts(parts.street)
  if (banchi.length > 10 || gou.length > 10 || parts.building.length > 35) {
    throw new Blocked('address field too long for live form')
  }
  await page.fill('input[name=banchi]', banchi)
  if (await page.locator('input[name=gou]').count()) await page.fill('input[name=gou]', gou)
  await page.fill('input[name=address4]', parts.building)
  await page.fill('input[name=tel]', String(profile.phone || '').replace(/[^0-9]/g, ''))
  if (includeEmail) {
    await page.fill('input[name=mail]', String(profile.email || '').trim())
    await page.fill('input[name=mailCheck]', String(profile.email || '').trim())
  }
}

async function checkValidation(page) {
  const text = compact(await page.locator('body').innerText().catch(() => ''))
  if (/正しく入力されていない項目があります|システムエラー|エラーが発生しました/.test(text)) {
    throw new Blocked('live form validation failed')
  }
}

async function submitPickupAddress(page, profile, options = {}) {
  await fillPickupNameAndAddress(page, profile, options)
  await clickAndSettle(page, page.locator('#submitBtn'))
  await checkValidation(page)
}

async function fillClientForm(page, profile, { kind = 'home' } = {}) {
  const name = parseName(profile.name)
  const kana = parseKana(profile.kana)
  await page.fill('#inputLastName', name.last)
  await page.fill('#inputFirstName', name.first)
  await page.fill('#inputLastNameKana', kana.last)
  await page.fill('#inputFirstNameKana', kana.first)
  const { choice } = await searchAddress(page, profile.postal, profile.address)
  const townFull = await page.locator('input[name=dispaddress]').count()
    ? await page.inputValue('input[name=dispaddress]')
    : (await page.inputValue('input[name=address1]').catch(() => '')) +
      (await page.inputValue('input[name=address2]').catch(() => '')) +
      (await page.inputValue('input[name=address3]').catch(() => ''))
  const townBase = (await page.inputValue('input[name=address1]').catch(() => '')) +
    (await page.inputValue('input[name=address2]').catch(() => ''))
  const parts = splitAddress(profile.address, townFull, { townBase, choice })
  const { banchi, gou } = streetParts(parts.street)
  if (banchi.length > 10 || gou.length > 10 || parts.building.length > 35) {
    throw new Blocked('address field too long for live form')
  }
  await page.fill('input[name=banchi]', banchi)
  if (await page.locator('input[name=gou]').count()) await page.fill('input[name=gou]', gou)
  await page.fill('input[name=address4]', parts.building)
  await page.fill('input[name=tel]', String(profile.phone || '').replace(/[^0-9]/g, ''))
  await clickAndSettle(page, page.locator('#submitBtn'))
  await checkValidation(page)
}

async function fillDestinationAddress(page, profile, { withName = true } = {}) {
  if (withName) {
    const name = parseName(profile.name)
    await page.fill('input[name=lastName]', name.last)
    await page.fill('input[name=firstName]', name.first)
  }
  const { choice } = await searchAddress(page, profile.postal, profile.address)
  const address1 = await page.inputValue('input[name=address1]').catch(() => '')
  const address2 = await page.inputValue('input[name=address2]').catch(() => '')
  const townBase = address1 + address2
  const parts = splitAddress(profile.address, townBase, { townBase, choice })
  if (parts.street.length > 20 || parts.building.length > 35) {
    throw new Blocked('address field too long for live form')
  }
  await page.fill('input[name=address3]', parts.street)
  await page.fill('input[name=address4]', parts.building)
  if (withName) {
    if (await page.locator('input[name=companyName]').count()) await page.fill('input[name=companyName]', '')
    if (await page.locator('input[name=divisionName]').count()) await page.fill('input[name=divisionName]', '')
    if (profile.phone) await page.fill('input[name=tel]', String(profile.phone).replace(/[^0-9]/g, ''))
  }
  await clickAndSettle(page, page.locator('#DeliveryAction_doSaveInput'))
  await checkValidation(page)
}

async function fillReceiver(page, profile) {
  const name = parseName(profile.name)
  await page.fill('input[name=cstmrLnm]', name.last)
  await page.fill('input[name=cstmrFnm]', name.first)
  if (profile.phone) await page.fill('input[name=tel]', String(profile.phone).replace(/[^0-9]/g, ''))
  await clickAndSettle(page, page.locator('#ReceiverAction_doSave'))
  await checkValidation(page)
}

async function fillBaggage(page, item) {
  await page.fill('input[name=hinmei1]', item)
  await clickAndSettle(page, page.locator('#BaggageAction_doSave'))
  await checkValidation(page)
}

async function selectInvoiceCreate(page) {
  await page.locator('label[for=radio-invoice-1]:visible').first().click()
  await page.waitForTimeout(400)
}

async function openSubform(page, selector) {
  await clickAndSettle(page, page.locator(selector + ':visible').first())
}

async function ensureMainPage(page, probeSelector) {
  await page.waitForFunction(sel => !!document.querySelector(sel), probeSelector, { timeout: 12000 })
}

function configFromArgs(argv) {
  const cfg = { service: 'standard', pickupKind: 'home', item: 'スノーボード', cover: false }
  const flags = new Set(['cover', 'oneway', 'roundtrip'])
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i]
    if (!arg.startsWith('--')) throw new Blocked('unexpected argument')
    arg = arg.slice(2)
    if (flags.has(arg)) {
      if (arg === 'cover') cfg.cover = true
      if (arg === 'oneway') cfg.resortTrip = 'oneway'
      if (arg === 'roundtrip') cfg.resortTrip = 'roundtrip'
      continue
    }
    const value = argv[++i]
    if (value === undefined) throw new Blocked('missing argument value')
    const map = {
      service: 'service', pickup: 'pickup', dest: 'dest', 'pickup-date': 'pickupDate',
      'pickup-window': 'pickupWindow', 'delivery-date': 'deliveryDate',
      'delivery-window': 'deliveryWindow', 'use-date': 'useDate',
      'return-date': 'returnDate', 'return-arrival-date': 'returnArrivalDate',
      'return-arrival-window': 'returnArrivalWindow', item: 'item',
      'pickup-kind': 'pickupKind', comment: 'comment'
    }
    if (!map[arg]) throw new Blocked('unknown option')
    cfg[map[arg]] = value
  }
  validateConfig(cfg)
  return cfg
}

function validateConfig(cfg) {
  if (!['standard', 'hotel', 'resort'].includes(cfg.service)) throw new Blocked('unknown service')
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(cfg.pickup || '')) throw new Blocked('pickup alias')
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(cfg.dest || '')) throw new Blocked('dest alias')
  if (!['home', 'other'].includes(cfg.pickupKind)) throw new Blocked('pickup kind')
  if (!cfg.pickupDate || !cfg.pickupWindow) throw new Blocked('pickup date and window required')
  if (cfg.service === 'standard') {
    if (!cfg.deliveryDate || !cfg.deliveryWindow) throw new Blocked('delivery date and window required')
  } else {
    if (!cfg.useDate) throw new Blocked('use date required')
    if (cfg.service === 'hotel' && !cfg.returnDate) throw new Blocked('return date required')
    if (cfg.service === 'resort' && !['oneway', 'roundtrip'].includes(cfg.resortTrip)) {
      throw new Blocked('choose oneway or roundtrip for resort service')
    }
    if (cfg.service === 'resort' && cfg.resortTrip === 'roundtrip' && !cfg.returnDate) {
      throw new Blocked('return date required')
    }
    if (cfg.returnDate && !cfg.returnArrivalDate) throw new Blocked('return arrival date required')
  }
  if (!cfg.returnArrivalWindow) cfg.returnArrivalWindow = '指定なし'
  if (!cfg.item) throw new Blocked('item required')
  if (cfg.comment && String(cfg.comment).length > 100) throw new Blocked('comment too long')
}

function extractReviewConfig(cfg) {
  return {
    service: cfg.service, pickup: cfg.pickup, dest: cfg.dest, pickupKind: cfg.pickupKind,
    pickupDate: cfg.pickupDate, pickupWindow: cfg.pickupWindow,
    deliveryDate: cfg.deliveryDate || null, deliveryWindow: cfg.deliveryWindow || null,
    useDate: cfg.useDate || null, returnDate: cfg.returnDate || null,
    returnArrivalDate: cfg.returnArrivalDate || null,
    returnArrivalWindow: cfg.returnArrivalDate ? cfg.returnArrivalWindow : null,
    resortTrip: cfg.resortTrip || null, item: cfg.item, cover: !!cfg.cover,
    comment: cfg.comment || (cfg.cover ? 'スノーボードカバーを1枚お持ちください。' : '')
  }
}

async function fillReviewCommentAndSave(page, cfg) {
  const comment = cfg.comment || (cfg.cover ? 'スノーボードカバーを1枚お持ちください。' : '')
  if (comment) await page.fill('textarea[name=shukaComment]', comment)
  await page.locator('#agreeCheckBox').check({ force: true })
  await page.waitForTimeout(200)
  if (await page.locator('#save:visible').first().isDisabled()) throw new Blocked('review cannot be opened yet')
  await clickAndSettle(page, page.locator('#save:visible').first())
  const text = compact(await page.locator('body').innerText())
  if (/正しく入力されていない項目があります|システムエラー/.test(text)) throw new Blocked('live form validation failed')
  await page.getByText('内容をご確認のうえ', { exact: false }).first().waitFor({ timeout: 10000 })
}

async function prepareStandard(page, cfg, pickup, dest, observed) {
  await clickAndSettle(page, page.getByText(FLOW_BUTTONS.standard, { exact: false }).first())
  await openSubform(page, '#inquiry')
  await submitPickupAddress(page, pickup, { kind: cfg.pickupKind })
  await openSubform(page, '#service')
  await page.locator('label[for=radio_service_1]').first().click()
  await clickAndSettle(page, page.locator('#ServiceAction_doSave'))
  if (await page.locator('#radio_takkyubin_payoff_1').count()) {
    await page.locator('label[for=radio_takkyubin_payoff_1]').first().click()
    await clickAndSettle(page, page.locator('#ServiceAction_doSave'))
  }
  await checkValidation(page)
  await chooseSelect(page, '#shukaKibouYmd', cfg.pickupDate, 'pickup_dates', observed)
  await chooseSelect(page, '#shukaKibouTime', cfg.pickupWindow, 'pickup_windows', observed)
  await selectInvoiceCreate(page)
  await openSubform(page, '#delivery')
  await fillDestinationAddress(page, dest, { withName: true })
  await openSubform(page, '#client')
  await fillClientForm(page, pickup, { kind: cfg.pickupKind })
  await openSubform(page, '#baggage')
  await fillBaggage(page, cfg.item)
  await ensureMainPage(page, '#deliveryDate')
  await chooseSelect(page, '#shukaKibouYmd', cfg.pickupDate, 'pickup_dates', observed)
  await chooseSelect(page, '#shukaKibouTime', cfg.pickupWindow, 'pickup_windows', observed)
  await chooseSelect(page, '#deliveryDate', cfg.deliveryDate, 'delivery_dates', observed)
  await chooseSelect(page, '#deliveryTime', cfg.deliveryWindow, 'delivery_windows', observed)
  await fillReviewCommentAndSave(page, cfg)
}

async function prepareLeisure(page, cfg, pickup, dest, observed) {
  const flow = cfg.service
  await clickAndSettle(page, page.getByText(FLOW_BUTTONS[flow], { exact: false }).first())
  await openSubform(page, '#inquiry')
  await submitPickupAddress(page, pickup, { kind: cfg.pickupKind })
  await openSubform(page, '#delivery')
  await fillDestinationAddress(page, dest, { withName: false })
  await chooseSelect(page, '#shukaShiyobiYmd', cfg.useDate, 'use_dates', observed)
  if (flow === 'resort') {
    await openSubform(page, '#service')
    const label = cfg.resortTrip === 'oneway' ? 'label[for=courceFlag_1]' : 'label[for=courceFlag_2]'
    await page.locator(label).first().click()
    await clickAndSettle(page, page.locator('#ServiceAction_doSave'))
  }
  if (await page.locator('#shukaKibouYmd').count()) {
    await chooseSelect(page, '#shukaKibouYmd', cfg.pickupDate, 'pickup_dates', observed)
    await chooseSelect(page, '#shukaKibouTime', cfg.pickupWindow, 'pickup_windows', observed)
  } else {
    throw new Blocked('pickup time form unavailable')
  }
  await selectInvoiceCreate(page)
  await openSubform(page, '#receiver')
  await fillReceiver(page, dest)
  await openSubform(page, '#client')
  await fillClientForm(page, pickup, { kind: cfg.pickupKind })
  await openSubform(page, '#baggage')
  await fillBaggage(page, cfg.item)
  await ensureMainPage(page, '#fukuroHassoYmd, #baggage')
  await chooseSelect(page, '#shukaShiyobiYmd', cfg.useDate, 'use_dates', observed)
  if (cfg.returnDate) {
    await chooseSelect(page, '#fukuroHassoYmd', cfg.returnDate, 'return_dispatch_dates', observed)
    await chooseSelect(page, '#fukuroKibouYmd', cfg.returnArrivalDate, 'return_arrival_dates', observed)
    await chooseSelect(page, '#fukuroKibouTime', cfg.returnArrivalWindow, 'return_arrival_windows', observed)
  }
  if (await page.locator('#shukaKibouYmd').count()) {
    await chooseSelect(page, '#shukaKibouYmd', cfg.pickupDate, 'pickup_dates', observed)
    await chooseSelect(page, '#shukaKibouTime', cfg.pickupWindow, 'pickup_windows', observed)
  }
  await fillReviewCommentAndSave(page, cfg)
}

async function readDisasterWarnings(page) {
  const flags = await page.evaluate(() => {
    const value = name => {
      const el = document.querySelector(`input[name="${name}"]`)
      return el ? el.value : null
    }
    return { pickup: value('warningUkagaiFlg'), delivery: value('warningTodokeFlg'), any: value('warningFlg') }
  }).catch(() => ({}))
  return {
    pickup_disaster: flags.pickup === '1' || flags.any === 'true',
    delivery_disaster: flags.delivery === '1'
  }
}

async function reviewFingerprint(page) {
  const state = await page.evaluate(() => {
    const fields = []
    for (const el of document.querySelectorAll('input,select,textarea')) {
      const name = el.getAttribute('name') || ''
      const id = el.getAttribute('id') || ''
      if (!name && !id) continue
      if (/token|jsessionid/i.test(name) || /token/i.test(id)) continue
      let value = ''
      if (el.type === 'checkbox' || el.type === 'radio') value = String(!!el.checked)
      else if (el.tagName === 'SELECT' && el.multiple) value = Array.from(el.selectedOptions, o => o.value).join('\x1f')
      else value = el.value == null ? '' : String(el.value)
      fields.push([name, id, el.tagName, el.type || '', value])
    }
    const buttons = Array.from(document.querySelectorAll('button'))
      .filter(b => b.getClientRects().length)
      .map(b => [b.id || '', b.getAttribute('name') || '', (b.innerText || '').replace(/\s+/g, ' ').trim()])
    const text = (document.body.innerText || '').replace(/\s+/g, ' ').trim()
    return {
      path: location.pathname,
      text,
      fields,
      forms: Array.from(document.querySelectorAll('form')).map(f => [
        f.getAttribute('action') || '', f.getAttribute('method') || '',
        Array.from(f.querySelectorAll('button')).map(b => [b.id || '', b.getAttribute('name') || '', (b.innerText || '').replace(/\s+/g, ' ').trim()])
      ]),
      buttons
    }
  })
  return createHash('sha256').update(JSON.stringify(state)).digest('hex')
}

async function runFlow(cfg, profiles, { writeReview = false } = {}) {
  const observed = {}
  let warnings = { pickup_disaster: false, delivery_disaster: false }
  const { browser, page } = await launchPage()
  try {
    let loaded = false
    for (let attempt = 0; attempt < 2 && !loaded; attempt++) {
      await page.goto(topUrl(), { waitUntil: 'domcontentloaded', timeout: 30000 })
      await page.waitForTimeout(500)
      const text = await page.locator('body').innerText().catch(() => '')
      if (/集荷申し込み|通常の荷物を送る|スキー場に送る|宿泊施設に送る/.test(text)) loaded = true
    }
    if (!loaded) throw new Blocked('live site unavailable')
    if (cfg.service === 'standard') await prepareStandard(page, cfg, profiles.pickup, profiles.dest, observed)
    else await prepareLeisure(page, cfg, profiles.pickup, profiles.dest, observed)
    warnings = await readDisasterWarnings(page)
    const heading = compact(await page.locator('body').innerText())
    if (cfg.service === 'standard' && !heading.includes('通常の荷物を送る')) throw new Blocked('unexpected review service')
    if (cfg.service === 'hotel' && !heading.includes('宿泊施設に送る')) throw new Blocked('unexpected review service')
    if (cfg.service === 'resort' && !heading.includes('スキー場に送る')) throw new Blocked('unexpected review service')
    const finalButton = page.locator('button', { hasText: 'この内容で集荷を申し込む' }).first()
    if (!(await finalButton.count())) throw new Blocked('final review button not found')
    const hash = await reviewFingerprint(page)
    const summary = {
      service: cfg.service,
      pickup: cfg.pickup,
      dest: cfg.dest,
      pickup_kind: cfg.pickupKind,
      pickup_date: cfg.pickupDate,
      pickup_window: cfg.pickupWindow,
      delivery_date: cfg.deliveryDate || null,
      delivery_window: cfg.deliveryWindow || null,
      use_date: cfg.useDate || null,
      return_date: cfg.returnDate || null,
      return_arrival_date: cfg.returnArrivalDate || null,
      return_arrival_window: cfg.returnArrivalDate ? cfg.returnArrivalWindow : null,
      resort_trip: cfg.resortTrip || null,
      item: cfg.item,
      cover_requested: !!cfg.cover,
      cover_note_only: !!cfg.cover,
      live_options: observed,
      warnings
    }
    if (!writeReview) return { ok: true, summary, hash }
    const token = randomBytes(12).toString('hex')
    const record = {
      version: 1,
      action: 'pickup',
      token,
      createdAt: Date.now(),
      expiresAt: Date.now() + 300000,
      config: extractReviewConfig(cfg),
      hash,
      summary
    }
    const temp = reviewPath() + '.' + process.pid + '.tmp'
    fs.writeFileSync(temp, JSON.stringify(record), { mode: 0o600 })
    fs.renameSync(temp, reviewPath())
    return { ok: true, review_required: true, action: 'pickup', review_token: token, summary }
  } finally {
    await browser.close().catch(() => {})
  }
}

function loadCfg(args) {
  return configFromArgs(args)
}

function prepareProfiles(cfg, load = readProfile) {
  const pickup = load(cfg.pickup)
  const dest = load(cfg.dest)
  const missing = []
  const pm = profileMissing(cfg.pickup, pickup, cfg.service, 'pickup')
  const dm = profileMissing(cfg.dest, dest, cfg.service, 'dest')
  if (pm.length) missing.push({ alias: cfg.pickup, fields: pm })
  if (dm.length) missing.push({ alias: cfg.dest, fields: dm })
  if (missing.length) {
    const err = new Blocked('missing or invalid profile fields')
    err.missing = missing
    throw err
  }
  return { pickup, dest }
}

async function commandPrepare(args, { loadProfile = readProfile, writeReview = true } = {}) {
  if (args[0] !== 'pickup') throw new Blocked('only pickup preparation is supported')
  const cfg = loadCfg(args.slice(1))
  if (hasPending()) throw new Blocked('pending reconciliation required before a new attempt')
  const profiles = prepareProfiles(cfg, loadProfile)
  return await runFlow(cfg, profiles, { writeReview })
}

async function commandApprove(args, { loadProfile = readProfile } = {}) {
  if (args[0] !== 'pickup') throw new Blocked('only pickup approval is supported')
  const token = args[1]
  if (!token || !/^[0-9a-f]{24}$/.test(token)) throw new Blocked('invalid approval token')
  if (hasPending()) throw new Blocked('pending reconciliation required before a new attempt')
  const file = reviewPath()
  if (!fs.existsSync(file)) throw new Blocked('no review to approve')
  let record
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    throw new Blocked('invalid review record')
  }
  fs.unlinkSync(file)
  if (record.version !== 1 || record.action !== 'pickup' || record.token !== token) {
    throw new Blocked('review token mismatch')
  }
  if (!record.createdAt || Date.now() - record.createdAt > 300000 || Date.now() > record.expiresAt) {
    throw new Blocked('review expired')
  }
  const cfg = { ...record.config, pickupKind: record.config.pickupKind }
  validateConfig(cfg)
  const profiles = prepareProfiles(cfg, loadProfile)
  // Re-run the flow once, hold the final page open, verify fingerprint, then submit.
  const { browser: liveBrowser, page } = await launchPage()
  try {
    let loaded = false
    for (let attempt = 0; attempt < 2 && !loaded; attempt++) {
      await page.goto(topUrl(), { waitUntil: 'domcontentloaded', timeout: 30000 })
      await page.waitForTimeout(500)
      const text = await page.locator('body').innerText().catch(() => '')
      if (/集荷申し込み|通常の荷物を送る|スキー場に送る|宿泊施設に送る/.test(text)) loaded = true
    }
    if (!loaded) throw new Blocked('live site unavailable')
    const observed = {}
    if (cfg.service === 'standard') await prepareStandard(page, cfg, profiles.pickup, profiles.dest, observed)
    else await prepareLeisure(page, cfg, profiles.pickup, profiles.dest, observed)
    const hash = await reviewFingerprint(page)
    if (hash !== record.hash) throw new Blocked('review state changed; prepare again')
    try {
      bridge('lock', 'pickup')
    } catch {
      throw new Blocked('pending reconciliation required before a new attempt')
    }
    try {
      const finalButton = page.locator('button', { hasText: 'この内容で集荷を申し込む' }).first()
      await finalButton.click()
      await page.waitForLoadState('load', { timeout: 30000 }).catch(() => {})
      await page.waitForTimeout(1000)
      const text = compact(await page.locator('body').innerText().catch(() => ''))
      const confirmed = /受付(番号|完了)|受け付けました|受付内容|お申し込みありがとうございます/.test(text) &&
        !/正しく入力されていない項目があります|システムエラー/.test(text)
      return {
        ok: true,
        submitted: true,
        status: confirmed ? 'receipt observed' : 'uncertain',
        pending: true,
        next: 'verify privately in history or email, then run snow reconciled'
      }
    } catch {
      return {
        ok: true,
        submitted: true,
        status: 'uncertain',
        pending: true,
        next: 'do not retry; verify privately and run snow reconciled only after reconciliation'
      }
    }
  } finally {
    await liveBrowser.close().catch(() => {})
  }
}

function output(value) {
  process.stdout.write(JSON.stringify(value) + '\n')
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  try {
    if (command === 'check') {
      const cfg = loadCfg(args)
      const profiles = prepareProfiles(cfg)
      const summary = {
        ok: true,
        profiles: [
          { alias: cfg.pickup, role: 'pickup', complete: true },
          { alias: cfg.dest, role: 'dest', complete: true }
        ],
        config: extractReviewConfig(cfg)
      }
      if (!profiles) throw new Blocked('profiles unavailable')
      output(summary)
      return
    }
    if (command === 'prepare') {
      output(await commandPrepare(args))
      return
    }
    if (command === 'approve') {
      output(await commandApprove(args))
      return
    }
    throw new Blocked('unknown command')
  } catch (error) {
    if (error instanceof Blocked && error.liveOptions) {
      output({ ok: false, error: error.message, summary: { live_options: error.liveOptions } })
    } else if (error && error.missing) {
      output({ ok: false, error: error.message, missing: error.missing })
    } else {
      output({ ok: false, error: error instanceof Blocked ? error.message : 'blocked or uncertain; verify privately' })
    }
    process.exitCode = 1
  }
}

if (require.main === module) main()
module.exports = {
  Blocked, norm, compact, parseName, parseKana, splitAddress, streetParts,
  optionDateISO, parseDateValue, profileMissing, validateConfig, configFromArgs,
  extractReviewConfig, reviewFingerprint, chooseSelect, searchAddress,
  runFlow, commandPrepare, commandApprove, launchPage, prepareStandard, prepareLeisure,
  fillReviewCommentAndSave, prepareProfiles, reviewPath
}
