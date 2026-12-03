/**
 * Captures the screenshots of the user manual (docs/src/manual.<locale>.html), in each of the
 * three interface languages: docs/manual/<shot>.<locale>.webp.
 *
 * Drives the running app in headless Chrome, the way docs/record-demo.mjs does, and finds every
 * button by its label in the app's own message catalogs — so the same script walks the English,
 * Portuguese and Spanish screens.
 *
 * Point it at an instance with nothing of yours in it: the screens show what is stored there,
 * and Settings → Delphix shows the integration. It expects:
 *
 *   - the Chile discovery policy loaded (extended pack) — classifier, data class, policy and
 *     sidebar shots open its objects;
 *   - the Brazil discovery policy loaded (essential pack) — the algorithm shot opens BR_CPF;
 *   - no Delphix integration configured;
 *   - a release.json beside server.js, so Settings → General shows a release rather than a
 *     warning that the version could not be read.
 *
 * It creates hooks through the wizard and deletes every hook it finds before starting, so run it
 * against a throwaway copy, never against the database you work in.
 *
 *   MANUAL_URL=http://localhost:3100 node docs/capture-manual.mjs [shot…]
 */

import puppeteer from 'puppeteer-core'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { en } from '../frontend/src/lib/i18n/messages/en.ts'
import { ptBR } from '../frontend/src/lib/i18n/messages/pt-BR.ts'
import { es } from '../frontend/src/lib/i18n/messages/es.ts'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const APP = process.env.MANUAL_URL || 'http://localhost:3100'
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'manual')
const VIEW = { width: 1280, height: 800 }

const CATALOG = { en, 'pt-BR': ptBR, es }
const ACCEPT = { en: 'en-US,en', 'pt-BR': 'pt-BR,pt', es: 'es-ES,es' }

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A label as a whole-text match, ignoring the spacing around it. */
const exact = (s) => new RegExp(`^\\s*${reEsc(s)}\\s*$`)
/** A wizard page's tab carries its number in front of the label. */
const step = (s) => new RegExp(`^\\s*\\d*\\s*${reEsc(s)}\\s*$`)

let M = en   // the catalog of the locale being captured

async function api(method, url, body) {
  const r = await fetch(APP + url, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`${method} ${url}: HTTP ${r.status}`)
  return r.json().catch(() => null)
}

/** The first on-screen element under `selector` whose text matches. */
async function byText(page, selector, re) {
  const handle = await page.evaluateHandle((sel, source, flags) => {
    const rx = new RegExp(source, flags)
    const onScreen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 0 && r.left < innerWidth }
    return [...document.querySelectorAll(sel)].find(e => onScreen(e) && rx.test(e.textContent || ''))
  }, selector, re.source, re.flags)
  const el = handle.asElement()
  if (!el) throw new Error(`no ${selector} matching ${re}`)
  return el
}

async function click(page, selector, re, wait = 600) {
  const el = await byText(page, selector, re)
  // A DOM click: Puppeteer's own refuses an element a sticky header or a modal overlaps.
  await el.evaluate(e => { e.scrollIntoView({ block: 'nearest' }); e.click() })
  await sleep(wait)
  return el
}

/** Sets a React-controlled field through the native setter, which is what React listens to. */
async function setField(handle, value) {
  await handle.evaluate((el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

async function waitFor(page, fn, timeout = 30000, ...args) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await page.evaluate(fn, ...args)) return true
    await sleep(300)
  }
  return false
}

const mainHas = (page, re, timeout) => waitFor(page,
  (source, flags) => new RegExp(source, flags).test(document.querySelector('main')?.textContent || ''),
  timeout, re.source, re.flags)

async function sidebarBox(page) {
  return (await page.evaluateHandle(() =>
    [...document.querySelectorAll('aside input[type=text]')]
      .find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 0 && r.left < innerWidth }))).asElement()
}

/** Filters the sidebar and opens the result whose label matches — results come out flat. */
async function openFromSidebar(page, query, re) {
  await setField(await sidebarBox(page), query)
  await sleep(500)
  // An item's label is its first line; the second is what it points to (framework, algorithm).
  const handle = await page.evaluateHandle((source, flags) => {
    const rx = new RegExp(source, flags)
    return [...document.querySelectorAll('aside nav button')].find(e => {
      const r = e.getBoundingClientRect()
      return r.width > 0 && r.left < innerWidth && rx.test((e.innerText || '').split('\n')[0])
    })
  }, re.source, re.flags)
  if (!handle.asElement()) throw new Error(`the sidebar has no item ${re}`)
  await handle.asElement().click()
  await sleep(1500)
  await setField(await sidebarBox(page), '')
  await sleep(300)
}

async function home(page) {
  await (await page.$(`aside button[title="${M['sidebar.home']}"]`)).click()
  await sleep(800)
}

async function settings(page, tab) {
  await click(page, 'aside button', exact(M['sidebar.settings']), 700)
  await click(page, 'main button', exact(M[`settings.tab.${tab}`]), 1200)
}

