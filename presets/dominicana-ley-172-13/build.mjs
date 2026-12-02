#!/usr/bin/env node
/**
 * Builds the Dominican Republic pre-configured profile set: preset.json and files/.
 *
 *   node presets/dominicana-ley-172-13/build.mjs
 *
 * The set follows the Ley 172-13 sobre Protección de Datos de Carácter Personal (Gaceta Oficial
 * 10737, 15 December 2013), which rests on the habeas data of article 44 of the Constitution: it binds
 * public and private databases alike (art. 2), defines sensitive and specially protected data
 * (art. 6.8 and 6.31), excuses consent when a dissociation procedure was applied (art. 27.9) and gives
 * a whole chapter to the credit information bureaus, the SIC (arts. 29 to 36 and 47 to 69).
 *
 * source/ holds the hand-kept lists — given names, surnames, sectores — and the 158 municipios with
 * their population in the 2022 census and the location of each one. Everything in files/ and
 * preset.json is generated from them and from the definitions below — edit here, then build, then
 * run verify.mjs.
 *
 * Structure of the set
 *   L1     direct identifiers      cédula (Luhn kept valid) and RNC with a valid check digit,
 *                                  passport, foreigner documents, birth records, social security,
 *                                  driving licence, names, contact, address, accounts, cards, devices,
 *                                  plates, property, free text
 *   L2     quasi-identifiers       birth date, age, sex, municipio and its code, distrito municipal,
 *                                  rural place, sector, postal code, marital status, nationality,
 *                                  occupation, employer, education
 *   L3     sensitive data          art. 6.8 and 6.31: racial and ethnic origin, political opinions,
 *                                  party membership, religious, philosophical and moral convictions,
 *                                  trade unions, sexual life and orientation, gender identity; the
 *                                  moral and emotional traits and affective life of art. 66; physical
 *                                  traits, biometric and genetic data, migratory status, victims
 *   SALUD  health data             art. 6.10 and 78: clinical record, ARS coverage, ICD-10, procedures,
 *                                  medicines, HIV, disability, occupational, reproductive and mental
 *                                  health
 *   FIN    financial data          arts. 47 to 69: credit history, debt, balances and movements
 *                                  (art. 66), income, assets, pensions, remittances, taxes, social
 *                                  programmes, housing
 *   PENAL  criminal records        art. 77: criminal record certificates, court and prosecution files
 */
import fs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { engineTextProblems } from '../_lib/engine-text.mjs'
import { ENGINE, isEngineAlgorithm } from '../_lib/engine-algorithms.mjs'
import { cleaning, zeroPadded, keepingZeros, wordByWord, valuePatterns } from '../_lib/detect.mjs'

const HERE = nodePath.dirname(fileURLToPath(import.meta.url))
const SOURCE = nodePath.join(HERE, 'source')
const FILES = nodePath.join(HERE, 'files')

// ── Helpers ─────────────────────────────────────────────────────────────────

const readLines = (name) => fs.readFileSync(nodePath.join(SOURCE, name), 'utf8')
  .split('\n').map((s) => s.replace(/\r$/, '')).filter((s) => s.trim())
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC')
const unique = (values) => [...new Set(values)]
/** A detection list also finds values written without accents. */
const withFolded = (values) => unique(values.flatMap((v) => [v, fold(v)]))

const files = new Map()
function file(name, values) {
  const lines = unique(values)
  if (files.has(name) && files.get(name).join('\n') !== lines.join('\n')) throw new Error(`${name} defined twice`)
  files.set(name, lines)
  return `preset-file://${name}`
}

const algorithms = []
function algorithm(name, framework, config, input) {
  if (algorithms.some((a) => a.name === name)) throw new Error(`algorithm ${name} defined twice`)
  algorithms.push({ name, framework: `algorithm.plugin.${framework}`, config, ...(input === undefined ? {} : { input }) })
  return name
}
const inputOf = (name) => algorithms.find((a) => a.name === name)?.input

/**
 * The same Character Mapping without preserveLeadingZeros. Inside a check-digit computation the
 * number has a fixed width, and a zero on the left is a digit to mask, not padding.
 */
function fixedWidth(name) {
  const source = algorithms.find((a) => a.name === name)
  if (!source) throw new Error(`fixedWidth: ${name} must be defined first`)
  if (!source.config.preserveLeadingZeros) return name
  const twin = `${name}_ANCHO_FIJO`
  if (!algorithms.some((a) => a.name === twin)) {
    const { preserveLeadingZeros, ...config } = source.config
    algorithm(twin, source.framework.replace(/^algorithm\.plugin\./, ''), config, source.input)
  }
  return twin
}
const use = (name) => ({ name })
const keep = { type: 'PRESERVE' }
const apply = (name) => ({ type: 'APPLY_ALGORITHM', algorithm: use(name) })
const redactAs = (text) => ({ type: 'REDACT', redactString: text })

/** Regex Decompose: each pattern is [regex, ...one action per capture group]. */
function decompose(name, patterns, fallback, input) {
  for (const [regex, ...actions] of patterns) {
    const groups = new RegExp(`${regex.replace(/^\(\?i\)/, '')}|`).exec('').length - 1
    if (groups !== actions.length) throw new Error(`${name}: ${regex} has ${groups} groups and ${actions.length} actions`)
  }
  return algorithm(name, 'decompose.RegexDecompose', {
    maskPatterns: patterns.map(([regex, ...actions]) => ({ regex, actions })),
    fallbackAction: fallback,
    trimInput: true,
    requireMask: false,
  }, input)
}

// Every algorithm carries a sample input: the tester opens it with that value. A lookup nested in
// another algorithm defaults to the first value of its own list.
function lookup(name, fileName, values, input = values[0], caseMode = 'PRESERVE_INPUT') {
  return algorithm(name, 'secureLookup.SecureLookup', {
    lookupFile: { uri: file(fileName, values) },
    hashMethod: 'SHA256',
    maskedValueCase: caseMode,
    inputCaseSensitive: false,
    trimWhitespaceFromInput: true,
    trimWhitespaceInLookupFile: true,
  }, input)
}

/** Data Cleansing: exact replacement of whole values, from [from, to] pairs. */
function cleansing(name, fileName, pairs, input, delimiter = ',') {
  for (const [from, to] of pairs) if (from.includes(delimiter) || to.includes(delimiter)) throw new Error(`${fileName}: "${from}" holds the delimiter`)
  return algorithm(name, 'dataCleansing.DataCleansing', {
    lookupFile: { uri: file(fileName, pairs.map(([from, to]) => `${from}${delimiter}${to}`)) },
    delimiter, caseSensitive: true, trimWhitespace: true,
  }, input)
}

/**
 * A Data Cleansing of place codes, looked up without the zeros on the left, which stay where they are:
 * 0104, 104 and 000104 all become the same place. Only for codes — check-digit tables keep their
 * zeros, which count there.
 */
function codeCleansing(name, fileName, pairs, input, delimiter = ',') {
  for (const [from, to] of pairs) if (from.includes(delimiter) || to.includes(delimiter)) throw new Error(`${fileName}: "${from}" holds the delimiter`)
  if (!pairs.every(([from, to]) => /^\d+$/.test(from) && /^\d+$/.test(to))) throw new Error(`${fileName}: not a table of codes`)
  // The zero-free forms join the table.
  const strip = (code) => code.replace(/^0+(?=\d)/, '')
  const rows = new Map(pairs)
  const stripped = new Map()
  for (const [from, to] of pairs) {
    const [key, value] = [strip(from), strip(to)]
    if (stripped.has(key) && stripped.get(key) !== value) throw new Error(`${fileName}: ${key} becomes ${stripped.get(key)} and ${value}`)
    stripped.set(key, value)
    if (rows.has(key) && rows.get(key) !== value) throw new Error(`${fileName}: ${key} becomes ${rows.get(key)} and, without zeros, ${value}`)
    rows.set(key, value)
  }
  cleansing(`${name}_TABLA`, fileName, [...rows], input, delimiter)
  return decompose(name, [[String.raw`(0*)([1-9]\d*)`, keep, apply(`${name}_TABLA`)]], keep, input)
}

/**
 * String Algorithm Chain. Delphix allows eight algorithms per chain: a longer one is cut into chains
 * of eight, chained in turn.
 */
function chain(name, steps, input) {
  if (steps.length <= 8) return algorithm(name, 'stringAlgorithmChain.StringAlgorithmChain', { algorithmReferences: steps.map(use) }, input)
  const parts = []
  for (let i = 0; i < steps.length; i += 8) {
    const part = steps.slice(i, i + 8)
    // Delphix refuses a chain of one algorithm, so a part of one step goes in as the step itself.
    parts.push(part.length === 1 ? part[0] : chain(`${name}_${parts.length + 1}`, part, inputOf(part[0])))
  }
  return chain(name, parts, input)
}

const domains = []
const classifiers = []
function domain(name, algorithmName, ...detect) {
  if (!isEngineAlgorithm(algorithmName) && !algorithms.some((a) => a.name === algorithmName)) throw new Error(`${name}: no algorithm ${algorithmName}`)
  domains.push({ name, algorithm: algorithmName })
  for (const make of detect) classifiers.push(make(name))
}

/** Column names: alternatives that must not be glued to other letters (digits and _ are fine). */
const words = (alternatives) => String.raw`(?i)(?<![a-z])(?:${alternatives})(?![a-z])`

const byName = (...rules) => (d) => ({
  name: `${d} - Path`, framework: 'PATH', domain: d,
  description: 'Nombre de la columna y variantes usadas en sistemas dominicanos.',
  config: {
    paths: rules.map(([alternatives, strength]) => ({
      matchType: 'REGEX', fieldValue: words(alternatives), parentValue: '',
      matchStrength: strength, caseSensitive: false, allowPartialMatch: true,
    })),
    rejectStrength: 0,
  },
})

const byType = (...allowed) => (d) => ({
  name: `${d} - Type`, framework: 'TYPE', domain: d,
  description: 'Descarta columnas cuyo tipo no puede contener este dato.',
  config: { allowedTypes: allowed, matchAutoIncrementingColumn: false, matchStrength: 0, rejectStrength: 1 },
})

/**
 * Values: [regex, strength, { checksum, clean, note }]. Whole value unless `partial`. The spaces a
 * CHAR column pads with are cleaned away, and a pattern that starts with a digit also takes zeros
 * on the left (see presets/_lib/detect.mjs).
 */
const byPattern = (rules, { reject = 0.3, partial = false } = {}) => (d) => ({
  name: `${d} - Regex`, framework: 'REGEX', domain: d,
  description: 'Formato de los valores.',
  config: {
    dataPatterns: rules.map(([regex, strength, extra = {}]) => ({
      ...(extra.note ? { note: extra.note } : {}),
      regex: zeroPadded(regex), matchStrength: strength,
      checksumType: extra.checksum ?? 'NONE',
      caseSensitive: false, allowPartialMatch: partial,
      dataCleanRegex: cleaning(extra.clean),
    })),
    rejectStrength: reject,
  },
})

/**
 * Values found in lists: [fileName, values, strength]. A List classifier compares the whole value,
 * padding included, unless it splits it into words: lists of single words are looked up word by
 * word, and lists with multi-word values become Regex patterns (presets/_lib/detect.mjs).
 */
const byList = (lists, { reject = 0.3, tokenize = false } = {}) => (d) => {
  const known = lists.map(([fileName, values, strength]) => ({ fileName, values: withFolded(values), shown: unique(values), strength }))
  if (tokenize || known.every((l) => wordByWord(l.values))) {
    return {
      name: `${d} - List`, framework: 'LIST', domain: d,
      description: 'Valores conocidos.',
      config: {
        valueLists: known.map((l) => ({ file: file(l.fileName, l.values), matchStrength: l.strength })),
        tokenizeInput: true,
        rejectStrength: reject,
        tokenizationDelimiter: ' ',
      },
    }
  }
  return {
    name: `${d} - Values`, framework: 'REGEX', domain: d,
    description: 'Valores conocidos.',
    config: {
      dataPatterns: known.flatMap((l) => valuePatterns(l.values, l.shown).map(({ note, regex, dataCleanRegex }) => ({
        note, regex, matchStrength: l.strength, checksumType: 'NONE', caseSensitive: false, allowPartialMatch: false, dataCleanRegex,
      }))),
      rejectStrength: reject,
    },
  }
}

const STRING = (min = 0, max = 0) => ({ typeName: 'String', ...(min ? { minimumLength: min } : {}), ...(max ? { maximumLength: max } : {}) })
const NUMBER = (min = 0, max = 0) => ({ typeName: 'Number', ...(min ? { minimumLength: min } : {}), ...(max ? { maximumLength: max } : {}) })
// A TIMESTAMP is not a Date to the profiler: only its SQL code lets a TYPE classifier accept it.
const DATES = [{ typeName: 'Date' }, { typeName: 'JavaSqlType', sqlType: 93 }]

