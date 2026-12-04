#!/usr/bin/env node
/**
 * Builds the Nicaraguan pre-configured profile set: preset.json and files/.
 *
 *   node presets/nicaragua-ley-787/build.mjs
 *
 * The set follows the Ley No. 787, Ley de Protección de Datos Personales (La Gaceta 61, 29 March
 * 2012), and its Reglamento, Decreto 36-2012 (La Gaceta 200, 19 October 2012). The law protects
 * natural **and legal** persons (arts. 1 and 3 e) in public and private files (art. 2), counts
 * economic, financial and credit information and criminal records or administrative faults among the
 * sensitive data (art. 3 g), defines the dissociation of data (art. 3 h) and excuses consent and
 * the consent to a transfer when it was applied (arts. 6 b and 13).
 *
 * source/ holds the hand-kept lists — given names, surnames, barrios — and the 153 municipios with
 * their INIDE code, their population estimated for 2023, the location of each one and the code the
 * cédula gives them. Everything in files/ and preset.json is generated from them and from the
 * definitions below — edit here, then build, then run verify.mjs.
 *
 * Structure of the set
 *   L1     direct identifiers      cédula (check letter kept valid) and RUC, company name and RUC of
 *                                  legal persons, passport, residence card, birth records, INSS,
 *                                  driving licence, names, contact, address, accounts, cards, devices,
 *                                  plates, property, free text
 *   L2     quasi-identifiers       birth date, age, sex, municipio and its code, comarca, barrio,
 *                                  postal code, marital status, nationality, occupation, employer,
 *                                  education
 *   L3     sensitive data          art. 3 g: racial and ethnic origin — indigenous and Afro-descendant
 *                                  peoples and their mother tongue —, political affiliation and
 *                                  opinion, religious, philosophical and moral creed, trade unions,
 *                                  sexual life and orientation, and what may lead to discrimination:
 *                                  gender identity, physical traits, biometric and genetic data,
 *                                  migratory status, victims
 *   SALUD  health data             art. 3 g and 8 b: clinical record, coverage, ICD-10, procedures,
 *                                  medicines, HIV, disability, occupational, reproductive and mental
 *                                  health
 *   FIN    financial data          art. 3 g: credit history, debt, balances and movements, income,
 *                                  assets, pensions, remittances, taxes, social programmes, housing
 *   PENAL  criminal records        art. 3 g and 8 a: criminal records, court files and administrative
 *                                  faults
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
  description: 'Nombre de la columna y variantes usadas en sistemas nicaragüenses.',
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
const BARRIOS = unique(readLines('barrios.txt'))
// Short words that are also common Spanish or English words are masked like any name, but a column
// of them is not evidence of names.
const NOT_DETECTED = ['Luna', 'Rosa', 'Mora', 'Flor', 'Gloria', 'Esperanza', 'Mercedes', 'Dolores', 'Rosario', 'Socorro', 'Concepción', 'Guadalupe', 'Amparo', 'Santos', 'Natividad', 'Valle', 'Vega', 'Palma', 'Laguna', 'Prado', 'Bravo', 'Gallo', 'Mena', 'Rayo', 'Lira', 'Selva', 'Corea', 'Taylor', 'Brown', 'Wright', 'Hunter', 'Bent', 'Downs', 'Hooker', 'Martin', 'Thomas', 'Lee', 'Silva', 'Martina', 'Paula', 'Reyna', 'Mercado', 'Sevilla', 'Granera']
const DETECTABLE = (list) => list.filter((w) => fold(w).length > 3 && !NOT_DETECTED.includes(w))

// INIDE code, name, department code and name, location, population (2023 estimate), cédula code,
// other spellings.
const MUNICIPIOS = readLines('municipios.tsv').map((line) => {
  const [code, name, departmentCode, department, lat, lon, population, cedulaCode, aliases = ''] = line.split('\t')
  return { code, name, departmentCode, department, lat: Number(lat), lon: Number(lon), population: Number(population), cedulaCode, aliases: aliases.trim() ? aliases.trim().split(',') : [] }
})
if (MUNICIPIOS.length !== 153) throw new Error(`expected the 153 municipios, found ${MUNICIPIOS.length}`)
for (const m of MUNICIPIOS) if (!/^\d{4}$/.test(m.code) || m.code.slice(0, 2) !== m.departmentCode || !/^\d{3}$/.test(m.cedulaCode) || Number.isNaN(m.lat) || !(m.population > 0)) throw new Error(`${m.name}: bad code, location or population`)
if (new Set(MUNICIPIOS.map((m) => m.cedulaCode)).size !== 153) throw new Error('two municipios share a cédula code')
const DEPARTMENTS = unique(MUNICIPIOS.map((m) => m.department))
if (DEPARTMENTS.length !== 17) throw new Error(`expected 15 departamentos and 2 regiones autónomas, found ${DEPARTMENTS.length}`)

// ── Shared algorithms ───────────────────────────────────────────────────────

// Vowels map to vowels and consonants to consonants, so a masked document number keeps its
// structure; digits map to digits. Separators are in no group and stay. minMaskedPositions 0 lets
// a placeholder such as "N/A" through instead of failing the row.
algorithm('NI_CM_ALFANUM', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789', 'AEIOU', 'BCDFGHJKLMNPQRSTVWXYZ', 'aeiou', 'bcdfghjklmnpqrstvwxyz', 'ÁÉÍÓÚÜ', 'áéíóúü'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, 'C01234567')
// Digits only: the hyphens of a cédula or a phone stay.
algorithm('NI_CM_DIGITOS', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, '1234567')
// Hex letters form their own group, so a MAC, UUID or IPv6 stays valid hex.
algorithm('NI_CM_HEX', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789', 'abcdef', 'ABCDEF', 'ghijklmnopqrstuvwxyz', 'GHIJKLMNOPQRSTUVWXYZ'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, '3c:22:fb:9a:10:e4')
decompose('NI_REDACTAR', [['(.+)', { type: 'REDACT', redactCharacter: 'X' }]], keep, 'clave123')
lookup('NI_SUPRIMIR', 'ni-sin-informacion.txt', ['Sin información'], 'Trastorno depresivo recurrente', 'PRESERVE_LOOKUP_FILE')

// Yes/no columns keep their vocabulary: a CHAR(1) S/N stays S/N.
decompose('NI_BANDERA', [
  [String.raw`(?i)(s[ií]|no)`, apply(lookup('NI_BANDERA_SI_NO', 'ni-bandera-si-no.txt', ['Sí', 'No']))],
  ['(?i)(true|false)', apply(lookup('NI_BANDERA_TRUE_FALSE', 'ni-bandera-true-false.txt', ['true', 'false']))],
  ['(?i)(yes)', apply(lookup('NI_BANDERA_YES_NO', 'ni-bandera-yes-no.txt', ['Yes', 'No']))],
  ['(?i)([sn])', apply(lookup('NI_BANDERA_S_N', 'ni-bandera-s-n.txt', ['S', 'N']))],
  ['(?i)([yx])', apply(lookup('NI_BANDERA_Y_N', 'ni-bandera-y-n.txt', ['Y', 'N']))],
  ['([01])', apply(lookup('NI_BANDERA_0_1', 'ni-bandera-0-1.txt', ['0', '1']))],
], keep, 'S')

const FLAG = String.raw`(?i)(s[ií]|no|true|false|yes|[snyx01])`
/**
 * A categorical attribute: flags stay flags, numeric codes are replaced by another code of `codes`
 * (or get other digits), and any other value is replaced by one from `values` — or suppressed, when
 * no list is given.
 */
function categorical(name, fileName, values, input, codes) {
  const replacement = values ? lookup(`${name}_LISTA`, fileName, values) : 'NI_SUPRIMIR'
  const code = codes ? apply(lookup(`${name}_CODIGO`, fileName.replace(/\.txt$/, '-codigos.txt'), codes)) : apply('NI_CM_ALFANUM')
  // A code that goes through a lookup is looked up without the zeros on the left, which stay.
  const pattern = codes ? [String.raw`(0*)([1-9]\d{0,5}|0)`, keep, code] : [String.raw`(\d{1,6})`, code]
  return decompose(name, [[FLAG, apply('NI_BANDERA')], pattern], apply(replacement), input)
}
categorical('NI_CATEGORIA_SUPRIMIDA', null, null, 'Trastorno depresivo recurrente')
const CM = apply('NI_CM_ALFANUM')
const DIGITS = apply('NI_CM_DIGITOS')

// ── L2 · Where people live ──────────────────────────────────────────────────
//
// The 15 departamentos and the two regiones autónomas of the Costa Caribe hold 153 municipios. By the
// estimate the INIDE published for 2023, 69 of them have fewer than 20,000 inhabitants and the
// smallest under 3,000. A birth date, a sex and one of those municipios point at a handful of people.
// A small municipio becomes the nearest one of at least 20,000 in the same departamento; every
// departamento is far above the threshold and stays.

const distance = (a, b) => {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}
const SMALL_PLACE = 20000
const nearest = (place, candidates) => candidates.reduce((best, x) => (distance(place, x) < distance(place, best) ? x : best))
// A departamento without a municipio of 20,000 would be stood for by its largest one.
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
// With the departamento, as systems write it to tell homonyms apart: "San Isidro - Matagalpa".
const SEPARATORS = [[' - ', ''], [', ', ''], [' (', ')'], ['/', ''], ['-', '']]

/**
 * The generalization table. `places` carry name, departamento, `small` and `to` — the place they
 * become. A name shared by several places is generalized only when all of them are small, to the
 * fate of the most populous; written with the departamento, the same rule applies inside it.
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
cleansing('NI_MUNICIPIO', 'ni-municipios-generalizados.txt', places.table, 'Dipilto', '|')

// Codes of the Instituto Nacional de Información de Desarrollo: two digits for the departamento and
// two for the municipio, 0505 to 9345.
const codePairs = municipioPlaces.filter((m) => m.small).map((m) => [m.code, m.to.code])
codeCleansing('NI_CODIGO_MUNICIPIO', 'ni-codigos-municipio-generalizados.txt', codePairs, '0530', '|')

// ── Check characters computed by lookup tables ──────────────────────────────
//
// The letter of the cédula is a remainder modulo 23 written as a letter, and no framework writes a
// letter. So the set computes it the way the Spain set computes the letter of the DNI: a **state** —
// the remainder so far, two digits — is put in front of the value and travels right one character at
// a time. Each step is a Regex Decompose that hands three characters, "state + next character", to a
// Data Cleansing whose table answers "next character + new state". A step that finds no line for its
// window — because the state has already reached the end — leaves the value as it is, so one chain
// serves the compact and the written forms. At the end a last table turns the remainder into the
// letter.

const pad = (n, width) => String(n).padStart(width, '0')
const SPACE = '_'
/** Turns the spaces of a value into `_` and back: a Data Cleansing table cannot hold a space. */
function spaces(name, from, to, input) {
  const other = from === ' ' ? String.raw`[^\s]*` : `[^${from}]*`
  const sep = from === ' ' ? String.raw`(\s)` : `(${from})`
  const patterns = []
  for (let n = 6; n >= 1; n--) {
    const regex = [`(${other})`, ...Array.from({ length: n }, () => `${sep}(${other})`)].join('')
    patterns.push([regex, keep, ...Array.from({ length: n }, () => [redactAs(to), keep]).flat()])
  }
  return decompose(name, patterns, keep, input)
}
const markSpaces = (v) => v.replace(/\s/g, SPACE)
const restoreSpaces = (v) => v.replaceAll(SPACE, ' ')

/** Rightward steps: `state + character → character + state'`. */
function stateTable(name, fileName, modulus, width, next, alphabet, input) {
  const pairs = []
  for (let s = 0; s < modulus; s++) {
    for (const c of alphabet) {
      const t = next(s, c)
      if (t !== undefined) pairs.push([`${pad(s, width)}${c}`, `${c}${pad(t, width)}`])
    }
  }
  return cleansing(name, fileName, pairs, input)
}
const rowsCache = new Map()
function tableRows(name) {
  if (!rowsCache.has(name)) {
    const fileName = algorithms.find((a) => a.name === name).config.lookupFile.uri.replace('preset-file://', '')
    rowsCache.set(name, new Map(files.get(fileName).map((line) => line.split(','))))
  }
  return rowsCache.get(name)
}
/** One step that hands the window at position `k` to `table`: [build the algorithm, run it here]. */
const stepAt = (name, k, width, table) => [
  (input) => decompose(name, [[`(.{${k}})(.{${width + 1}})(.*)`, keep, apply(table), keep]], keep, input),
  (value) => {
    const row = tableRows(table).get(value.slice(k, k + width + 1))
    return row === undefined || value.length < k + width + 1 ? value : value.slice(0, k) + row + value.slice(k + width + 1)
  },
]
/**
 * A chain built stage by stage, each stage run here on the example as it is built: with the masking
 * taken as the identity, a chain must hand a valid example back unchanged.
 */
function pipeline(name, example, stages) {
  let value = example
  const steps = []
  for (const [build, run] of stages) {
    steps.push(build(value))
    value = run(value)
  }
  chain(name, steps, example)
  return value
}

// ── L1 · Cédula and RUC ─────────────────────────────────────────────────────
//
// The cédula de identidad of the Consejo Supremo Electoral is fourteen characters, written
// `001-150385-0012K`: three digits for the municipio where the birth was registered (Ley 152, Ley de
// Identificación Ciudadana), six for the birth date as day, month and year, four of sequence among
// those born the same day in the same municipio, and a check **letter**: the thirteen digits read as
// one number, modulo 23, in the alphabet ABCDEFGHJKLMNPQRSTUVWXY. It is also the RUC of a natural
// person, and the key of most records.
//
// Masking it changes everything that points at the person and keeps it a cédula:
// - the municipio code becomes another code of the same block. The codes were given by departamento
//   when the cédula was created (001–009 Managua, 041–048 Carazo, 081–093 Chinandega…), so the block
//   keeps the old departamento and nothing finer. A Numeric Mapping per block is one to one, so two
//   people never collide on it; 888 — born abroad — stays.
// - the day (01 to 28) and the month move within their ranges: any day up to 28 exists in every
//   month. Days 29 to 31 and their month stay. The year stays, and with it the age.
// - the four digits of sequence are mapped.
// - the letter is recomputed.
const CEDULA_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXY'
const cedulaLetter = (digits) => CEDULA_LETTERS[Number(BigInt(digits) % 23n)]
const CEDULA_BLOCKS = [[1, 9], [41, 48], [81, 93], [121, 130], [161, 166], [201, 204], [241, 248], [281, 291], [321, 329], [361, 366], [401, 409], [441, 454], [481, 493], [521, 526], [561, 570], [601, 629]]
for (const m of MUNICIPIOS) if (!CEDULA_BLOCKS.some(([lo, hi]) => Number(m.cedulaCode) >= lo && Number(m.cedulaCode) <= hi)) throw new Error(`${m.name}: cédula code ${m.cedulaCode} in no block`)
decompose('NI_CEDULA_MUNICIPIO', CEDULA_BLOCKS.map(([lo, hi]) => [
  `(${Array.from({ length: hi - lo + 1 }, (_, i) => pad(lo + i, 3)).join('|')})`,
  apply(algorithm(`NI_CEDULA_MUNICIPIO_${pad(lo, 3)}`, 'characterMapping.NumericMapping', { minValue: lo, maxValue: hi }, pad(lo, 3))),
]), keep, '001')
algorithm('NI_DIA', 'characterMapping.NumericMapping', { minValue: 1, maxValue: 28 }, '15')
algorithm('NI_MES', 'characterMapping.NumericMapping', { minValue: 1, maxValue: 12 }, '03')
const SEQUENCE = apply(fixedWidth('NI_CM_DIGITOS'))
// The thirteen digits, with or without the letter after them.
const cedulaBody = (letter) => [
  [String.raw`(\d{3})([\s\-]?)(0[1-9]|1\d|2[0-8])(0[1-9]|1[0-2])(\d{2})([\s\-]?)(\d{4})${letter ? '([A-Za-z])' : ''}`, apply('NI_CEDULA_MUNICIPIO'), keep, apply('NI_DIA'), apply('NI_MES'), keep, keep, SEQUENCE, ...(letter ? [keep] : [])],
  [String.raw`(\d{3})([\s\-]?)(\d{6})([\s\-]?)(\d{4})${letter ? '([A-Za-z])' : ''}`, apply('NI_CEDULA_MUNICIPIO'), keep, keep, keep, SEQUENCE, ...(letter ? [keep] : [])],
]
const cedulaExample = (digits = '0011503850012') => `${digits.slice(0, 3)}-${digits.slice(3, 9)}-${digits.slice(9)}${cedulaLetter(digits)}`

