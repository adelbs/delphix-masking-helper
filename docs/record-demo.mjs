/**
 * Records docs/demo.gif — the two things the tool is mostly used for, at a reading pace:
 *
 *   1. testing an algorithm: a saved Regex Decompose, its configuration scrolled through, then a
 *      value typed and masked
 *   2. testing a classifier against a column described on screen
 *
 * Drives the running app in headless Chrome and encodes the frames as a GIF. No ffmpeg or
 * ImageMagick involved: Chrome decodes and rescales each screenshot on its own canvas, and
 * gifenc does the quantising.
 *
 * Requires the app running (`npm run dev`) and the Chile discovery policy loaded: scene 1 opens its
 * CL_EMAIL algorithm and scene 2 one of its classifiers. No Delphix connection is needed. There is
 * no assistant scene: with the default local provider the assistant advises and does not build,
 * so recording one would need a hosted provider.
 *
 *   node docs/record-demo.mjs [output.gif]
 */

import puppeteer from 'puppeteer-core'
import gifenc from 'gifenc'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const { GIFEncoder, quantize, applyPalette } = gifenc

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const APP = process.env.DEMO_URL || 'http://localhost:5173'
const OUT = process.argv[2]
  || path.join(path.dirname(fileURLToPath(import.meta.url)), 'demo.gif')

// Captured at this size, written at SCALE of it: sharp enough to read, small enough for a README.
const VIEW = { width: 1180, height: 720 }
const SCALE = 0.66
const COLORS = 40

/** The saved algorithm scene 1 tests, the value typed into it, and the classifier scene 2 tests. */
const ALGORITHM = 'CL_EMAIL'
const ALGORITHM_INPUT = 'maria.gonzalez@empresa.cl'
const CLASSIFIER = 'CL_L1_RUT - Regex'

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

const enc = GIFEncoder()
let frames = 0
let previous = null

/** Grabs the current screen as one GIF frame, shown for `delay` ms. */
async function shoot(page, delay = 90) {
  const png = Buffer.from(await page.screenshot({ type: 'png' })).toString('base64')
  const f = await page.evaluate(async (b64, scale) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + b64
    await img.decode()
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale)
    const c = new OffscreenCanvas(w, h)
    const ctx = c.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, w, h)
    return { w, h, data: Array.from(ctx.getImageData(0, 0, w, h).data) }
  }, png, SCALE)
  const data = new Uint8ClampedArray(f.data)
  // Only what changed since the last frame is written; the rest is transparent and the previous
  // frame shows through. Typing changes a few dozen pixels, so a frame of it costs next to nothing.
  const palette = quantize(data, COLORS - 1)
  const index = applyPalette(data, palette)
  if (!previous) {
    enc.writeFrame(index, f.w, f.h, { palette, delay })
  } else {
    const clear = palette.length
    for (let i = 0, p = 0; p < data.length; i++, p += 4) {
      if (data[p] === previous[p] && data[p + 1] === previous[p + 1] && data[p + 2] === previous[p + 2]) index[i] = clear
    }
    enc.writeFrame(index, f.w, f.h, { palette: [...palette, [0, 0, 0]], delay, transparent: true, transparentIndex: clear, dispose: 1 })
  }
  previous = data
  frames++
}

/**
 * Holds the current screen for a beat: the frame lasts `ms` on playback, and the recorder
 * really waits that long too — so the app has time to settle before the next step. Setting
 * only the frame duration would let the script race ahead of the UI.
 */
async function hold(page, ms) {
  await shoot(page, ms)
  await sleep(ms)
}

/** Types into an element the way a person does, capturing along the way. */
async function typeInto(page, handle, text, { chunk = 3, delay = 60 } = {}) {
  await handle.click()
  for (let i = 0; i < text.length; i += chunk) {
    await handle.type(text.slice(i, i + chunk), { delay: 0 })
    await shoot(page, delay)
  }
}

/**
 * Waits for the page to reach a state, capturing while it waits. Fixed sleeps were guesswork:
 * a call to a remote engine takes seconds, and a shorter guess recorded an empty screen. The
 * wait is shown time-lapsed, so the GIF does not sit on a spinner.
 */
async function waitFor(page, fn, { timeout = 40000, every = 700, delay = 70 } = {}, ...args) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await page.evaluate(fn, ...args)) return true
    await sleep(every)
    await shoot(page, delay)
  }
  return false
}

/**
 * The first visible element whose text matches. Visible matters: the page also renders the
 * sidebar's mobile overlay, hidden at this width, and its buttons come first in the document —
 * Puppeteer refuses to click those.
 */