// Deterministic pseudo-random numbers, so a rebuild writes the same files.
function seeded(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── Source lists ────────────────────────────────────────────────────────────

const GIVEN_NAMES = unique(readLines('nombres.txt'))
const SURNAMES = unique(readLines('apellidos.txt'))
const SECTORES = unique(readLines('sectores.txt'))
// Short words that are also common Spanish or English words are masked like any name, but a column
// of them is not evidence of names.
const DETECTABLE = (list) => list.filter((w) => fold(w).length > 3 && !['Luna', 'Rosa', 'Mora', 'Read', 'Then', 'Martes', 'Fortuna', 'Familia', 'Bueno', 'Blanco', 'Antigua', 'Simón'].includes(w))

const MUNICIPIOS = readLines('municipios.tsv').map((line) => {
  const [code, name, provinceCode, province, lat, lon, population, aliases = ''] = line.split('\t')
  return { code, name, departmentCode: provinceCode, department: province, lat: Number(lat), lon: Number(lon), population: Number(population), aliases: aliases ? aliases.split(',') : [] }
})
if (MUNICIPIOS.length !== 158) throw new Error(`expected the 158 municipios, found ${MUNICIPIOS.length}`)
for (const m of MUNICIPIOS) if (!/^\d{4}$/.test(m.code) || m.code.slice(0, 2) !== m.departmentCode || Number.isNaN(m.lat) || !(m.population > 0)) throw new Error(`${m.name}: bad code, location or population`)
const PROVINCES = unique(MUNICIPIOS.map((m) => m.department))
if (PROVINCES.length !== 32) throw new Error(`expected 31 provincias and the Distrito Nacional, found ${PROVINCES.length}`)

// ── Shared algorithms ───────────────────────────────────────────────────────

// Vowels map to vowels and consonants to consonants, so a masked document number keeps its
// structure; digits map to digits. Separators are in no group and stay. minMaskedPositions 0 lets
// a placeholder such as "N/A" through instead of failing the row.
algorithm('DO_CM_ALFANUM', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789', 'AEIOU', 'BCDFGHJKLMNPQRSTVWXYZ', 'aeiou', 'bcdfghjklmnpqrstvwxyz', 'ÁÉÍÓÚÜ', 'áéíóúü'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, 'SC1234567')
// Digits only: the hyphens of a cédula or a phone stay.
algorithm('DO_CM_DIGITOS', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, '1234567')
// Hex letters form their own group, so a MAC, UUID or IPv6 stays valid hex.
algorithm('DO_CM_HEX', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789', 'abcdef', 'ABCDEF', 'ghijklmnopqrstuvwxyz', 'GHIJKLMNOPQRSTUVWXYZ'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, '3c:22:fb:9a:10:e4')
decompose('DO_IDENTIDAD', [['(.*)', keep]], keep, '123456789')
decompose('DO_REDACTAR', [['(.+)', { type: 'REDACT', redactCharacter: 'X' }]], keep, 'clave123')
lookup('DO_SUPRIMIR', 'do-sin-informacion.txt', ['Sin información'], 'Trastorno depresivo recurrente', 'PRESERVE_LOOKUP_FILE')

// Yes/no columns keep their vocabulary: a CHAR(1) S/N stays S/N.
decompose('DO_BANDERA', [
  [String.raw`(?i)(s[ií]|no)`, apply(lookup('DO_BANDERA_SI_NO', 'do-bandera-si-no.txt', ['Sí', 'No']))],
  ['(?i)(true|false)', apply(lookup('DO_BANDERA_TRUE_FALSE', 'do-bandera-true-false.txt', ['true', 'false']))],
  ['(?i)(yes)', apply(lookup('DO_BANDERA_YES_NO', 'do-bandera-yes-no.txt', ['Yes', 'No']))],
  ['(?i)([sn])', apply(lookup('DO_BANDERA_S_N', 'do-bandera-s-n.txt', ['S', 'N']))],
  ['(?i)([yx])', apply(lookup('DO_BANDERA_Y_N', 'do-bandera-y-n.txt', ['Y', 'N']))],
  ['([01])', apply(lookup('DO_BANDERA_0_1', 'do-bandera-0-1.txt', ['0', '1']))],
], keep, 'S')

const FLAG = String.raw`(?i)(s[ií]|no|true|false|yes|[snyx01])`
/**
 * A categorical attribute: flags stay flags, numeric codes are replaced by another code of `codes`
 * (or get other digits), and any other value is replaced by one from `values` — or suppressed, when
 * no list is given.
 */
function categorical(name, fileName, values, input, codes) {
  const replacement = values ? lookup(`${name}_LISTA`, fileName, values) : 'DO_SUPRIMIR'
  const code = codes ? apply(lookup(`${name}_CODIGO`, fileName.replace(/\.txt$/, '-codigos.txt'), codes)) : apply('DO_CM_ALFANUM')
  // A code that goes through a lookup is looked up without the zeros on the left, which stay.
  const pattern = codes ? [String.raw`(0*)([1-9]\d{0,5}|0)`, keep, code] : [String.raw`(\d{1,6})`, code]
  return decompose(name, [[FLAG, apply('DO_BANDERA')], pattern], apply(replacement), input)
}
categorical('DO_CATEGORIA_SUPRIMIDA', null, null, 'Trastorno depresivo recurrente')
const CM = apply('DO_CM_ALFANUM')
const DIGITS = apply('DO_CM_DIGITOS')

// ── L2 · Where people live ──────────────────────────────────────────────────
//
// The 31 provincias and the Distrito Nacional hold 158 municipios. By the 2022 census, 71 of them have
// fewer than 20,000 inhabitants and the smallest about 3,500. A birth date, a sex and one of those
// municipios point at a handful of people. A small municipio becomes the nearest one of at least
// 20,000 in the same provincia; every provincia is far above the threshold and stays.

const distance = (a, b) => {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}
const SMALL_PLACE = 20000
const nearest = (place, candidates) => candidates.reduce((best, x) => (distance(place, x) < distance(place, best) ? x : best))
// Independencia has no municipio of 20,000: its largest, Jimaní (19,153), stands for the provincia.
const largeMunicipios = MUNICIPIOS.filter((m) => m.population >= SMALL_PLACE || (
  !MUNICIPIOS.some((x) => x.departmentCode === m.departmentCode && x.population >= SMALL_PLACE)
  && m === MUNICIPIOS.filter((x) => x.departmentCode === m.departmentCode).reduce((a, b) => (b.population > a.population ? b : a))))
const isLarge = new Set(largeMunicipios)
const municipioTo = (m) => nearest(m, largeMunicipios.filter((x) => x.departmentCode === m.departmentCode))
const spellingsOf = (p) => unique([p.name, ...(p.aliases ?? [])])
// Names that differ only in accents are the same name.
const nameKey = (name) => fold(name).toLowerCase()
// How systems write a name: as it is, in capitals, and without accents. A name that has no accents
// maps to the accented one; only a name whose accents were dropped maps to a name without them.
const spellings = (from, to) => {
  const out = new Map([[from, to], [from.toUpperCase(), to.toUpperCase()]])
  if (!out.has(fold(from))) out.set(fold(from), fold(to))
  if (!out.has(fold(from).toUpperCase())) out.set(fold(from).toUpperCase(), fold(to).toUpperCase())
  return [...out]
}
// Each name as written comes before the capitals and the spellings without accents of the others.
const variants = (pairs) => {
  const all = pairs.map(([from, to]) => spellings(from, to))
  return [...all.map((v) => v[0]), ...all.flatMap((v) => v.slice(1))]
}
// With the provincia, as systems write it to tell homonyms apart: "Mella - Independencia".
const SEPARATORS = [[' - ', ''], [', ', ''], [' (', ')'], ['/', ''], ['-', '']]

/**
 * The generalization table. `places` carry name, provincia, `small` and `to` — the place they
 * become. A name shared by several places is generalized only when all of them are small, to the
 * fate of the most populous; written with the provincia, the same rule applies inside it.
 */
function generalization(places) {
  const byName = new Map()
  const byNameProvince = new Map()
  const add = (map, key, name, p) => {
    const entry = map.get(key) ?? { spellings: new Set(), all: new Set() }
    entry.spellings.add(name)
    entry.all.add(p)
    map.set(key, entry)
  }
  for (const p of places) {
    for (const name of spellingsOf(p)) {
      add(byName, nameKey(name), name, p)
      add(byNameProvince, `${nameKey(name)}|${p.departmentCode}`, name, p)
    }
  }
  const mostPopulous = (all) => [...all].reduce((a, b) => (b.population > a.population ? b : a))
  const pairs = []
  let names = 0
  for (const { spellings: written, all } of byName.values()) {
    if ([...all].some((p) => !p.small)) continue
    const to = mostPopulous(all).to.name
    for (const name of written) pairs.push([name, to])
    names++
  }
  for (const { spellings: written, all } of byNameProvince.values()) {
    if ([...all].some((p) => !p.small)) continue
    const from = mostPopulous(all)
    for (const name of written) for (const [a, b] of SEPARATORS) pairs.push([`${name}${a}${from.department}${b}`, `${from.to.name}${a}${from.to.department}${b}`])
  }
  const withProvince = (p) => spellingsOf(p).flatMap((name) => SEPARATORS.map(([a, b]) => `${name}${a}${p.department}${b}`))
  const kept = new Set(variants(places.filter((p) => !p.small).flatMap((p) => [...withProvince(p), ...spellingsOf(p)].map((n) => [n, n]))).map(([from]) => from))
  const generalized = new Map()
  const ambiguous = new Set()
  for (const [from, to] of variants(pairs)) {
    if (kept.has(from) || ambiguous.has(from)) continue
    // The same place reached through an alias differs only in accents: first wins.
    if (generalized.has(from) && fold(generalized.get(from)).toUpperCase() === fold(to).toUpperCase()) continue
    if (generalized.has(from) && generalized.get(from) !== to) { generalized.delete(from); ambiguous.add(from); continue }
    generalized.set(from, to)
  }
  return { table: [...generalized], names }
}

const municipioPlaces = MUNICIPIOS.map((m) => ({ ...m, small: !isLarge.has(m), to: isLarge.has(m) ? m : municipioTo(m) }))
const places = generalization(municipioPlaces)
cleansing('DO_MUNICIPIO', 'do-municipios-generalizados.txt', places.table, 'Juan Santiago', '|')

// Codes of the Oficina Nacional de Estadística: two digits for the provincia and two for the
// municipio, 0101 to 3207.
const codePairs = municipioPlaces.filter((m) => m.small).map((m) => [m.code, m.to.code])
codeCleansing('DO_CODIGO_MUNICIPIO', 'do-codigos-municipio-generalizados.txt', codePairs, '0706', '|')

// ── L1 · Cédula and RNC ─────────────────────────────────────────────────────
//
// The cédula de identidad y electoral of the Junta Central Electoral has eleven digits, written
// `001-1391820-5`: three for the oficialía that issued it, seven of sequence and a check digit — the
// **Luhn algorithm** over the eleven. It is also the RNC of a Dominican natural person, the number of
// the driving licence, the NSS of the social security and the key of most records.
//
// The Masking Engine's Payment Card framework keeps the Luhn residue of its input, so a valid cédula
// masks to another valid cédula in one step, with or without the hyphens. `preserve: 0` masks the
// oficialía as well: three digits that point at the municipio where the holder registered. The few
// hundred cédulas the JCE issued with a wrong check digit keep their wrong residue, and stay
// consistent.
algorithm('DO_CEDULA_LUHN', 'characterMapping.PaymentCard', { minMaskedPositions: 1, preserve: 0 }, '001-1391820-5')
const CEDULA_SHAPE = String.raw`\d{3}[\s\-]?\d{7}[\s\-]?\d`
decompose('DO_CEDULA', [[`(${CEDULA_SHAPE})`, apply('DO_CEDULA_LUHN')]], DIGITS, '001-1391820-5')

// The RNC of the Dirección General de Impuestos Internos has nine digits, written `1-01-85004-3`: the
// first says who holds it — 1 a company, 4 a non-profit or public body, 5 a foreigner without a cédula
// — and the last is a check digit: weights 7 9 8 6 5 4 3 2 from the left, modulus 11, eleven minus the
// remainder, except that a remainder of 0 gives **2** and one of 1 gives **1**. Check Digit writes
// both as 0. An **auxiliary Check Digit with doubled weights** tells them apart (doubling maps the
// remainder 0 to 0 and 1 to 2, so the auxiliary writes zero for the first and nine for the second),
// and a Regex Decompose writes 2 or 1 and drops the auxiliary.
//
// Article 4.4 leaves legal persons out of the law: an RNC that starts with 1 or 4 stays as it is.
// Only the 5 series — natural persons — is masked, its first digit kept.
const RNC_WEIGHTS = [7, 9, 8, 6, 5, 4, 3, 2]
const doubled = (weights) => weights.map((w) => (2 * w) % 11)

function checkDigit(name, weights, modulus, body, input) {
  return algorithm(name, 'checkdigit.Checkdigit', {
    // Check Digit applies the weights from the right.
    weightList: [...weights].reverse(), modulusNumber: modulus,
    checkDigitIndex: weights.length, numDigitsForCheckdigitCalculation: weights.length,
    calculateChecksumRightToLeft: true,
    numericAlgorithm: use(fixedWidth(body)), alphaNumericAlgorithm: use(fixedWidth(body)),
    preserveRegex: String.raw`[.\-\s]`,
    inputHandlingConfig: { characterHandling: 'STANDARD', invalidInputHandling: 'ERROR', shortInputHandling: 'FALLBACK', padCharacter: '0', trimWhitespace: true },
  }, input)
}
/**
 * Makes room for the auxiliary digit: the digit Check Digit has just written gains a `0` beside it,
 * which the auxiliary then overwrites. One pattern per digit, because Redaction writes a fixed
 * string and the digit has to survive.
 */
function widen(name, head, input) {
  return decompose(name, Array.from({ length: 10 }, (_, d) => [`(${head})(${d})`, keep, redactAs(`${d}0`)]), keep, input)
}
/**
 * Writes the true check digit from the pair (what Check Digit wrote, what the auxiliary wrote) and
 * drops the auxiliary. `table[0]` is the value for a written zero the auxiliary confirms, `table[10]`
 * the one for the ten Check Digit also writes as zero, and `table[1..9]` the rest.
 */
function resolve(name, head, table, input) {
  const patterns = [[`(${head})(00)`, keep, redactAs(String(table[0]))], [`(${head})(0\\d)`, keep, redactAs(String(table[10]))]]
  for (let d = 1; d <= 9; d++) patterns.push([`(${head})(${d}\\d)`, keep, redactAs(String(table[d]))])
  return decompose(name, patterns, keep, input)
}
const rncDigit = (body) => {
  const r = [...body].reduce((a, c, i) => a + Number(c) * RNC_WEIGHTS[i], 0) % 11
  return String((10 - r) % 9 + 1)
}
const rncExample = (body = '50185004') => `${body[0]}-${body.slice(1, 3)}-${body.slice(3)}-${rncDigit(body)}`

// The first digit stays, the other seven are mapped.
decompose('DO_RNC_NUMERO', [[String.raw`(5)(.*)`, keep, apply(fixedWidth('DO_CM_DIGITOS'))]], apply(fixedWidth('DO_CM_DIGITOS')), '5-01-85004')
const RNC_HEAD = String.raw`5[\s\-]?\d{2}[\s\-]?\d{5}[\s\-]?`
checkDigit('DO_RNC_MASCARA', RNC_WEIGHTS, 11, 'DO_RNC_NUMERO', rncExample())
widen('DO_RNC_ESPACIO', RNC_HEAD, '5-01-85004-4')
checkDigit('DO_RNC_AUXILIAR', [...doubled(RNC_WEIGHTS), 0], 11, 'DO_IDENTIDAD', '5-01-85004-40')
resolve('DO_RNC_VERIFICADOR', RNC_HEAD, [2, 1, 2, 3, 4, 5, 6, 7, 8, 9, 1], '5-01-85004-49')
chain('DO_RNC_PERSONA', ['DO_RNC_MASCARA', 'DO_RNC_ESPACIO', 'DO_RNC_AUXILIAR', 'DO_RNC_VERIFICADOR'], rncExample())
const RNC_SHAPE = String.raw`\d[\s\-]?\d{2}[\s\-]?\d{5}[\s\-]?\d`
decompose('DO_RNC', [
  // A cédula is the RNC of a Dominican natural person.
  [`(${CEDULA_SHAPE})`, apply('DO_CEDULA')],
  [String.raw`(5[\s\-]?\d{2}[\s\-]?\d{5}[\s\-]?\d)`, apply('DO_RNC_PERSONA')],
  // A company (1) or a non-profit or public body (4): article 4.4 leaves legal persons out.
  [String.raw`([1-4][\s\-]?\d{2}[\s\-]?\d{5}[\s\-]?\d)`, keep],
], DIGITS, '1-01-85004-3')

// A document column holds cédulas, RNCs and passports: each value goes by its shape.
decompose('DO_DOCUMENTO', [
  [`(${CEDULA_SHAPE})`, apply('DO_CEDULA')],
  [`(${RNC_SHAPE})`, apply('DO_RNC')],
], CM, '001-1391820-5')

const DOC_OWNER = 'cliente|cli|paciente|pac|usuario|afiliado|asegurado|beneficiario|benef|titular|empleado|emp|trabajador|colaborador|alumno|estudiante|deudor|codeudor|fiador|garante|solicitante|propietario|arrendatario|inquilino|conductor|responsable|representante|apoderado|persona|ciudadano|elector|votante|contribuyente|proveedor|socio|conyuge|padre|madre|hijo|familiar|jubilado|pensionado|cotizante'
domain('DO_L1_CEDULA', 'DO_DOCUMENTO',
  byName(
    [`c[eé]dula(_?(de_?)?(identidad(_?y_?electoral)?|electoral))?|ced|cie|n(o|ro|um|umero)_?(c[eé]dula|ced|documento|doc|identificaci[oó]n|id(ent)?)|doc_?identidad|numdoc|nrodoc|(${DOC_OWNER})_?(cedula|ced|doc|documento)|(cedula|ced)_?(${DOC_OWNER})`, 0.9],
    ['documento|doc|identificaci[oó]n', 0.6],
  ),
  byType(STRING(11), NUMBER(11)),
  // The cédula check digit is Luhn's: with it, a code of digits that only looks like a cédula is
  // not taken for one.
  byPattern([
    [String.raw`\d{3}-\d{7}-\d`, 0.9],
    [String.raw`\d{11}`, 0.8, { checksum: 'LUHN' }],
  ], { reject: 0.3 }))

domain('DO_L1_RNC', 'DO_RNC',
  byName([`rnc[a-z0-9_]*|n(o|ro|um|umero)_?rnc|registro_?nacional_?(de_?)?contribuyentes?|(${DOC_OWNER})_?rnc|rnc_?(${DOC_OWNER})|id_?tributario|tax_?id|nif`, 0.9]),
  byPattern([
    [String.raw`[145]-\d{2}-\d{5}-\d`, 0.7],
    [String.raw`[145]\d{8}`, 0.4],
  ], { reject: 0.3 }))

// ── L1 · Other identity documents ───────────────────────────────────────────

// Dominican passports carry two letters and seven digits (`SC1234567`).
domain('DO_L1_PASAPORTE', 'DO_DOCUMENTO',
  byName(['pasaporte[a-z0-9_]*|n(o|ro|um|umero)_?pasaporte|passport[a-z0-9_]*', 0.9]),
  byPattern([[String.raw`[A-Z]{2}\d{7}`, 0.5]], { reject: 0.3 }))

// Foreign residents hold a carné de residencia of the Dirección General de Migración; the Plan
// Nacional de Regularización de Extranjeros (Decreto 327-13) and the Ley 169-14 gave papers of their
// own to hundreds of thousands of people, most of Haitian origin.
domain('DO_L1_DOCUMENTO_EXTRANJERO', 'DO_DOCUMENTO',
  byName(['carn[eé]t?_?(de_?)?(residen(te|cia)|extranjer[oa]|migratorio|pnre)|documento_?(de_?)?extranjer[oa]|doc_?extranjero|residencia_?(n(o|ro|um|umero)|permanente|temporal)|n(o|ro|um|umero)_?(residencia|carnet_?migratorio|pnre|expediente_?migratorio)|pnre|permiso_?(de_?)?(residencia|trabajo|permanencia)|visa(_?(n(o|ro|um|umero)))?|ley_?169_?14_?n(o|ro|um|umero)', 0.85]))

// The Oficialías del Estado Civil register births, marriages and deaths by libro, folio and acta.
domain('DO_L1_ACTA', 'DO_CM_ALFANUM',
  byName(['acta_?(de_?)?(nacimiento|matrimonio|defunci[oó]n|divorcio)(_?(n(o|ro|um|umero)|folio|libro|a[nñ]o))?|n(o|ro|um|umero)_?acta|folio_?(acta|libro)|libro_?(acta|registro)|oficial[ií]a_?(del_?)?estado_?civil|partida_?(de_?)?nacimiento|inscripci[oó]n_?(de_?)?(nacimiento|matrimonio|defunci[oó]n)|extracto_?(de_?)?acta', 0.85]))

// The Número de Seguridad Social of a Dominican is the cédula; children and foreigners get one of
// their own from the Tesorería de la Seguridad Social.
decompose('DO_NSS', [[`(${CEDULA_SHAPE})`, apply('DO_CEDULA')]], DIGITS, '001-1391820-5')
domain('DO_L1_SEGURIDAD_SOCIAL', 'DO_NSS',
  byName(['nss|n(o|ro|um|umero)_?(de_?)?seguridad_?social|seguridad_?social_?n(o|ro|um|umero)|n(o|ro|um|umero)_?(afiliado|afiliaci[oó]n|contrato_?ars|poliza_?ars|carnet_?ars)|afiliaci[oó]n_?(ars|afp|tss|sfs)|n(o|ro|um|umero)_?(tss|ars|afp)|carnet_?ars', 0.95]))

// The licence of the INTRANT carries the cédula as its number.
domain('DO_L1_LICENCIA', 'DO_DOCUMENTO',
  byName(['licencia(_?(de_?)?conduc(ir|cion))?(_?(n(o|ro|um|umero)|tipo|categor[ií]a))?|n(o|ro|um|umero)_?licencia|driver_?licen[cs]e|driving_?licen[cs]e', 0.95]))

// Doctors practise by exequátur, granted by decree; other professions register with their colegio.
domain('DO_L1_EXEQUATUR', 'DO_CM_ALFANUM',
  byName(['exequ[aá]tur(_?(n(o|ro|um|umero)))?|colegiado(_?(n(o|ro|um|umero)))?|n(o|ro|um|umero)_?(de_?)?(colegiado|colegiatura|exequatur)|colegiatura|registro_?(m[eé]dico|profesional)|matr[ií]cula_?profesional|cmd_?n(o|ro|um|umero)', 0.85]))

// The Ministerio de Educación gives each student an ID in the SIGERD; universities a matrícula.
domain('DO_L1_CODIGO_ESTUDIANTE', 'DO_CM_ALFANUM',
  byName(['c[oó]digo_?(sigerd|minerd|de_?estudiante|de_?alumno)|id_?sigerd|matr[ií]cula(_?(universitaria|estudiante|alumno|escolar))?|n(o|ro|um|umero)_?(de_?)?matr[ií]cula|registro_?acad[eé]mico|carnet_?(estudiantil|universitario)', 0.8]))

// ── L1 · Names ──────────────────────────────────────────────────────────────

const NOT_A_PERSON = 'producto|prod|item|articulo|empresa|emp|razon|social|comercial|archivo|calle|avenida|sector|barrio|ensanche|paraje|seccion|distrito|municipio|provincia|prov|pais|banco|sucursal|agencia|plan|campana|proyecto|servicio|tabla|columna|campo|usuario|host|servidor|dominio|marca|modelo|categoria|tipo|centro|escuela|colegio|liceo|institucion|universidad|curso|materia|documento|doc|unidad|clinica|hospital|ars|afp|seguro|area|dependencia|cargo|sistema|app|aplicacion|grupo|lista|reporte|informe|proceso|evento|tarea|perfil|rol|clase|objeto|cuenta|medicamento|diagnostico|estudio|programa|beneficio|partido|sindicato|religion|etnia|idioma|lugar|sede|local|tienda|colmado|almacen|proveedor|convenio|contrato|poliza|aseguradora|entidad|organismo|organizacion|parametro|variable|metodo|funcion|indice|job|script|cola|recurso|red|dispositivo|plantilla|imagen|foto|pagina|sitio|modulo|menu|opcion|accion|permiso|concepto|impuesto|moneda|emisor|factura|comprobante|ncf|pago|forma|ruta|linea|actividad|rubro|file|table|column|field|user|server|product|company|category|type|school|document|department|system|group|report|role|account|place|store|supplier|contract|device|image|page|module|action|key|label|code|project|city|country|street|bank'
const PERSON_ROLE = 'cliente|cli|paciente|pac|usuario|afiliado|asegurado|beneficiario|benef|titular|empleado|trabajador|colaborador|alumno|estudiante|deudor|codeudor|fiador|garante|solicitante|propietario|arrendatario|inquilino|conductor|responsable|representante|apoderado|persona|ciudadano|contribuyente|madre|padre|conyuge|concubino|contacto|referencia|victima|querellante|imputado|procesado|testigo|medico|docente|socio|heredero|donante|tutor|jubilado|pensionado|cotizante|customer|patient|employee|member|holder|mother|father|spouse|contact|person|student|driver|owner'
const PARTICLES = String.raw`(?i)(de|del|la|las|los|y|e|san|santa|van|von|di|da)`

algorithm('DO_NOMBRE', 'name.Name', {
  lookupFile: { uri: file('do-nombres.txt', GIVEN_NAMES) },
  maskedValueCase: 'PRESERVE_INPUT', filterAccent: true, inputCaseSensitive: false,
}, 'Altagracia')
algorithm('DO_APELLIDO', 'name.Name', {
  lookupFile: { uri: file('do-apellidos.txt', SURNAMES) },
  maskedValueCase: 'PRESERVE_INPUT', filterAccent: true, inputCaseSensitive: false,
}, 'Almonte')
// A word of a name. "de", "del", "la" stay where they are: "María de los Ángeles", "De la Cruz".
decompose('DO_PALABRA_NOMBRE', [[PARTICLES, keep]], apply('DO_NOMBRE'), 'Yokasta')
decompose('DO_PALABRA_APELLIDO', [[PARTICLES, keep]], apply('DO_APELLIDO'), 'Tavárez')
const N = apply('DO_PALABRA_NOMBRE')
const S = apply('DO_PALABRA_APELLIDO')

decompose('DO_NOMBRES', [
  [String.raw`(\S+)`, N],
  [String.raw`(\S+)\s+(\S+)`, N, N],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, N, N, N],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, N, N],
], CM, 'Juan Carlos')
decompose('DO_APELLIDOS', [
  [String.raw`(\S+)`, S],
  [String.raw`(\S+)\s+(\S+)`, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, S, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, S, S, S, S],
], CM, 'De la Cruz Almonte')
// Dominican order: one or two given names, the father's surname, the mother's surname. Two words are
// a given name and a surname; three, a given name and two surnames; four, two and two. APELLIDOS,
// NOMBRES with a comma.
decompose('DO_NOMBRE_COMPLETO', [
  [String.raw`([^,]+),\s*(.+)`, apply('DO_APELLIDOS'), apply('DO_NOMBRES')],
  [String.raw`(\S+)`, N],
  [String.raw`(\S+)\s+(\S+)`, N, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, N, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, S, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, N, S, S, S],
], CM, 'Juan Carlos Tavárez Almonte')
const NAME_WORDS = ['de', 'del', 'la', 'las', 'los', 'y']

domain('DO_L1_NOMBRE', 'DO_NOMBRES',
  byName(
    ['primer_?nombre|segundo_?nombre|tercer_?nombre|nombres?_?(de_?)?pila|pri(mer)?_?nom|seg(undo)?_?nom|nombre_?1|nombre_?2|first_?names?|given_?names?|fname|middle_?names?|nombres(?!_?(completos?|y_?apellidos?|apellidos?))', 0.85],
    [`nombre(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|completo|apellidos?|usuario|corto|largo))|nom(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}))|name(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|full|complete|last|first))`, 0.5],
  ),
  byList([['do-detectar-nombres.txt', [...DETECTABLE(GIVEN_NAMES), ...NAME_WORDS], 0.7]], { tokenize: true, reject: 0.3 }))

domain('DO_L1_APELLIDO', 'DO_APELLIDOS',
  byName(['apellidos?|primer_?apellido|segundo_?apellido|apellido_?(1|2|paterno|materno|casada|de_?casada)|ape_?(1|2)|last_?names?|surnames?|family_?names?|lname', 0.85]),
  byList([['do-detectar-apellidos.txt', [...DETECTABLE(SURNAMES), ...NAME_WORDS], 0.7]], { tokenize: true, reject: 0.3 }))

domain('DO_L1_NOMBRE_COMPLETO', 'DO_NOMBRE_COMPLETO',
  byName(
    [`nombres?_?(completos?|y_?apellidos?|apellidos?)|apellidos?_?(y_?)?nombres?|nombre_?(del_?|de_?la_?)?(${PERSON_ROLE})|(${PERSON_ROLE})_?(nombre|nom)|nom_?(${PERSON_ROLE})|nombre_?(madre|padre|tutor|conyuge|concubino|contacto_?emergencia|referencia)|full_?name|person_?name`, 0.9],
    ['madre|padre|tutor|conyuge|concubin[oa]|representante_?legal|apoderado|fiador|garante|beneficiario|heredero|titular|referencia_?(personal|familiar)', 0.6],
    // A bare NOMBRE holds a given name or a full name: the values decide between the two domains.
    [`nombre(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|completo|apellidos?|usuario|corto|largo))|nom(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}))|name(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|full|complete|last|first))`, 0.5],
  ),
  // 0.65: a full name found word by word reaches the threshold without the column name, and a
  // single word still goes to the given-name or surname domain, at 0.7.
  byList([['do-detectar-nombres.txt', [...DETECTABLE(GIVEN_NAMES), ...NAME_WORDS], 0.65], ['do-detectar-apellidos.txt', [...DETECTABLE(SURNAMES), ...NAME_WORDS], 0.65]], { tokenize: true, reject: 0.3 }))

// ── L1 · Contact ────────────────────────────────────────────────────────────

decompose('DO_EMAIL', [
  // The top-level domain becomes .test, reserved for tests: a masked address can never deliver.
  [String.raw`([^@\s]+)@([^@\s]+)\.([A-Za-z]{2,24}(?:\.[A-Za-z]{2})?)`, CM, CM, redactAs('test')],
], CM, 'yokasta.almonte@gmail.com')
domain('DO_L1_EMAIL', 'DO_EMAIL',
  byName(['e_?mail[a-z0-9_]*|mail[a-z0-9_]*|correo(_?electr[oó]nico)?[a-z0-9_]*|dir_?correo|direcci[oó]n_?(de_?)?correo|direcci[oó]n_?electr[oó]nica', 0.85]),
  byType(STRING(5)),
  byPattern([[String.raw`[\p{L}\p{N}._%+'\-]+@[\p{L}\p{N}.\-]+\.[A-Za-z]{2,24}`, 1]], { reject: 0.2 }))

// The country is in the North American numbering plan: area code 809, 829 or 849, then seven digits
// whose first is never 0 or 1 — `(809) 555-1234`, `809-555-1234`, `+1 829 555 1234`. The country code,
// the area code and the first digit stay; the other six are mapped.
const AREA = String.raw`\(?8[024]9\)?`
decompose('DO_TELEFONO', [
  [`(\\+?1[\\s\\-.]?)?(${AREA}[\\s\\-.]?)([2-9])(\\d{2})([\\s\\-.]?)(\\d{4})`, keep, keep, keep, DIGITS, keep, DIGITS],
  [String.raw`([2-9])(\d{2})([\s\-.]?)(\d{4})`, keep, DIGITS, keep, DIGITS],
], DIGITS, '(809) 555-1234')
domain('DO_L1_TELEFONO', 'DO_TELEFONO',
  byName(['tel|tel[eé]fono[a-z0-9_]*|tel_?(fijo|casa|residencia|oficina|trabajo|contacto|celular|m[oó]vil)|celular[a-z0-9_]*|cel|m[oó]vil|whats_?app|n(o|ro|um|umero)_?(tel|tel[eé]fono|celular|cel|contacto)|fax|phone[a-z0-9_]*|mobile[a-z0-9_]*', 0.85]),
  byPattern([
    [`(\\+?1[\\s\\-.]?)?${AREA}[\\s\\-.]?[2-9]\\d{2}[\\s\\-.]?\\d{4}`, 0.85],
  ], { reject: 0.3 }))

// Dominican addresses name the street and the house number, the sector and the municipio: "Calle El
// Conde No. 45, Ciudad Colonial", "Av. Winston Churchill #1099, Piantini", "C/ 5 No. 12, Ensanche
// Luperón". The whole line becomes a fictitious one.
const STREETS = ['Calle El Conde', 'Calle Duarte', 'Calle Mella', 'Calle Sánchez', 'Calle Las Mercedes', 'Calle Restauración', 'Calle Independencia', 'Calle Del Sol', 'Calle Las Flores', 'Calle Los Robles', 'Calle Primera', 'Calle Segunda', 'Calle Tercera', 'Avenida Winston Churchill', 'Avenida 27 de Febrero', 'Avenida John F. Kennedy', 'Avenida Abraham Lincoln', 'Avenida Máximo Gómez', 'Avenida Tiradentes', 'Avenida Bolívar', 'Avenida Independencia', 'Avenida Duarte', 'Avenida Las Américas', 'Avenida España', 'Avenida San Vicente de Paúl', 'Avenida Charles de Gaulle', 'Avenida Estrella Sadhalá', 'Avenida Juan Pablo Duarte', 'Avenida Rómulo Betancourt', 'Avenida Núñez de Cáceres', 'Autopista Duarte', 'Carretera Mella', 'Prolongación 27 de Febrero']
lookup('DO_DIRECCION', 'do-direcciones.txt', (() => {
  const random = seeded(172)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const num = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1))
  const towns = largeMunicipios.map((m) => m.name)
  const out = new Set()
  while (out.size < 4000) {
    const r = random()
    if (r < 0.35) out.add(`${pick(STREETS)} No. ${num(1, 250)}, ${pick(SECTORES)}, ${pick(towns)}`)
    else if (r < 0.55) out.add(`${pick(STREETS)} #${num(1, 1500)}, ${pick(SECTORES)}`)
    else if (r < 0.7) out.add(`C/ ${num(1, 40)} No. ${num(1, 99)}, ${pick(SECTORES)}`)
    else if (r < 0.85) out.add(`Residencial ${pick(SECTORES)}, Edificio ${num(1, 30)}, Apto. ${num(1, 6)}${pick(['A', 'B', 'C', 'D'])}`)
    else out.add(`Manzana ${num(1, 60)}, Edificio ${num(1, 40)}, Apto. ${num(101, 404)}, ${pick(SECTORES)}`)
  }
  return [...out]
})(), 'Calle El Conde No. 45, Ciudad Colonial, Santo Domingo de Guzmán', 'PRESERVE_LOOKUP_FILE')
domain('DO_L1_DIRECCION', 'DO_DIRECCION',
  byName(['(?<!(mac|ip|e_?mail|web|url|correo)_?)direcci[oó]n(?!_?(ip|mac|email|e_?mail|correo|electr[oó]nica|web|url|tipo|id|general|regional|provincial))[a-z0-9_]*|domicilio[a-z0-9_]*|dom_?(residencia|particular|laboral|cliente)|residencia|lugar_?(de_?)?residencia|(?<!(mac|ip|e_?mail|web|url)_?)address(?!_?(ip|mac|email|e_?mail|web|url|type|id))[a-z0-9_]*', 0.8]),
  byType(STRING(6)),
  byPattern([
    [String.raw`(?i)(c/|calle|av|ave|avenida|autopista|carretera|prolongaci[oó]n|callej[oó]n|manzana|mz|residencial|res)\.?\s+[a-záéíóúñ0-9.' ]{0,40}?(no\.?|#|n[uú]m(ero)?\.?)\s*\d{1,5}.*`, 0.8],
    [String.raw`(?i).*[\d,].*\b(ensanche|ens|sector|barrio|urbanizaci[oó]n|urb|residencial|res|reparto|edificio|edif|apto|apartamento)\.?\s+[a-záéíóúñ0-9.' ]{1,40}.*`, 0.7],
    [String.raw`(?i)k(m|il[oó]metro)\.?\s*\d{1,3}([.,]\d)?\s+(carretera|autopista|ruta).*`, 0.7],
  ], { reject: 0.2 }))

