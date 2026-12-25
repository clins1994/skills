// Resolve one place card only. No screenshots, history, traces or result lists.
const fs = require('node:fs')
async function resolve() {
  const url = new URL(fs.readFileSync(0, 'utf8'))
  url.searchParams.set('hl', 'ja')
  const browser = await require('playwright').chromium.launch()
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false })
    const page = await context.newPage()
    await page.route('**/*', route => {
      const request = route.request()
      const target = new URL(request.url())
      const allowed = target.protocol === 'https:' &&
        /^(?:www|maps)\.google\.com$|^(?:www|maps)\.google\.co\.jp$/.test(target.host)
      if (request.isNavigationRequest() && !allowed) return route.abort()
      if (['image','media','font'].includes(request.resourceType())) return route.abort()
      return route.continue()
    })
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 })
    const card = page.locator('button[data-item-id="address"]')
    await card.waitFor({ state: 'visible', timeout: 12000 })
    const address = await card.getAttribute('aria-label')
    if (!address || !address.startsWith('住所:')) throw Error()
    fs.writeFileSync(Number(process.env.MAP_PIPE), address.slice(3, 515).trim())
  } finally { await browser.close() }
}
resolve().catch(() => { process.exitCode = 1 })