async function byText(page, selector, re) {
  // Flags travel with the source: rebuilding the regex from `.source` alone dropped the `i`,
  // and a label like "Personal data" then failed to match /Personal Data/i.
  const handle = await page.evaluateHandle((sel, source, flags) => {
    const rx = new RegExp(source, flags)
    // The overlay is translated off screen, not hidden, so it still has boxes: check the viewport.
    const onScreen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 0 && r.left < innerWidth }
    return [...document.querySelectorAll(sel)].find(e => onScreen(e) && rx.test(e.textContent || ''))
  }, selector, re.source, re.flags)
  const el = handle.asElement()
  if (!el) throw new Error(`no ${selector} matching ${re}`)
  return el
}

async function clickText(page, selector, re) {
  const el = await byText(page, selector, re)
  await el.click()
  return el
}

/** Clicks a sidebar result once the filter has produced it — a long list renders a beat later. */
async function clickSidebarItem(page, re) {
  const shown = await waitFor(page, (source, flags) => {
    const rx = new RegExp(source, flags)
    return [...document.querySelectorAll('aside nav button')].some(e => {
      const r = e.getBoundingClientRect()
      return r.width > 0 && r.right > 0 && r.left < innerWidth && rx.test(e.textContent || '')
    })
  }, { timeout: 8000, every: 250, delay: 60 }, re.source, re.flags)
  if (!shown) throw new Error(`the sidebar never listed ${re}`)
  return clickText(page, 'aside nav button', re)
}

/**
 * Replaces what the sidebar filter holds. Results come out flat, so the hit is one click away.
 * `quiet` sets it off camera, for what happens before the GIF starts.
 */
async function filterSidebar(page, text, { quiet = false } = {}) {
  const box = (await page.evaluateHandle(() =>
    [...document.querySelectorAll('aside input[type=text]')]
      .find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 0 && r.left < innerWidth }))).asElement()
  await clearField(box)
  if (text && quiet) await setField(box, text)
  else if (text) await typeInto(page, box, text, { chunk: 2, delay: 70 })
  await sleep(300)
}

/**
 * Empties a React-controlled field. A triple click does not select an input's whole value in
 * headless Chrome, so the next text was appended to the old one; setting the value through the
 * native setter and firing `input` is what React listens to.
 */