domain('DO_L1_DIRECCION_COMPLEMENTO', 'DO_CM_ALFANUM',
  byName(['manzana|mz|edificio|edif|bloque|apartamento|apto|local|nivel(?!_?(educativo|acad[eé]mico|de_?estudios|escolaridad))|piso|torre|casa_?(n(o|ro|um|umero))?|n(o|ro|um|umero)_?(casa|puerta|apartamento|apto|edificio)|complemento(_?direcci[oó]n)?|referencia_?(de_?)?(direcci[oó]n|domicilio|ubicaci[oó]n)', 0.7]))

// ── L1 · Banking and payments ───────────────────────────────────────────────

// A Dominican IBAN holds the bank (four letters) and twenty digits of account. The plugin's IBAN
// algorithm masks the account — twenty characters of the compact form, twenty-four of the printed
// one — and recomputes the two IBAN check digits.
algorithm('DO_IBAN_COMPACTO', 'iban.IBAN', { validateInput: false, numCharsToMask: 20 }, 'DO28BAGR00000001212453611324')
algorithm('DO_IBAN_IMPRESO', 'iban.IBAN', { validateInput: false, numCharsToMask: 24 }, 'DO28 BAGR 0000 0001 2124 5361 1324')
decompose('DO_CUENTA', [
  [String.raw`(?i)(DO\d{2}[A-Z0-9]{4}\d{20})`, apply('DO_IBAN_COMPACTO')],
  [String.raw`(?i)(DO\d{2} [A-Z0-9]{4} \d{4} \d{4} \d{4} \d{4} \d{4})`, apply('DO_IBAN_IMPRESO')],
], DIGITS, '9600123456')
domain('DO_L1_CUENTA_BANCARIA', 'DO_CUENTA',
  byName(['cuenta_?(bancaria|banco|corriente|ahorros?|n[oó]mina|sueldo|abono|dep[oó]sito|destino|origen)|n(o|ro|um|umero)_?(de_?)?(cuenta|cta)|nro_?cta|num_?cta|cta_?(cte|corriente|ahorros?|bancaria)|iban|account_?(no|num|number)|bank_?account', 0.85]),
  // An account number has no shape of its own; only an IBAN does, and a column of plain numbers is not rejected for it.
  byPattern([[String.raw`DO\d{2}\s?[A-Z0-9]{4}(\s?\d{4}){5}`, 0.9]], { reject: 0 }))