const CEDULA_STEP = stateTable('NI_CEDULA_PASO', 'ni-cedula-paso.txt', 23, 2, (s, c) => {
  if (/\d/.test(c)) return (s * 10 + Number(c)) % 23
  if (c === '-' || c === SPACE) return s
  return undefined
}, [...'0123456789-', SPACE], '00-')
const CEDULA_LETTER = cleansing('NI_CEDULA_LETRA_TABLA', 'ni-cedula-letra.txt',
  Array.from({ length: 23 }, (_, s) => [[`${pad(s, 2)}~`, CEDULA_LETTERS[s]], [`${pad(s, 2)}^`, CEDULA_LETTERS[s].toLowerCase()]]).flat(), '14~')
function cedulaChain() {
  // Fifteen characters before the letter in the written form: as many steps.
  const POSITIONS = 15
  return pipeline('NI_CEDULA_VALIDA', cedulaExample(), [
    [(input) => decompose('NI_CEDULA_CUERPO', cedulaBody(true), keep, input), (v) => v],
    [(input) => spaces('NI_CEDULA_MARCAR', ' ', SPACE, input), markSpaces],
    // A state of 00 goes in front of the first digit, and the old letter becomes a marker: `~` for
    // upper case, `^` for lower case.
    [(input) => decompose('NI_CEDULA_PREPARAR', [...'0123456789'].flatMap((c) => [
      [`(${c})(.*)([A-Z])`, redactAs(`00${c}`), keep, redactAs('~')],
      [`(${c})(.*)([a-z])`, redactAs(`00${c}`), keep, redactAs('^')],
    ]), keep, input), (v) => `00${v.slice(0, -1)}${/[a-z]$/.test(v) ? '^' : '~'}`],
    ...Array.from({ length: POSITIONS }, (_, k) => stepAt(`NI_CEDULA_PASO_${pad(k, 2)}`, k, 2, CEDULA_STEP)),
    [(input) => decompose('NI_CEDULA_LETRA', [[String.raw`(.*)(\d{2}[~^])`, keep, apply(CEDULA_LETTER)]], keep, input),
      (v) => v.replace(/(\d{2})([~^])$/, (_, s, m) => (m === '~' ? CEDULA_LETTERS[Number(s)] : CEDULA_LETTERS[Number(s)].toLowerCase()))],
    [(input) => spaces('NI_CEDULA_RESTAURAR', SPACE, ' ', input), restoreSpaces],
  ])
}
if (cedulaChain() !== cedulaExample()) throw new Error('cédula: the chain does not give the letter back')

const CEDULA_SHAPE = String.raw`\d{3}[\s\-]?\d{6}[\s\-]?\d{4}[A-Za-z]`
decompose('NI_CEDULA', [
  [`(${CEDULA_SHAPE})`, apply('NI_CEDULA_VALIDA')],
  // Thirteen digits without their letter: the same masking, nothing to recompute.
  ...cedulaBody(false),
], CM, cedulaExample())

// The RUC of the Dirección General de Ingresos has fourteen characters. A natural person's is the
// cédula itself; a legal person's starts with J and thirteen digits, `J0310000001960`. Article 1 of
// the law protects legal persons too, so their RUC is masked as well: the J and the three digits after
// it stay, the other ten are mapped one to one. The DGI publishes no check character for it.
decompose('NI_RUC', [
  [`(${CEDULA_SHAPE})`, apply('NI_CEDULA_VALIDA')],
  [String.raw`([A-Za-z])([\s\-]?)(\d{3})([\s\-]?)(\d{10})`, keep, keep, keep, keep, apply(fixedWidth('NI_CM_DIGITOS'))],
], CM, 'J0310000001960')

// A document column holds cédulas, RUCs and passports: each value goes by its shape.
decompose('NI_DOCUMENTO', [
  [`(${CEDULA_SHAPE})`, apply('NI_CEDULA_VALIDA')],
  [String.raw`([JjEeGgRrNn][\s\-]?\d{3}[\s\-]?\d{10})`, apply('NI_RUC')],
  [String.raw`(\d{3}[\s\-]?\d{6}[\s\-]?\d{4})`, apply('NI_CEDULA')],
], CM, cedulaExample())

const DOC_OWNER = 'cliente|cli|paciente|pac|usuario|afiliado|asegurado|beneficiario|benef|titular|empleado|emp|trabajador|colaborador|alumno|estudiante|deudor|codeudor|fiador|garante|solicitante|propietario|arrendatario|inquilino|conductor|responsable|representante|apoderado|persona|ciudadano|elector|votante|contribuyente|proveedor|socio|conyuge|padre|madre|hijo|familiar|jubilado|pensionado|cotizante'
domain('NI_L1_CEDULA', 'NI_DOCUMENTO',
  byName(
    [`c[eé]dula(_?(de_?)?(identidad(_?ciudadana)?|identificaci[oó]n))?|ced|n(o|ro|um|umero)_?(c[eé]dula|ced|documento|doc|identificaci[oó]n|id(ent)?)|doc_?identidad|numdoc|nrodoc|(${DOC_OWNER})_?(cedula|ced|doc|documento)|(cedula|ced)_?(${DOC_OWNER})`, 0.9],
    ['documento|doc|identificaci[oó]n', 0.6],
  ),
  byType(STRING(13), NUMBER(13)),
  // The letter is not checked by the profiler: the shape — a municipio code, a date, four digits and
  // a letter of the cédula alphabet — is specific enough.
  byPattern([
    [String.raw`\d{3}-(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])\d{2}-\d{4}[A-HJ-NP-Y]`, 0.9],
    [String.raw`\d{3}(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])\d{2}\d{4}[A-HJ-NP-Y]`, 0.85],
  ], { reject: 0.3 }))

domain('NI_L1_RUC', 'NI_RUC',
  byName([`ruc[a-z0-9_]*|n(o|ro|um|umero)_?ruc|registro_?[uú]nico_?(de_?)?contribuyentes?|(${DOC_OWNER})_?ruc|ruc_?(${DOC_OWNER})|id_?tributario|tax_?id|nit`, 0.9]),
  byPattern([
    [String.raw`J\d{13}`, 0.8],
    [String.raw`\d{3}-?\d{6}-?\d{4}[A-HJ-NP-Y]`, 0.5],
  ], { reject: 0.3 }))

// Article 1 protects legal persons as well, and article 3 e) counts as personal data any information
// that identifies one: the name of a company is masked like a person's.
lookup('NI_RAZON_SOCIAL', 'ni-razones-sociales.txt', ['Distribuidora El Güegüense, S.A.', 'Comercial Los Pinos, S.A.', 'Agroexportadora Las Segovias, S.A.', 'Transportes del Pacífico, S.A.', 'Constructora Momotombo, S.A.', 'Industrias Lácteas Chontales, S.A.', 'Café de Altura Jinotega, S.A.', 'Servicios Integrales del Norte, S.A.', 'Farmacia La Esperanza, S.A.', 'Laboratorio Vida Sana, S.A.', 'Hotel Mirador del Lago, S.A.', 'Textiles Xolotlán, S.A.', 'Pesquera Costa Caribe, S.A.', 'Ferretería El Constructor, S.A.', 'Inversiones San Cristóbal, S.A.', 'Panificadora La Espiga, S.A.', 'Despacho Contable Asociados, S.A.', 'Cooperativa Agropecuaria El Progreso, R.L.', 'Asociación Manos Unidas', 'Tabacalera Estelí, S.A.'], 'Cervecería Centroamericana, S.A.', 'PRESERVE_LOOKUP_FILE')
domain('NI_L1_RAZON_SOCIAL', 'NI_RAZON_SOCIAL',
  byName(['raz[oó]n_?social|razonsocial|nombre_?(de_?)?fantas[ií]a|nombre_?(comercial|de_?la_?empresa|empresa)|denominaci[oó]n_?social|nombre_?legal|business_?name|company_?name|legal_?name', 0.85]))

// ── L1 · Other identity documents ───────────────────────────────────────────

// Nicaraguan passports carry a letter and eight digits (`C01234567`).
domain('NI_L1_PASAPORTE', 'NI_DOCUMENTO',
  byName(['pasaporte[a-z0-9_]*|n(o|ro|um|umero)_?pasaporte|passport[a-z0-9_]*', 0.9]),
  byPattern([[String.raw`[A-Z]\d{8}`, 0.5]], { reject: 0.3 }))

// Foreign residents hold a cédula de residencia of the Dirección General de Migración y Extranjería
// (Ley 761); refugees a document of their own.
domain('NI_L1_DOCUMENTO_EXTRANJERO', 'NI_DOCUMENTO',
  byName(['c[eé]dula_?(de_?)?residen(te|cia)|carn[eé]t?_?(de_?)?(residen(te|cia)|extranjer[oa]|migratorio|refugiado)|documento_?(de_?)?extranjer[oa]|doc_?extranjero|residencia_?(n(o|ro|um|umero)|permanente|temporal)|n(o|ro|um|umero)_?(residencia|carnet_?migratorio|expediente_?migratorio)|permiso_?(de_?)?(residencia|trabajo|permanencia)|visa(_?(n(o|ro|um|umero)))?|dgme_?n(o|ro|um|umero)', 0.85]))

// The Registro del Estado Civil de las Personas registers births, marriages and deaths by tomo, folio
// and partida.
domain('NI_L1_ACTA', 'NI_CM_ALFANUM',
  byName(['partida_?(de_?)?(nacimiento|matrimonio|defunci[oó]n|divorcio)(_?(n(o|ro|um|umero)|folio|tomo|libro|a[nñ]o))?|n(o|ro|um|umero)_?(partida|acta)|acta_?(de_?)?(nacimiento|matrimonio|defunci[oó]n|divorcio)|folio_?(partida|acta|libro)|tomo_?(partida|registro)|registro_?(del_?)?estado_?civil|inscripci[oó]n_?(de_?)?(nacimiento|matrimonio|defunci[oó]n)|certificado_?(de_?)?nacimiento', 0.85]))

// The Instituto Nicaragüense de Seguridad Social gives each insured person a number of its own; many
// systems key the insured by the cédula.
decompose('NI_NSS', [
  [`(${CEDULA_SHAPE})`, apply('NI_CEDULA_VALIDA')],
  [String.raw`(\d{3}[\s\-]?\d{6}[\s\-]?\d{4})`, apply('NI_CEDULA')],
], DIGITS, '12345678')
domain('NI_L1_SEGURIDAD_SOCIAL', 'NI_NSS',
  byName(['inss(_?(n(o|ro|um|umero)|asegurado|afiliado|carnet))?|n(o|ro|um|umero)_?(de_?)?(seguridad_?social|inss|asegurado|afiliado|afiliaci[oó]n)|seguridad_?social_?n(o|ro|um|umero)|nss|carnet_?(inss|asegurado)|afiliaci[oó]n_?inss|n(o|ro|um|umero)_?patronal', 0.95]))

// The driving licence of the Policía Nacional (Dirección de Seguridad de Tránsito) is numbered by the
// cédula of its holder.
domain('NI_L1_LICENCIA', 'NI_DOCUMENTO',
  byName(['licencia(_?(de_?)?conduc(ir|cion))?(_?(n(o|ro|um|umero)|tipo|categor[ií]a))?|n(o|ro|um|umero)_?licencia|driver_?licen[cs]e|driving_?licen[cs]e', 0.95]))

// Health workers practise with a registro of the MINSA; lawyers and notaries are incorporated by the
// Corte Suprema de Justicia with a carné; other professions register with their colegio.
domain('NI_L1_REGISTRO_PROFESIONAL', 'NI_CM_ALFANUM',
  byName(['registro_?(sanitario_?)?(m[eé]dico|profesional|minsa)|c[oó]digo_?(minsa|m[eé]dico|profesional)|carn[eé]_?(de_?)?(abogado|notario|csj)|n(o|ro|um|umero)_?(de_?)?(colegiado|colegiatura|carnet_?abogado|registro_?profesional|incorporaci[oó]n)|colegiado(_?(n(o|ro|um|umero)))?|colegiatura|matr[ií]cula_?profesional', 0.85]))

// The Ministerio de Educación gives each student a code; universities a carné.
domain('NI_L1_CODIGO_ESTUDIANTE', 'NI_CM_ALFANUM',
  byName(['c[oó]digo_?(mined|de_?estudiante|de_?alumno|estudiantil)|id_?mined|carn[eé]t?(_?(estudiantil|universitario|estudiante|alumno))|matr[ií]cula(_?(universitaria|estudiante|alumno|escolar))?|n(o|ro|um|umero)_?(de_?)?(matr[ií]cula|carnet)|registro_?acad[eé]mico', 0.8]))

// ── L1 · Names ──────────────────────────────────────────────────────────────

const NOT_A_PERSON = 'producto|prod|item|articulo|empresa|emp|razon|social|comercial|archivo|calle|avenida|barrio|reparto|colonia|comarca|distrito|municipio|departamento|depto|pais|banco|sucursal|agencia|plan|campana|proyecto|servicio|tabla|columna|campo|usuario|host|servidor|dominio|marca|modelo|categoria|tipo|centro|escuela|colegio|liceo|institucion|universidad|curso|materia|documento|doc|unidad|clinica|hospital|inss|seguro|area|dependencia|cargo|sistema|app|aplicacion|grupo|lista|reporte|informe|proceso|evento|tarea|perfil|rol|clase|objeto|cuenta|medicamento|diagnostico|estudio|programa|beneficio|partido|sindicato|religion|etnia|idioma|lugar|sede|local|tienda|pulperia|almacen|proveedor|convenio|contrato|poliza|aseguradora|entidad|organismo|organizacion|parametro|variable|metodo|funcion|indice|job|script|cola|recurso|red|dispositivo|plantilla|imagen|foto|pagina|sitio|modulo|menu|opcion|accion|permiso|concepto|impuesto|moneda|emisor|factura|comprobante|pago|forma|ruta|linea|actividad|rubro|file|table|column|field|user|server|product|company|category|type|school|document|department|system|group|report|role|account|place|store|supplier|contract|device|image|page|module|action|key|label|code|project|city|country|street|bank'
const PERSON_ROLE = 'cliente|cli|paciente|pac|usuario|afiliado|asegurado|beneficiario|benef|titular|empleado|trabajador|colaborador|alumno|estudiante|deudor|codeudor|fiador|garante|solicitante|propietario|arrendatario|inquilino|conductor|responsable|representante|apoderado|persona|ciudadano|contribuyente|madre|padre|conyuge|concubino|contacto|referencia|victima|querellante|imputado|procesado|testigo|medico|docente|socio|heredero|donante|tutor|jubilado|pensionado|cotizante|customer|patient|employee|member|holder|mother|father|spouse|contact|person|student|driver|owner'
const PARTICLES = String.raw`(?i)(de|del|la|las|los|y|e|san|santa|van|von|di|da)`