async function setField(handle, value) {
  await handle.evaluate((el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}
const clearField = (handle) => setField(handle, '')

/** Scrolls the main pane so `selector` reaches the top, in steps the GIF can follow. */
async function scrollMainTo(page, selector, re, { steps = 8, offset = 12, delay = 90 } = {}) {
  for (let i = 1; i <= steps; i++) {
    await page.evaluate((sel, source, flags, part, off) => {
      const rx = new RegExp(source, flags)
      const el = [...document.querySelectorAll(sel)].find(e => rx.test(e.textContent || ''))
      let pane = el?.parentElement
      while (pane && !(pane.scrollHeight > pane.clientHeight && getComputedStyle(pane).overflowY !== 'visible')) pane = pane.parentElement
      if (!el || !pane) return
      const target = pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - off
      pane.scrollTop = pane.scrollTop + (target - pane.scrollTop) * part
    }, selector, re.source, re.flags, i / steps, offset)
    await shoot(page, delay)
  }
}

/**
 * Scrolls the main pane to `top(pane)` — a pixel offset worked out in the page — easing in and out
 * over `ms`, a frame every ~90 ms: slow enough to read what goes by, and every scrolled frame
 * changes the whole screen, so more of them would make the GIF heavy.
 */
async function glideMain(page, top, ms) {
  const steps = Math.max(2, Math.round(ms / 90))
  const from = await page.evaluate(() => window.__demoPane()?.scrollTop ?? 0)
  const to = await page.evaluate(top)
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
    await page.evaluate((y) => {
      const pane = window.__demoPane()
      if (pane) pane.scrollTop = y
    }, from + (to - from) * eased)
    await shoot(page, 90)
  }
}

// ── scenes ───────────────────────────────────────────────────────────────────

async function sceneTest(page) {
  console.log('  scene 1 — testing an algorithm')
  // Off camera: the GIF opens on the algorithm, configuration filled in and ready to test.
  await filterSidebar(page, ALGORITHM, { quiet: true })
  await clickSidebarItem(page, new RegExp(`^${ALGORITHM}`))
  await sleep(1200)
  await filterSidebar(page, '', { quiet: true })
  await sleep(600)
  await hold(page, 2200)

  // Down through the configuration — the pattern, then the action for each group — and back.
  const below = (selector, re, offset) => new Function(`
    const pane = window.__demoPane()
    const rx = new RegExp(${JSON.stringify(re.source)}, ${JSON.stringify(re.flags)})
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => rx.test(e.value ?? e.textContent ?? ''))
    if (!pane || !el) return pane?.scrollTop ?? 0
    return pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - ${offset}
  `)
  await glideMain(page, below('main label, main h3, main h4, main p, main span', /Masking patterns/i, 20), 1400)
  await hold(page, 1600)
  await glideMain(page, below('main input', /^CL_CM_ALFANUM$/, 200), 1800)
  await hold(page, 1600)
  await glideMain(page, below('main input', /^test$/, 260), 2400)
  await hold(page, 1800)
  await glideMain(page, () => 0, 1600)
  await hold(page, 700)

  // A value of one's own, typed where the example was.
  const input = (await page.evaluateHandle(() =>
    [...document.querySelectorAll('main textarea')].find(e => e.value.includes('@')))).asElement()
  if (!input) throw new Error('no input value field holding an e-mail')
  await setField(input, '')
  await input.click()
  await hold(page, 500)
  await typeInto(page, input, ALGORITHM_INPUT, { chunk: 1, delay: 75 })
  await hold(page, 800)

  await clickText(page, 'main button', /^\s*Mask\s*$/i)
  // The result sits in a field: its value, not the page text, says it arrived.
  const masked = await waitFor(page, () => [...document.querySelectorAll('main textarea, main input, main pre, main code, main div')]
    .some(e => /\.test$/.test((e.value ?? e.textContent ?? '').trim())),
    { timeout: 20000, every: 250, delay: 80 })
  if (!masked) console.warn('     the algorithm did not answer in time')
  await hold(page, 3600)
}

async function sceneClassifier(page) {
  console.log('  scene 2 — testing a classifier')
  await filterSidebar(page, 'RUT - Regex')
  await clickSidebarItem(page, new RegExp(CLASSIFIER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  await sleep(1400); await hold(page, 2400)

  await scrollMainTo(page, 'main h3', /^Test$/, { steps: 16 })
  await hold(page, 1000)

  // The test card's own fields, found from its heading so no placeholder text is relied on.
  const card = await page.evaluateHandle(() => {
    const h = [...document.querySelectorAll('main h3')].find(e => e.textContent.trim() === 'Test')
    return h.parentElement.parentElement
  })
  const [fieldName] = await card.$$('input[type=text]')
  await typeInto(page, fieldName, 'RUT_CLIENTE', { chunk: 1, delay: 75 })
  await hold(page, 500)
  const values = await card.$('textarea')
  await scrollMainTo(page, 'main label', /Sample values/i, { steps: 10, offset: 60 })
  await typeInto(page, values, '12.345.678-5\n9.876.543-K\n15.222.333-1', { chunk: 2, delay: 70 })
  const numbers = await card.$$('input[type=number]')
  const threshold = numbers[numbers.length - 1]
  // Set, not typed: emptying a number field makes it 0 at once, and the digits land beside it.
  await setField(threshold, '60')
  await shoot(page, 300)
  await hold(page, 1000)

  await clickText(page, 'main button', /Run test/i)
  const ran = await waitFor(page, () => /This classifier/i.test(document.querySelector('main')?.textContent || ''),
    { every: 400, delay: 80 })
  if (!ran) console.warn('     the classifier test did not answer in time')
  await scrollMainTo(page, 'main h4', /This classifier/i, { steps: 18, offset: 90 })
  await hold(page, 4500)
}

// ── run ──────────────────────────────────────────────────────────────────────

// The interface language is a stored setting, so it wins over the browser's. The GIF ships in
// all three READMEs and on the site, so it is recorded in English and the previous choice is
// put back afterwards.
const API = process.env.DEMO_API || 'http://localhost:3000'
const cfgBefore = await fetch(`${API}/api/config`).then(r => r.json()).catch(() => null)
const localeBefore = cfgBefore?.locale
const setLocale = (v) => fetch(`${API}/api/config`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ locale: v }),
}).catch(() => {})
if (localeBefore && localeBefore !== 'en') await setLocale('en')

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--force-device-scale-factor=1', '--hide-scrollbars', '--lang=en-US'],
})
const page = await browser.newPage()
await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en' })
await page.setViewport(VIEW)
// A stored layout from an earlier visit would change what the first clicks open.
await page.evaluateOnNewDocument(() => {
  try { localStorage.removeItem('dlpx.sidebar.open'); localStorage.removeItem('dlpx.sidebar.groupBy') } catch {}
  // The main pane that scrolls: found by what it does, not by a class name that may change.
  window.__demoPane = () => [...document.querySelectorAll('main *')]
    .filter(e => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY))
    .sort((a, b) => b.clientHeight - a.clientHeight)[0] ?? null
})
await page.goto(APP, { waitUntil: 'networkidle2' })
await sleep(2000)

try {
  await sceneTest(page)
  await sceneClassifier(page)
} catch (err) {
  // The screen the scene gave up on says more than the message does.
  const shot = OUT.replace(/\.gif$/, '') + '.stopped.png'
  await page.screenshot({ path: shot }).catch(() => {})
  console.error(`  stopped: ${err.message} (screen saved to ${shot})`)
}

enc.finish()
writeFileSync(OUT, Buffer.from(enc.bytes()))
await browser.close()
if (localeBefore && localeBefore !== 'en') await setLocale(localeBefore)
const kb = (Buffer.from(enc.bytes()).length / 1024).toFixed(0)
console.log(`${frames} frames -> ${OUT} (${kb} KB)`)