// Payment Card fails a row that has no digits to mask; only values shaped like a card reach it.
decompose('DO_TARJETA', [[String.raw`(\d[\d\s\-]{11,22}\d)`, apply(ENGINE.CREDIT_CARD)]], keep, '4162 0935 0038 1234')
domain('DO_L1_TARJETA', 'DO_TARJETA',
  byName(['tarjeta(_?(cr[eé]dito|d[eé]bito|n(o|ro|um|umero)))?|n(o|ro|um|umero)_?tarjeta|pan|card_?(no|num|number)|credit_?card|tc_?(numero|num|nro)', 0.85]),
  // An IMEI is 15 Luhn-valid digits too, and so is a cédula of 11: 15-digit cards are American
  // Express (34, 37), and cards start at 13 digits. 0.9, not 1, so that a column name still wins.
  byPattern([[String.raw`3[47]\d{13}|[1-9]\d{12,13}|[1-9]\d{15,18}`, 0.9, { checksum: 'LUHN', clean: String.raw`[\s\-]` }]], { reject: 0.3 }))

// ── L1 · Network, devices, vehicles, property ───────────────────────────────

algorithm('DO_OCTETO', 'characterMapping.NumericMapping', { minValue: 1, maxValue: 254 }, '10')
decompose('DO_IP', [
  [String.raw`(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})`, apply('DO_OCTETO'), apply('DO_OCTETO'), apply('DO_OCTETO'), apply('DO_OCTETO')],
], apply('DO_CM_HEX'), '152.167.45.12')
domain('DO_L1_IP', 'DO_IP',
  byName(['ip|ip_?(address|addr|origen|destino|cliente|usuario|acceso|login|remota|publica)|direcci[oó]n_?ip|dir_?ip|ipv[46]|remote_?addr(ess)?|client_?ip|host_?ip', 0.85]),
  byPattern([
    [String.raw`((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)`, 1],
    [String.raw`[0-9A-Fa-f]{1,4}(:[0-9A-Fa-f]{0,4}){2,7}`, 0.9],
  ], { reject: 0.3 }))

domain('DO_L1_DISPOSITIVO', 'DO_CM_HEX',
  byName(['imei|imsi|iccid|mac|mac_?address|direcci[oó]n_?mac|device_?(id|uuid|serial)|id_?(dispositivo|equipo|celular)|serial_?(equipo|celular|dispositivo)|advertising_?id|idfa|gaid|session_?id|id_?sesi[oó]n', 0.8]),
  byPattern([
    [String.raw`([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}`, 1],
    [String.raw`\d{15}`, 0.8, { checksum: 'LUHN' }],
  ], { reject: 0.3 }))

domain('DO_L1_COOKIE', 'DO_CM_ALFANUM',
  byName(['cookie(_?(id|value|valor|nombre))?|cookies|_?ga|_?gid|fbp|fbclid|utm_?(source|medium|campaign|term|content)|id_?(navegador|browser|visitante)|visitor_?id|tracking_?id|client_?id', 0.8]))

// Plates: a letter for the class — A automóvil, G jeep, L carga, K motocicleta, and others for
// public, official and diplomatic use — and six digits, `A554189`. The letters stay; the digits are
// mapped.
decompose('DO_PLACA', [
  [String.raw`([A-Z]{1,2})([\s\-]?)(\d{6})`, keep, keep, DIGITS],
], CM, 'A554189')
domain('DO_L1_PLACA', 'DO_PLACA',
  byName(['placa(_?(veh[ií]culo|carro|motor|moto|automotor))?|n(o|ro|um|umero)_?placa|matr[ií]cula_?(veh[ií]culo|automotor)|license_?plate|plate(_?(no|number))?', 0.85]),
  // A letter and six digits is the shape of many codes too (TX123456): the column name has to agree.
  byPattern([[String.raw`[A-Z]{1,2}[\s\-]?\d{6}`, 0.5]], { reject: 0.3 }))

domain('DO_L1_VEHICULO', 'DO_CM_ALFANUM',
  byName(['vin|chasis|n(o|ro|um|umero)_?(chasis|chas[ií]s|motor|serie|vin)|motor_?n(o|ro|um|umero)|matr[ií]cula_?(de_?)?(veh[ií]culo|propiedad)|certificado_?(de_?)?propiedad_?(veh[ií]culo)?|marbete', 0.85]),
  byPattern([[String.raw`[A-HJ-NPR-Z0-9]{17}`, 0.7]], { reject: 0.3 }))

// The Jurisdicción Inmobiliaria identifies a property by its certificado de título (matrícula) and
// its designación catastral (parcela, distrito catastral).
domain('DO_L1_INMUEBLE', 'DO_CM_ALFANUM',
  byName(['certificado_?(de_?)?t[ií]tulo|n(o|ro|um|umero)_?(t[ií]tulo|matr[ií]cula_?inmobiliaria|inmueble|catastral|parcela|solar)|matr[ií]cula_?(inmobiliaria|registral|del_?inmueble)|designaci[oó]n_?catastral|parcela(_?(n(o|ro|um|umero)))?|distrito_?catastral|solar(_?n(o|ro|um|umero))?|c[oó]digo_?catastral|catastro', 0.8]))

domain('DO_L1_CONTRATO', 'DO_CM_ALFANUM',
  byName(['n(o|ro|um|umero)_?(contrato|p[oó]liza|cr[eé]dito|pr[eé]stamo|solicitud|expediente_?(administrativo|interno)|referencia|cliente|socio|suscriptor|contador|medidor|nic|servicio|caso|ticket|beneficio)|contrato_?(n(o|ro|um|umero))|c[oó]digo_?(cliente|socio|empleado|afiliado)|id_?(cliente|socio|empleado|afiliado)|n(o|ro)_?empleado|c[oó]digo_?(de_?)?empleado|nic', 0.7]))

domain('DO_L1_USUARIO', 'DO_CM_ALFANUM',
  byName(['usuario|user_?name|username|login|alias|apodo|nick(_?name)?|perfil_?(instagram|facebook|twitter|tiktok|linkedin|x)|instagram|facebook|twitter|tiktok|linkedin|red_?social|handle', 0.7]))

// Password hashes carry their scheme: bcrypt, crypt (MD5, SHA-256, SHA-512), Argon2, PBKDF2 and the
// LDAP {SSHA} forms. A bare hex digest could be any hash, and is left to the column name.
const PASSWORD_HASHES = [
  [String.raw`\$2[abxy]?\$\d{2}\$[./A-Za-z0-9]{53}`, 0.95],
  [String.raw`\$(1|5|6)\$(rounds=\d+\$)?[./A-Za-z0-9]{1,16}\$[./A-Za-z0-9]{22,86}`, 0.95],
  [String.raw`\$argon2(id|i|d)\$v=\d+\$m=\d+,t=\d+,p=\d+\$\S+`, 0.95],
  [String.raw`pbkdf2_sha(1|256|512)\$\d+\$\S+\$\S+`, 0.95],
  [String.raw`\{(SSHA|SHA|SSHA256|SSHA512|SMD5|MD5|CRYPT)\}\S+`, 0.95],
]
domain('DO_L1_CREDENCIAL', 'DO_REDACTAR',
  byName(['contrase[nñ]a|clave(?!_?(catastral|primaria|for[aá]nea|valor|producto))|password|passwd|pwd|pass|hash_?(clave|contrasena|password)|pin|c[oó]digo_?(seguridad|verificaci[oó]n|acceso|otp)|cvv|cvc|token(_?(acceso|refresh|api))?|access_?token|refresh_?token|api_?key|llave_?(api|privada)|secreto|secret|otp|pregunta_?secreta|respuesta_?secreta|frase_?semilla|seed_?phrase', 0.9]),
  byPattern(PASSWORD_HASHES, { reject: 0.3 }))

decompose('DO_COORDENADA', [
  // The integer part and first decimal stay (about 11 km): the place is generalized, not moved.
  [String.raw`(-?\d{1,3}[.,]\d)(\d+)\s*([,;])\s*(-?\d{1,3}[.,]\d)(\d+)`, keep, DIGITS, keep, keep, DIGITS],
  [String.raw`(-?\d{1,3}[.,]\d)(\d+)`, keep, DIGITS],
], keep, '18.486058')
domain('DO_L1_GEOLOCALIZACION', 'DO_COORDENADA',
  byName(
    ['lat|latitud|lon|lng|longitud|coordenadas?|coord_?[xy]|geo_?(lat|lon|lng|loc|localizacion|posicion)|georreferenciaci[oó]n|geolocalizaci[oó]n|gps(_?(ubicaci[oó]n|posici[oó]n|coordenadas))?|ubicaci[oó]n_?gps', 0.85],
    ['long', 0.5],
  ),
  byPattern([
    [String.raw`1[7-9]\.\d{3,}\s*,\s*-(6[89]|7[0-2])\.\d{3,}`, 0.9],
    [String.raw`-(6[89]|7[0-2])\.\d{4,}`, 0.5],
    [String.raw`1[7-9]\.\d{4,}`, 0.4],
  ], { reject: 0.3 }))

// ── L1 · Free text ──────────────────────────────────────────────────────────

algorithm('DO_TEXTO_LIBRE', 'freeTextRedaction.FreeTextRedaction', {
  regularExpressions: [
    String.raw`(?<!\d)\d{3}-?\d{7}-?\d(?!\d)`,
    String.raw`(?<!\d)[145]-\d{2}-\d{5}-\d(?!\d)`,
    String.raw`[\w.+\-]+@[\w\-]+(\.[\w\-]+)+`,
    String.raw`(?<![\d\-])(\+?1[\-.]?)?\(?8[024]9\)?[\-.]?[2-9]\d{2}[\-.]?\d{4}(?![\d\-])`,
    String.raw`(?<![\d\-])[2-9]\d{2}-\d{4}(?![\d\-])`,
    String.raw`(?<!\d)\d{13,19}(?!\d)`,
    String.raw`(?<![A-Za-z])[A-Z]{1,2}-?\d{6}(?!\d)`,
    String.raw`(?<![A-Za-z])[A-Z]{2}\d{7}(?!\d)`,
    String.raw`(?<!\d)(\d{1,3}\.){3}\d{1,3}(?!\d)`,
    String.raw`(?i)DO\d{2}[A-Z0-9]{4}\d{20}`,
  ].map((patternString) => ({ patternString })),
  regExRedactValue: '[DATO]',
  lookupFile: { uri: file('do-texto-nombres.txt', unique([...DETECTABLE(GIVEN_NAMES), ...DETECTABLE(SURNAMES)].flatMap((v) => [v, v.toUpperCase(), fold(v), fold(v).toUpperCase()]))) },
  lookupFileRedactValue: '[NOMBRE]',
  isDenyList: true,
}, 'Cliente Almonte, cédula 001-1391820-5, correo y.almonte@gmail.com, cel 809-555-1234')

// Free Text Redaction looks at one word at a time, and phones are written with spaces ((809) 555-1234,
// 809 555 1234), like a cédula now and then, plates and the IBAN. A Regex Decompose first redacts those
// spaced forms in the text; the redaction then finds the rest word by word.
const SPACED = `(?<![A-Za-z\\d])(?:${[
  String.raw`\d{3} \d{7} \d`,
  String.raw`(?:\+?1 )?\(?8[024]9\)? ?[2-9]\d{2}[ \-]\d{4}`,
  String.raw`DO\d{2}(?: [A-Z\d]{4}){6}`,
  String.raw`[A-Z]{1,2} \d{6}`,
].join('|')})(?![A-Za-z\\d])`
const ANY = String.raw`([\s\S]*?)`
const DATO = redactAs('[DATO]')
// Up to four of them, the most first: a pattern matches the whole value.
decompose('DO_TEXTO_ESPACIADO', [4, 3, 2, 1].map((n) => [
  `${ANY}(${SPACED})`.repeat(n) + String.raw`([\s\S]*)`,
  ...Array.from({ length: n }, () => [keep, DATO]).flat(), keep,
]), keep, 'Cel (809) 555-1234, cédula 001 1391820 5')
chain('DO_TEXTO_LIBRE_TODO', ['DO_TEXTO_ESPACIADO', 'DO_TEXTO_LIBRE'], 'Cliente Almonte, cédula 001-1391820-5, RNC 1-01-85004-3, correo y.almonte@gmail.com, cel (809) 555-1234, placa A 554189')

domain('DO_L1_TEXTO_LIBRE', 'DO_TEXTO_LIBRE_TODO',
  byName(['observaci[oó]n(es)?|obs|comentarios?|notas?|anotaci[oó]n(es)?|descripci[oó]n_?(queja|reclamo|reclamaci[oó]n|solicitud|caso|hechos|novedad|atenci[oó]n|denuncia)|detalle_?(reclamo|solicitud|caso|atenci[oó]n)|hechos|relato|justificaci[oó]n|(?<!(id|cd|cod|codigo|tipo|fecha|estado|num|nro)_?)mensaje(?!_?(id|tipo|codigo|fecha|estado|cola|log))|texto(_?libre)?|resumen_?(caso|atenci[oó]n)|queja|reclamo|denuncia_?texto|remarks?|comments?|notes?|free_?text|memo', 0.6]),
  byType(STRING(30)),
  byPattern([
    [String.raw`\d{3}-\d{7}-\d`, 0.7],
    [String.raw`[\w.+\-]+@[\w\-]+\.[A-Za-z]{2,}`, 0.7],
    [String.raw`8[024]9-[2-9]\d{2}-\d{4}`, 0.6],
  ], { reject: 0, partial: true }))

// ── L2 · Quasi-identifiers ──────────────────────────────────────────────────