algorithm('NI_NOMBRE', 'name.Name', {
  lookupFile: { uri: file('ni-nombres.txt', GIVEN_NAMES) },
  maskedValueCase: 'PRESERVE_INPUT', filterAccent: true, inputCaseSensitive: false,
}, 'Yahoska')
algorithm('NI_APELLIDO', 'name.Name', {
  lookupFile: { uri: file('ni-apellidos.txt', SURNAMES) },
  maskedValueCase: 'PRESERVE_INPUT', filterAccent: true, inputCaseSensitive: false,
}, 'Jarquín')
// A word of a name. "de", "del", "la" stay where they are: "María de los Ángeles", "De la Cruz".
decompose('NI_PALABRA_NOMBRE', [[PARTICLES, keep]], apply('NI_NOMBRE'), 'Massiel')
decompose('NI_PALABRA_APELLIDO', [[PARTICLES, keep]], apply('NI_APELLIDO'), 'Obando')
const N = apply('NI_PALABRA_NOMBRE')
const S = apply('NI_PALABRA_APELLIDO')

decompose('NI_NOMBRES', [
  [String.raw`(\S+)`, N],
  [String.raw`(\S+)\s+(\S+)`, N, N],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, N, N, N],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, N, N],
], CM, 'Juan Carlos')
decompose('NI_APELLIDOS', [
  [String.raw`(\S+)`, S],
  [String.raw`(\S+)\s+(\S+)`, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, S, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, S, S, S, S],
], CM, 'De la Rocha Jarquín')
// Nicaraguan order: one or two given names, the father's surname, the mother's surname. Two words are
// a given name and a surname; three, a given name and two surnames; four, two and two. APELLIDOS,
// NOMBRES with a comma.
decompose('NI_NOMBRE_COMPLETO', [
  [String.raw`([^,]+),\s*(.+)`, apply('NI_APELLIDOS'), apply('NI_NOMBRES')],
  [String.raw`(\S+)`, N],
  [String.raw`(\S+)\s+(\S+)`, N, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, N, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, S, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, N, S, S, S],
], CM, 'Juan Carlos Obando Jarquín')
const NAME_WORDS = ['de', 'del', 'la', 'las', 'los', 'y']

domain('NI_L1_NOMBRE', 'NI_NOMBRES',
  byName(
    ['primer_?nombre|segundo_?nombre|tercer_?nombre|nombres?_?(de_?)?pila|pri(mer)?_?nom|seg(undo)?_?nom|nombre_?1|nombre_?2|first_?names?|given_?names?|fname|middle_?names?|nombres(?!_?(completos?|y_?apellidos?|apellidos?))', 0.85],
    [`nombre(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|completo|apellidos?|usuario|corto|largo))|nom(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}))|name(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|full|complete|last|first))`, 0.5],
  ),
  byList([['ni-detectar-nombres.txt', [...DETECTABLE(GIVEN_NAMES), ...NAME_WORDS], 0.7]], { tokenize: true, reject: 0.3 }))

domain('NI_L1_APELLIDO', 'NI_APELLIDOS',
  byName(['apellidos?|primer_?apellido|segundo_?apellido|apellido_?(1|2|paterno|materno|casada|de_?casada)|ape_?(1|2)|last_?names?|surnames?|family_?names?|lname', 0.85]),
  byList([['ni-detectar-apellidos.txt', [...DETECTABLE(SURNAMES), ...NAME_WORDS], 0.7]], { tokenize: true, reject: 0.3 }))

domain('NI_L1_NOMBRE_COMPLETO', 'NI_NOMBRE_COMPLETO',
  byName(
    [`nombres?_?(completos?|y_?apellidos?|apellidos?)|apellidos?_?(y_?)?nombres?|nombre_?(del_?|de_?la_?)?(${PERSON_ROLE})|(${PERSON_ROLE})_?(nombre|nom)|nom_?(${PERSON_ROLE})|nombre_?(madre|padre|tutor|conyuge|concubino|contacto_?emergencia|referencia)|full_?name|person_?name`, 0.9],
    ['madre|padre|tutor|conyuge|concubin[oa]|representante_?legal|apoderado|fiador|garante|beneficiario|heredero|titular|referencia_?(personal|familiar)', 0.6],
    // A bare NOMBRE holds a given name or a full name: the values decide between the two domains.
    [`nombre(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|completo|apellidos?|usuario|corto|largo))|nom(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}))|name(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|full|complete|last|first))`, 0.5],
  ),
  // 0.65: a full name found word by word reaches the threshold without the column name, and a
  // single word still goes to the given-name or surname domain, at 0.7.
  byList([['ni-detectar-nombres.txt', [...DETECTABLE(GIVEN_NAMES), ...NAME_WORDS], 0.65], ['ni-detectar-apellidos.txt', [...DETECTABLE(SURNAMES), ...NAME_WORDS], 0.65]], { tokenize: true, reject: 0.3 }))

// ── L1 · Contact ────────────────────────────────────────────────────────────

decompose('NI_EMAIL', [
  // The top-level domain becomes .test, reserved for tests: a masked address can never deliver.
  [String.raw`([^@\s]+)@([^@\s]+)\.([A-Za-z]{2,24}(?:\.[A-Za-z]{2})?)`, CM, CM, redactAs('test')],
], CM, 'massiel.jarquin@gmail.com')
domain('NI_L1_EMAIL', 'NI_EMAIL',
  byName(['e_?mail[a-z0-9_]*|mail[a-z0-9_]*|correo(_?electr[oó]nico)?[a-z0-9_]*|dir_?correo|direcci[oó]n_?(de_?)?correo|direcci[oó]n_?electr[oó]nica', 0.85]),
  byType(STRING(5)),
  byPattern([[String.raw`[\p{L}\p{N}._%+'\-]+@[\p{L}\p{N}.\-]+\.[A-Za-z]{2,24}`, 1]], { reject: 0.2 }))

// Eight digits after the country code 505: fixed lines start with 2, mobiles with 5, 7 or 8 —
// `2266 1234`, `8888-1234`, `+505 8765 4321`. The country code and the first digit stay; the other
// seven are mapped.
decompose('NI_TELEFONO', [
  [String.raw`(\+?\(?505\)?[\s\-.]?)([2578])(\d{3})([\s\-.]?)(\d{4})`, keep, keep, DIGITS, keep, DIGITS],
  [String.raw`([2578])(\d{3})([\s\-.]?)(\d{4})`, keep, DIGITS, keep, DIGITS],
], DIGITS, '8888-1234')
domain('NI_L1_TELEFONO', 'NI_TELEFONO',
  byName(['tel|tel[eé]fono[a-z0-9_]*|tel_?(fijo|casa|domicilio|oficina|trabajo|contacto|celular|m[oó]vil)|celular[a-z0-9_]*|cel|m[oó]vil|whats_?app|n(o|ro|um|umero)_?(tel|tel[eé]fono|celular|cel|contacto)|fax|phone[a-z0-9_]*|mobile[a-z0-9_]*', 0.85]),
  // Eight digits starting with 2, 5, 7 or 8 are also many codes: only the country code or the
  // usual hyphen makes them a phone. Fixed lines start with 22 to 27, so `2019-1234` — a year and a
  // correlative — is no phone.
  byPattern([
    [String.raw`\+?\(?505\)?[\s\-.]?[2578]\d{3}[\s\-.]?\d{4}`, 0.9],
    [String.raw`(2[2-9]|[578]\d)\d{2}[\-\s]\d{4}`, 0.7],
    [String.raw`(2[2-9]|[578]\d)\d{6}`, 0.4],
  ], { reject: 0.3 }))

// Nicaraguan addresses are given by landmarks more than by street numbers: "De la Rotonda El Güegüense
// 2 cuadras al sur, 1 c. abajo", "Del Colegio Teresiano 1 c. al lago, casa #12". The whole line
// becomes a fictitious one, in the same style.
const LANDMARKS = ['la Rotonda El Güegüense', 'la Rotonda Rubén Darío', 'la Rotonda Bello Horizonte', 'la Rotonda Centroamérica', 'el Parque Central', 'la Iglesia Católica', 'la Iglesia El Calvario', 'el Colegio Teresiano', 'el Hospital Militar', 'el Hospital Lenín Fonseca', 'el Mercado Oriental', 'el Mercado Roberto Huembes', 'el Estadio Nacional', 'la UNI', 'la UCA', 'el Banco Central', 'la Alcaldía', 'el Puente El Edén', 'los Semáforos de Villa Fontana', 'el Gimnasio Alexis Argüello', 'la gasolinera Puma', 'el antiguo cine González', 'donde fue la Pepsi', 'el Centro de Salud', 'la Escuela Normal', 'el Parque de Ferias', 'la Terminal de Buses', 'el Cementerio']
const DIRECTIONS = ['al norte', 'al sur', 'al este', 'al oeste', 'al lago', 'a la montaña', 'arriba', 'abajo']
lookup('NI_DIRECCION', 'ni-direcciones.txt', (() => {
  const random = seeded(787)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const num = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1))
  const towns = largeMunicipios.map((m) => m.name)
  // "De el" contracts to "Del", and one block is "1 cuadra".
  const from = (landmark) => (landmark.startsWith('el ') ? `Del ${landmark.slice(3)}` : `De ${landmark}`)
  const blocks = (n) => `${n} ${n === 1 ? 'cuadra' : 'cuadras'}`
  const out = new Set()
  while (out.size < 4000) {
    const r = random()
    if (r < 0.35) out.add(`${from(pick(LANDMARKS))} ${blocks(num(1, 5))} ${pick(DIRECTIONS)}, ${pick(BARRIOS)}, ${pick(towns)}`)
    else if (r < 0.55) out.add(`${from(pick(LANDMARKS))} ${num(1, 3)} c. ${pick(DIRECTIONS)}, ${num(1, 2)} c. ${pick(DIRECTIONS)}, casa #${num(1, 120)}`)
    else if (r < 0.7) out.add(`${pick(BARRIOS)}, casa N.° ${num(1, 400)}, ${pick(towns)}`)
    else if (r < 0.85) out.add(`Km ${num(4, 40)} Carretera a ${pick(['Masaya', 'León', 'Sébaco', 'Granada', 'Chinandega', 'Tipitapa', 'El Rama'])}, ${num(100, 900)} varas ${pick(DIRECTIONS)}`)
    else out.add(`Residencial ${pick(BARRIOS)}, casa ${pick(['A', 'B', 'C', 'D', 'E', 'F'])}-${num(1, 60)}`)
  }
  return [...out]
})(), 'De la Rotonda El Güegüense 2 cuadras al sur, 1 c. abajo, Bolonia, Managua', 'PRESERVE_LOOKUP_FILE')
domain('NI_L1_DIRECCION', 'NI_DIRECCION',
  byName(['(?<!(mac|ip|e_?mail|web|url|correo)_?)direcci[oó]n(?!_?(ip|mac|email|e_?mail|correo|electr[oó]nica|web|url|tipo|id|general|regional|departamental))[a-z0-9_]*|domicilio[a-z0-9_]*|dom_?(residencia|particular|laboral|cliente)|residencia|lugar_?(de_?)?residencia|se[nñ]as(_?(domicilio|direcci[oó]n))?|(?<!(mac|ip|e_?mail|web|url)_?)address(?!_?(ip|mac|email|e_?mail|web|url|type|id))[a-z0-9_]*', 0.8]),
  byType(STRING(6)),
  byPattern([
    // "… 2 cuadras al sur", "1 c. abajo", "75 vrs. al lago": a landmark and a distance.
    [String.raw`(?i).{0,80}?\d+(\s?1/2|\s?y\s?media)?\s*(cuadras?|cdas?\.?|c\.|vrs\.?|varas|mts\.?|metros)\s+(al\s+)?(norte|sur|este|oeste|lago|monta[nñ]a|arriba|abajo|oriente|poniente|xolotl[aá]n).*`, 0.85],
    [String.raw`(?i).*\b(barrio|bo\.|reparto|rpto\.?|colonia|col\.|residencial|resid\.?|urbanizaci[oó]n|urb\.?|comarca|villa)\s+[a-záéíóúñü0-9.' ]{2,40}.*(casa|cs\.?|lote|n\.?\s?°|no\.|#)\s*[a-z0-9\-]{1,6}.*`, 0.75],
    [String.raw`(?i)k(m|il[oó]metro)\.?\s*\d{1,3}([.,]\d)?\s+(carretera|camino|pista).*`, 0.7],
  ], { reject: 0.2 }))

domain('NI_L1_DIRECCION_COMPLEMENTO', 'NI_CM_ALFANUM',
  byName(['manzana|mz|edificio|edif|bloque|apartamento|apto|local|nivel(?!_?(educativo|acad[eé]mico|de_?estudios|escolaridad))|piso|torre|casa_?(n(o|ro|um|umero))?|n(o|ro|um|umero)_?(casa|puerta|apartamento|apto|edificio|lote)|lote|complemento(_?direcci[oó]n)?|punto_?(de_?)?referencia|referencia_?(de_?)?(direcci[oó]n|domicilio|ubicaci[oó]n)', 0.7]))

// ── L1 · Banking and payments ───────────────────────────────────────────────

// The Banco Central's account standard of 2018 gives every account an IBAN of 28 characters: NI, two
// check digits, the bank in four letters and twenty digits. The plugin's IBAN algorithm masks the
// account — twenty characters of the compact form, twenty-four of the printed one — and recomputes the
// two IBAN check digits.
algorithm('NI_IBAN_COMPACTO', 'iban.IBAN', { validateInput: false, numCharsToMask: 20 }, 'NI45BAPR00000013000003558124')
algorithm('NI_IBAN_IMPRESO', 'iban.IBAN', { validateInput: false, numCharsToMask: 24 }, 'NI45 BAPR 0000 0013 0000 0355 8124')
decompose('NI_CUENTA', [
  [String.raw`(?i)(NI\d{2}[A-Z]{4}\d{20})`, apply('NI_IBAN_COMPACTO')],
  [String.raw`(?i)(NI\d{2} [A-Z]{4} \d{4} \d{4} \d{4} \d{4} \d{4})`, apply('NI_IBAN_IMPRESO')],
], DIGITS, '100123456')
domain('NI_L1_CUENTA_BANCARIA', 'NI_CUENTA',
  byName(['cuenta_?(bancaria|banco|corriente|ahorros?|n[oó]mina|sueldo|abono|dep[oó]sito|destino|origen)|n(o|ro|um|umero)_?(de_?)?(cuenta|cta)|nro_?cta|num_?cta|cta_?(cte|corriente|ahorros?|bancaria)|iban|account_?(no|num|number)|bank_?account', 0.85]),
  // An account number has no shape of its own; only an IBAN does, and a column of plain numbers is not rejected for it.
  byPattern([[String.raw`NI\d{2}\s?[A-Z]{4}(\s?\d{4}){5}`, 0.9]], { reject: 0 }))

// Payment Card fails a row that has no digits to mask; only values shaped like a card reach it.
decompose('NI_TARJETA', [[String.raw`(\d[\d\s\-]{11,22}\d)`, apply(ENGINE.CREDIT_CARD)]], keep, '4162 0935 0038 1234')
domain('NI_L1_TARJETA', 'NI_TARJETA',
  byName(['tarjeta(_?(cr[eé]dito|d[eé]bito|n(o|ro|um|umero)))?|n(o|ro|um|umero)_?tarjeta|pan|card_?(no|num|number)|credit_?card|tc_?(numero|num|nro)', 0.85]),
  // An IMEI is 15 Luhn-valid digits too: 15-digit cards are American Express (34, 37), and cards start
  // at 13 digits. 0.9, not 1, so that a column name still wins.
  byPattern([[String.raw`3[47]\d{13}|[1-9]\d{12,13}|[1-9]\d{15,18}`, 0.9, { checksum: 'LUHN', clean: String.raw`[\s\-]` }]], { reject: 0.3 }))

// ── L1 · Network, devices, vehicles, property ───────────────────────────────