/** Scrolls the main pane's scroller so the element matching `re` sits near its top. */
async function scrollTo(page, selector, re, offset = 16) {
  await page.evaluate((sel, source, flags, off) => {
    const rx = new RegExp(source, flags)
    const el = [...document.querySelectorAll(sel)].find(e => rx.test(e.textContent || ''))
    let pane = el?.parentElement
    while (pane && !(pane.scrollHeight > pane.clientHeight && getComputedStyle(pane).overflowY !== 'visible')) pane = pane.parentElement
    if (el && pane) pane.scrollTop += el.getBoundingClientRect().top - pane.getBoundingClientRect().top - off
  }, selector, re.source, re.flags, offset)
  await sleep(400)
}

let locale = 'en'
async function shot(page, name, clip) {
  const file = path.join(OUT, `${name}.${locale}.webp`)
  // captureBeyondViewport off: a capture that resizes the page fires scroll, which closes menus.
  await page.screenshot({ path: file, type: 'webp', quality: 90, captureBeyondViewport: false, ...(clip ? { clip } : {}) })
  console.log(`    ${path.relative(process.cwd(), file)}`)
}

// ── shots ────────────────────────────────────────────────────────────────────

const SHOTS = {
  /** The home screen: sidebar, assistant, language flags. */
  async home(page) {
    await home(page)
    await sleep(800)
    await shot(page, 'home')
  },

  /** A framework in the tester, with its example run. */
  async tester(page) {
    await openFromSidebar(page, 'Phone', exact('Phone'))
    await click(page, 'main button', new RegExp(reEsc(M['tester.example'])), 1000)
    await click(page, 'main button', exact(M['tester.mask']), 400)
    await mainHas(page, /\(\d/, 8000)
    await sleep(800)
    await shot(page, 'tester')
  },

  /** The same framework's Documentation tab. */
  async doc(page) {
    await click(page, 'main button', exact(M['tester.tabDoc']), 1200)
    await shot(page, 'doc')
    await click(page, 'main button', exact(M['tester.tabTest']), 500)
  },

  /** A saved algorithm: a Regex Decompose from the Brazil policy that keeps the CPF valid. */
  async algorithm(page) {
    await openFromSidebar(page, 'BR_CPF', exact('BR_CPF'))
    const input = await byText(page, 'main textarea, main input[type=text]', /.*/)
      .catch(() => null)
    const boxes = await page.$$('main textarea')
    const box = boxes[boxes.length - 1] || input
    if (box) await setField(box, '123.456.789-09')
    await click(page, 'main button', exact(M['tester.mask']), 400)
    await sleep(2500)
    await shot(page, 'algorithm')
  },

  /** The sidebar narrowed to one discovery policy, with a section's ⋯ menu open. */
  async sidebar(page) {
    await home(page)
    await page.select('aside select', '2')
    await sleep(800)
    // Clicked in the DOM: a scroll closes the menu, and Puppeteer's click may scroll first.
    // The Algorithms menu: its header sits high enough for the whole menu to fit on screen.
    await (await page.$(`aside button[title="${M['saved.actions']}"]`)).evaluate(e => e.click())
    await sleep(600)
    await shot(page, 'sidebar', { x: 0, y: 0, width: 620, height: VIEW.height })
    await page.keyboard.press('Escape')
    await sleep(300)
    await page.select('aside select', '')
    await sleep(500)
  },

  /** A data class from the Chile policy. */
  async domain(page) {
    await openFromSidebar(page, 'CL_L1_RUT', exact('CL_L1_RUT'))
    await shot(page, 'domain')
  },

  /** A classifier tested against a described column. */
  async classifier(page) {
    await openFromSidebar(page, 'RUT - Regex', exact('CL_L1_RUT - Regex'))
    await scrollTo(page, 'main h3', exact(M['classifier.test']))
    const card = await page.evaluateHandle((title) => {
      const h = [...document.querySelectorAll('main h3')].find(e => e.textContent.trim() === title)
      return h.parentElement.parentElement
    }, M['classifier.test'])
    const [fieldName] = await card.$$('input[type=text]')
    await setField(fieldName, 'RUT_CLIENTE')
    await setField(await card.$('textarea'), '12.345.678-5\n9.876.543-K\n15.222.333-1')
    await click(page, 'main button', exact(M['classifier.run']), 400)
    // The result's heading, not the phrase: the editor's own notes can say "This classifier" too.
    const ran = await waitFor(page, (title) =>
      [...document.querySelectorAll('main h4')].some(e => e.textContent.trim() === title), 15000, M['classifier.thisClassifier'])
    if (!ran) console.warn('    classifier: the test did not answer')
    await sleep(600)
    await page.evaluate((title) => {
      const h = [...document.querySelectorAll('main h4')].find(e => e.textContent.trim() === title)
      let pane = h.parentElement
      while (pane && !(pane.scrollHeight > pane.clientHeight && getComputedStyle(pane).overflowY === 'auto')) pane = pane.parentElement
      // The test card is sticky on a wide screen, so its result comes into view only when the
      // configuration beside it has scrolled to its end.
      pane.scrollTop = pane.scrollHeight
    }, M['classifier.thisClassifier'])
    await sleep(500)
    await shot(page, 'classifier')
  },

  /** The Chile discovery policy. */
  async policy(page) {
    await openFromSidebar(page, 'Ley 21.719', /CL - Ley 21\.719/)
    await shot(page, 'policy')
  },

  /** Settings → Discovery Policies: the ones that ship with the tool. */
  async presets(page) {
    await settings(page, 'profileSets')
    await mainHas(page, /v\d|\d{4}/, 20000)
    await sleep(1200)
    await shot(page, 'presets')
  },

  /** Loading one asks for the pack. */
  async pack(page) {
    await setField(await byText(page, 'main input[type=text], main input[type=search]', /.*/), 'Peru')
    await sleep(800)
    await click(page, 'main button', exact(M['presets.load']), 800)
    await shot(page, 'pack')
    await page.keyboard.press('Escape')
    await sleep(300)
  },

  /** Settings → AI. */
  async ai(page) {
    await settings(page, 'ai')
    await sleep(1500)
    await shot(page, 'ai')
  },

  /** Settings → Delphix, filled in for a Data Control Tower and not saved. */
  async delphix(page) {
    await settings(page, 'delphix')
    const dct = await page.$('main input[type=radio][value=dct]')
    if (dct) { await dct.click(); await sleep(500) }
    const host = await page.$('main input[type=text]')
    if (host) await setField(host, 'dct.example.com')
    await sleep(400)
    await shot(page, 'delphix')
  },

  /** Settings → General. */
  async general(page) {
    await settings(page, 'general')
    await shot(page, 'general')
  },

  /** Settings → Files. */
  async files(page) {
    await settings(page, 'files')
    await sleep(800)
    await shot(page, 'files')
  },

  /** The hook wizard's Steps page, then the hook it writes, open in Run here. */
  async hooks(page) {
    for (const h of await api('GET', '/api/hooks')) await api('DELETE', `/api/hooks/${h.id}`)
    await home(page)
    await page.reload({ waitUntil: 'networkidle2' })
    await page.addStyleTag({ content: '[data-sonner-toaster]{display:none!important}' })
    await sleep(1200)
    const menu = await page.$(`aside button[title="${M['hook.actions'] || 'Hook actions'}"]`)
      || await byText(page, 'aside button', /Hook/)
    await menu.click(); await sleep(500)
    await click(page, 'button', exact(M['hook.wizard']), 1000)
    await click(page, 'button', step(M['wizard.page.actions']), 800)
    await shot(page, 'hook-wizard')

    await click(page, 'button', step(M['wizard.page.details']), 800)
    const policy = await page.evaluateHandle((label) => {
      const l = [...document.querySelectorAll('label, div, span')]
        .find(e => e.children.length === 0 && e.textContent.trim().toLowerCase() === label.toLowerCase())
      let n = l
      while (n && !n.querySelector?.('input')) n = n.parentElement
      return n?.querySelector('input')
    }, M['wizard.policy'])
    if (policy.asElement()) await setField(policy.asElement(), 'CL - Ley 21.719 - v6')
    await click(page, 'button', step(M['wizard.page.review']), 800)
    await click(page, 'button', exact(M['wizard.create']), 2500)
    await shot(page, 'hook-editor')
  },
}

// ── run ──────────────────────────────────────────────────────────────────────

const only = process.argv.slice(2)
const names = only.length ? only : Object.keys(SHOTS)
mkdirSync(OUT, { recursive: true })

const before = await api('GET', '/api/config')
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--force-device-scale-factor=1', '--hide-scrollbars'],
})

try {
  for (locale of ['en', 'pt-BR', 'es']) {
    console.log(`  ${locale}`)
    M = CATALOG[locale]
    await api('PUT', '/api/config', { locale })
    const page = await browser.newPage()
    await page.setExtraHTTPHeaders({ 'Accept-Language': ACCEPT[locale] })
    await page.setViewport(VIEW)
    await page.evaluateOnNewDocument(() => {
      try { localStorage.removeItem('dlpx.sidebar.open'); localStorage.removeItem('dlpx.sidebar.groupBy') } catch {}
    })
    await page.goto(APP, { waitUntil: 'networkidle2' })
    // Toasts confirm what a step did; in a still picture they only cover the screen.
    await page.addStyleTag({ content: '[data-sonner-toaster]{display:none!important}' })
    await sleep(1500)
    for (const n of names) {
      try { await SHOTS[n](page) } catch (err) {
        console.error(`    ${n}: ${err.message}`)
        await page.screenshot({ path: path.join(OUT, `_stopped-${n}.${locale}.png`) }).catch(() => {})
      }
    }
    await page.close()
  }
} finally {
  await browser.close()
  await api('PUT', '/api/config', { locale: before?.locale ?? 'auto' }).catch(() => {})
}