// Small shifts: large enough to break the link to the person, small enough that ages and school
// years move for few people.
algorithm('DO_FECHA_NACIMIENTO', 'dateAlgorithms.DateShift', { minRange: -60, maxRange: 60, unit: 'DAYS', roll: false }, '1985-07-20')
algorithm('DO_FECHA_EVENTO', 'dateAlgorithms.DateShift', { minRange: -30, maxRange: 30, unit: 'DAYS', roll: false }, '2021-03-15')

domain('DO_L2_FECHA_NACIMIENTO', 'DO_FECHA_NACIMIENTO',
  byName(['(fecha|fec|fch|f)_?(de_?)?nac(imiento)?|fnac|fechanac(imiento)?|cumplea[nñ]os|dob|date_?of_?birth|birth_?date|birthday', 0.9]),
  byType(...DATES, STRING(6)))

// The decade stays and the unit is masked.
decompose('DO_ANIO', [[String.raw`(\d{3})(\d)`, keep, DIGITS]], keep, '1985')
domain('DO_L2_ANIO_NACIMIENTO', 'DO_ANIO',
  byName(['a[nñ]o_?(de_?)?nac(imiento)?|anio_?nac(imiento)?|year_?of_?birth|birth_?year|yob', 0.9]),
  byType(NUMBER(0, 4), STRING(0, 4)))

// 37 becomes 3x. From 100 on, 90.
decompose('DO_EDAD', [
  [String.raw`([1-9]\d{2,})`, redactAs('90')],
  [String.raw`([1-9])(\d)([.,]\d+)`, keep, DIGITS, keep],
  [String.raw`([1-9])(\d)`, keep, DIGITS],
  [String.raw`(\d)`, DIGITS],
], keep, '37')
domain('DO_L2_EDAD', 'DO_EDAD',
  byName(['edad(_?(actual|a[nñ]os|anios|paciente|afiliado|cliente|al_?(ingreso|diagn[oó]stico|fallecimiento)))?|grupo_?etario|rango_?(de_?)?edad|quinquenio|age(_?(years|group))?', 0.85]),
  byType(NUMBER(0, 6), STRING(0, 6)))

domain('DO_L2_FECHA_EVENTO', 'DO_FECHA_EVENTO',
  byName(['(fecha|fec|fch|f)_?(de_?)?(defunci[oó]n|fallecimiento|muerte|matrimonio|uni[oó]n|divorcio|ingreso|egreso|alta|baja|retiro|contrataci[oó]n|desahucio|despido|pensi[oó]n|jubilaci[oó]n|hospitalizaci[oó]n|internamiento|diagn[oó]stico|atenci[oó]n|consulta|parto|arresto|detenci[oó]n|condena|expedici[oó]n(_?(c[eé]dula|documento))?|vencimiento_?c[eé]dula|vacunaci[oó]n|cirug[ií]a|accidente|licencia_?m[eé]dica)|fec_?(exp|expedicion|defuncion|ingreso|egreso|baja)|date_?of_?(death|marriage|hire|admission|discharge)', 0.8]),
  byType(...DATES, STRING(6)))

// Each vocabulary replaced within itself: M/F stays M/F.
decompose('DO_SEXO', [
  ['(?i)(femenino|masculino)', apply(lookup('DO_SEXO_FEMENINO_MASCULINO', 'do-sexo-femenino-masculino.txt', ['Femenino', 'Masculino']))],
  ['(?i)(mujer|hombre)', apply(lookup('DO_SEXO_MUJER_HOMBRE', 'do-sexo-mujer-hombre.txt', ['Mujer', 'Hombre']))],
  ['(?i)(female|male)', apply(lookup('DO_SEXO_FEMALE_MALE', 'do-sexo-female-male.txt', ['Female', 'Male']))],
  ['(?i)([fm])', apply(lookup('DO_SEXO_F_M', 'do-sexo-f-m.txt', ['F', 'M']))],
  ['(?i)([hm])', apply(lookup('DO_SEXO_H_M', 'do-sexo-h-m.txt', ['H', 'M']))],
  ['([12])', apply(lookup('DO_SEXO_1_2', 'do-sexo-1-2.txt', ['1', '2']))],
], keep, 'F')
domain('DO_L2_SEXO', 'DO_SEXO',
  byName(['sexo(_?(biol[oó]gico|al_?nacer|paciente|afiliado|cliente))?|(tp|tipo|cod|cd|id)_?sexo|g[eé]nero(?!_?(identidad|autopercibido))|sex|gender(?!_?identity)', 0.85]),
  // A column of single letters is the sex on its own; the words are stronger evidence.
  byList([
    ['do-detectar-sexo.txt', ['femenino', 'masculino', 'mujer', 'hombre', 'female', 'male'], 0.8],
    ['do-detectar-sexo-letra.txt', ['f', 'm', 'h'], 0.6],
  ], { reject: 0.5 }))

const PERSONAL_WORDS = new Set([...GIVEN_NAMES, ...SURNAMES].map((w) => fold(w).toLowerCase()))
const PROVINCE_NAMES = new Set([...PROVINCES, 'Salcedo', 'Santo Domingo'].map((n) => fold(n).toLowerCase()))
const placeNames = (list) => unique(list.flatMap(spellingsOf))
  .filter((n) => !PERSONAL_WORDS.has(fold(n).toLowerCase()) && !PROVINCE_NAMES.has(fold(n).toLowerCase()))

domain('DO_L2_MUNICIPIO', 'DO_MUNICIPIO',
  byName(['municipio(?!_?(cod|codigo|id))(_?(residencia|nacimiento|domicilio|cedulaci[oó]n))?|ciudad(_?(residencia|nacimiento|domicilio|cliente))?|(nom|nombre|desc)_?(municipio|ciudad)|lugar_?(de_?)?nacimiento|mun|muni|city|town', 0.85]),
  byList([['do-detectar-municipios.txt', placeNames(MUNICIPIOS), 0.8]], { reject: 0.4 }))

domain('DO_L2_CODIGO_MUNICIPIO', 'DO_CODIGO_MUNICIPIO',
  byName(['(cod|codigo|cd|id)_?(municipio|mun|muni|ciudad|lugar)(_?(one|censo|res|residencia|nac|nacimiento))?|(cod|codigo)_?(one|geogr[aá]fico|dpa)|codmun|codmuni', 0.85]),
  byPattern([[String.raw`(0[1-9]|[12]\d|3[0-2])(0[1-9]|1\d)`, 0.4]], { reject: 0.3 }))

// Most municipios are divided into distritos municipales, and all of them into secciones and parajes:
// a few thousand people each, often a few hundred.
lookup('DO_DISTRITO_MUNICIPAL', 'do-distrito-municipal.txt', ['Distrito municipal'], 'Las Lagunas', 'PRESERVE_LOOKUP_FILE')
domain('DO_L2_DISTRITO_MUNICIPAL', 'DO_DISTRITO_MUNICIPAL',
  byName(['distrito_?municipal|(nom|nombre|cod|codigo)_?(distrito_?municipal|dm)|dm_?(nombre|residencia)|junta_?(de_?)?distrito', 0.85]))

lookup('DO_ZONA_RURAL', 'do-zona-rural.txt', ['Zona rural'], 'Paraje El Higüero', 'PRESERVE_LOOKUP_FILE')
domain('DO_L2_LUGAR_POBLADO', 'DO_ZONA_RURAL',
  byName(['secci[oó]n(_?(rural|residencia|nombre))?|paraje|batey|comunidad(_?rural)?|lugar_?poblado|localidad|caser[ií]o|asentamiento_?(campesino|rural)|(nom|nombre)_?(secci[oó]n|paraje|batey)', 0.85]))

lookup('DO_SECTOR', 'do-sectores.txt', SECTORES, 'Villa Consuelo', 'PRESERVE_LOOKUP_FILE')
domain('DO_L2_SECTOR', 'DO_SECTOR',
  byName(['sector(_?(residencia|domicilio))?|barrio(_?(residencia|domicilio))?|ensanche|urbanizaci[oó]n|urb|residencial(es)?|reparto|(nom|nombre)_?(sector|barrio|ensanche|urbanizaci[oó]n|residencial)|neighbou?rhood', 0.8]))

// Five digits: the first two are the region of the postal service.
decompose('DO_CODIGO_POSTAL', [[String.raw`(\d{2})(\d{3})`, keep, redactAs('001')]], keep, '10101')
domain('DO_L2_CODIGO_POSTAL', 'DO_CODIGO_POSTAL',
  byName(['c[oó]digo_?postal|cod_?postal|codpostal|zip(_?code)?|postal_?code|cp', 0.85]),
  byType(STRING(5, 5), NUMBER(0, 5)))

// The census records the unión libre beside marriage; it is the most common union in the country.
const MARITAL = ['Soltero/a', 'Casado/a', 'Unión libre', 'Separado/a', 'Divorciado/a', 'Viudo/a']
categorical('DO_ESTADO_CIVIL', 'do-estado-civil.txt', MARITAL, 'Concubinato', ['1', '2', '3', '4', '5', '6'])
domain('DO_L2_ESTADO_CIVIL', 'DO_ESTADO_CIVIL',
  byName(['estado_?civil|est_?civil|(cod|tipo|id)_?estado_?civil|situaci[oó]n_?conyugal|uni[oó]n_?libre|concubinato|marital_?status|civil_?status', 0.85]),
  byList([['do-detectar-estado-civil.txt', [...MARITAL, 'soltero', 'soltera', 'casado', 'casada', 'unión libre', 'union libre', 'unido', 'unida', 'separado', 'separada', 'divorciado', 'divorciada', 'viudo', 'viuda'], 0.7]], { reject: 0.4 }))

// Nationality is no sensitive data in article 6.31, but in a mostly Dominican base a foreign
// nationality narrows the crowd quickly — and points at an origin, Haitian above all, that the
// country's history makes delicate.
const NATIONALITIES = ['Dominicana', 'Haitiana', 'Venezolana', 'Estadounidense', 'Española', 'Colombiana', 'Cubana', 'Puertorriqueña', 'Italiana', 'Francesa', 'China', 'Argentina']
lookup('DO_NACIONALIDAD', 'do-nacionalidades.txt', NATIONALITIES, 'Panameña')
domain('DO_L2_NACIONALIDAD', 'DO_NACIONALIDAD',
  byName(['nacionalidad|pa[ií]s_?(de_?)?(nacimiento|origen|nacionalidad|procedencia)|ciudadan[ií]a|nationality|citizenship|country_?of_?birth', 0.85]),
  byList([['do-detectar-nacionalidades.txt', [...NATIONALITIES, 'dominicano', 'haitiano', 'venezolano', 'estadounidense', 'español', 'colombiano', 'cubano', 'puertorriqueño', 'italiano', 'francés', 'chino', 'república dominicana', 'haití', 'venezuela', 'estados unidos', 'extranjero', 'extranjera'], 0.7]], { reject: 0.4 }))

lookup('DO_OCUPACION', 'do-ocupaciones.txt', ['Empleado administrativo', 'Vendedor', 'Cajero', 'Chofer', 'Motoconchista', 'Mensajero', 'Albañil', 'Maestro constructor', 'Maestro', 'Enfermero', 'Médico', 'Contador', 'Abogado', 'Ingeniero', 'Programador', 'Recepcionista', 'Conserje', 'Vigilante', 'Cocinero', 'Camarero', 'Electricista', 'Plomero', 'Mecánico', 'Agricultor', 'Jornalero', 'Operario de zona franca', 'Asesor de ventas', 'Agente de call center', 'Almacenista', 'Estilista', 'Costurera', 'Comerciante', 'Ama de casa', 'Estudiante', 'Pensionado'], 'Gerente de operaciones')
decompose('DO_OCUPACION_O_CODIGO', [
  // Clasificación Internacional Uniforme de Ocupaciones: four digits.
  [String.raw`(\d{2,5})`, DIGITS],
], apply('DO_OCUPACION'), 'Gerente de operaciones')
domain('DO_L2_OCUPACION', 'DO_OCUPACION_O_CODIGO',
  byName(
    ['ocupaci[oó]n|profesi[oó]n(_?u_?oficio)?|oficio|ciuo|(cod|codigo)_?(ocupacion|profesion|ciuo)|puesto_?(de_?)?trabajo|categor[ií]a_?ocupacional|cargo_?(actual|empleado)|occupation|profession|job_?title', 0.8],
    ['cargo|puesto', 0.5],
  ))

lookup('DO_EMPLEADOR', 'do-empleadores.txt', ['Distribuidora El Cibao, S.R.L.', 'Constructora Los Haitises, S.R.L.', 'Transporte La Cumbre, S.A.', 'Supermercado La Bendición, S.R.L.', 'Industrias del Caribe, S.A.', 'Clínica San Rafael, S.R.L.', 'Colegio Nuevo Amanecer', 'Servicios Integrales del Este, S.R.L.', 'Agroexportadora Valle Fértil, S.A.', 'Comercial Los Almendros, S.R.L.', 'Soluciones Digitales del Caribe, S.R.L.', 'Restaurante Sabor Criollo, S.R.L.', 'Hotel Brisas del Mar, S.A.', 'Laboratorio Vida Sana, S.R.L.', 'Seguridad Atalaya, S.R.L.', 'Textiles La Aguja, S.A.', 'Repuestos del Sur, S.R.L.', 'Farmacia El Buen Vecino', 'Logística Puerto Caucedo, S.A.', 'Cooperativa Agropecuaria La Unión', 'Fundación Manos Unidas', 'Panadería Pan de Casa', 'Despacho Contable Asociados, S.R.L.', 'Colmado El Progreso'], 'Banco Agrícola de la República Dominicana', 'PRESERVE_LOOKUP_FILE')
domain('DO_L2_EMPLEADOR', 'DO_EMPLEADOR',
  byName(['empleador(_?(nombre|raz[oó]n_?social|rnc))?|(nombre|nom)_?(empleador|empresa_?donde_?trabaja|patrono)|empresa_?(donde_?)?(trabaja|labora)|lugar_?(de_?)?trabajo|patrono(_?nombre)?|employer(_?name)?|workplace', 0.9]))

const EDUCATION = ['Ninguno', 'Inicial', 'Primaria', 'Secundaria', 'Técnico profesional', 'Universitario', 'Maestría', 'Doctorado']
categorical('DO_ESCOLARIDAD', 'do-escolaridad.txt', EDUCATION, 'Bachiller incompleto', ['1', '2', '3', '4', '5', '6', '7', '8'])
domain('DO_L2_ESCOLARIDAD', 'DO_ESCOLARIDAD',
  byName(['escolaridad|nivel_?(educativo|de_?estudios|acad[eé]mico|alcanzado|de_?escolaridad|de_?instrucci[oó]n)|grado_?(de_?)?(estudio|escolaridad|instrucci[oó]n)|m[aá]ximo_?nivel|a[nñ]os_?(de_?)?estudio|education(_?level)?', 0.8]),
  byList([['do-detectar-escolaridad.txt', [...EDUCATION, 'inicial', 'primaria', 'básica', 'basica', 'secundaria', 'media', 'bachiller', 'bachillerato', 'técnico', 'universitario', 'licenciatura', 'grado', 'maestría', 'ninguno', 'analfabeto'], 0.6]], { reject: 0.4 }))

lookup('DO_CENTRO_EDUCATIVO', 'do-centros-educativos.txt', ['Escuela Básica Juan Pablo Duarte', 'Escuela Primaria Hermanas Mirabal', 'Liceo Secundario Salomé Ureña', 'Liceo Técnico Profesional', 'Politécnico Nuestra Señora de la Altagracia', 'Colegio San Judas Tadeo', 'Colegio Bilingüe Los Pinos', 'Centro Educativo Las Palmas', 'Instituto Tecnológico Comunitario', 'Universidad Nacional', 'Escuela Laboral Municipal', 'Centro de Educación Inicial'], 'Universidad Autónoma de Santo Domingo')
domain('DO_L2_CENTRO_EDUCATIVO', 'DO_CENTRO_EDUCATIVO',
  byName(['centro_?(escolar|educativo)|(nombre|nom)_?(centro_?educativo|escuela|colegio|liceo|polit[eé]cnico|instituto|instituci[oó]n_?educativa|universidad)|instituci[oó]n_?educativa|escuela|colegio|liceo|polit[eé]cnico|instituto|universidad|c[oó]digo_?(de_?)?centro_?educativo|school(_?name)?|university', 0.75]))