algorithm('NI_OCTETO', 'characterMapping.NumericMapping', { minValue: 1, maxValue: 254 }, '10')
decompose('NI_IP', [
  [String.raw`(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})`, apply('NI_OCTETO'), apply('NI_OCTETO'), apply('NI_OCTETO'), apply('NI_OCTETO')],
], apply('NI_CM_HEX'), '186.77.205.12')
domain('NI_L1_IP', 'NI_IP',
  byName(['ip|ip_?(address|addr|origen|destino|cliente|usuario|acceso|login|remota|publica)|direcci[oó]n_?ip|dir_?ip|ipv[46]|remote_?addr(ess)?|client_?ip|host_?ip', 0.85]),
  byPattern([
    [String.raw`((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)`, 1],
    [String.raw`[0-9A-Fa-f]{1,4}(:[0-9A-Fa-f]{0,4}){2,7}`, 0.9],
  ], { reject: 0.3 }))

domain('NI_L1_DISPOSITIVO', 'NI_CM_HEX',
  byName(['imei|imsi|iccid|mac|mac_?address|direcci[oó]n_?mac|device_?(id|uuid|serial)|id_?(dispositivo|equipo|celular)|serial_?(equipo|celular|dispositivo)|advertising_?id|idfa|gaid|session_?id|id_?sesi[oó]n', 0.8]),
  byPattern([
    [String.raw`([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}`, 1],
    [String.raw`\d{15}`, 0.8, { checksum: 'LUHN' }],
  ], { reject: 0.3 }))

domain('NI_L1_COOKIE', 'NI_CM_ALFANUM',
  byName(['cookie(_?(id|value|valor|nombre))?|cookies|_?ga|_?gid|fbp|fbclid|utm_?(source|medium|campaign|term|content)|id_?(navegador|browser|visitante)|visitor_?id|tracking_?id|client_?id', 0.8]))

// Plates of the Policía Nacional: letters for the departamento or the use — M for Managua, LE León,
// CH Chinandega… — and up to six digits, `M 123456`, `M 123-456`, `LE 12345`. The letters stay; the
// digits are mapped.
decompose('NI_PLACA', [
  [String.raw`([A-Z]{1,3})([\s\-]?)(\d{3})([\s\-]?)(\d{3})`, keep, keep, DIGITS, keep, DIGITS],
  [String.raw`([A-Z]{1,3})([\s\-]?)(\d{4,6})`, keep, keep, DIGITS],
], CM, 'M 123-456')
domain('NI_L1_PLACA', 'NI_PLACA',
  byName(['placa(_?(veh[ií]culo|carro|motor|moto|automotor))?|n(o|ro|um|umero)_?placa|matr[ií]cula_?(veh[ií]culo|automotor)|license_?plate|plate(_?(no|number))?', 0.85]),
  // Letters and digits are the shape of many codes too: the column name has to agree.
  byPattern([[String.raw`[A-Z]{1,3}[\s\-]?\d{3}[\s\-]?\d{3}`, 0.5], [String.raw`[A-Z]{1,3}[\s\-]?\d{4,5}`, 0.4]], { reject: 0.3 }))

domain('NI_L1_VEHICULO', 'NI_CM_ALFANUM',
  byName(['vin|chasis|n(o|ro|um|umero)_?(chasis|chas[ií]s|motor|serie|vin)|motor_?n(o|ro|um|umero)|circulaci[oó]n(_?n(o|ro|um|umero))?|tarjeta_?(de_?)?circulaci[oó]n|certificado_?(de_?)?propiedad_?(veh[ií]culo)?', 0.85]),
  byPattern([[String.raw`[A-HJ-NPR-Z0-9]{17}`, 0.7]], { reject: 0.3 }))

// The Registro Público de la Propiedad identifies a property by finca, tomo, folio and asiento, and
// the cadastre by a número catastral.
domain('NI_L1_INMUEBLE', 'NI_CM_ALFANUM',
  byName(['finca(_?(n(o|ro|um|umero)|registral))?|n(o|ro|um|umero)_?(finca|inmueble|catastral|lote|propiedad)|(tomo|folio|asiento)_?(registral|finca|propiedad)|c[oó]digo_?catastral|n(o|ro|um|umero)_?catastral|clave_?catastral|catastro|escritura_?(p[uú]blica)?_?(n(o|ro|um|umero))?', 0.8]))

domain('NI_L1_CONTRATO', 'NI_CM_ALFANUM',
  byName(['n(o|ro|um|umero)_?(contrato|p[oó]liza|cr[eé]dito|pr[eé]stamo|solicitud|expediente_?(administrativo|interno)|referencia|cliente|socio|suscriptor|contador|medidor|nis|servicio|caso|ticket|beneficio)|contrato_?(n(o|ro|um|umero))|c[oó]digo_?(cliente|socio|empleado|afiliado)|id_?(cliente|socio|empleado|afiliado)|n(o|ro)_?empleado|c[oó]digo_?(de_?)?empleado|nis', 0.7]))

