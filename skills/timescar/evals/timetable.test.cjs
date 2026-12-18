const {before, after, test} = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {chromium} = require('playwright')

const html = readFileSync(join(__dirname, 'timetable.html'), 'utf8')
const reader = readFileSync(join(__dirname, '../scripts/timetable.js'), 'utf8')
const origin = 'https://station.invalid'
const path = '/map'
let browser

before(async () => {
  browser = await chromium.launch({chromiumSandbox: true, executablePath: process.env.CHROME_BIN})
})
after(async () => { await browser?.close() })

async function read(t, change, day = '2030-01-01') {
  const page = await browser.newPage()
  t.after(() => page.close())
  await page.route('**/*', route => route.request().url() === origin + path
    ? route.fulfill({contentType: 'text/html', body: html}) : route.abort())
  await page.goto(origin + path)
  if (change) await page.evaluate(change)
  const params = {origin, path, day, hour: 23, first: 1, end: 7}
  return page.evaluate(`(${reader})(${JSON.stringify(params)})`)
}

test('23:15 to 00:45 preserves both stations and every vehicle in order', async t => {
  assert.deepEqual(await read(t), [
    {code: 'ZZ01', name: 'North', cars: [
      {name: 'Car 0', mask: '111101'}, {name: 'Car 1', mask: '000011'}
    ]},
    {code: 'ZZ02', name: 'South', cars: [{name: 'Car 2', mask: '111111'}]}
  ])
})

test('waits for the changed date and reads the replacement slots', async t => {
  const result = await read(t, null, '2030-01-02')
  assert.equal(result[0].cars[0].mask, '011101')
})

for (const [name, change] of [
  ['stale date on the last vehicle', () => { cars[2].querySelector('a[href]').href = '/?sdate=202912312300' }],
  ['missing quarter hour', () => cars[1].querySelector('table').rows[2].deleteCell(4)],
  ['shifted midnight column', () => { cars[0].querySelector('table').rows[1].cells[1].textContent = '01:00' }],
  ['unknown slot state', () => { cars[1].querySelector('table').rows[2].cells[4].className = 'timelinedot unknown' }],
  ['missing vehicle link', () => cars[1].querySelector('.carname a[data-scd]').remove()]
]) {
  test('rejects ' + name, async t => {
    assert.match((await read(t, change)).error, /Incomplete or stale|Unexpected timetable format/)
  })
}