// Capped at 5 as text: large households are rare, and a rare count identifies.
decompose('DO_CONTEO_LIMITADO', [[String.raw`([0-5])`, keep], [String.raw`(\d+)`, redactAs('5')]], keep, '9')
domain('DO_L2_PERSONAS_A_CARGO', 'DO_CONTEO_LIMITADO',
  byName(['personas_?a_?cargo|n(o|ro|um|umero)_?(de_?)?(hijos|dependientes|personas_?a_?cargo)|cant(idad)?_?(hijos|dependientes|personas_?hogar|miembros)|hijos|dependientes|personas_?(en_?el_?)?hogar|tama[nñ]o_?(del_?)?hogar|miembros_?(del_?)?hogar|number_?of_?children|dependents', 0.8]),
  byType(NUMBER(0, 4), STRING(0, 4)))

// ── L3 · Sensitive data (art. 6.8, 6.31, 66, 75 and 76) ─────────────────────
//
// Article 6.31 calls sensitive the data that reveal political opinions, religious, philosophical or
// moral convictions, trade-union membership and information on health or sexual life; article 6.8
// adds racial and ethnic origin to the specially protected ones. Article 75 forbids databases that
// reveal them without consent, and lets them be used for statistics only "when their holders cannot be
// identified". Article 66 forbids the credit bureaus the moral or emotional traits and affective life
// of a person and their sexual conduct, preference or orientation.

// The 2022 census asked each person how they see themselves; the categories below are the usual ones
// of Dominican surveys, "indio" being the local word for a brown skin, not indigenous ancestry.
const ORIGINS = ['Mestizo/a', 'Indio/a', 'Moreno/a', 'Mulato/a', 'Negro/a', 'Blanco/a', 'Asiático/a', 'Otro']
categorical('DO_ORIGEN_ETNICO', 'do-origenes-etnicos.txt', ORIGINS, 'Trigueño', ['1', '2', '3', '4', '5', '6', '7', '8'])
domain('DO_L3_ORIGEN_ETNICO', 'DO_ORIGEN_ETNICO',
  byName(['etnia|origen_?([eé]tnico|racial|[eé]tnico_?racial)|grupo_?([eé]tnico|racial)|pertenencia_?[eé]tnica|autoidentificaci[oó]n(_?([eé]tnica|racial|[eé]tnico_?racial))?|(cod|codigo|tipo|id)_?(etnia|raza|origen_?etnico)|raza|color_?(de_?)?(la_?)?piel|afrodescendiente|ethnicity|race', 0.95]),
  byList([['do-detectar-origenes-etnicos.txt', [...ORIGINS, 'mestizo', 'mestiza', 'indio', 'india', 'moreno', 'morena', 'mulato', 'mulata', 'negro', 'negra', 'blanco', 'blanca', 'trigueño', 'trigueña', 'afrodescendiente', 'asiático'], 0.9],
    // Belonging is often a census code: it backs up the column name but decides nothing alone.
    ['do-detectar-codigos-banderas.txt', ['s', 'n', 'sí', 'no', '1', '2', '3', '4', '5', '6', '7', '8'], 0.3],
  ], { reject: 0.4 }))

const IDEOLOGIES = ['Izquierda', 'Centroizquierda', 'Centro', 'Centroderecha', 'Derecha', 'Independiente', 'Prefiere no responder']
categorical('DO_IDEOLOGIA_POLITICA', 'do-ideologias-politicas.txt', IDEOLOGIES, 'Oficialista')
domain('DO_L3_IDEOLOGIA_POLITICA', 'DO_IDEOLOGIA_POLITICA',
  byName(['ideolog[ií]a(_?pol[ií]tica)?|opini[oó]n_?pol[ií]tica|orientaci[oó]n_?pol[ií]tica|tendencia_?pol[ií]tica|preferencia_?(pol[ií]tica|partidaria|electoral)|intenci[oó]n_?(de_?)?voto|simpat[ií]a_?pol[ií]tica|political_?(opinion|orientation|view)|voting_?intention', 0.9]),
  byList([['do-detectar-ideologias-politicas.txt', [...IDEOLOGIES, 'izquierda', 'derecha', 'centro', 'progresista', 'conservador', 'independiente', 'indeciso', 'voto nulo', 'ninguno'], 0.7]], { reject: 0.4 }))

// Parties recognized by the Junta Central Electoral. Article 75 lets the parties keep a register of
// their members; nobody else may hold one without consent.
const PARTIES = ['Partido Revolucionario Moderno (PRM)', 'Partido de la Liberación Dominicana (PLD)', 'Fuerza del Pueblo (FP)', 'Partido Revolucionario Dominicano (PRD)', 'Partido Reformista Social Cristiano (PRSC)', 'Alianza País', 'Partido Humanista Dominicano (PHD)', 'Bloque Institucional Socialdemócrata (BIS)', 'Opción Democrática', 'Partido Esperanza Democrática', 'Sin afiliación']
categorical('DO_PARTIDO', 'do-partidos.txt', PARTIES, 'Frente Amplio')
domain('DO_L3_AFILIACION_PARTIDARIA', 'DO_PARTIDO',
  byName(['partido(_?pol[ií]tico)?(_?(afiliaci[oó]n|nombre))?|afiliaci[oó]n_?(pol[ií]tica|partidaria|partido)|afiliado_?partido|militancia(_?pol[ií]tica)?|militante|(cod|codigo|nombre|nom)_?partido|political_?party|party_?membership', 0.95]),
  byList([['do-detectar-partidos.txt', [...PARTIES, 'PRM', 'PLD', 'FP', 'PRD', 'PRSC', 'PHD', 'BIS', 'Alianza País', 'Fuerza del Pueblo', 'Reformista'], 0.8]], { reject: 0.4 }))

const RELIGIONS = ['Católica', 'Evangélica', 'Adventista', 'Testigo de Jehová', 'Iglesia de Jesucristo de los Santos de los Últimos Días', 'Espiritualidad afrodominicana', 'Judía', 'Musulmana', 'Otra', 'Ninguna']
categorical('DO_RELIGION', 'do-religiones.txt', RELIGIONS, 'Ortodoxa')
domain('DO_L3_RELIGION', 'DO_RELIGION',
  byName(['religi[oó]n|creencia_?(religiosa|espiritual)|convicci[oó]n_?(religiosa|espiritual)|credo|confesi[oó]n_?religiosa|culto|iglesia(_?(a_?la_?que_?pertenece|nombre))?|denominaci[oó]n_?religiosa|(cod|codigo|tipo)_?religion|religion|church', 0.95]),
  byList([['do-detectar-religiones.txt', [...RELIGIONS, 'católico', 'catolico', 'cristiano', 'cristiana', 'evangélico', 'protestante', 'pentecostal', 'adventista', 'testigo de jehová', 'mormón', 'vudú', 'judío', 'musulmán', 'ateo', 'agnóstico', 'ninguna', 'ninguno'], 0.9]], { reject: 0.4 }))

// "Convicciones … filosóficas o morales", beside the religious ones.
domain('DO_L3_CONVICCION_MORAL', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['convicci[oó]n(es)?_?(filos[oó]ficas?|morales?|personales?)|creencias?_?(filos[oó]ficas?|morales?|personales?)|objeci[oó]n_?(de_?)?conciencia|objetor_?(de_?)?conciencia|valores_?morales|beliefs?|philosophical_?beliefs?', 0.9]))

domain('DO_L3_AFILIACION_SINDICAL', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['sindicato(_?(nombre|afiliado|afiliaci[oó]n|codigo))?|sindicalizado|afiliado_?sindicato|afiliaci[oó]n_?sindical|cuota_?sindical|descuento_?sindical|aporte_?sindical|convenio_?colectivo|fuero_?sindical|directivo_?sindical|trade_?union|union_?member(ship)?', 0.95]),
  byList([['do-detectar-sindicatos.txt', ['ADP', 'CNUS', 'CASC', 'CNTD', 'Sindicato de Trabajadores', 'sindicalizado', 'afiliado'], 0.6]], { reject: 0.3 }))

// Article 66: "características morales o emocionales" and "hechos o circunstancias de la vida
// afectiva".
domain('DO_L3_PERFIL_EMOCIONAL', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['caracter[ií]sticas?_?(morales?|emocionales?)|perfil_?(emocional|psicol[oó]gico|de_?personalidad|moral)|estado_?emocional|rasgos_?(de_?)?personalidad|personalidad|vida_?afectiva|relaci[oó]n_?(sentimental|afectiva|de_?pareja)|situaci[oó]n_?sentimental|pareja_?actual|conducta_?(moral|personal)|reputaci[oó]n|referencias?_?morales|emotional_?profile|personality', 0.85]))

// Physical traits: height and weight keep their unit and first figure, the features that describe a
// person are suppressed.
decompose('DO_MEDIDA_CORPORAL', [
  [String.raw`(1|2)(\d{2})(\s*cm)?`, keep, CM, keep],
  [String.raw`([12][.,])(\d{1,2})(\s*m)?`, keep, CM, keep],
  [String.raw`([1-9])(\d{1,2})([.,]\d+)?(\s*(?:kg|lb|lbs|libras|kilos))?`, keep, CM, keep, keep],
], keep, '165')
domain('DO_L3_MEDIDA_CORPORAL', 'DO_MEDIDA_CORPORAL',
  byName(['estatura|talla(?!_?(ropa|camisa|zapato|calzado|pantal[oó]n|uniforme))|altura_?(persona|paciente|cm|m)?|peso(?!_?(paquete|producto|neto|bruto|env[ií]o|carga|art[ií]culo|item|bulto|caja|mercanc[ií]a|unitario|total|molecular))(_?(kg|lb|corporal|paciente|actual))?|height|weight|stature', 0.85]))

domain('DO_L3_RASGOS_FISICOS', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['color_?(de_?)?(ojos|cabello|pelo)|tipo_?(de_?)?(cabello|pelo)|complexi[oó]n|se[nñ]as_?particulares|se[nñ]a_?particular|tatuajes?|cicatri(z|ces)|rasgos_?(f[ií]sicos|faciales)|caracter[ií]sticas?_?f[ií]sicas?|eye_?colou?r|hair_?colou?r|distinguishing_?marks|tattoos?', 0.9]))

domain('DO_L3_BIOMETRICO', 'DO_REDACTAR',
  byName(['biometr[ií]a[a-z_]*|biom[eé]trico[a-z_]*|huella(_?dactilar)?(_?(template|plantilla|imagen|hash))?|huellas|dactilar|template_?(facial|huella|biometrico)|plantilla_?(facial|biom[eé]trica)|rostro_?(hash|template)|reconocimiento_?facial|fotograf[ií]a(_?(c[eé]dula|documento|rostro))?|foto_?(c[eé]dula|rostro|perfil)|firma_?(biom[eé]trica|digitalizada|electr[oó]nica)|iris|voz_?(biom[eé]trica|template)|fingerprints?|face_?(template|hash|encoding)|biometric[a-z_]*', 0.9]),
  byType(STRING()))

domain('DO_L3_GENETICO', 'DO_REDACTAR',
  byName(['adn|dna|gen[eé]tic[oa]s?|datos?_?gen[eé]ticos?|genoma|genotip[a-z_]*|prueba_?(gen[eé]tica|de_?adn|de_?paternidad|de_?filiaci[oó]n)|perfil_?gen[eé]tico|mutaci[oó]n|brca[12]?|cariotipo|tamizaje_?neonatal|genetic[a-z_]*', 0.9]),
  // A nucleotide sequence (IUPAC letters) long enough not to be a word.
  byPattern([[String.raw`[ACGTUN]{24,}`, 0.9]], { reject: 0.3 }))

const ORIENTATIONS = ['Heterosexual', 'Gay', 'Lesbiana', 'Bisexual', 'Pansexual', 'Asexual', 'Otra', 'Prefiere no responder']
categorical('DO_ORIENTACION_SEXUAL', 'do-orientaciones-sexuales.txt', ORIENTATIONS, 'Homosexual')
domain('DO_L3_ORIENTACION_SEXUAL', 'DO_ORIENTACION_SEXUAL',
  byName(['orientaci[oó]n_?sexual|preferencias?_?sexuales?|(cod|codigo|tipo)_?orientacion_?sexual|sexual_?orientation', 0.95]),
  byList([['do-detectar-orientaciones-sexuales.txt', [...ORIENTATIONS, 'hetero', 'homosexual', 'lgbti', 'lgbtiq+', 'queer'], 0.8]], { reject: 0.4 }))

domain('DO_L3_VIDA_SEXUAL', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['vida_?sexual|actividad_?sexual|conducta_?sexual|pr[aá]cticas?_?sexuales?|parejas?_?sexuales?|n(o|ro|um|umero)_?parejas|sexualmente_?activ[oa]|inicio_?(de_?)?(la_?)?vida_?sexual|relaciones_?sexuales|sex(ual)?_?life|sexual_?(activity|behavio(u)?r|partners)', 0.9]))

const IDENTITIES = ['Mujer cisgénero', 'Hombre cisgénero', 'Mujer trans', 'Hombre trans', 'Persona no binaria', 'Otra', 'Prefiere no responder']
categorical('DO_IDENTIDAD_GENERO', 'do-identidades-genero.txt', IDENTITIES, 'Transgénero')
domain('DO_L3_IDENTIDAD_GENERO', 'DO_IDENTIDAD_GENERO',
  byName(['identidad_?(de_?)?g[eé]nero|(cod|codigo|tipo)_?identidad_?genero|g[eé]nero_?(autopercibido|identitario)|expresi[oó]n_?de_?g[eé]nero|transg[eé]nero|persona_?trans|nombre_?(social|identitario)|pronombres?|gender_?identity', 0.95]),
  byList([['do-detectar-identidades-genero.txt', [...IDENTITIES, 'cisgénero', 'cis', 'transgénero', 'trans', 'no binario', 'no binaria', 'mujer', 'hombre'], 0.7]], { reject: 0.4 }))

// The migratory status of a person — resident, regularized under the PNRE, of group A or B of the Ley
// 169-14, undocumented — is no sensitive data in the letter of the law, but after the Sentencia
// TC/0168/13 it says who may be expelled and who lost a nationality: it is treated as one.
const MIGRATORY = ['Residente permanente', 'Residente temporal', 'No residente', 'Regularizado (PNRE)', 'Ley 169-14', 'En trámite', 'Otra']
categorical('DO_CONDICION_MIGRATORIA', 'do-condiciones-migratorias.txt', MIGRATORY, 'Indocumentado')
domain('DO_L3_CONDICION_MIGRATORIA', 'DO_CONDICION_MIGRATORIA',
  byName(['condici[oó]n_?migratoria|estatus_?migratorio|situaci[oó]n_?migratoria|categor[ií]a_?migratoria|tipo_?(de_?)?residencia|regularizado|pnre_?(estado|categor[ií]a)|ley_?169_?14|grupo_?(a|b)_?169|indocumentado|desnacionalizad[oa]|apatrida|ap[aá]trida|migratory_?status|immigration_?status', 0.9]),
  byList([['do-detectar-condiciones-migratorias.txt', [...MIGRATORY, 'residente', 'no residente', 'regularizado', 'pnre', 'indocumentado', 'irregular', 'en trámite', 'refugiado'], 0.7]], { reject: 0.4 }))

// Victims: the Ley 24-97 on violence against women and domestic violence, the Ley 137-03 on human
// trafficking and the Ley 136-03 on children protect their identity.
domain('DO_L3_VICTIMA', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['v[ií]ctima(_?(de_?)?(violencia(_?(de_?g[eé]nero|intrafamiliar|sexual|econ[oó]mica))?|delito|trata|abuso|abuso_?sexual|feminicidio))?|agraviad[oa]|querellante|feminicidio|violencia_?(de_?g[eé]nero|contra_?la_?mujer|intrafamiliar|dom[eé]stica|sexual|econ[oó]mica)|tipo_?(de_?)?violencia|orden_?(de_?)?protecci[oó]n|medidas?_?(de_?)?(protecci[oó]n|coerci[oó]n)|orden_?(de_?)?alejamiento|trata_?(de_?)?personas|abuso_?(infantil|sexual)', 0.9]))

// ── SALUD · Health data (art. 6.10, 75, 76 and 78) ──────────────────────────