domain('NI_L1_USUARIO', 'NI_CM_ALFANUM',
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
domain('NI_L1_CREDENCIAL', 'NI_REDACTAR',
  byName(['contrase[nñ]a|clave(?!_?(catastral|primaria|for[aá]nea|valor|producto))|password|passwd|pwd|pass|hash_?(clave|contrasena|password)|pin|c[oó]digo_?(seguridad|verificaci[oó]n|acceso|otp)|cvv|cvc|token(_?(acceso|refresh|api))?|access_?token|refresh_?token|api_?key|llave_?(api|privada)|secreto|secret|otp|pregunta_?secreta|respuesta_?secreta|frase_?semilla|seed_?phrase', 0.9]),
  byPattern(PASSWORD_HASHES, { reject: 0.3 }))

decompose('NI_COORDENADA', [
  // The integer part and first decimal stay (about 11 km): the place is generalized, not moved.
  [String.raw`(-?\d{1,3}[.,]\d)(\d+)\s*([,;])\s*(-?\d{1,3}[.,]\d)(\d+)`, keep, DIGITS, keep, keep, DIGITS],
  [String.raw`(-?\d{1,3}[.,]\d)(\d+)`, keep, DIGITS],
], keep, '12.136389')
domain('NI_L1_GEOLOCALIZACION', 'NI_COORDENADA',
  byName(
    ['lat|latitud|lon|lng|longitud|coordenadas?|coord_?[xy]|geo_?(lat|lon|lng|loc|localizacion|posicion)|georreferenciaci[oó]n|geolocalizaci[oó]n|gps(_?(ubicaci[oó]n|posici[oó]n|coordenadas))?|ubicaci[oó]n_?gps', 0.85],
    ['long', 0.5],
  ),
  // Nicaragua lies between 10.7 and 15.1 north and 82.6 and 87.7 west.
  byPattern([
    [String.raw`1[0-5]\.\d{3,}\s*,\s*-8[2-7]\.\d{3,}`, 0.9],
    [String.raw`-8[2-7]\.\d{4,}`, 0.5],
    [String.raw`1[0-5]\.\d{4,}`, 0.4],
  ], { reject: 0.3 }))

// ── L1 · Free text ──────────────────────────────────────────────────────────

algorithm('NI_TEXTO_LIBRE', 'freeTextRedaction.FreeTextRedaction', {
  regularExpressions: [
    String.raw`(?<![\dA-Za-z])\d{3}-?\d{6}-?\d{4}[A-Za-z](?![A-Za-z])`,
    String.raw`(?<![A-Za-z\d])J\d{13}(?!\d)`,
    String.raw`[\w.+\-]+@[\w\-]+(\.[\w\-]+)+`,
    String.raw`(?<![\d\-])(\+?505[\-.]?)?[2578]\d{3}[\-.]?\d{4}(?![\d\-])`,
    String.raw`(?<!\d)\d{13,19}(?!\d)`,
    String.raw`(?<![A-Za-z])[A-Z]{1,3}-?\d{3}-?\d{3}(?!\d)`,
    String.raw`(?<![A-Za-z])[A-Z]\d{8}(?!\d)`,
    String.raw`(?<!\d)(\d{1,3}\.){3}\d{1,3}(?!\d)`,
    String.raw`(?i)NI\d{2}[A-Z]{4}\d{20}`,
  ].map((patternString) => ({ patternString })),
  regExRedactValue: '[DATO]',
  lookupFile: { uri: file('ni-texto-nombres.txt', unique([...DETECTABLE(GIVEN_NAMES), ...DETECTABLE(SURNAMES)].flatMap((v) => [v, v.toUpperCase(), fold(v), fold(v).toUpperCase()]))) },
  lookupFileRedactValue: '[NOMBRE]',
  isDenyList: true,
}, `Cliente Jarquín, cédula ${cedulaExample()}, correo m.jarquin@gmail.com, cel 8888-1234`)

// Free Text Redaction looks at one word at a time, and phones are written with spaces (+505 8888 1234,
// 2266 1234), like a cédula now and then, plates and the IBAN. A Regex Decompose first redacts those
// spaced forms in the text; the redaction then finds the rest word by word.
const SPACED = `(?<![A-Za-z\\d])(?:${[
  String.raw`\d{3} \d{6} \d{4}[A-Za-z]`,
  String.raw`(?:\+?505 )?[2578]\d{3} \d{4}`,
  String.raw`NI\d{2}(?: [A-Z\d]{4}){6}`,
  String.raw`[A-Z]{1,3} \d{3}[ \-]?\d{3}`,
].join('|')})(?![A-Za-z\\d])`
const ANY = String.raw`([\s\S]*?)`
const DATO = redactAs('[DATO]')
// Up to four of them, the most first: a pattern matches the whole value.
decompose('NI_TEXTO_ESPACIADO', [4, 3, 2, 1].map((n) => [
  `${ANY}(${SPACED})`.repeat(n) + String.raw`([\s\S]*)`,
  ...Array.from({ length: n }, () => [keep, DATO]).flat(), keep,
]), keep, 'Cel +505 8888 1234, cédula 001 150385 0012K')
chain('NI_TEXTO_LIBRE_TODO', ['NI_TEXTO_ESPACIADO', 'NI_TEXTO_LIBRE'], `Cliente Jarquín, cédula ${cedulaExample()}, RUC J0310000001960, correo m.jarquin@gmail.com, cel +505 8888 1234, placa M 123-456`)

domain('NI_L1_TEXTO_LIBRE', 'NI_TEXTO_LIBRE_TODO',
  byName(['observaci[oó]n(es)?|obs|comentarios?|notas?|anotaci[oó]n(es)?|descripci[oó]n_?(queja|reclamo|reclamaci[oó]n|solicitud|caso|hechos|novedad|atenci[oó]n|denuncia)|detalle_?(reclamo|solicitud|caso|atenci[oó]n)|hechos|relato|justificaci[oó]n|(?<!(id|cd|cod|codigo|tipo|fecha|estado|num|nro)_?)mensaje(?!_?(id|tipo|codigo|fecha|estado|cola|log))|texto(_?libre)?|resumen_?(caso|atenci[oó]n)|queja|reclamo|denuncia_?texto|remarks?|comments?|notes?|free_?text|memo', 0.6]),
  byType(STRING(30)),
  byPattern([
    [String.raw`\d{3}-\d{6}-\d{4}[A-Y]`, 0.7],
    [String.raw`[\w.+\-]+@[\w\-]+\.[A-Za-z]{2,}`, 0.7],
    [String.raw`[2578]\d{3}-\d{4}`, 0.6],
  ], { reject: 0, partial: true }))

// ── L2 · Quasi-identifiers ──────────────────────────────────────────────────

// Small shifts: large enough to break the link to the person, small enough that ages and school
// years move for few people.
algorithm('NI_FECHA_NACIMIENTO', 'dateAlgorithms.DateShift', { minRange: -60, maxRange: 60, unit: 'DAYS', roll: false }, '1985-07-20')
algorithm('NI_FECHA_EVENTO', 'dateAlgorithms.DateShift', { minRange: -30, maxRange: 30, unit: 'DAYS', roll: false }, '2021-03-15')

domain('NI_L2_FECHA_NACIMIENTO', 'NI_FECHA_NACIMIENTO',
  byName(['(fecha|fec|fch|f)_?(de_?)?nac(imiento)?|fnac|fechanac(imiento)?|cumplea[nñ]os|dob|date_?of_?birth|birth_?date|birthday', 0.9]),
  byType(...DATES, STRING(6)))

// The decade stays and the unit is masked.
decompose('NI_ANIO', [[String.raw`(\d{3})(\d)`, keep, DIGITS]], keep, '1985')
domain('NI_L2_ANIO_NACIMIENTO', 'NI_ANIO',
  byName(['a[nñ]o_?(de_?)?nac(imiento)?|anio_?nac(imiento)?|year_?of_?birth|birth_?year|yob', 0.9]),
  byType(NUMBER(0, 4), STRING(0, 4)))

// 37 becomes 3x. From 100 on, 90.
decompose('NI_EDAD', [
  [String.raw`([1-9]\d{2,})`, redactAs('90')],
  [String.raw`([1-9])(\d)([.,]\d+)`, keep, DIGITS, keep],
  [String.raw`([1-9])(\d)`, keep, DIGITS],
  [String.raw`(\d)`, DIGITS],
], keep, '37')
domain('NI_L2_EDAD', 'NI_EDAD',
  byName(['edad(_?(actual|a[nñ]os|anios|paciente|afiliado|cliente|al_?(ingreso|diagn[oó]stico|fallecimiento)))?|grupo_?etario|rango_?(de_?)?edad|quinquenio|age(_?(years|group))?', 0.85]),
  byType(NUMBER(0, 6), STRING(0, 6)))

domain('NI_L2_FECHA_EVENTO', 'NI_FECHA_EVENTO',
  byName(['(fecha|fec|fch|f)_?(de_?)?(defunci[oó]n|fallecimiento|muerte|matrimonio|uni[oó]n|divorcio|ingreso|egreso|alta|baja|retiro|contrataci[oó]n|desahucio|despido|pensi[oó]n|jubilaci[oó]n|hospitalizaci[oó]n|internamiento|diagn[oó]stico|atenci[oó]n|consulta|parto|arresto|detenci[oó]n|condena|expedici[oó]n(_?(c[eé]dula|documento))?|vencimiento_?c[eé]dula|vacunaci[oó]n|cirug[ií]a|accidente|licencia_?m[eé]dica)|fec_?(exp|expedicion|defuncion|ingreso|egreso|baja)|date_?of_?(death|marriage|hire|admission|discharge)', 0.8]),
  byType(...DATES, STRING(6)))

// Each vocabulary replaced within itself: M/F stays M/F.
decompose('NI_SEXO', [
  ['(?i)(femenino|masculino)', apply(lookup('NI_SEXO_FEMENINO_MASCULINO', 'ni-sexo-femenino-masculino.txt', ['Femenino', 'Masculino']))],
  ['(?i)(mujer|hombre)', apply(lookup('NI_SEXO_MUJER_HOMBRE', 'ni-sexo-mujer-hombre.txt', ['Mujer', 'Hombre']))],
  ['(?i)(female|male)', apply(lookup('NI_SEXO_FEMALE_MALE', 'ni-sexo-female-male.txt', ['Female', 'Male']))],
  ['(?i)([fm])', apply(lookup('NI_SEXO_F_M', 'ni-sexo-f-m.txt', ['F', 'M']))],
  ['(?i)([hm])', apply(lookup('NI_SEXO_H_M', 'ni-sexo-h-m.txt', ['H', 'M']))],
  ['([12])', apply(lookup('NI_SEXO_1_2', 'ni-sexo-1-2.txt', ['1', '2']))],
], keep, 'F')
domain('NI_L2_SEXO', 'NI_SEXO',
  byName(['sexo(_?(biol[oó]gico|al_?nacer|paciente|afiliado|cliente))?|(tp|tipo|cod|cd|id)_?sexo|g[eé]nero(?!_?(identidad|autopercibido))|sex|gender(?!_?identity)', 0.85]),
  // A column of single letters is the sex on its own; the words are stronger evidence.
  byList([
    ['ni-detectar-sexo.txt', ['femenino', 'masculino', 'mujer', 'hombre', 'female', 'male'], 0.8],
    ['ni-detectar-sexo-letra.txt', ['f', 'm', 'h'], 0.6],
  ], { reject: 0.5 }))

const PERSONAL_WORDS = new Set([...GIVEN_NAMES, ...SURNAMES].map((w) => fold(w).toLowerCase()))
// A departamento shares its name with its capital: a column of them is no column of municipios.
const DEPARTMENT_NAMES = new Set([...DEPARTMENTS, 'RACCN', 'RACCS', 'RAAN', 'RAAS'].map((n) => fold(n).toLowerCase()))
const placeNames = (list) => unique(list.flatMap(spellingsOf))
  .filter((n) => !PERSONAL_WORDS.has(fold(n).toLowerCase()) && !DEPARTMENT_NAMES.has(fold(n).toLowerCase()))

domain('NI_L2_MUNICIPIO', 'NI_MUNICIPIO',
  byName(['municipio(?!_?(cod|codigo|id))(_?(residencia|nacimiento|domicilio|cedulaci[oó]n))?|ciudad(_?(residencia|nacimiento|domicilio|cliente))?|(nom|nombre|desc)_?(municipio|ciudad)|lugar_?(de_?)?nacimiento|mun|muni|city|town', 0.85]),
  byList([['ni-detectar-municipios.txt', placeNames(MUNICIPIOS), 0.8]], { reject: 0.4 }))

domain('NI_L2_CODIGO_MUNICIPIO', 'NI_CODIGO_MUNICIPIO',
  byName(['(cod|codigo|cd|id)_?(municipio|mun|muni|ciudad|lugar)(_?(inide|inec|censo|res|residencia|nac|nacimiento))?|(cod|codigo)_?(inide|inec|geogr[aá]fico|dpa)|codmun|codmuni', 0.85]),
  byPattern([[String.raw`(05|10|20|25|30|35|40|50|55|60|65|70|75|80|85|91|93)\d{2}`, 0.4]], { reject: 0.3 }))

// Municipios are divided into comarcas, communities and, in the Costa Caribe, indigenous and
// Afro-descendant communal territories: a few hundred or a few thousand people each.
lookup('NI_ZONA_RURAL', 'ni-zona-rural.txt', ['Zona rural'], 'Comarca El Chompipe', 'PRESERVE_LOOKUP_FILE')
domain('NI_L2_LUGAR_POBLADO', 'NI_ZONA_RURAL',
  byName(['comarca(_?(residencia|nombre))?|comunidad(_?(rural|ind[ií]gena))?|caser[ií]o|valle|lugar_?poblado|localidad|asentamiento|territorio_?(ind[ií]gena|comunal)|(nom|nombre)_?(comarca|comunidad|localidad)|cooperativa_?rural', 0.85]))

// In Managua and the other towns, the barrio, reparto, colonia or residencial is the address people
// give before the landmark.
lookup('NI_BARRIO', 'ni-barrios.txt', BARRIOS, 'Villa Venezuela', 'PRESERVE_LOOKUP_FILE')
domain('NI_L2_BARRIO', 'NI_BARRIO',
  byName(['barrio(_?(residencia|domicilio))?|reparto|rpto|colonia(_?(residencia|domicilio))?|residencial(es)?|urbanizaci[oó]n|urb|asentamiento_?urbano|(nom|nombre)_?(barrio|reparto|colonia|residencial)|distrito_?(managua|municipal)|neighbou?rhood', 0.8]))

// Five digits: the first two point at the departamento in the scheme of Correos de Nicaragua.
decompose('NI_CODIGO_POSTAL', [[String.raw`(\d{2})(\d{3})`, keep, redactAs('000')]], keep, '14010')
domain('NI_L2_CODIGO_POSTAL', 'NI_CODIGO_POSTAL',
  byName(['c[oó]digo_?postal|cod_?postal|codpostal|zip(_?code)?|postal_?code|cp', 0.85]),
  byType(STRING(5, 5), NUMBER(0, 5)))

// The Código de Familia (Ley 870) gives the unión de hecho estable the effects of marriage; the census
// records it beside marriage.
const MARITAL = ['Soltero/a', 'Casado/a', 'Unión de hecho estable', 'Separado/a', 'Divorciado/a', 'Viudo/a']
categorical('NI_ESTADO_CIVIL', 'ni-estado-civil.txt', MARITAL, 'Acompañado')
domain('NI_L2_ESTADO_CIVIL', 'NI_ESTADO_CIVIL',
  byName(['estado_?civil|est_?civil|(cod|tipo|id)_?estado_?civil|situaci[oó]n_?conyugal|uni[oó]n_?(de_?hecho|libre)|acompa[nñ]ad[oa]|marital_?status|civil_?status', 0.85]),
  byList([['ni-detectar-estado-civil.txt', [...MARITAL, 'soltero', 'soltera', 'casado', 'casada', 'unión de hecho', 'union de hecho', 'unión libre', 'acompañado', 'acompañada', 'separado', 'separada', 'divorciado', 'divorciada', 'viudo', 'viuda'], 0.7]], { reject: 0.4 }))

// Nationality is no sensitive data in article 3 g), but in a mostly Nicaraguan base a foreign
// nationality narrows the crowd quickly.
const NATIONALITIES = ['Nicaragüense', 'Hondureña', 'Costarricense', 'Salvadoreña', 'Guatemalteca', 'Venezolana', 'Cubana', 'Estadounidense', 'Mexicana', 'Española', 'Colombiana', 'China']
lookup('NI_NACIONALIDAD', 'ni-nacionalidades.txt', NATIONALITIES, 'Panameña')
domain('NI_L2_NACIONALIDAD', 'NI_NACIONALIDAD',
  byName(['nacionalidad|pa[ií]s_?(de_?)?(nacimiento|origen|nacionalidad|procedencia)|ciudadan[ií]a|nationality|citizenship|country_?of_?birth', 0.85]),
  byList([['ni-detectar-nacionalidades.txt', [...NATIONALITIES, 'nicaragüense', 'hondureño', 'salvadoreño', 'guatemalteco', 'venezolano', 'cubano', 'estadounidense', 'mexicano', 'español', 'colombiano', 'chino', 'nicaragua', 'honduras', 'costa rica', 'el salvador', 'estados unidos', 'extranjero', 'extranjera'], 0.7]], { reject: 0.4 }))

lookup('NI_OCUPACION', 'ni-ocupaciones.txt', ['Empleado administrativo', 'Vendedor', 'Cajero', 'Conductor', 'Taxista', 'Mototaxista', 'Mensajero', 'Albañil', 'Carpintero', 'Maestro', 'Enfermero', 'Médico', 'Contador', 'Abogado', 'Ingeniero', 'Programador', 'Recepcionista', 'Conserje', 'Vigilante', 'Cocinero', 'Mesero', 'Electricista', 'Fontanero', 'Mecánico', 'Agricultor', 'Ganadero', 'Jornalero', 'Operario de zona franca', 'Asesor de ventas', 'Agente de call center', 'Bodeguero', 'Estilista', 'Costurera', 'Comerciante', 'Ama de casa', 'Estudiante', 'Jubilado'], 'Gerente de operaciones')
decompose('NI_OCUPACION_O_CODIGO', [
  // Clasificación Internacional Uniforme de Ocupaciones: four digits.
  [String.raw`(\d{2,5})`, DIGITS],
], apply('NI_OCUPACION'), 'Gerente de operaciones')
domain('NI_L2_OCUPACION', 'NI_OCUPACION_O_CODIGO',
  byName(
    ['ocupaci[oó]n|profesi[oó]n(_?u_?oficio)?|oficio|ciuo|(cod|codigo)_?(ocupacion|profesion|ciuo)|puesto_?(de_?)?trabajo|categor[ií]a_?ocupacional|cargo_?(actual|empleado)|occupation|profession|job_?title', 0.8],
    ['cargo|puesto', 0.5],
  ))

lookup('NI_EMPLEADOR', 'ni-empleadores.txt', ['Distribuidora Las Segovias, S.A.', 'Constructora Xolotlán, S.A.', 'Transporte El Pacífico, S.A.', 'Supermercado La Colonia Popular, S.A.', 'Industrias del Lago, S.A.', 'Clínica San Martín, S.A.', 'Colegio Nuevo Amanecer', 'Servicios Integrales del Norte, S.A.', 'Agroexportadora Valle de Sébaco, S.A.', 'Comercial Los Almendros, S.A.', 'Soluciones Digitales Centroamericanas, S.A.', 'Restaurante Sabor Pinolero', 'Hotel Brisas del Lago, S.A.', 'Laboratorio Vida Sana, S.A.', 'Seguridad Atalaya, S.A.', 'Textiles La Aguja, S.A.', 'Repuestos del Sur, S.A.', 'Farmacia El Buen Vecino', 'Logística Puerto Corinto, S.A.', 'Cooperativa Agropecuaria La Unión, R.L.', 'Fundación Manos Unidas', 'Panadería Pan de Casa', 'Despacho Contable Asociados', 'Pulpería El Progreso'], 'Banco de la Producción', 'PRESERVE_LOOKUP_FILE')
domain('NI_L2_EMPLEADOR', 'NI_EMPLEADOR',
  byName(['empleador(_?(nombre|raz[oó]n_?social|ruc))?|(nombre|nom)_?(empleador|empresa_?donde_?trabaja|patrono|patr[oó]n)|empresa_?(donde_?)?(trabaja|labora)|lugar_?(de_?)?trabajo|centro_?(de_?)?trabajo|patrono(_?nombre)?|employer(_?name)?|workplace', 0.9]))

const EDUCATION = ['Ninguno', 'Preescolar', 'Primaria', 'Secundaria', 'Técnico', 'Universitario', 'Maestría', 'Doctorado']
categorical('NI_ESCOLARIDAD', 'ni-escolaridad.txt', EDUCATION, 'Bachiller incompleto', ['1', '2', '3', '4', '5', '6', '7', '8'])
domain('NI_L2_ESCOLARIDAD', 'NI_ESCOLARIDAD',
  byName(['escolaridad|nivel_?(educativo|de_?estudios|acad[eé]mico|alcanzado|de_?escolaridad|de_?instrucci[oó]n)|grado_?(de_?)?(estudio|escolaridad|instrucci[oó]n)|m[aá]ximo_?nivel|a[nñ]os_?(de_?)?estudio|education(_?level)?', 0.8]),
  byList([['ni-detectar-escolaridad.txt', [...EDUCATION, 'preescolar', 'primaria', 'secundaria', 'bachiller', 'bachillerato', 'técnico', 'universitario', 'licenciatura', 'maestría', 'ninguno', 'alfabetizado', 'analfabeto'], 0.6]], { reject: 0.4 }))

lookup('NI_CENTRO_EDUCATIVO', 'ni-centros-educativos.txt', ['Escuela Rubén Darío', 'Escuela Primaria Miguel Larreynaga', 'Instituto Nacional Central', 'Instituto Nacional de Occidente', 'Colegio San José', 'Colegio Bautista', 'Colegio Bilingüe Los Pinos', 'Centro Escolar Las Palmas', 'Instituto Tecnológico Nacional', 'Universidad Nacional', 'Escuela Normal', 'Centro de Educación Inicial'], 'Universidad Nacional de Ingeniería')
domain('NI_L2_CENTRO_EDUCATIVO', 'NI_CENTRO_EDUCATIVO',
  byName(['centro_?(escolar|educativo)|(nombre|nom)_?(centro_?educativo|escuela|colegio|instituto|instituci[oó]n_?educativa|universidad)|instituci[oó]n_?educativa|escuela|colegio|instituto|universidad|c[oó]digo_?(de_?)?centro_?educativo|school(_?name)?|university', 0.75]))

// Capped at 5 as text: large households are rare, and a rare count identifies.
decompose('NI_CONTEO_LIMITADO', [[String.raw`([0-5])`, keep], [String.raw`(\d+)`, redactAs('5')]], keep, '9')
domain('NI_L2_PERSONAS_A_CARGO', 'NI_CONTEO_LIMITADO',
  byName(['personas_?a_?cargo|n(o|ro|um|umero)_?(de_?)?(hijos|dependientes|personas_?a_?cargo)|cant(idad)?_?(hijos|dependientes|personas_?hogar|miembros)|hijos|dependientes|personas_?(en_?el_?)?hogar|tama[nñ]o_?(del_?)?hogar|miembros_?(del_?)?hogar|number_?of_?children|dependents', 0.8]),
  byType(NUMBER(0, 4), STRING(0, 4)))

// ── L3 · Sensitive data (art. 3 g, 7 l and 8 a) ─────────────────────────────
//
// Article 3 g) calls sensitive the information that reveals racial or ethnic origin, political
// affiliation, religious, philosophical or moral creed, trade-union membership, health or sexual
// life, criminal records or administrative faults, economic and financial data and credit
// information — "y cualquier otra información que pueda ser motivo de discriminación". Article 7 l)
// forbids creating files that store them except as the law allows, and article 8 a) lets them be
// processed only for reasons of general interest set by law, with the consent of the holder or by
// court order, or for statistics and science "siempre que no puedan ser identificados sus titulares".

// The 2005 census asked whether a person belongs to an indigenous people or an ethnic community. The
// Costa Caribe is the home of the Miskitu, Mayangna, Rama and Ulwa peoples and of the Creole and
// Garífuna Afro-descendants, whose communal lands and autonomy rest on the Ley 28 and the Ley 445; the
// Pacific, centre and north, of the Chorotega, Nahoa, Cacaopera and Xiu-Sutiava peoples.
const ORIGINS = ['Miskitu', 'Mayangna', 'Rama', 'Ulwa', 'Creole', 'Garífuna', 'Mestizo de la Costa Caribe', 'Chorotega', 'Nahoa', 'Cacaopera', 'Xiu-Sutiava', 'Ninguno']
categorical('NI_ORIGEN_ETNICO', 'ni-origenes-etnicos.txt', ORIGINS, 'Sumu', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'])
domain('NI_L3_ORIGEN_ETNICO', 'NI_ORIGEN_ETNICO',
  byName(['etnia|origen_?([eé]tnico|racial|[eé]tnico_?racial)|grupo_?([eé]tnico|racial)|pertenencia_?[eé]tnica|pueblo_?(ind[ií]gena|originario|afrodescendiente|[eé]tnico)|comunidad_?[eé]tnica|autoidentificaci[oó]n(_?([eé]tnica|racial|[eé]tnico_?racial))?|(cod|codigo|tipo|id)_?(etnia|raza|origen_?etnico|pueblo)|raza|color_?(de_?)?(la_?)?piel|afrodescendiente|ind[ií]gena|ethnicity|race', 0.95]),
  byList([['ni-detectar-origenes-etnicos.txt', [...ORIGINS, 'miskito', 'misquito', 'mískitu', 'sumu', 'mayagna', 'sumo', 'creol', 'kriol', 'criollo', 'garifuna', 'mestizo', 'mestiza', 'indígena', 'afrodescendiente', 'afrocaribeño', 'negro', 'blanco', 'ninguno'], 0.9],
    // Belonging is often a census code: it backs up the column name but decides nothing alone.
    ['ni-detectar-codigos-banderas.txt', ['s', 'n', 'sí', 'no', '1', '2', '3', '4', '5', '6', '7', '8'], 0.3],
  ], { reject: 0.4 }))

// Language is how the census and the schools of the Costa Caribe tell the peoples apart: the Ley 162
// makes the languages of the communities official in the autonomous regions, and the bilingual
// intercultural education teaches in them. A mother tongue other than Spanish points at a people.
const LANGUAGES = ['Español', 'Miskitu', 'Mayangna', 'Inglés criollo', 'Garífuna', 'Rama', 'Ulwa', 'Otra']
categorical('NI_LENGUA_MATERNA', 'ni-lenguas-maternas.txt', LANGUAGES, 'Panamahka', ['1', '2', '3', '4', '5', '6', '7', '8'])
domain('NI_L3_LENGUA_MATERNA', 'NI_LENGUA_MATERNA',
  byName(['lengua_?(materna|nativa|ind[ií]gena)|idioma_?(materno|nativo|ind[ií]gena|de_?origen|principal)|lengua_?que_?habla|habla_?(miskit[ou]|mayangna|ingl[eé]s)|(cod|codigo|tipo)_?(lengua|idioma)_?materna?|mother_?tongue|native_?language|first_?language', 0.9]),
  byList([['ni-detectar-lenguas-maternas.txt', [...LANGUAGES, 'español', 'castellano', 'miskito', 'misquito', 'mayagna', 'sumu', 'panamahka', 'tuahka', 'creole', 'kriol', 'inglés', 'garifuna'], 0.8]], { reject: 0.4 }))

const IDEOLOGIES = ['Izquierda', 'Centroizquierda', 'Centro', 'Centroderecha', 'Derecha', 'Independiente', 'Prefiere no responder']
categorical('NI_IDEOLOGIA_POLITICA', 'ni-ideologias-politicas.txt', IDEOLOGIES, 'Oficialista')
domain('NI_L3_IDEOLOGIA_POLITICA', 'NI_IDEOLOGIA_POLITICA',
  byName(['ideolog[ií]a(_?pol[ií]tica)?|opini[oó]n_?pol[ií]tica|orientaci[oó]n_?pol[ií]tica|tendencia_?pol[ií]tica|preferencia_?(pol[ií]tica|partidaria|electoral)|intenci[oó]n_?(de_?)?voto|simpat[ií]a_?pol[ií]tica|political_?(opinion|orientation|view)|voting_?intention', 0.9]),
  byList([['ni-detectar-ideologias-politicas.txt', [...IDEOLOGIES, 'izquierda', 'derecha', 'centro', 'progresista', 'conservador', 'independiente', 'indeciso', 'voto nulo', 'ninguno'], 0.7]], { reject: 0.4 }))

// Parties that have held legal personality before the Consejo Supremo Electoral, today or in the
// past. "Filiación política" is the first sensitive datum of article 3 g).
const PARTIES = ['Frente Sandinista de Liberación Nacional (FSLN)', 'Partido Liberal Constitucionalista (PLC)', 'Partido Liberal Independiente (PLI)', 'Alianza Liberal Nicaragüense (ALN)', 'Partido Conservador (PC)', 'Alianza por la República (APRE)', 'Camino Cristiano Nicaragüense (CCN)', 'Yapti Tasba Masraka Nanih Asla Takanka (YATAMA)', 'Ciudadanos por la Libertad (CxL)', 'Partido Restauración Democrática (PRD)', 'Sin afiliación']
categorical('NI_PARTIDO', 'ni-partidos.txt', PARTIES, 'Movimiento Renovador Sandinista (MRS)')
domain('NI_L3_AFILIACION_PARTIDARIA', 'NI_PARTIDO',
  byName(['partido(_?pol[ií]tico)?(_?(afiliaci[oó]n|nombre))?|afiliaci[oó]n_?(pol[ií]tica|partidaria|partido)|afiliado_?partido|militancia(_?pol[ií]tica)?|militante|(cod|codigo|nombre|nom)_?partido|political_?party|party_?membership', 0.95]),
  byList([['ni-detectar-partidos.txt', [...PARTIES, 'FSLN', 'PLC', 'PLI', 'ALN', 'APRE', 'CCN', 'YATAMA', 'CxL', 'MRS', 'UNAMOS', 'Frente Sandinista', 'Liberal', 'Conservador', 'Sandinista'], 0.8]], { reject: 0.4 }))

// The Iglesia Morava is the church of most of the Costa Caribe.
const RELIGIONS = ['Católica', 'Evangélica', 'Morava', 'Adventista', 'Bautista', 'Anglicana', 'Testigo de Jehová', 'Iglesia de Jesucristo de los Santos de los Últimos Días', 'Judía', 'Musulmana', 'Otra', 'Ninguna']
categorical('NI_RELIGION', 'ni-religiones.txt', RELIGIONS, 'Ortodoxa')
domain('NI_L3_RELIGION', 'NI_RELIGION',
  byName(['religi[oó]n|creencia_?(religiosa|espiritual)|convicci[oó]n_?(religiosa|espiritual)|credo|confesi[oó]n_?religiosa|culto|iglesia(_?(a_?la_?que_?pertenece|nombre))?|denominaci[oó]n_?religiosa|(cod|codigo|tipo)_?religion|religion|church', 0.95]),
  byList([['ni-detectar-religiones.txt', [...RELIGIONS, 'católico', 'catolico', 'cristiano', 'cristiana', 'evangélico', 'protestante', 'pentecostal', 'moravo', 'morava', 'adventista', 'bautista', 'testigo de jehová', 'mormón', 'judío', 'musulmán', 'ateo', 'agnóstico', 'ninguna', 'ninguno'], 0.9]], { reject: 0.4 }))

// "Credo religioso, filosófico o moral": the creed that is not a church.
domain('NI_L3_CONVICCION_MORAL', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['convicci[oó]n(es)?_?(filos[oó]ficas?|morales?|personales?)|creencias?_?(filos[oó]ficas?|morales?|personales?)|objeci[oó]n_?(de_?)?conciencia|objetor_?(de_?)?conciencia|valores_?morales|beliefs?|philosophical_?beliefs?', 0.9]))

domain('NI_L3_AFILIACION_SINDICAL', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['sindicato(_?(nombre|afiliado|afiliaci[oó]n|codigo))?|sindicalizado|afiliado_?sindicato|afiliaci[oó]n_?sindical|cuota_?sindical|descuento_?sindical|aporte_?sindical|convenio_?colectivo|fuero_?sindical|directivo_?sindical|trade_?union|union_?member(ship)?', 0.95]),
  byList([['ni-detectar-sindicatos.txt', ['ANDEN', 'FNT', 'CST', 'ATC', 'FETSALUD', 'UNE', 'CTN', 'CUS', 'Sindicato de Trabajadores', 'sindicalizado', 'afiliado'], 0.6]], { reject: 0.3 }))