domain('DO_SALUD_IDENTIFICADOR', 'DO_CM_ALFANUM',
  byName(
    ['n(o|ro|um|umero)_?(expediente(_?cl[ií]nico)?|hc|historia(_?cl[ií]nica)?|r[eé]cord(_?m[eé]dico)?|ingreso|atenci[oó]n|consulta|referencia_?m[eé]dica|receta|autorizaci[oó]n_?ars)|expediente_?(cl[ií]nico|m[eé]dico)|historia_?cl[ií]nica|r[eé]cord_?m[eé]dico|hc_?(n(o|ro|um|umero))?|registro_?m[eé]dico_?(paciente)?|c[oó]digo_?(paciente|expediente)|id_?paciente|autorizaci[oó]n_?ars', 0.85],
    ['expediente|atenci[oó]n|ingreso|consulta', 0.55],
  ))

// The Seguro Familiar de Salud of the Ley 87-01 is run by the ARS: the public SeNaSa (subsidized and
// contributive regime) and the private ones.
const COVERAGE = ['SeNaSa Subsidiado', 'SeNaSa Contributivo', 'ARS privada', 'Seguro internacional', 'Plan complementario', 'Sin cobertura']
decompose('DO_COBERTURA_SALUD', [
  [FLAG, apply('DO_BANDERA')],
  [String.raw`(\d{1,8})`, DIGITS],
], apply(lookup('DO_COBERTURA', 'do-cobertura-salud.txt', COVERAGE, undefined, 'PRESERVE_LOOKUP_FILE')), 'ARS Humano')
domain('DO_SALUD_COBERTURA', 'DO_COBERTURA_SALUD',
  byName(['cobertura(_?(m[eé]dica|de_?salud))?|seguro_?(m[eé]dico|salud|familiar_?de_?salud)|sfs|ars(_?(nombre|afiliado|actual))?|(nombre|nom|cod|codigo)_?ars|r[eé]gimen(_?(de_?)?(salud|afiliaci[oó]n))?|senasa|aseguradora_?(m[eé]dica|salud)|plan_?(m[eé]dico|de_?salud)', 0.85]),
  byList([['do-detectar-cobertura.txt', [...COVERAGE, 'senasa', 'subsidiado', 'contributivo', 'ars humano', 'ars universal', 'ars palic', 'mapfre salud', 'ars reservas', 'ars futuro', 'ars monumental', 'ars semma', 'ars renacer', 'sin cobertura', 'privado'], 0.8]], { reject: 0.4 }))

const ICD10 = ['I10', 'E11', 'E78', 'J45', 'J06', 'J02', 'J20', 'K29', 'K21', 'K59', 'M54', 'M17', 'M25', 'N39', 'N20', 'R51', 'R10', 'H10', 'H66', 'L23', 'L30', 'B34', 'A09', 'E03', 'E66', 'D50', 'I83', 'K80', 'K40', 'S93', 'S60', 'Z00', 'J30', 'J32', 'G43', 'M79', 'R05']
const ICD10_DECIMAL = ['E11.9', 'E78.5', 'J45.9', 'J06.9', 'J02.9', 'J20.9', 'K29.7', 'K21.9', 'K59.0', 'M54.5', 'M17.9', 'N39.0', 'N20.0', 'R10.4', 'H10.9', 'H66.9', 'L23.9', 'L30.9', 'B34.9', 'A09.9', 'E03.9', 'E66.9', 'D50.9', 'I83.9', 'K80.2', 'K40.9', 'S93.4', 'S60.0', 'Z00.0', 'J30.4', 'J32.9', 'G43.9', 'M79.1']
decompose('DO_DIAGNOSTICO', [
  [String.raw`([A-TV-Za-tv-z]\d{2}\.\d{1,2})`, apply(lookup('DO_CIE10_DECIMAL', 'do-cie10-decimal.txt', ICD10_DECIMAL, undefined, 'PRESERVE_LOOKUP_FILE'))],
  [String.raw`([A-TV-Za-tv-z]\d{2,3}X?)`, apply(lookup('DO_CIE10', 'do-cie10.txt', ICD10, undefined, 'PRESERVE_LOOKUP_FILE'))],
  [FLAG, apply('DO_BANDERA')],
], apply(lookup('DO_DIAGNOSTICO_TEXTO', 'do-diagnosticos.txt', ['Hipertensión arterial', 'Diabetes mellitus tipo 2', 'Asma', 'Lumbalgia', 'Gastritis crónica', 'Faringitis aguda', 'Infección del tracto urinario', 'Migraña', 'Hipotiroidismo', 'Dislipidemia', 'Obesidad', 'Artrosis de rodilla', 'Bronquitis aguda', 'Amigdalitis aguda', 'Dermatitis de contacto', 'Otitis media aguda', 'Esguince de tobillo', 'Conjuntivitis', 'Anemia ferropénica', 'Enfermedad por reflujo gastroesofágico', 'Síndrome de intestino irritable', 'Tendinitis', 'Sinusitis aguda', 'Cefalea tensional', 'Várices', 'Hernia inguinal', 'Litiasis renal', 'Colelitiasis', 'Gastroenteritis aguda', 'Control de salud'])), 'F33.1')
domain('DO_SALUD_DIAGNOSTICO', 'DO_DIAGNOSTICO',
  byName(['diagn[oó]stico[a-z_]*|dx(_?(principal|secundario|ingreso|egreso)[0-9]?)?|cie_?10|cie(_?(10|11|principal))?|(cod|codigo)_?(diagnostico|dx|cie)|impresi[oó]n_?(cl[ií]nica|diagn[oó]stica)|enfermedad(es)?[a-z_]*|patolog[ií]a|comorbilidad(es)?|antecedentes?_?(m[eé]dicos|patol[oó]gicos|cl[ií]nicos|personales)|causa_?(de_?)?(muerte|defunci[oó]n|licencia|hospitalizaci[oó]n|consulta)|motivo_?(de_?)?(consulta|licencia|hospitalizaci[oó]n)|alergias?|diagnos(is|es)|icd_?(10|11)?', 0.85]),
  // 0.5: codes shaped like ICD-10 appear in other catalogs too; the name has to agree.
  byPattern([[String.raw`[A-TV-Za-tv-z]\d{2}(\.\d{1,2}|\d|X)?`, 0.5]], { reject: 0.3 }))

decompose('DO_PROCEDIMIENTO', [[String.raw`(\d{4,6})`, DIGITS]], apply(lookup('DO_PROCEDIMIENTO_TEXTO', 'do-procedimientos.txt', ['Consulta médica general', 'Consulta de emergencia', 'Hemograma completo', 'Glicemia', 'Examen de orina', 'Creatinina', 'Radiografía de tórax', 'Sonografía abdominal', 'Electrocardiograma', 'Control prenatal'])), 'Prueba de carga viral para VIH')
domain('DO_SALUD_PROCEDIMIENTO', 'DO_PROCEDIMIENTO',
  byName(['procedimiento(_?(m[eé]dico|quir[uú]rgico|realizado|autorizado))?|(cod|codigo)_?(procedimiento|prestaci[oó]n|servicio_?salud|simon)|prestaci[oó]n_?(m[eé]dica|de_?salud)|examen_?(ordenado|realizado)|cirug[ií]a(_?realizada)?|intervenci[oó]n_?quir[uú]rgica|medical_?procedure', 0.85]))

const MEDICATIONS = ['Acetaminofén', 'Ibuprofeno', 'Diclofenaco', 'Metformina', 'Glibenclamida', 'Losartán', 'Enalapril', 'Amlodipino', 'Atorvastatina', 'Omeprazol', 'Levotiroxina', 'Amoxicilina', 'Cefalexina', 'Salbutamol', 'Loratadina', 'Hidroclorotiazida', 'Ácido acetilsalicílico', 'Prednisona', 'Azitromicina', 'Sulfato ferroso', 'Ácido fólico', 'Complejo B']
categorical('DO_MEDICAMENTO', 'do-medicamentos.txt', MEDICATIONS, 'Sertralina 50 mg')
domain('DO_SALUD_MEDICAMENTO', 'DO_MEDICAMENTO',
  byName(['medicamentos?(_?(recetado|prescrito|entregado|despachado|nombre|uso))?|f[aá]rmacos?|principio_?activo|receta(_?m[eé]dica)?|prescripci[oó]n(_?medicamento)?|posolog[ií]a|tratamiento_?farmacol[oó]gico|(cod|codigo)_?medicamento|medications?|drugs?_?prescribed', 0.85]),
  byList([['do-detectar-medicamentos.txt', [...MEDICATIONS, 'acetaminofen', 'sertralina', 'fluoxetina', 'escitalopram', 'quetiapina', 'clonazepam', 'alprazolam', 'lorazepam', 'litio', 'metilfenidato', 'risperidona', 'olanzapina', 'haloperidol', 'tenofovir', 'emtricitabina', 'dolutegravir', 'efavirenz', 'insulina', 'warfarina', 'levetiracetam', 'ácido valproico', 'misoprostol', 'levonorgestrel', 'anticonceptivo'], 0.7]], { reject: 0.3 }))

domain('DO_SALUD_TEXTO_CLINICO', 'DO_TEXTO_LIBRE_TODO',
  byName(['anamnesis|evoluci[oó]n(_?(m[eé]dica|cl[ií]nica|enfermer[ií]a))?|historia_?de_?la_?enfermedad|enfermedad_?actual|examen_?f[ií]sico|plan_?(de_?)?(manejo|tratamiento)|indicaciones_?m[eé]dicas|conducta(_?m[eé]dica)?|epicrisis|resumen_?(de_?)?(alta|egreso|atenci[oó]n)|nota_?(m[eé]dica|de_?enfermer[ií]a|cl[ií]nica)|notas?_?(m[eé]dicas|cl[ií]nicas)|triaje(_?texto)?|informe_?(patolog[ií]a|radiolog[ií]a|m[eé]dico)|clinical_?notes?|discharge_?summary', 0.85]),
  byType(STRING(30)))

domain('DO_SALUD_RESULTADO_EXAMEN', 'DO_CM_ALFANUM',
  byName(
    ['resultado_?(del_?)?(examen|prueba|laboratorio|an[aá]lisis|pcr|serolog[ií]a|biopsia|glicemia|citolog[ií]a|papanicolaou)|(examen|prueba|an[aá]lisis)_?(resultado|laboratorio)|glicemia|glucemia|hemoglobina_?glicosilada|hba1c|colesterol|imc|presi[oó]n_?arterial|prueba_?(de_?)?embarazo|toxicol[oó]gico|dopaje|alcoholemia|lab_?results?|test_?results?', 0.8],
    ['resultado|prueba', 0.5],
  ))

// The Ley 135-11 on HIV and AIDS forbids disclosing a person's status and demanding the test for work.
domain('DO_SALUD_VIH', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['vih(_?(estado|resultado|prueba|diagn[oó]stico|positivo))?|hiv|sida|aids|serolog[ií]a_?(vih|hiv)|estado_?serol[oó]gico|carga_?viral|cd4|tar|arv|antirretroviral(es)?|its|ets|infecci[oó]n(es)?_?(de_?)?transmisi[oó]n_?sexual|s[ií]filis|hepatitis_?[bc]|tuberculosis|tb', 0.9]))

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
domain('DO_SALUD_GRUPO_SANGUINEO', ENGINE.BLOOD_TYPE,
  byName(['grupo_?sangu[ií]neo|tipo_?(de_?)?sangre|rh|factor_?rh|gs_?rh|grupo_?rh|abo(_?rh)?|blood_?(type|group)', 0.9]),
  byList([['do-detectar-grupos-sanguineos.txt', [...BLOOD_GROUPS, '0+', '0-', 'a positivo', 'a negativo', 'b positivo', 'b negativo', 'ab positivo', 'ab negativo', 'o positivo', 'o negativo'], 0.9]], { reject: 0.4 }))

// The Ley 5-13 on persons with disabilities; the CONADIS issues the certificate.
const DISABILITIES = ['Física o motora', 'Auditiva', 'Visual', 'Sordoceguera', 'Intelectual', 'Psicosocial', 'Múltiple', 'Ninguna']
categorical('DO_DISCAPACIDAD', 'do-discapacidades.txt', DISABILITIES, 'Trastorno del espectro autista')
domain('DO_SALUD_DISCAPACIDAD', 'DO_DISCAPACIDAD',
  byName(['discapacidad[a-z_]*|(tipo|cod|codigo|categoria)_?discapacidad|persona_?con_?discapacidad|pcd|conadis|certificado_?(de_?)?discapacidad|condici[oó]n_?(de_?)?discapacidad|necesidades_?(educativas_?)?especiales|movilidad_?reducida|disabilit(y|ies)', 0.9]),
  byList([['do-detectar-discapacidades.txt', [...DISABILITIES, 'física', 'motora', 'auditiva', 'sordera', 'visual', 'ceguera', 'intelectual', 'cognitiva', 'psicosocial', 'mental', 'múltiple', 'autismo', 'ninguna', 'no aplica'], 0.6]], { reject: 0.3 }))

categorical('DO_APTITUD_LABORAL', 'do-aptitud-laboral.txt', ['Apto', 'Apto con restricciones', 'No apto', 'Pendiente'], 'No apto temporalmente')
domain('DO_SALUD_OCUPACIONAL', 'DO_APTITUD_LABORAL',
  byName(['aptitud_?(laboral|m[eé]dica)|concepto_?(de_?)?aptitud|examen_?(m[eé]dico_?)?(ocupacional|preempleo|de_?ingreso|de_?retiro|peri[oó]dico)|accidente_?(de_?)?trabajo|enfermedad_?(laboral|profesional|com[uú]n)|riesgos?_?laborales?|idoppril|licencia(_?(m[eé]dica|por_?enfermedad|de_?maternidad|d[ií]as))|d[ií]as_?(de_?)?licencia|incapacidad(_?(m[eé]dica|laboral|d[ií]as|temporal|permanente))?|subsidio_?(por_?)?(enfermedad|maternidad|lactancia)|ausentismo', 0.85]),
  byList([['do-detectar-aptitud-laboral.txt', ['apto', 'no apto', 'apto con restricciones', 'pendiente', 'apto con recomendaciones'], 0.6]], { reject: 0.3 }))

domain('DO_SALUD_REPRODUCTIVA', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['embarazo|embarazada|gestante|gestaci[oó]n|edad_?gestacional|semanas_?(de_?)?gestaci[oó]n|fur|fum|fecha_?[uú]ltima_?(regla|menstruaci[oó]n)|control_?prenatal|prenatal|parto(_?tipo)?|ces[aá]rea|aborto|m[eé]todo_?(de_?)?planificaci[oó]n|planificaci[oó]n_?familiar|anticoncepci[oó]n|anticonceptivo|fertilidad|salud_?(sexual|reproductiva)|pregnan(t|cy)|contracepti(on|ve)', 0.9]))

domain('DO_SALUD_MENTAL', 'DO_CATEGORIA_SUPRIMIDA',
  byName(['salud_?mental|trastorno[a-z_]*|psiqui[aá]tri[a-z_]*|psicol[oó]gi[a-z_]*|depresi[oó]n|ansiedad|suicid[a-z_]*|intento_?(de_?)?suicidio|autolesi[oó]n|consumo_?(de_?)?(sustancias|alcohol|drogas)|adicci[oó]n(es)?|alcoholismo|tabaquismo|mental_?health', 0.9]))

// ── FIN · Financial data (arts. 47 to 69) ───────────────────────────────────

// Credit history is what the SIC — TransUnion and DataCrédito — collect and report: article 64 keeps
// it for 48 months, article 68 drops the "Legal" or "Incobrable" label 12 months after payment.
decompose('DO_HISTORIAL_CREDITICIO', [
  [String.raw`(\d{1,4})`, DIGITS],
  [FLAG, apply('DO_BANDERA')],
], apply(lookup('DO_ESTADO_CREDITO', 'do-estados-credito.txt', ['Al día', 'Atraso de 30 días', 'Atraso de 60 días', 'Atraso de 90 días', 'Atraso de 120 días o más', 'Castigado', 'Legal', 'Incobrable', 'Reestructurado', 'Sin historial crediticio'])), 'Reportado en el buró de crédito')
domain('DO_FIN_HISTORIAL_CREDITICIO', 'DO_HISTORIAL_CREDITICIO',
  byName(['historial_?(crediticio|de_?cr[eé]dito)|bur[oó]_?(de_?)?cr[eé]dito|datacr[eé]dito|transunion|sic_?(reporte|score|consulta)|central_?de_?riesgos?|score(_?(crediticio|interno))?|puntaje_?(de_?)?cr[eé]dito|calificaci[oó]n_?(de_?)?(riesgo|cr[eé]dito|cartera|deudor)|clasificaci[oó]n_?(de_?)?(riesgo|deudor)|d[ií]as_?(de_?)?atraso|d[ií]as_?(de_?)?mora|estado_?(de_?)?(cr[eé]dito|cartera|obligaci[oó]n)|morosidad|moroso|cobro_?compulsivo|credit_?score|credit_?rating', 0.9]))