// Physical traits: height and weight keep their unit and first figure, the features that describe a
// person are suppressed.
decompose('NI_MEDIDA_CORPORAL', [
  [String.raw`(1|2)(\d{2})(\s*cm)?`, keep, CM, keep],
  [String.raw`([12][.,])(\d{1,2})(\s*m)?`, keep, CM, keep],
  [String.raw`([1-9])(\d{1,2})([.,]\d+)?(\s*(?:kg|lb|lbs|libras|kilos))?`, keep, CM, keep, keep],
], keep, '165')
domain('NI_L3_MEDIDA_CORPORAL', 'NI_MEDIDA_CORPORAL',
  byName(['estatura|talla(?!_?(ropa|camisa|zapato|calzado|pantal[oó]n|uniforme))|altura_?(persona|paciente|cm|m)?|peso(?!_?(paquete|producto|neto|bruto|env[ií]o|carga|art[ií]culo|item|bulto|caja|mercanc[ií]a|unitario|total|molecular))(_?(kg|lb|corporal|paciente|actual))?|height|weight|stature', 0.85]))

domain('NI_L3_RASGOS_FISICOS', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['color_?(de_?)?(ojos|cabello|pelo)|tipo_?(de_?)?(cabello|pelo)|complexi[oó]n|se[nñ]as_?particulares|se[nñ]a_?particular|tatuajes?|cicatri(z|ces)|rasgos_?(f[ií]sicos|faciales)|caracter[ií]sticas?_?f[ií]sicas?|eye_?colou?r|hair_?colou?r|distinguishing_?marks|tattoos?', 0.9]))

domain('NI_L3_BIOMETRICO', 'NI_REDACTAR',
  byName(['biometr[ií]a[a-z_]*|biom[eé]trico[a-z_]*|huella(_?dactilar)?(_?(template|plantilla|imagen|hash))?|huellas|dactilar|template_?(facial|huella|biometrico)|plantilla_?(facial|biom[eé]trica)|rostro_?(hash|template)|reconocimiento_?facial|fotograf[ií]a(_?(c[eé]dula|documento|rostro))?|foto_?(c[eé]dula|rostro|perfil)|firma_?(biom[eé]trica|digitalizada|electr[oó]nica)|iris|voz_?(biom[eé]trica|template)|fingerprints?|face_?(template|hash|encoding)|biometric[a-z_]*', 0.9]),
  byType(STRING()))

domain('NI_L3_GENETICO', 'NI_REDACTAR',
  byName(['adn|dna|gen[eé]tic[oa]s?|datos?_?gen[eé]ticos?|genoma|genotip[a-z_]*|prueba_?(gen[eé]tica|de_?adn|de_?paternidad|de_?filiaci[oó]n)|perfil_?gen[eé]tico|mutaci[oó]n|brca[12]?|cariotipo|tamizaje_?neonatal|genetic[a-z_]*', 0.9]),
  // A nucleotide sequence (IUPAC letters) long enough not to be a word.
  byPattern([[String.raw`[ACGTUN]{24,}`, 0.9]], { reject: 0.3 }))

const ORIENTATIONS = ['Heterosexual', 'Gay', 'Lesbiana', 'Bisexual', 'Pansexual', 'Asexual', 'Otra', 'Prefiere no responder']
categorical('NI_ORIENTACION_SEXUAL', 'ni-orientaciones-sexuales.txt', ORIENTATIONS, 'Homosexual')
domain('NI_L3_ORIENTACION_SEXUAL', 'NI_ORIENTACION_SEXUAL',
  byName(['orientaci[oó]n_?sexual|preferencias?_?sexuales?|(cod|codigo|tipo)_?orientacion_?sexual|sexual_?orientation', 0.95]),
  byList([['ni-detectar-orientaciones-sexuales.txt', [...ORIENTATIONS, 'hetero', 'homosexual', 'lgbti', 'lgbtiq+', 'queer'], 0.8]], { reject: 0.4 }))

domain('NI_L3_VIDA_SEXUAL', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['vida_?sexual|actividad_?sexual|conducta_?sexual|pr[aá]cticas?_?sexuales?|parejas?_?sexuales?|n(o|ro|um|umero)_?parejas|sexualmente_?activ[oa]|inicio_?(de_?)?(la_?)?vida_?sexual|relaciones_?sexuales|sex(ual)?_?life|sexual_?(activity|behavio(u)?r|partners)', 0.9]))

const IDENTITIES = ['Mujer cisgénero', 'Hombre cisgénero', 'Mujer trans', 'Hombre trans', 'Persona no binaria', 'Otra', 'Prefiere no responder']
categorical('NI_IDENTIDAD_GENERO', 'ni-identidades-genero.txt', IDENTITIES, 'Transgénero')
domain('NI_L3_IDENTIDAD_GENERO', 'NI_IDENTIDAD_GENERO',
  byName(['identidad_?(de_?)?g[eé]nero|(cod|codigo|tipo)_?identidad_?genero|g[eé]nero_?(autopercibido|identitario)|expresi[oó]n_?de_?g[eé]nero|transg[eé]nero|persona_?trans|nombre_?(social|identitario)|pronombres?|gender_?identity', 0.95]),
  byList([['ni-detectar-identidades-genero.txt', [...IDENTITIES, 'cisgénero', 'cis', 'transgénero', 'trans', 'no binario', 'no binaria', 'mujer', 'hombre'], 0.7]], { reject: 0.4 }))

// The migratory status of a person — resident, refugee, asylum seeker, stateless — is no sensitive
// datum by name, but it is the kind of information "que pueda ser motivo de discriminación" that
// article 3 g) adds at the end of the list: it is treated as one. The Ley 761 governs migration and
// foreigners; the Ley 655, refugees.
const MIGRATORY = ['Residente permanente', 'Residente temporal', 'Refugiado', 'Solicitante de refugio', 'Apátrida', 'Trabajador transfronterizo', 'En trámite', 'Otra']
categorical('NI_CONDICION_MIGRATORIA', 'ni-condiciones-migratorias.txt', MIGRATORY, 'Indocumentado')
domain('NI_L3_CONDICION_MIGRATORIA', 'NI_CONDICION_MIGRATORIA',
  byName(['condici[oó]n_?migratoria|estatus_?migratorio|situaci[oó]n_?migratoria|categor[ií]a_?migratoria|tipo_?(de_?)?residencia|refugiad[oa]|solicitante_?(de_?)?(refugio|asilo)|asilad[oa]|indocumentado|desnacionalizad[oa]|apatrida|ap[aá]trida|migratory_?status|immigration_?status|refugee_?status', 0.9]),
  byList([['ni-detectar-condiciones-migratorias.txt', [...MIGRATORY, 'residente', 'refugiado', 'refugiada', 'solicitante de refugio', 'apátrida', 'indocumentado', 'irregular', 'en trámite'], 0.7]], { reject: 0.4 }))

// Victims: the Ley 779 against violence towards women, the Ley 896 on human trafficking and the Código
// de la Niñez y la Adolescencia (Ley 287) protect their identity.
domain('NI_L3_VICTIMA', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['v[ií]ctima(_?(de_?)?(violencia(_?(de_?g[eé]nero|intrafamiliar|sexual|econ[oó]mica))?|delito|trata|abuso|abuso_?sexual|feminicidio))?|agraviad[oa]|querellante|feminicidio|violencia_?(de_?g[eé]nero|contra_?la_?mujer|intrafamiliar|dom[eé]stica|sexual|econ[oó]mica)|tipo_?(de_?)?violencia|orden_?(de_?)?protecci[oó]n|medidas?_?(de_?)?(protecci[oó]n|coerci[oó]n)|orden_?(de_?)?alejamiento|trata_?(de_?)?personas|abuso_?(infantil|sexual)', 0.9]))

// ── SALUD · Health data (art. 3 g and 8 b) ──────────────────────────────────
//
// Health data are sensitive (art. 3 g), and article 8 b) leaves the physical and mental health of a
// patient to the hospitals, clinics and health professionals that treat them, "respetando los
// principios del secreto profesional". The Ley General de Salud (Ley 423, art. 8.5) gives the patient
// the confidentiality of all the information in the clinical record.

domain('NI_SALUD_IDENTIFICADOR', 'NI_CM_ALFANUM',
  byName(
    ['n(o|ro|um|umero)_?(expediente(_?cl[ií]nico)?|hc|historia(_?cl[ií]nica)?|r[eé]cord(_?m[eé]dico)?|ingreso|atenci[oó]n|consulta|referencia_?m[eé]dica|receta|autorizaci[oó]n_?inss)|expediente_?(cl[ií]nico|m[eé]dico)|historia_?cl[ií]nica|r[eé]cord_?m[eé]dico|hc_?(n(o|ro|um|umero))?|registro_?m[eé]dico_?(paciente)?|c[oó]digo_?(paciente|expediente)|id_?paciente|autorizaci[oó]n_?inss', 0.85],
    ['expediente|atenci[oó]n|ingreso|consulta', 0.55],
  ))

// The insured of the INSS are treated by the empresas médicas previsionales and the INSS clinics; the
// rest by the public network of the MINSA, and some by a private insurer.
const COVERAGE = ['INSS Régimen integral', 'INSS Régimen IVM', 'MINSA', 'Seguro privado', 'Seguro internacional', 'Sin cobertura']
decompose('NI_COBERTURA_SALUD', [
  [FLAG, apply('NI_BANDERA')],
  [String.raw`(\d{1,8})`, DIGITS],
], apply(lookup('NI_COBERTURA', 'ni-cobertura-salud.txt', COVERAGE, undefined, 'PRESERVE_LOOKUP_FILE')), 'Empresa médica previsional')
domain('NI_SALUD_COBERTURA', 'NI_COBERTURA_SALUD',
  byName(['cobertura(_?(m[eé]dica|de_?salud))?|seguro_?(m[eé]dico|salud|social_?r[eé]gimen)|r[eé]gimen(_?(de_?)?(salud|afiliaci[oó]n|inss))?|empresa_?m[eé]dica(_?previsional)?|emp(_?(nombre|asignada))?|clinica_?previsional|ipss|aseguradora_?(m[eé]dica|salud)|plan_?(m[eé]dico|de_?salud)', 0.85]),
  byList([['ni-detectar-cobertura.txt', [...COVERAGE, 'inss', 'integral', 'ivm', 'minsa', 'empresa médica previsional', 'previsional', 'privado', 'sin cobertura', 'asegurado', 'no asegurado'], 0.8]], { reject: 0.4 }))

const ICD10 = ['I10', 'E11', 'E78', 'J45', 'J06', 'J02', 'J20', 'K29', 'K21', 'K59', 'M54', 'M17', 'M25', 'N39', 'N20', 'R51', 'R10', 'H10', 'H66', 'L23', 'L30', 'B34', 'A09', 'E03', 'E66', 'D50', 'I83', 'K80', 'K40', 'S93', 'S60', 'Z00', 'J30', 'J32', 'G43', 'M79', 'R05']
const ICD10_DECIMAL = ['E11.9', 'E78.5', 'J45.9', 'J06.9', 'J02.9', 'J20.9', 'K29.7', 'K21.9', 'K59.0', 'M54.5', 'M17.9', 'N39.0', 'N20.0', 'R10.4', 'H10.9', 'H66.9', 'L23.9', 'L30.9', 'B34.9', 'A09.9', 'E03.9', 'E66.9', 'D50.9', 'I83.9', 'K80.2', 'K40.9', 'S93.4', 'S60.0', 'Z00.0', 'J30.4', 'J32.9', 'G43.9', 'M79.1']
decompose('NI_DIAGNOSTICO', [
  [String.raw`([A-TV-Za-tv-z]\d{2}\.\d{1,2})`, apply(lookup('NI_CIE10_DECIMAL', 'ni-cie10-decimal.txt', ICD10_DECIMAL, undefined, 'PRESERVE_LOOKUP_FILE'))],
  [String.raw`([A-TV-Za-tv-z]\d{2,3}X?)`, apply(lookup('NI_CIE10', 'ni-cie10.txt', ICD10, undefined, 'PRESERVE_LOOKUP_FILE'))],
  [FLAG, apply('NI_BANDERA')],
], apply(lookup('NI_DIAGNOSTICO_TEXTO', 'ni-diagnosticos.txt', ['Hipertensión arterial', 'Diabetes mellitus tipo 2', 'Asma', 'Lumbalgia', 'Gastritis crónica', 'Faringitis aguda', 'Infección del tracto urinario', 'Migraña', 'Hipotiroidismo', 'Dislipidemia', 'Obesidad', 'Artrosis de rodilla', 'Bronquitis aguda', 'Amigdalitis aguda', 'Dermatitis de contacto', 'Otitis media aguda', 'Esguince de tobillo', 'Conjuntivitis', 'Anemia ferropénica', 'Enfermedad por reflujo gastroesofágico', 'Síndrome de intestino irritable', 'Tendinitis', 'Sinusitis aguda', 'Cefalea tensional', 'Várices', 'Hernia inguinal', 'Litiasis renal', 'Colelitiasis', 'Gastroenteritis aguda', 'Control de salud'])), 'F33.1')
domain('NI_SALUD_DIAGNOSTICO', 'NI_DIAGNOSTICO',
  byName(['diagn[oó]stico[a-z_]*|dx(_?(principal|secundario|ingreso|egreso)[0-9]?)?|cie_?10|cie(_?(10|11|principal))?|(cod|codigo)_?(diagnostico|dx|cie)|impresi[oó]n_?(cl[ií]nica|diagn[oó]stica)|enfermedad(es)?[a-z_]*|patolog[ií]a|comorbilidad(es)?|antecedentes?_?(m[eé]dicos|patol[oó]gicos|cl[ií]nicos|personales)|causa_?(de_?)?(muerte|defunci[oó]n|licencia|hospitalizaci[oó]n|consulta)|motivo_?(de_?)?(consulta|licencia|hospitalizaci[oó]n)|alergias?|diagnos(is|es)|icd_?(10|11)?', 0.85]),
  // 0.5: codes shaped like ICD-10 appear in other catalogs too; the name has to agree.
  byPattern([[String.raw`[A-TV-Za-tv-z]\d{2}(\.\d{1,2}|\d|X)?`, 0.5]], { reject: 0.3 }))

decompose('NI_PROCEDIMIENTO', [[String.raw`(\d{4,6})`, DIGITS]], apply(lookup('NI_PROCEDIMIENTO_TEXTO', 'ni-procedimientos.txt', ['Consulta médica general', 'Consulta de emergencia', 'Hemograma completo', 'Glicemia', 'Examen de orina', 'Creatinina', 'Radiografía de tórax', 'Ultrasonido abdominal', 'Electrocardiograma', 'Control prenatal'])), 'Prueba de carga viral para VIH')
domain('NI_SALUD_PROCEDIMIENTO', 'NI_PROCEDIMIENTO',
  byName(['procedimiento(_?(m[eé]dico|quir[uú]rgico|realizado|autorizado))?|(cod|codigo)_?(procedimiento|prestaci[oó]n|servicio_?salud|simon)|prestaci[oó]n_?(m[eé]dica|de_?salud)|examen_?(ordenado|realizado)|cirug[ií]a(_?realizada)?|intervenci[oó]n_?quir[uú]rgica|medical_?procedure', 0.85]))

const MEDICATIONS = ['Acetaminofén', 'Ibuprofeno', 'Diclofenaco', 'Metformina', 'Glibenclamida', 'Losartán', 'Enalapril', 'Amlodipino', 'Atorvastatina', 'Omeprazol', 'Levotiroxina', 'Amoxicilina', 'Cefalexina', 'Salbutamol', 'Loratadina', 'Hidroclorotiazida', 'Ácido acetilsalicílico', 'Prednisona', 'Azitromicina', 'Sulfato ferroso', 'Ácido fólico', 'Complejo B']
categorical('NI_MEDICAMENTO', 'ni-medicamentos.txt', MEDICATIONS, 'Sertralina 50 mg')
domain('NI_SALUD_MEDICAMENTO', 'NI_MEDICAMENTO',
  byName(['medicamentos?(_?(recetado|prescrito|entregado|despachado|nombre|uso))?|f[aá]rmacos?|principio_?activo|receta(_?m[eé]dica)?|prescripci[oó]n(_?medicamento)?|posolog[ií]a|tratamiento_?farmacol[oó]gico|(cod|codigo)_?medicamento|medications?|drugs?_?prescribed', 0.85]),
  byList([['ni-detectar-medicamentos.txt', [...MEDICATIONS, 'acetaminofen', 'sertralina', 'fluoxetina', 'escitalopram', 'quetiapina', 'clonazepam', 'alprazolam', 'lorazepam', 'litio', 'metilfenidato', 'risperidona', 'olanzapina', 'haloperidol', 'tenofovir', 'emtricitabina', 'dolutegravir', 'efavirenz', 'insulina', 'warfarina', 'levetiracetam', 'ácido valproico', 'misoprostol', 'levonorgestrel', 'anticonceptivo'], 0.7]], { reject: 0.3 }))

domain('NI_SALUD_TEXTO_CLINICO', 'NI_TEXTO_LIBRE_TODO',
  byName(['anamnesis|evoluci[oó]n(_?(m[eé]dica|cl[ií]nica|enfermer[ií]a))?|historia_?de_?la_?enfermedad|enfermedad_?actual|examen_?f[ií]sico|plan_?(de_?)?(manejo|tratamiento)|indicaciones_?m[eé]dicas|conducta(_?m[eé]dica)?|epicrisis|resumen_?(de_?)?(alta|egreso|atenci[oó]n)|nota_?(m[eé]dica|de_?enfermer[ií]a|cl[ií]nica)|notas?_?(m[eé]dicas|cl[ií]nicas)|triaje(_?texto)?|informe_?(patolog[ií]a|radiolog[ií]a|m[eé]dico)|clinical_?notes?|discharge_?summary', 0.85]),
  byType(STRING(30)))

domain('NI_SALUD_RESULTADO_EXAMEN', 'NI_CM_ALFANUM',
  byName(
    ['resultado_?(del_?)?(examen|prueba|laboratorio|an[aá]lisis|pcr|serolog[ií]a|biopsia|glicemia|citolog[ií]a|papanicolaou)|(examen|prueba|an[aá]lisis)_?(resultado|laboratorio)|glicemia|glucemia|hemoglobina_?glicosilada|hba1c|colesterol|imc|presi[oó]n_?arterial|prueba_?(de_?)?embarazo|toxicol[oó]gico|dopaje|alcoholemia|lab_?results?|test_?results?', 0.8],
    ['resultado|prueba', 0.5],
  ))

// The Ley 820 on HIV and AIDS protects the confidentiality of a person's status.
domain('NI_SALUD_VIH', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['vih(_?(estado|resultado|prueba|diagn[oó]stico|positivo))?|hiv|sida|aids|serolog[ií]a_?(vih|hiv)|estado_?serol[oó]gico|carga_?viral|cd4|tar|arv|antirretroviral(es)?|its|ets|infecci[oó]n(es)?_?(de_?)?transmisi[oó]n_?sexual|s[ií]filis|hepatitis_?[bc]|tuberculosis|tb', 0.9]))

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
domain('NI_SALUD_GRUPO_SANGUINEO', ENGINE.BLOOD_TYPE,
  byName(['grupo_?sangu[ií]neo|tipo_?(de_?)?sangre|rh|factor_?rh|gs_?rh|grupo_?rh|abo(_?rh)?|blood_?(type|group)', 0.9]),
  byList([['ni-detectar-grupos-sanguineos.txt', [...BLOOD_GROUPS, '0+', '0-', 'a positivo', 'a negativo', 'b positivo', 'b negativo', 'ab positivo', 'ab negativo', 'o positivo', 'o negativo'], 0.9]], { reject: 0.4 }))

// The Ley 763 on the rights of persons with disabilities gives them the right to privacy (art. 27).
const DISABILITIES = ['Física o motora', 'Auditiva', 'Visual', 'Sordoceguera', 'Intelectual', 'Psicosocial', 'Múltiple', 'Ninguna']
categorical('NI_DISCAPACIDAD', 'ni-discapacidades.txt', DISABILITIES, 'Trastorno del espectro autista')
domain('NI_SALUD_DISCAPACIDAD', 'NI_DISCAPACIDAD',
  byName(['discapacidad[a-z_]*|(tipo|cod|codigo|categoria)_?discapacidad|persona_?con_?discapacidad|pcd|carn[eé]_?(de_?)?discapacidad|certificado_?(de_?)?discapacidad|condici[oó]n_?(de_?)?discapacidad|necesidades_?(educativas_?)?especiales|movilidad_?reducida|disabilit(y|ies)', 0.9]),
  byList([['ni-detectar-discapacidades.txt', [...DISABILITIES, 'física', 'motora', 'auditiva', 'sordera', 'visual', 'ceguera', 'intelectual', 'cognitiva', 'psicosocial', 'mental', 'múltiple', 'autismo', 'ninguna', 'no aplica'], 0.6]], { reject: 0.3 }))

categorical('NI_APTITUD_LABORAL', 'ni-aptitud-laboral.txt', ['Apto', 'Apto con restricciones', 'No apto', 'Pendiente'], 'No apto temporalmente')
domain('NI_SALUD_OCUPACIONAL', 'NI_APTITUD_LABORAL',
  byName(['aptitud_?(laboral|m[eé]dica)|concepto_?(de_?)?aptitud|examen_?(m[eé]dico_?)?(ocupacional|preempleo|de_?ingreso|de_?retiro|peri[oó]dico)|accidente_?(de_?)?trabajo|enfermedad_?(laboral|profesional|com[uú]n)|riesgos?_?(laborales?|profesionales?)|licencia(_?(m[eé]dica|por_?enfermedad|de_?maternidad|d[ií]as))|d[ií]as_?(de_?)?licencia|incapacidad(_?(m[eé]dica|laboral|d[ií]as|temporal|permanente))?|subsidio_?(por_?)?(enfermedad|maternidad|lactancia)|ausentismo', 0.85]),
  byList([['ni-detectar-aptitud-laboral.txt', ['apto', 'no apto', 'apto con restricciones', 'pendiente', 'apto con recomendaciones'], 0.6]], { reject: 0.3 }))

domain('NI_SALUD_REPRODUCTIVA', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['embarazo|embarazada|gestante|gestaci[oó]n|edad_?gestacional|semanas_?(de_?)?gestaci[oó]n|fur|fum|fecha_?[uú]ltima_?(regla|menstruaci[oó]n)|control_?prenatal|prenatal|parto(_?tipo)?|ces[aá]rea|aborto|m[eé]todo_?(de_?)?planificaci[oó]n|planificaci[oó]n_?familiar|anticoncepci[oó]n|anticonceptivo|fertilidad|salud_?(sexual|reproductiva)|pregnan(t|cy)|contracepti(on|ve)', 0.9]))

domain('NI_SALUD_MENTAL', 'NI_CATEGORIA_SUPRIMIDA',
  byName(['salud_?mental|trastorno[a-z_]*|psiqui[aá]tri[a-z_]*|psicol[oó]gi[a-z_]*|depresi[oó]n|ansiedad|suicid[a-z_]*|intento_?(de_?)?suicidio|autolesi[oó]n|consumo_?(de_?)?(sustancias|alcohol|drogas)|adicci[oó]n(es)?|alcoholismo|tabaquismo|mental_?health', 0.9]))

// ── FIN · Financial data (art. 3 g) ─────────────────────────────────────────
//
// Few laws say it as plainly: "datos económicos financieros" and "información crediticia y
// financiera" are sensitive data (art. 3 g), and the Reglamento asks for express consent to process
// financial or patrimonial data (Decreto 36-2012, art. 7 b). Banks and the credit bureaus answer to
// their own laws — article 54 leaves the information handled by the SIBOIF, the CONAMI, the entities
// they supervise and the private credit bureaus to them —, but a copy of that information in any other
// system is back under the law.

// Credit history is what the Central de Riesgos of the SIBOIF and the private bureaus — TransUnion and
// SinRiesgos — collect and report, rated A to E.
decompose('NI_HISTORIAL_CREDITICIO', [
  [String.raw`(\d{1,4})`, DIGITS],
  [FLAG, apply('NI_BANDERA')],
], apply(lookup('NI_ESTADO_CREDITO', 'ni-estados-credito.txt', ['Al día', 'Atraso de 30 días', 'Atraso de 60 días', 'Atraso de 90 días', 'Atraso de 120 días o más', 'Saneado', 'En cobro judicial', 'Reestructurado', 'Sin historial crediticio'])), 'Reportado en la central de riesgos')
domain('NI_FIN_HISTORIAL_CREDITICIO', 'NI_HISTORIAL_CREDITICIO',
  byName(['historial_?(crediticio|de_?cr[eé]dito)|bur[oó]_?(de_?)?cr[eé]dito|transunion|sinriesgos|sin_?riesgos|central_?(de_?)?riesgos?|cdr_?(siboif|reporte|consulta)|score(_?(crediticio|interno))?|puntaje_?(de_?)?cr[eé]dito|calificaci[oó]n_?(de_?)?(riesgo|cr[eé]dito|cartera|deudor)|clasificaci[oó]n_?(de_?)?(riesgo|deudor)|d[ií]as_?(de_?)?atraso|d[ií]as_?(de_?)?mora|estado_?(de_?)?(cr[eé]dito|cartera|obligaci[oó]n)|morosidad|moroso|cobro_?compulsivo|credit_?score|credit_?rating', 0.9]))