domain('DO_FIN_DEUDA', ENGINE.CM_NUMERIC,
  byName(['saldo_?(deuda|cr[eé]dito|capital|obligaci[oó]n|cartera|en_?mora|adeudado|pr[eé]stamo|tarjeta)|monto_?(de_?la_?)?(deuda|cuota|obligaci[oó]n|cr[eé]dito|pr[eé]stamo|atraso|mora|desembolsado)|deuda(_?total)?|l[ií]mite_?(de_?)?(cr[eé]dito|tarjeta)|cuota_?mensual|loan_?(amount|balance)|outstanding_?balance|debt', 0.85]),
  byType(NUMBER()))

// Article 66 forbids the bureaus to collect the balances and movements of current and savings
// accounts and the certificates of deposit of a person: they stay with the bank.
domain('DO_FIN_SALDOS_MOVIMIENTOS', ENGINE.CM_NUMERIC,
  byName(['saldo_?(cuenta|ahorros?|corriente|disponible|promedio|dep[oó]sito|certificado|inversi[oó]n)|monto_?(transacci[oó]n|movimiento|retiro|dep[oó]sito|transferencia|certificado)|importe_?(transacci[oó]n|movimiento)|certificado_?(de_?)?(dep[oó]sito|inversi[oó]n)(_?monto)?|dep[oó]sito_?a_?plazo|account_?balance|transaction_?amount', 0.85]),
  byType(NUMBER()))

domain('DO_FIN_INGRESOS', ENGINE.CM_NUMERIC,
  byName(['salario(_?(b[aá]sico|mensual|bruto|neto|nominal|cotizable))?|sueldo(_?(b[aá]sico|mensual|bruto|neto))?|ingresos?(_?(mensuales?|totales?|familiares?|declarados?|netos?))?|remuneraci[oó]n|devengado|honorarios|regal[ií]a(_?pascual)?|bonificaci[oó]n|comisiones|salario_?(cotizable|tss)|ingreso_?(base|familiar)|salary|income|wages?', 0.85]),
  byType(NUMBER()))

domain('DO_FIN_PATRIMONIO', ENGINE.CM_NUMERIC,
  byName(['patrimonio(_?(neto|l[ií]quido))?|activos?_?(totales?)?|valor_?(del_?)?(inmueble|veh[ií]culo|bienes|tasaci[oó]n|fiscal|comercial|catastral)|tasaci[oó]n|aval[uú]o|inversiones|net_?worth', 0.85]),
  byType(NUMBER()))

domain('DO_FIN_PENSION', ENGINE.CM_NUMERIC,
  byName(['pensi[oó]n(_?(monto|mensual|valor|afp|solidaria))?|monto_?(pensi[oó]n|jubilaci[oó]n|beneficio|subsidio|aporte)|valor_?(pensi[oó]n|subsidio|beneficio)|fondo_?(de_?)?pensi[oó]n|cuenta_?(de_?)?capitalizaci[oó]n_?individual|saldo_?afp|cuota_?alimentaria|manutenci[oó]n|pension_?amount', 0.9]),
  byType(NUMBER()))

// Remittances are about a tenth of the economy: the amount says who supports the family from abroad.
domain('DO_FIN_REMESAS', ENGINE.CM_NUMERIC,
  byName(['remesa[a-z0-9_]*|monto_?remesa|env[ií]o_?(de_?)?(dinero|remesa)|receptor_?(de_?)?remesas|recibe_?remesas|remittance[a-z_]*|money_?transfer', 0.9]),
  byType(NUMBER()))

// The Código Tributario (Ley 11-92, art. 47) keeps tax returns confidential.
domain('DO_FIN_TRIBUTARIO', ENGINE.CM_NUMERIC,
  byName(['impuesto_?(pagado|anual|liquidado|a_?pagar)|monto_?(impuesto|isr|itbis|ipi|retenci[oó]n)|isr(_?(anual|mensual|retenido|pagado|a_?pagar))?|itbis_?(pagado|adelantado|a_?pagar)|renta_?(imponible|neta|bruta|neta_?imponible)|base_?imponible|utilidad(es)?(_?(neta|bruta|del_?ejercicio))?|p[eé]rdida(s)?(_?del_?ejercicio)?|retenci[oó]n_?(isr|itbis)|tax_?(paid|amount|due)|taxable_?income', 0.85]),
  byType(NUMBER()))

// Supérate (formerly Progresando con Solidaridad) runs the cash transfers; the SIUBEN classifies
// households by poverty.
const PROGRAMMES = ['Aliméntate', 'Bono Gas Hogar', 'Bonoluz', 'Bono de Estudios (BEEP)', 'Aprende', 'Suplemento Alimenticio', 'Ninguno']
categorical('DO_PROGRAMA_SOCIAL', 'do-programas-sociales.txt', PROGRAMMES, 'Supérate')
domain('DO_FIN_PROGRAMA_SOCIAL', 'DO_PROGRAMA_SOCIAL',
  byName(['programa_?social|beneficiario_?(programa|subsidio|bono|tarjeta)|subsidio(_?(el[eé]ctrico|gas|tipo))?|bono_?(gas|luz|social|escolar)|bonoluz|alim[eé]ntate|sup[eé]rate|tarjeta_?(solidaridad|sup[eé]rate)|siuben(_?(icv|nivel|categor[ií]a))?|icv|[ií]ndice_?(de_?)?calidad_?(de_?)?vida|nivel_?(de_?)?pobreza|transferencia_?(monetaria|condicionada)|ayuda_?(social|estatal)|social_?programme', 0.9]),
  byList([['do-detectar-programas-sociales.txt', [...PROGRAMMES, 'supérate', 'superate', 'aliméntate', 'alimentate', 'bono gas', 'bonoluz', 'beep', 'solidaridad', 'ninguno'], 0.8],
    ['do-detectar-codigos-banderas.txt', ['s', 'n', 'sí', 'no', '1', '2', '3', '4', '5', '6', '7', '8'], 0.3],
  ], { reject: 0.4 }))

const TENURES = ['Propia totalmente pagada', 'Propia pagándose', 'Alquilada', 'Cedida o prestada', 'Otra']
categorical('DO_TENENCIA_VIVIENDA', 'do-tenencia-vivienda.txt', TENURES, 'Ocupada sin título')
domain('DO_FIN_VIVIENDA', 'DO_TENENCIA_VIVIENDA',
  byName(['tenencia_?(de_?)?(la_?)?vivienda|tipo_?(de_?)?tenencia|vivienda_?(propia|alquilada|tipo_?tenencia)|condici[oó]n_?(de_?)?(la_?)?vivienda|ocupaci[oó]n_?vivienda|housing_?tenure', 0.9]),
  byList([['do-detectar-tenencia-vivienda.txt', [...TENURES, 'propia', 'alquilada', 'alquiler', 'prestada', 'cedida', 'sin título'], 0.6]], { reject: 0.3 }))

// ── PENAL · Criminal records and proceedings (art. 77) ──────────────────────

// Article 77: data on criminal offences enter a file only once a trial has been opened. The
// Procuraduría General de la República issues the certificado de no antecedentes penales.
categorical('DO_ANTECEDENTES', 'do-antecedentes.txt', ['No registra antecedentes', 'Registra antecedentes', 'Imputado', 'Condenado', 'Absuelto', 'Archivado', 'Sin información'], 'Condenado por robo en 2019')
domain('DO_PENAL_ANTECEDENTES', 'DO_ANTECEDENTES',
  byName(
    ['antecedentes?(_?(penales|policiales|judiciales))?|certificado_?(de_?)?(no_?)?antecedentes|buena_?conducta|condena(_?(penal|tipo))?|delito(_?(tipo|cometido))?|tipo_?(de_?)?(delito|infracci[oó]n)|infracci[oó]n_?penal|situaci[oó]n_?jur[ií]dica|privad[oa]_?(de_?)?libertad|recluso|interno_?(penitenciario)?|orden_?(de_?)?arresto|imputado|criminal_?record', 0.95],
    ['estado_?(del_?)?proceso|sentencia|fallo', 0.55],
  ))

// Court and prosecution files: the Ministerio Público and the courts number a case by office, year and
// correlative. The office and the year stay; the correlative is masked.
decompose('DO_EXPEDIENTE_JUDICIAL', [
  [String.raw`([A-Za-z]{1,6}\d{0,5})([\s\-])(\d{4})([\s\-])(\d{1,6})`, keep, keep, keep, keep, DIGITS],
  [String.raw`(\d{3,5})([\s\-])(\d{4})([\s\-])(\d{1,6})`, keep, keep, keep, keep, DIGITS],
  [String.raw`(\d{1,6})([\s\-/])(\d{4})`, DIGITS, keep, keep],
], CM, 'NCI-2024-12345')
domain('DO_PENAL_EXPEDIENTE', 'DO_EXPEDIENTE_JUDICIAL',
  byName(
    ['n(o|ro|um|umero)_?(de_?)?(expediente_?(judicial|penal|fiscal)|caso_?(fiscal|penal)|causa|proceso_?(judicial|penal)|denuncia|querella)|expediente_?(judicial|penal|fiscal)|caso_?(fiscal|penal)|causa_?penal|referencia_?(judicial|fiscal)|nci|n[uú]mero_?[uú]nico_?(de_?)?(caso|expediente)', 0.9],
    ['expediente|causa|proceso', 0.5],
  ),
  byPattern([[String.raw`[A-Z]{1,6}\d{0,5}-\d{4}-\d{1,6}`, 0.6], [String.raw`\d{3,5}-\d{4}-\d{1,6}`, 0.6]], { reject: 0.3 }))

// ── Preset ──────────────────────────────────────────────────────────────────

const referenced = JSON.stringify([domains, algorithms.map((x) => x.config)])
const orphans = algorithms.filter((a) => !referenced.includes(`"${a.name}"`))
if (orphans.length) throw new Error(`algorithms nobody uses: ${orphans.map((a) => a.name).join(', ')}`)
const noInput = algorithms.filter((a) => a.input === undefined)
if (noInput.length) throw new Error(`algorithms without a sample input: ${noInput.map((a) => a.name).join(', ')}`)

// The essential pack: identity documents, names, contact, address and birth date. Loading it brings
// these domains and only what they lean on; the extended pack is everything.
const ESSENTIAL = [
  'DO_L1_CEDULA', 'DO_L1_RNC', 'DO_L1_DOCUMENTO_EXTRANJERO', 'DO_L1_PASAPORTE',
  'DO_L1_NOMBRE', 'DO_L1_APELLIDO', 'DO_L1_NOMBRE_COMPLETO', 'DO_L1_EMAIL', 'DO_L1_TELEFONO',
  'DO_L1_DIRECCION', 'DO_L1_DIRECCION_COMPLEMENTO', 'DO_L2_FECHA_NACIMIENTO',
]
const notDomains = ESSENTIAL.filter((name) => !domains.some((d) => d.name === name))
if (notDomains.length) throw new Error(`essential pack names domains the set does not have: ${notDomains.join(', ')}`)

// The version and the day it was built: bump both whenever anything in the set changes, so that
// whoever loaded an older one can see how old it is.
const VERSION = 1
const VERSION_DATE = '2026-12-02'
// Zeros on the left are padding only in the value a column holds — the top of a domain's tree. Inside
// it, a step may read a digit at a fixed position, and an optional zero would shift what it reads.
for (const d of domains) {
  const top = algorithms.find((a) => a.name === d.algorithm)
  if (top?.framework === 'algorithm.plugin.decompose.RegexDecompose') {
    top.config.maskPatterns = top.config.maskPatterns.map(({ regex, actions }) => keepingZeros(regex, actions))
  }
}
const preset = {
  version: VERSION,
  versionDate: VERSION_DATE,
  // Where the law applies, for grouping the list of presets: a region id and the ISO 3166 country code.
  region: 'caribbean',
  country: 'DO',
  name: {
    en: 'Dominican Republic — Ley 172-13 on Personal Data Protection',
    'pt-BR': 'República Dominicana — Ley 172-13 de Proteção de Dados Pessoais',
    es: 'República Dominicana — Ley 172-13 sobre Protección de Datos de Carácter Personal',
  },
  summary: {
    en: 'Discovers and masks Dominican personal data under Law 172-13 on the protection of personal data, which binds public and private databases and excuses consent when a dissociation procedure is applied (art. 27.9): direct identifiers (cédula with a valid Luhn digit and RNC with a valid check digit, passport, names, contact, address, accounts, plates), quasi-identifiers (birth date, municipio, postal code), the sensitive and specially protected data of article 6 — racial and ethnic origin, political opinions and party membership, religious, philosophical and moral convictions, trade-union membership, sexual life and orientation —, the moral and emotional traits and affective life of article 66, migratory status, health, biometric and genetic data, financial data — credit history and the account balances and movements the credit bureaus may not hold — and criminal records.',
    'pt-BR': 'Descobre e mascara dados pessoais dominicanos segundo a Ley 172-13 de proteção de dados pessoais, que vincula bases públicas e privadas e dispensa o consentimento quando se aplica um procedimento de dissociação (art. 27.9): identificadores diretos (cédula com dígito Luhn válido e RNC com dígito verificador válido, passaporte, nomes, contato, endereço, contas, placas), quase-identificadores (data de nascimento, município, código postal), os dados sensíveis e especialmente protegidos do artigo 6 — origem racial e étnica, opiniões políticas e filiação partidária, convicções religiosas, filosóficas e morais, filiação sindical, vida e orientação sexual —, as características morais e emocionais e a vida afetiva do artigo 66, a condição migratória, dados de saúde, biométricos e genéticos, dados financeiros — histórico de crédito e os saldos e movimentos de conta que os birôs de crédito não podem ter — e antecedentes criminais.',
    es: 'Descubre y enmascara datos personales dominicanos según la Ley 172-13 sobre protección de datos de carácter personal, que obliga a las bases de datos públicas y privadas y exime del consentimiento cuando se aplica un procedimiento de disociación (art. 27.9): identificadores directos (cédula con dígito Luhn válido y RNC con dígito verificador válido, pasaporte, nombres, contacto, dirección, cuentas, placas), cuasi-identificadores (fecha de nacimiento, municipio, código postal), los datos sensibles y especialmente protegidos del artículo 6 — origen racial y étnico, opiniones políticas y afiliación partidaria, convicciones religiosas, filosóficas y morales, afiliación sindical, vida y orientación sexual —, las características morales y emocionales y la vida afectiva del artículo 66, la condición migratoria, datos de salud, biométricos y genéticos, datos financieros — historial crediticio y los saldos y movimientos de cuentas que las SIC no pueden tener — y antecedentes penales.',
  },
  profileSet: {
    name: `DO - Ley 172-13 - v${VERSION}`,
    description: 'Ley 172-13 - datos personales y sensibles',
    threshold: 60,
    classifiers: classifiers.map((c) => c.name),
  },
  packs: {
    essential: {
      description: 'Paquete esencial de la Ley 172-13',
      domains: ESSENTIAL,
    },
  },
  classifiers,
  domains,
  algorithms,
  files: [...files.keys()].sort(),
}

// The texts the engine reads must pass as they are: no refused character, a short set description.
const engineProblems = engineTextProblems(preset)
if (engineProblems.length) throw new Error(`texts the engine would refuse:\n  ${engineProblems.join('\n  ')}`)
fs.rmSync(FILES, { recursive: true, force: true })
fs.mkdirSync(FILES, { recursive: true })
for (const [name, lines] of files) fs.writeFileSync(nodePath.join(FILES, name), `${lines.join('\n')}\n`)
fs.writeFileSync(nodePath.join(HERE, 'preset.json'), `${JSON.stringify(preset, null, 2)}\n`)

const small = municipioPlaces.filter((m) => m.small)
const inSmall = small.reduce((a, m) => a + m.population, 0)
console.log(`${domains.length} domains, ${classifiers.length} classifiers, ${algorithms.length} algorithms, ${files.size} files`)
console.log(`municipios: ${small.length} of ${MUNICIPIOS.length} under ${SMALL_PLACE} (${inSmall} people), ${places.names} names generalized, ${places.table.length} table lines, ${codePairs.length} codes`)