domain('NI_FIN_DEUDA', ENGINE.CM_NUMERIC,
  byName(['saldo_?(deuda|cr[eé]dito|capital|obligaci[oó]n|cartera|en_?mora|adeudado|pr[eé]stamo|tarjeta)|monto_?(de_?la_?)?(deuda|cuota|obligaci[oó]n|cr[eé]dito|pr[eé]stamo|atraso|mora|desembolsado)|deuda(_?total)?|l[ií]mite_?(de_?)?(cr[eé]dito|tarjeta)|cuota_?mensual|loan_?(amount|balance)|outstanding_?balance|debt', 0.85]),
  byType(NUMBER()))

// Balances and movements are under banking secrecy: the Ley General de Bancos (Ley 561, art. 113)
// forbids banks to report the deposits of their clients.
domain('NI_FIN_SALDOS_MOVIMIENTOS', ENGINE.CM_NUMERIC,
  byName(['saldo_?(cuenta|ahorros?|corriente|disponible|promedio|dep[oó]sito|certificado|inversi[oó]n)|monto_?(transacci[oó]n|movimiento|retiro|dep[oó]sito|transferencia|certificado)|importe_?(transacci[oó]n|movimiento)|certificado_?(de_?)?(dep[oó]sito|inversi[oó]n)(_?monto)?|dep[oó]sito_?a_?plazo|account_?balance|transaction_?amount', 0.85]),
  byType(NUMBER()))

domain('NI_FIN_INGRESOS', ENGINE.CM_NUMERIC,
  byName(['salario(_?(b[aá]sico|mensual|bruto|neto|nominal|cotizable))?|sueldo(_?(b[aá]sico|mensual|bruto|neto))?|ingresos?(_?(mensuales?|totales?|familiares?|declarados?|netos?))?|remuneraci[oó]n|devengado|honorarios|d[eé]cimo_?tercer_?mes|aguinaldo|bonificaci[oó]n|comisiones|salario_?(cotizable|inss)|ingreso_?(base|familiar)|salary|income|wages?', 0.85]),
  byType(NUMBER()))

domain('NI_FIN_PATRIMONIO', ENGINE.CM_NUMERIC,
  byName(['patrimonio(_?(neto|l[ií]quido))?|activos?_?(totales?)?|valor_?(del_?)?(inmueble|veh[ií]culo|bienes|tasaci[oó]n|fiscal|comercial|catastral)|tasaci[oó]n|aval[uú]o|inversiones|net_?worth', 0.85]),
  byType(NUMBER()))

domain('NI_FIN_PENSION', ENGINE.CM_NUMERIC,
  byName(['pensi[oó]n(_?(monto|mensual|valor|afp|solidaria))?|monto_?(pensi[oó]n|jubilaci[oó]n|beneficio|subsidio|aporte)|valor_?(pensi[oó]n|subsidio|beneficio)|pensi[oó]n_?(inss|ivm|vejez|invalidez|reducida)|cuota_?alimentaria|manutenci[oó]n|pension_?amount', 0.9]),
  byType(NUMBER()))

// Remittances are about a quarter of the economy: the amount says who supports the family from abroad.
domain('NI_FIN_REMESAS', ENGINE.CM_NUMERIC,
  byName(['remesa[a-z0-9_]*|monto_?remesa|env[ií]o_?(de_?)?(dinero|remesa)|receptor_?(de_?)?remesas|recibe_?remesas|remittance[a-z_]*|money_?transfer', 0.9]),
  byType(NUMBER()))

// The Dirección General de Ingresos keeps the tax returns; income and taxes paid are financial data.
domain('NI_FIN_TRIBUTARIO', ENGINE.CM_NUMERIC,
  byName(['impuesto_?(pagado|anual|liquidado|a_?pagar)|monto_?(impuesto|ir|iva|isc|retenci[oó]n)|ir_?(anual|mensual|retenido|pagado|a_?pagar)|iva_?(pagado|a_?pagar|acreditable)|renta_?(imponible|neta|bruta|neta_?imponible)|base_?imponible|utilidad(es)?(_?(neta|bruta|del_?ejercicio))?|p[eé]rdida(s)?(_?del_?ejercicio)?|retenci[oó]n_?(ir|iva|en_?la_?fuente)|pago_?m[ií]nimo_?definitivo|anticipo_?ir|tax_?(paid|amount|due)|taxable_?income', 0.85]),
  byType(NUMBER()))

// The State's programmes: Hambre Cero gives a productive bonus to rural families, Usura Cero lends to
// women with small businesses, Plan Techo and Casas para el Pueblo help with housing.
const PROGRAMMES = ['Hambre Cero', 'Usura Cero', 'Plan Techo', 'Casas para el Pueblo', 'Merienda Escolar', 'Bono Solidario', 'Ninguno']
categorical('NI_PROGRAMA_SOCIAL', 'ni-programas-sociales.txt', PROGRAMMES, 'Bono Productivo Alimentario')
domain('NI_FIN_PROGRAMA_SOCIAL', 'NI_PROGRAMA_SOCIAL',
  byName(['programa_?social|beneficiario_?(programa|subsidio|bono|tarjeta)|subsidio(_?(el[eé]ctrico|energ[ií]a|agua|transporte|tipo))?|bono_?(productivo|solidario|social|escolar)|hambre_?cero|usura_?cero|plan_?techo|casas_?para_?el_?pueblo|merienda_?escolar|nivel_?(de_?)?pobreza|transferencia_?(monetaria|condicionada)|ayuda_?(social|estatal)|social_?programme', 0.9]),
  byList([['ni-detectar-programas-sociales.txt', [...PROGRAMMES, 'hambre cero', 'usura cero', 'plan techo', 'bono productivo', 'bono solidario', 'merienda escolar', 'ninguno'], 0.8],
    ['ni-detectar-codigos-banderas.txt', ['s', 'n', 'sí', 'no', '1', '2', '3', '4', '5', '6', '7', '8'], 0.3],
  ], { reject: 0.4 }))

const TENURES = ['Propia totalmente pagada', 'Propia pagándose', 'Alquilada', 'Cedida o prestada', 'Otra']
categorical('NI_TENENCIA_VIVIENDA', 'ni-tenencia-vivienda.txt', TENURES, 'Ocupada sin título')
domain('NI_FIN_VIVIENDA', 'NI_TENENCIA_VIVIENDA',
  byName(['tenencia_?(de_?)?(la_?)?vivienda|tipo_?(de_?)?tenencia|vivienda_?(propia|alquilada|tipo_?tenencia)|condici[oó]n_?(de_?)?(la_?)?vivienda|ocupaci[oó]n_?vivienda|housing_?tenure', 0.9]),
  byList([['ni-detectar-tenencia-vivienda.txt', [...TENURES, 'propia', 'alquilada', 'alquiler', 'prestada', 'cedida', 'sin título'], 0.6]], { reject: 0.3 }))

// ── PENAL · Criminal records and administrative faults (art. 3 g and 8 a) ───

// Article 8 a): criminal records and administrative faults "solo pueden ser objeto de tratamiento por
// parte de las autoridades públicas competentes". The Policía Nacional issues the record de policía,
// the courts the certificado de antecedentes penales.
categorical('NI_ANTECEDENTES', 'ni-antecedentes.txt', ['No registra antecedentes', 'Registra antecedentes', 'Imputado', 'Condenado', 'Absuelto', 'Archivado', 'Sin información'], 'Condenado por robo en 2019')
domain('NI_PENAL_ANTECEDENTES', 'NI_ANTECEDENTES',
  byName(
    ['antecedentes?(_?(penales|policiales|judiciales))?|certificado_?(de_?)?(no_?)?antecedentes|r[eé]cord_?(de_?)?polic[ií]a|record_?policial|buena_?conducta|condena(_?(penal|tipo))?|delito(_?(tipo|cometido))?|tipo_?(de_?)?(delito|infracci[oó]n)|infracci[oó]n_?penal|situaci[oó]n_?jur[ií]dica|privad[oa]_?(de_?)?libertad|recluso|interno_?(penitenciario)?|orden_?(de_?)?arresto|imputado|criminal_?record', 0.95],
    ['estado_?(del_?)?proceso|sentencia|fallo', 0.55],
  ))

// Court files: the Poder Judicial numbers a case by correlative, office, year and subject —
// `001234-ORM4-2024-PN`, the office being the Oficina de Recepción y Distribución de Causas. The
// office, the year and the subject stay; the correlative is masked.
decompose('NI_EXPEDIENTE_JUDICIAL', [
  [String.raw`(\d{3,7})([\s\-])([A-Za-z]{2,5}\d{0,2})([\s\-])(\d{4})([\s\-])([A-Za-z]{2,4})`, DIGITS, keep, keep, keep, keep, keep, keep],
  [String.raw`(\d{1,7})([\s\-/])(\d{4})`, DIGITS, keep, keep],
], CM, '001234-ORM4-2024-PN')
domain('NI_PENAL_EXPEDIENTE', 'NI_EXPEDIENTE_JUDICIAL',
  byName(
    ['n(o|ro|um|umero)_?(de_?)?(expediente_?(judicial|penal|fiscal)|caso_?(fiscal|penal)|causa|proceso_?(judicial|penal)|denuncia|querella)|expediente_?(judicial|penal|fiscal)|caso_?(fiscal|penal)|causa_?penal|referencia_?(judicial|fiscal)|n[uú]mero_?[uú]nico_?(de_?)?(caso|expediente)|n(o|ro|um|umero)_?asunto', 0.9],
    ['expediente|causa|proceso', 0.5],
  ),
  byPattern([[String.raw`\d{3,7}-[A-Z]{2,5}\d{0,2}-\d{4}-[A-Z]{2,4}`, 0.8]], { reject: 0.3 }))

// Administrative faults are sensitive beside criminal records (art. 3 g): traffic tickets of the
// Policía Nacional, fines and sanctions of the administration, disciplinary measures.
categorical('NI_FALTA_ADMINISTRATIVA', 'ni-faltas-administrativas.txt', ['Sin faltas', 'Multa de tránsito', 'Amonestación', 'Suspensión', 'Sanción administrativa', 'Otra'], 'Retención de licencia por 30 días')
domain('NI_PENAL_FALTA_ADMINISTRATIVA', 'NI_FALTA_ADMINISTRATIVA',
  byName(['faltas?_?(administrativas?|de_?tr[aá]nsito|disciplinarias?|leves?|graves?)|multas?(_?(de_?)?(tr[aá]nsito|administrativas?|tipo|motivo))|infracci[oó]n(es)?_?(administrativas?|de_?tr[aá]nsito|tr[aá]nsito|vial)|sanci[oó]n(es)?_?(administrativas?|disciplinarias?)|boleta_?(de_?)?(infracci[oó]n|multa|tr[aá]nsito)|amonestaci[oó]n|medida_?disciplinaria|record_?(de_?)?tr[aá]nsito|traffic_?(fines?|tickets?|violations?)', 0.9]),
  byList([['ni-detectar-faltas-administrativas.txt', ['sin faltas', 'multa de tránsito', 'multa', 'amonestación', 'suspensión', 'sanción administrativa', 'retención de licencia', 'boleta'], 0.6]], { reject: 0.3 }))

// ── Preset ──────────────────────────────────────────────────────────────────

const referenced = JSON.stringify([domains, algorithms.map((x) => x.config)])
const orphans = algorithms.filter((a) => !referenced.includes(`"${a.name}"`))
if (orphans.length) throw new Error(`algorithms nobody uses: ${orphans.map((a) => a.name).join(', ')}`)
const noInput = algorithms.filter((a) => a.input === undefined)
if (noInput.length) throw new Error(`algorithms without a sample input: ${noInput.map((a) => a.name).join(', ')}`)

// The essential pack: identity documents, names, contact, address and birth date. Loading it brings
// these domains and only what they lean on; the extended pack is everything.
const ESSENTIAL = [
  'NI_L1_CEDULA', 'NI_L1_RUC', 'NI_L1_DOCUMENTO_EXTRANJERO', 'NI_L1_PASAPORTE',
  'NI_L1_NOMBRE', 'NI_L1_APELLIDO', 'NI_L1_NOMBRE_COMPLETO', 'NI_L1_EMAIL', 'NI_L1_TELEFONO',
  'NI_L1_DIRECCION', 'NI_L1_DIRECCION_COMPLEMENTO', 'NI_L2_FECHA_NACIMIENTO',
]
const notDomains = ESSENTIAL.filter((name) => !domains.some((d) => d.name === name))
if (notDomains.length) throw new Error(`essential pack names domains the set does not have: ${notDomains.join(', ')}`)

// The version and the day it was built: bump both whenever anything in the set changes, so that
// whoever loaded an older one can see how old it is.
const VERSION = 1
const VERSION_DATE = '2026-12-04'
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
  region: 'central-america',
  country: 'NI',
  name: {
    en: 'Nicaragua — Ley 787 on Personal Data Protection',
    'pt-BR': 'Nicarágua — Ley 787 de Proteção de Dados Pessoais',
    es: 'Nicaragua — Ley 787 de Protección de Datos Personales',
  },
  summary: {
    en: 'Discovers and masks Nicaraguan personal data under Law 787 on the protection of personal data, which binds public and private files, protects legal persons too and lets data be processed and transferred without consent after a dissociation procedure (art. 3 h, 6 b and 13): direct identifiers (cédula with a valid check letter, RUC, company name, passport, names, contact, landmark addresses, accounts, plates), quasi-identifiers (birth date, municipio, postal code), the sensitive data of article 3 g) — racial and ethnic origin and the indigenous and Afro-descendant peoples of the Costa Caribe, mother tongue, political affiliation, religious, philosophical and moral creed, trade-union membership, sexual life —, migratory status, health, biometric and genetic data, economic, financial and credit data, criminal records and administrative faults.',
    'pt-BR': 'Descobre e mascara dados pessoais nicaraguenses segundo a Ley 787 de proteção de dados pessoais, que vincula arquivos públicos e privados, protege também a pessoa jurídica e permite tratar e transferir dados sem consentimento depois de um procedimento de dissociação (art. 3 h, 6 b e 13): identificadores diretos (cédula com letra verificadora válida, RUC, razão social, passaporte, nomes, contato, endereços por pontos de referência, contas, placas), quase-identificadores (data de nascimento, município, código postal), os dados sensíveis do artigo 3 g) — origem racial e étnica e os povos indígenas e afrodescendentes da Costa Caribe, língua materna, filiação política, credo religioso, filosófico e moral, filiação sindical, vida sexual —, a condição migratória, dados de saúde, biométricos e genéticos, dados econômicos, financeiros e de crédito, antecedentes criminais e faltas administrativas.',
    es: 'Descubre y enmascara datos personales nicaragüenses según la Ley 787 de protección de datos personales, que obliga a los ficheros públicos y privados, protege también a la persona jurídica y permite tratar y transferir datos sin consentimiento tras un procedimiento de disociación (art. 3 h, 6 b y 13): identificadores directos (cédula con letra de control válida, RUC, razón social, pasaporte, nombres, contacto, direcciones por puntos de referencia, cuentas, placas), cuasi-identificadores (fecha de nacimiento, municipio, código postal), los datos sensibles del artículo 3 g) — origen racial y étnico y los pueblos indígenas y afrodescendientes de la Costa Caribe, lengua materna, filiación política, credo religioso, filosófico y moral, afiliación sindical, vida sexual —, la condición migratoria, datos de salud, biométricos y genéticos, datos económicos, financieros y crediticios, antecedentes penales y faltas administrativas.',
  },
  profileSet: {
    name: `NI - Ley 787 - v${VERSION}`,
    description: 'Ley 787 - datos personales y sensibles',
    threshold: 60,
    classifiers: classifiers.map((c) => c.name),
  },
  packs: {
    essential: {
      description: 'Paquete esencial de la Ley 787',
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
