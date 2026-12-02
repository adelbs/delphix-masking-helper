#!/usr/bin/env node
/**
 * Builds the Guatemala pre-configured profile set: preset.json and files/.
 *
 *   node presets/guatemala-decreto-57-2008/build.mjs
 *
 * Guatemala has no general data protection law. The set follows the nearest rule in force, the Ley de
 * Acceso a la Información Pública (Decreto 57-2008), whose article 9 defines personal and sensitive
 * data and whose articles 30 to 32 bind those who hold them, together with the Constitution (arts. 24
 * and 31) and the computer crimes of the Penal Code (arts. 274 "A" to "G").
 *
 * source/ holds the hand-kept lists — given names, surnames, colonias — and the 340 municipios with the
 * 2024 population the INE projects from the 2018 census and the location of each one. Everything in
 * files/ and preset.json is generated from them and from the definitions below — edit here, then
 * build, then run verify.mjs.
 *
 * Structure of the set
 *   L1     direct identifiers      CUI (DPI) and NIT with a valid check digit, cédula de vecindad,
 *                                  foreigner documents, passport, IGSS affiliation, driving licence,
 *                                  names, contact, address, accounts, cards, devices, plates, property,
 *                                  free text
 *   L2     quasi-identifiers       birth date, age, sex, municipio and its code, rural place, colonia,
 *                                  postal code, marital status, nationality, occupation, employer,
 *                                  education
 *   L3     sensitive data          art. 9.2: physical and moral characteristics, personal habits, ethnic
 *                                  origin (pueblo and linguistic community), political ideology and
 *                                  opinions, party membership (Constitution art. 31), religious beliefs,
 *                                  sexual preference and life, gender identity, moral and family
 *                                  situation, trade unions, biometric and genetic data, victims
 *   SALUD  health data             art. 9.2: clinical record, coverage, ICD-10, procedures, medicines,
 *                                  HIV, disability, occupational, reproductive and mental health
 *   FIN    financial and tax data  credit history and bank secrecy, debt, income, assets, pensions,
 *                                  remittances, social programmes, housing, taxes (Constitution art. 24)
 *   PENAL  criminal records        criminal and police record certificates, court and prosecution files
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
  description: 'Nombre de la columna y variantes usadas en sistemas guatemaltecos.',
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
const COLONIAS = unique(readLines('colonias.txt'))
// Many Mayan surnames are words of three letters — Pop, Can, Tax, Bin, Tut — that are also English
// or Spanish words. They are masked like any surname, but a column of them is not evidence of names.
const DETECTABLE = (list) => list.filter((w) => fold(w).length > 3 && !['Lima', 'Simón'].includes(w))

const MUNICIPIOS = readLines('municipios.tsv').map((line) => {
  const [code, name, departmentCode, department, lat, lon, population, aliases = ''] = line.split('\t')
  return { code, name, departmentCode, department, lat: Number(lat), lon: Number(lon), population: Number(population), aliases: aliases ? aliases.split(',') : [] }
})
if (MUNICIPIOS.length !== 340) throw new Error(`expected the 340 municipios, found ${MUNICIPIOS.length}`)
for (const m of MUNICIPIOS) if (!/^\d{4}$/.test(m.code) || m.code.slice(0, 2) !== m.departmentCode || Number.isNaN(m.lat) || !(m.population > 0)) throw new Error(`${m.name}: bad code, location or population`)
const DEPARTMENTS = unique(MUNICIPIOS.map((m) => m.department))
if (DEPARTMENTS.length !== 22) throw new Error(`expected 22 departamentos, found ${DEPARTMENTS.length}`)

// ── Shared algorithms ───────────────────────────────────────────────────────

// Vowels map to vowels and consonants to consonants, so a masked document number keeps its
// structure; digits map to digits. Separators are in no group and stay. minMaskedPositions 0 lets
// a placeholder such as "N/A" through instead of failing the row.
algorithm('GT_CM_ALFANUM', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789', 'AEIOU', 'BCDFGHJKLMNPQRSTVWXYZ', 'aeiou', 'bcdfghjklmnpqrstvwxyz', 'ÁÉÍÓÚÜ', 'áéíóúü'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, 'A1234567')
// Digits only: the spaces and hyphens of a CUI or a NIT stay.
algorithm('GT_CM_DIGITOS', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, '12345678')
// A digit that may not become a zero: the first digit of a NIT.
algorithm('GT_CM_DIGITO_1_9', 'characterMapping.CharacterMapping', {
  characterGroups: ['123456789'],
  caseSensitive: true,
  minMaskedPositions: 0,
}, '5')
// Upper-case letters on their own: the letters of a plate.
algorithm('GT_CM_LETRAS', 'characterMapping.CharacterMapping', {
  characterGroups: ['ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  caseSensitive: true,
  minMaskedPositions: 0,
}, 'BCD')
// Digits and upper-case letters, one group each.
algorithm('GT_CM_DIGITOS_LETRAS', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, 'P123BCD')
// Hex letters form their own group, so a MAC, UUID or IPv6 stays valid hex.
algorithm('GT_CM_HEX', 'characterMapping.CharacterMapping', {
  characterGroups: ['0123456789', 'abcdef', 'ABCDEF', 'ghijklmnopqrstuvwxyz', 'GHIJKLMNOPQRSTUVWXYZ'],
  caseSensitive: true,
  minMaskedPositions: 0,
  preserveLeadingZeros: true,
}, '3c:22:fb:9a:10:e4')
decompose('GT_IDENTIDAD', [['(.*)', keep]], keep, '123456789')
decompose('GT_REDACTAR', [['(.+)', { type: 'REDACT', redactCharacter: 'X' }]], keep, 'clave123')
lookup('GT_SUPRIMIR', 'gt-sin-informacion.txt', ['Sin información'], 'Trastorno depresivo recurrente', 'PRESERVE_LOOKUP_FILE')

// Yes/no columns keep their vocabulary: a CHAR(1) S/N stays S/N.
decompose('GT_BANDERA', [
  [String.raw`(?i)(s[ií]|no)`, apply(lookup('GT_BANDERA_SI_NO', 'gt-bandera-si-no.txt', ['Sí', 'No']))],
  ['(?i)(true|false)', apply(lookup('GT_BANDERA_TRUE_FALSE', 'gt-bandera-true-false.txt', ['true', 'false']))],
  ['(?i)(yes)', apply(lookup('GT_BANDERA_YES_NO', 'gt-bandera-yes-no.txt', ['Yes', 'No']))],
  ['(?i)([sn])', apply(lookup('GT_BANDERA_S_N', 'gt-bandera-s-n.txt', ['S', 'N']))],
  ['(?i)([yx])', apply(lookup('GT_BANDERA_Y_N', 'gt-bandera-y-n.txt', ['Y', 'N']))],
  ['([01])', apply(lookup('GT_BANDERA_0_1', 'gt-bandera-0-1.txt', ['0', '1']))],
], keep, 'S')

const FLAG = String.raw`(?i)(s[ií]|no|true|false|yes|[snyx01])`
/**
 * A categorical attribute: flags stay flags, numeric codes are replaced by another code of `codes`
 * (or get other digits), and any other value is replaced by one from `values` — or suppressed, when
 * no list is given.
 */
function categorical(name, fileName, values, input, codes) {
  const replacement = values ? lookup(`${name}_LISTA`, fileName, values) : 'GT_SUPRIMIR'
  const code = codes ? apply(lookup(`${name}_CODIGO`, fileName.replace(/\.txt$/, '-codigos.txt'), codes)) : apply('GT_CM_ALFANUM')
  // A code that goes through a lookup is looked up without the zeros on the left, which stay.
  const pattern = codes ? [String.raw`(0*)([1-9]\d{0,5}|0)`, keep, code] : [String.raw`(\d{1,6})`, code]
  return decompose(name, [[FLAG, apply('GT_BANDERA')], pattern], apply(replacement), input)
}
categorical('GT_CATEGORIA_SUPRIMIDA', null, null, 'Trastorno depresivo recurrente')
const CM = apply('GT_CM_ALFANUM')
const DIGITS = apply('GT_CM_DIGITOS')

// ── L2 · Where people live (first, because the CUI carries a municipio) ─────
//
// The 22 departamentos hold 340 municipios. By the INE's 2024 projection from the 2018 census, 97 of
// them have fewer than 20,000 inhabitants — 1.2 million people — and the smallest about 2,700. A birth
// date, a sex and one of those municipios point at a handful of people. A small municipio becomes the
// nearest one of at least 20,000 in the same departamento; every departamento is far above the
// threshold and stays.

const distance = (a, b) => {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}
const SMALL_PLACE = 20000
const nearest = (place, candidates) => candidates.reduce((best, x) => (distance(place, x) < distance(place, best) ? x : best))
const largeMunicipios = MUNICIPIOS.filter((m) => m.population >= SMALL_PLACE)
const municipioTo = (m) => {
  const sameDepartment = largeMunicipios.filter((x) => x.departmentCode === m.departmentCode)
  return nearest(m, sameDepartment.length ? sameDepartment : largeMunicipios)
}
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
// With the departamento, as systems write it to tell homonyms apart: "San José - Petén".
const SEPARATORS = [[' - ', ''], [', ', ''], [' (', ')'], ['/', ''], ['-', '']]

/**
 * The generalization table. `places` carry name, departamento, `small` and `to` — the place they
 * become. A name shared by several places is generalized only when all of them are small, to the
 * fate of the most populous; written with the departamento, the same rule applies inside it.
 */
function generalization(places) {
  const byName = new Map()
  const byNameDepartment = new Map()
  const add = (map, key, name, p) => {
    const entry = map.get(key) ?? { spellings: new Set(), all: new Set() }
    entry.spellings.add(name)
    entry.all.add(p)
    map.set(key, entry)
  }
  for (const p of places) {
    for (const name of spellingsOf(p)) {
      add(byName, nameKey(name), name, p)
      add(byNameDepartment, `${nameKey(name)}|${p.departmentCode}`, name, p)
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
  for (const { spellings: written, all } of byNameDepartment.values()) {
    if ([...all].some((p) => !p.small)) continue
    const from = mostPopulous(all)
    for (const name of written) for (const [a, b] of SEPARATORS) pairs.push([`${name}${a}${from.department}${b}`, `${from.to.name}${a}${from.to.department}${b}`])
  }
  const withDepartment = (p) => spellingsOf(p).flatMap((name) => SEPARATORS.map(([a, b]) => `${name}${a}${p.department}${b}`))
  const kept = new Set(variants(places.filter((p) => !p.small).flatMap((p) => [...withDepartment(p), ...spellingsOf(p)].map((n) => [n, n]))).map(([from]) => from))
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

const municipioPlaces = MUNICIPIOS.map((m) => ({ ...m, small: m.population < SMALL_PLACE, to: m.population < SMALL_PLACE ? municipioTo(m) : m }))
const places = generalization(municipioPlaces)
cleansing('GT_MUNICIPIO', 'gt-municipios-generalizados.txt', places.table, 'Santa María Visitación', '|')

// Codes of the Instituto Nacional de Estadística: two digits for the departamento and two for the
// municipio, 0101 to 2217. The same four digits close the CUI.
const codePairs = municipioPlaces.filter((m) => m.small).map((m) => [m.code, m.to.code])
codeCleansing('GT_CODIGO_MUNICIPIO', 'gt-codigos-municipio-generalizados.txt', codePairs, '0703', '|')

// ── L1 · CUI (DPI) and NIT ──────────────────────────────────────────────────
//
// The Código Único de Identificación that RENAP assigns at birth (Decreto 90-2005, art. 4) is printed
// on the Documento Personal de Identificación and has thirteen digits, written `1234 56789 0101`:
// eight assigned digits, a check digit, and the departamento and municipio where the birth was
// registered. The check digit is the sum of the first eight digits weighted 2 to 9 from the left,
// modulus 11; a remainder of 10 is never issued. Since 2017 the CUI is also the number of the driving
// licence, the passport, the IGSS affiliation and the university card, and since March 2025 the SAT
// accepts it as the NIT of a natural person.
//
// Check Digit writes eleven minus the remainder, so the **complementary weights** (11 − w) make it
// write the remainder itself. What it cannot do is avoid the remainder 10: a body whose remainder is
// 10 has no valid digit. The set walks the cycle instead. A first Check Digit masks the eight digits
// and writes a flag — 1 exactly when the remainder is 10 —; while the flag is up, the same digit
// mapping is applied again to the masked body and the flag recomputed. The mapping is a bijection of
// eight-digit strings, so walking its cycle until the remainder is valid is a bijection of the valid
// bodies: no two CUIs collide. Five rounds leave one body in about two million unresolved. The
// municipio goes through the generalization table of the municipios.
const CUI_WEIGHTS = [2, 3, 4, 5, 6, 7, 8, 9]
// Check Digit always writes (modulus − remainder): with the complementary weights, that is the
// remainder of the true weights.
const complement = (weights) => weights.map((w) => (11 - (w % 11)) % 11)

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

const CUI_ROUNDS = 5
checkDigit('GT_CUI_MASCARA', CUI_WEIGHTS, 11, 'GT_CM_DIGITOS', '1234 56789')
decompose('GT_CUI_REMAPEO', [[String.raw`(\d{4}[\s\-]?\d{4})(1)`, apply(fixedWidth('GT_CM_DIGITOS')), keep]], keep, '1234 56781')
checkDigit('GT_CUI_MARCA', CUI_WEIGHTS, 11, 'GT_IDENTIDAD', '1234 56781')
checkDigit('GT_CUI_VERIFICADOR', complement(CUI_WEIGHTS), 11, 'GT_IDENTIDAD', '1234 56781')
chain('GT_CUI_CUERPO', [
  'GT_CUI_MASCARA',
  ...Array.from({ length: CUI_ROUNDS }, () => ['GT_CUI_REMAPEO', 'GT_CUI_MARCA']).flat(),
  'GT_CUI_VERIFICADOR',
], '1234 56789')
const CUI_SHAPE = String.raw`\d{4}[\s\-]?\d{5}[\s\-]?\d{4}`
decompose('GT_CUI', [
  [String.raw`(\d{4}[\s\-]?\d{5})([\s\-]?)(\d{4})`, apply('GT_CUI_CUERPO'), keep, apply('GT_CODIGO_MUNICIPIO_TABLA')],
], DIGITS, '1234 56789 0101')

// The NIT of the Superintendencia de Administración Tributaria is a number of one to eleven digits and
// a check digit, written `576937-K`: weights 2, 3, 4… from the right, modulus 11, eleven minus the
// remainder — 0 when that is eleven and **K** when it is ten. Check Digit writes both as 0. An
// **auxiliary Check Digit with doubled weights** tells them apart (doubling maps the remainder 0 to 0
// and 1 to 2, so the auxiliary writes zero for the first and nine for the second), and a Regex
// Decompose writes 0 or K and drops the auxiliary. The weights depend on the length, so each length
// has its own pair of Check Digits; the steps around them are shared. A legal person's NIT cannot be
// told from a natural person's, so every NIT is masked.
const doubled = (weights) => weights.map((w) => (2 * w) % 11)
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
const nitDigit = (body) => {
  const sum = [...body].reverse().reduce((a, c, i) => a + Number(c) * (i + 2), 0)
  const c = (11 - (sum % 11)) % 11
  return c === 10 ? 'K' : String(c)
}
const nitExample = (length) => { const body = '5769371152'.repeat(2).slice(0, length); return `${body}-${nitDigit(body)}` }

// The body keeps its length: the first digit never becomes a zero.
decompose('GT_NIT_NUMERO', [[String.raw`([1-9])(\d*)`, apply('GT_CM_DIGITO_1_9'), apply(fixedWidth('GT_CM_DIGITOS'))]], apply(fixedWidth('GT_CM_DIGITOS')), '576937')
const NIT_HEAD = String.raw`\d+[\s\-]?`
widen('GT_NIT_ESPACIO', NIT_HEAD, '779141-0')
resolve('GT_NIT_VERIFICADOR', NIT_HEAD, ['0', 1, 2, 3, 4, 5, 6, 7, 8, 9, 'K'], '779141-09')
const NIT_LENGTHS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
for (const length of NIT_LENGTHS) {
  const weights = Array.from({ length }, (_, i) => length + 1 - i)
  const L = String(length).padStart(2, '0')
  checkDigit(`GT_NIT_${L}_MASCARA`, weights, 11, 'GT_NIT_NUMERO', nitExample(length))
  checkDigit(`GT_NIT_${L}_AUXILIAR`, [...doubled(weights), 0], 11, 'GT_IDENTIDAD', `${nitExample(length).replace(/K$/, '0')}0`)
  chain(`GT_NIT_${L}`, [`GT_NIT_${L}_MASCARA`, 'GT_NIT_ESPACIO', `GT_NIT_${L}_AUXILIAR`, 'GT_NIT_VERIFICADOR'], nitExample(length))
}
// Shortest first: zeros on the left of a NIT stored in a zero-filled column are padding.
const NIT_PATTERNS = NIT_LENGTHS.map((length) => [`(\\d{${length}}[\\s\\-]?[\\dKk])`, apply(`GT_NIT_${String(length).padStart(2, '0')}`)])
// "CF", consumidor final, is what an invoice carries when the buyer gives no NIT.
const CONSUMIDOR_FINAL = [String.raw`(?i)(c\s*/?\s*f|consumidor\s+final)`, keep]
decompose('GT_NIT', [
  // The CUI of a natural person, accepted as the NIT since 2025.
  [`(${CUI_SHAPE})`, apply('GT_CUI')],
  ...NIT_PATTERNS,
  CONSUMIDOR_FINAL,
], CM, '576937-K')

// A document column holds CUIs, NITs, passports and older cédulas: each value goes by its shape.
decompose('GT_DOCUMENTO', [
  [`(${CUI_SHAPE})`, apply('GT_CUI')],
  ...NIT_PATTERNS.map(([regex, action]) => [regex.replace('[\\s\\-]?', '-'), action]),
], CM, '1234 56789 0101')

const DOC_OWNER = 'cliente|cli|paciente|pac|usuario|afiliado|asegurado|beneficiario|benef|titular|empleado|emp|trabajador|colaborador|alumno|estudiante|deudor|codeudor|fiador|solicitante|propietario|arrendatario|inquilino|conductor|responsable|representante|apoderado|persona|ciudadano|votante|contribuyente|proveedor|socio|conyuge|padre|madre|hijo|familiar|jubilado|pensionado|cotizante'
domain('GT_L1_CUI', 'GT_DOCUMENTO',
  byName(
    [`cui|c_u_i|c[oó]digo_?[uú]nico(_?de_?identificaci[oó]n)?|dpi|d_p_i|documento_?personal(_?de_?identificaci[oó]n)?|n(o|ro|um|umero)_?(cui|dpi|documento|doc|identificaci[oó]n|id(ent)?)|doc_?identidad|numdoc|nrodoc|(${DOC_OWNER})_?(cui|dpi|doc|documento)|(cui|dpi)_?(${DOC_OWNER})`, 0.9],
    ['documento|doc|identificaci[oó]n', 0.6],
  ),
  byType(STRING(13), NUMBER(12)),
  byPattern([
    [String.raw`\d{4}[\s\-]\d{5}[\s\-]\d{4}`, 0.9],
    [String.raw`\d{9}(0[1-9]|1\d|2[0-2])(0[1-9]|[12]\d|3[0-3])`, 0.6],
  ], { reject: 0.3 }))

domain('GT_L1_NIT', 'GT_NIT',
  byName([`nit[a-z0-9_]*|n(o|ro|um|umero)_?nit|n[uú]mero_?(de_?)?identificaci[oó]n_?tributaria|(${DOC_OWNER})_?nit|nit_?(${DOC_OWNER})|id_?tributario|tax_?id|rtu`, 0.9]),
  byPattern([
    [String.raw`\d{4,10}-[\dK]`, 0.6],
    [String.raw`\d{4,10}K`, 0.6],
  ], { reject: 0.3 }))

// ── L1 · Other identity documents ───────────────────────────────────────────

// The cédula de vecindad, kept by the municipalities until RENAP replaced it, lost its validity in
// 2013 but stays in older records: an order (a letter and the departamento number) and a register
// number, `A-1 123456`.
domain('GT_L1_CEDULA_VECINDAD', 'GT_CM_ALFANUM',
  byName(['c[eé]dula(_?(de_?)?vecindad)?(_?(orden|registro|n(o|ro|um|umero)))?|n(o|ro|um|umero)_?c[eé]dula|orden_?(de_?)?c[eé]dula|registro_?(de_?)?c[eé]dula|extendida_?en', 0.85]),
  byPattern([[String.raw`[A-UÑ][\s\-]?\d{1,2}[\s,\-]+\d{1,7}`, 0.5]], { reject: 0.3 }))

// Foreign residents get a DPI with a CUI of their own; the older documents stay as they were.
domain('GT_L1_DOCUMENTO_EXTRANJERO', 'GT_DOCUMENTO',
  byName(['carn[eé]_?(de_?)?residente|carn[eé]_?(de_?)?extranjer[oa]|documento_?(de_?)?extranjer[oa]|doc_?extranjero|dpi_?extranjero|residencia_?(n(o|ro|um|umero)|permanente|temporal)|n(o|ro|um|umero)_?(residencia|extranjer[ií]a)|permiso_?(de_?)?(residencia|trabajo|permanencia)|visa(_?(n(o|ro|um|umero)))?|tarjeta_?(de_?)?visitante|condici[oó]n_?migratoria_?n(o|ro|um|umero)', 0.85]))

domain('GT_L1_PASAPORTE', 'GT_DOCUMENTO',
  byName(['pasaporte[a-z0-9_]*|n(o|ro|um|umero)_?pasaporte|passport[a-z0-9_]*', 0.9]),
  byPattern([[String.raw`[A-Z]\d{6,9}`, 0.4]], { reject: 0.3 }))

// RENAP keeps the birth, marriage and death entries; older systems cite the book, folio and entry.
domain('GT_L1_PARTIDA', 'GT_CM_ALFANUM',
  byName(['partida_?(de_?)?(nacimiento|matrimonio|defunci[oó]n)(_?(n(o|ro|um|umero)|folio|libro))?|n(o|ro|um|umero)_?partida|folio_?(partida|libro)|libro_?(partida|registro)|inscripci[oó]n_?(de_?)?(nacimiento|matrimonio|defunci[oó]n)|certificado_?(de_?)?(nacimiento|matrimonio|defunci[oó]n)|acta_?(de_?)?(nacimiento|matrimonio|defunci[oó]n)', 0.85]))

// Since 2017 the IGSS affiliation number of a Guatemalan is the CUI; older affiliations keep their own
// number, mapped digit by digit.
domain('GT_L1_AFILIACION_IGSS', 'GT_DOCUMENTO',
  byName(['(?<!(suspensi[oó]n|cobertura|programa|derecho|d[ií]as|cuota|aporte)_?)igss(?!_?(cobertura|programa|derecho|suspensi[oó]n|cuota|aporte|patronal_?monto))[a-z0-9_]*|n(o|ro|um|umero)_?(igss|afiliaci[oó]n|afiliado|patronal|asegurado)|afiliaci[oó]n_?igss|afiliado_?igss|n(o|ro|um|umero)_?patronal|seguro_?social_?n(o|ro|um|umero)|n(o|ro|um|umero)_?seguro_?social', 0.85]))

// The driving licence of the Departamento de Tránsito carries the CUI as its number since 2017.
domain('GT_L1_LICENCIA', 'GT_DOCUMENTO',
  byName(['licencia(_?(de_?)?conduc(ir|cion))?(_?(n(o|ro|um|umero)|tipo))?|n(o|ro|um|umero)_?licencia|driver_?licen[cs]e|driving_?licen[cs]e', 0.95]))

// Professions are practised by colegiación compulsory under the Constitution (art. 90): the number of
// a doctor, lawyer, engineer or accountant identifies them.
domain('GT_L1_COLEGIADO', 'GT_CM_ALFANUM',
  byName(['colegiado(_?(activo|n(o|ro|um|umero)))?|n(o|ro|um|umero)_?(de_?)?colegiado|colegiatura|registro_?(m[eé]dico|profesional)|matr[ií]cula_?profesional', 0.85]))

// The Ministerio de Educación gives each student a código personal; universities give a carné.
domain('GT_L1_CODIGO_ESTUDIANTE', 'GT_CM_ALFANUM',
  byName(['c[oó]digo_?(personal|mineduc|de_?estudiante|de_?alumno)|carn[eé](_?(universitario|estudiante|usac|alumno))?|n(o|ro|um|umero)_?(de_?)?carn[eé]|registro_?acad[eé]mico|registro_?estudiantil', 0.8]))

// ── L1 · Names ──────────────────────────────────────────────────────────────

const NOT_A_PERSON = 'producto|prod|item|articulo|empresa|emp|razon|social|comercial|archivo|calle|avenida|colonia|zona|aldea|caserio|barrio|municipio|departamento|depto|dpto|pais|banco|sucursal|agencia|plan|campana|proyecto|servicio|tabla|columna|campo|usuario|host|servidor|dominio|marca|modelo|categoria|tipo|centro|escuela|colegio|institucion|universidad|curso|materia|documento|doc|unidad|clinica|hospital|igss|seguro|area|dependencia|cargo|sistema|app|aplicacion|grupo|lista|reporte|informe|proceso|evento|tarea|perfil|rol|clase|objeto|cuenta|medicamento|diagnostico|estudio|programa|beneficio|partido|sindicato|religion|pueblo|comunidad|idioma|lugar|sede|local|tienda|bodega|proveedor|convenio|contrato|poliza|aseguradora|entidad|organismo|organizacion|parametro|variable|metodo|funcion|indice|job|script|cola|recurso|red|dispositivo|plantilla|imagen|foto|pagina|sitio|modulo|menu|opcion|accion|permiso|concepto|impuesto|moneda|emisor|factura|comprobante|pago|forma|ruta|linea|actividad|rubro|sector|file|table|column|field|user|server|product|company|category|type|school|document|department|system|group|report|role|account|place|store|supplier|contract|device|image|page|module|action|key|label|code|project|city|country|street|bank'
const PERSON_ROLE = 'cliente|cli|paciente|pac|usuario|afiliado|asegurado|beneficiario|benef|titular|empleado|trabajador|colaborador|alumno|estudiante|deudor|codeudor|fiador|solicitante|propietario|arrendatario|inquilino|conductor|responsable|representante|apoderado|persona|ciudadano|contribuyente|madre|padre|conyuge|conviviente|contacto|referencia|victima|agraviado|denunciante|sindicado|imputado|procesado|testigo|medico|docente|socio|heredero|donante|tutor|jubilado|pensionado|cotizante|customer|patient|employee|member|holder|mother|father|spouse|contact|person|student|driver|owner'
const PARTICLES = String.raw`(?i)(de|del|la|las|los|y|e|san|santa|van|von|di|da)`

algorithm('GT_NOMBRE', 'name.Name', {
  lookupFile: { uri: file('gt-nombres.txt', GIVEN_NAMES) },
  maskedValueCase: 'PRESERVE_INPUT', filterAccent: true, inputCaseSensitive: false,
}, 'Petrona')
algorithm('GT_APELLIDO', 'name.Name', {
  lookupFile: { uri: file('gt-apellidos.txt', SURNAMES) },
  maskedValueCase: 'PRESERVE_INPUT', filterAccent: true, inputCaseSensitive: false,
}, 'Ixcoy')
// A word of a name. "de", "del", "la" stay where they are: "María de los Ángeles", "Ana de León".
decompose('GT_PALABRA_NOMBRE', [[PARTICLES, keep]], apply('GT_NOMBRE'), 'Catarina')
decompose('GT_PALABRA_APELLIDO', [[PARTICLES, keep]], apply('GT_APELLIDO'), 'Tzul')
const N = apply('GT_PALABRA_NOMBRE')
const S = apply('GT_PALABRA_APELLIDO')

decompose('GT_NOMBRES', [
  [String.raw`(\S+)`, N],
  [String.raw`(\S+)\s+(\S+)`, N, N],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, N, N, N],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, N, N],
], CM, 'Ana Lucía')
decompose('GT_APELLIDOS', [
  [String.raw`(\S+)`, S],
  [String.raw`(\S+)\s+(\S+)`, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, S, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, S, S, S, S],
], CM, 'Tzul Batz de López')
// Guatemalan order: one or two given names, the father's surname, the mother's surname — and, for a
// married woman who uses it, "de" and the husband's surname. Two words are a given name and a
// surname; three, a given name and two surnames; four, two and two. APELLIDOS, NOMBRES with a comma.
decompose('GT_NOMBRE_COMPLETO', [
  [String.raw`([^,]+),\s*(.+)`, apply('GT_APELLIDOS'), apply('GT_NOMBRES')],
  [String.raw`(\S+)`, N],
  [String.raw`(\S+)\s+(\S+)`, N, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)`, N, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, S, S, S],
  [String.raw`(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)`, N, N, N, S, S, S],
], CM, 'Juan Carlos Tzul Batz')
const NAME_WORDS = ['de', 'del', 'la', 'las', 'los', 'y']

domain('GT_L1_NOMBRE', 'GT_NOMBRES',
  byName(
    ['primer_?nombre|segundo_?nombre|tercer_?nombre|nombres?_?(de_?)?pila|pri(mer)?_?nom|seg(undo)?_?nom|nombre_?1|nombre_?2|first_?names?|given_?names?|fname|middle_?names?|nombres(?!_?(completos?|y_?apellidos?|apellidos?))', 0.85],
    [`nombre(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|completo|apellidos?|usuario|corto|largo))|nom(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}))|name(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|full|complete|last|first))`, 0.5],
  ),
  byList([['gt-detectar-nombres.txt', [...DETECTABLE(GIVEN_NAMES), ...NAME_WORDS], 0.7]], { tokenize: true, reject: 0.3 }))

domain('GT_L1_APELLIDO', 'GT_APELLIDOS',
  byName(['apellidos?|primer_?apellido|segundo_?apellido|apellido_?(1|2|paterno|materno|casada|de_?casada)|ape_?(1|2)|last_?names?|surnames?|family_?names?|lname', 0.85]),
  byList([['gt-detectar-apellidos.txt', [...DETECTABLE(SURNAMES), ...NAME_WORDS], 0.7]], { tokenize: true, reject: 0.3 }))

domain('GT_L1_NOMBRE_COMPLETO', 'GT_NOMBRE_COMPLETO',
  byName(
    [`nombres?_?(completos?|y_?apellidos?|apellidos?)|apellidos?_?(y_?)?nombres?|nombre_?(del_?|de_?la_?)?(${PERSON_ROLE})|(${PERSON_ROLE})_?(nombre|nom)|nom_?(${PERSON_ROLE})|nombre_?(madre|padre|tutor|conyuge|conviviente|contacto_?emergencia|referencia)|full_?name|person_?name`, 0.9],
    ['madre|padre|tutor|conyuge|conviviente|representante_?legal|apoderado|fiador|beneficiario|heredero|titular|referencia_?(personal|familiar)', 0.6],
    // A bare NOMBRE holds a given name or a full name: the values decide between the two domains.
    [`nombre(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|completo|apellidos?|usuario|corto|largo))|nom(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}))|name(?!_?(${NOT_A_PERSON}|${PERSON_ROLE}|full|complete|last|first))`, 0.5],
  ),
  // 0.65: a full name found word by word reaches the threshold without the column name, and a
  // single word still goes to the given-name or surname domain, at 0.7.
  byList([['gt-detectar-nombres.txt', [...DETECTABLE(GIVEN_NAMES), ...NAME_WORDS], 0.65], ['gt-detectar-apellidos.txt', [...DETECTABLE(SURNAMES), ...NAME_WORDS], 0.65]], { tokenize: true, reject: 0.3 }))

// ── L1 · Contact ────────────────────────────────────────────────────────────

decompose('GT_EMAIL', [
  // The top-level domain becomes .test, reserved for tests: a masked address can never deliver.
  [String.raw`([^@\s]+)@([^@\s]+)\.([A-Za-z]{2,24}(?:\.[A-Za-z]{2})?)`, CM, CM, redactAs('test')],
], CM, 'petrona.tzul@gmail.com')
domain('GT_L1_EMAIL', 'GT_EMAIL',
  byName(['e_?mail[a-z0-9_]*|mail[a-z0-9_]*|correo(_?electr[oó]nico)?[a-z0-9_]*|dir_?correo|direcci[oó]n_?(de_?)?correo|direcci[oó]n_?electr[oó]nica', 0.85]),
  byType(STRING(5)),
  byPattern([[String.raw`[\p{L}\p{N}._%+'\-]+@[\p{L}\p{N}.\-]+\.[A-Za-z]{2,24}`, 1]], { reject: 0.2 }))

// Eight digits since 2004, written `5555-1234`: a landline starts with 2 or 6 in the capital and 7 in
// the rest of the country, a mobile with 3, 4 or 5. The country code and the first digit — which says
// landline or mobile — stay; the other seven digits are mapped.
decompose('GT_TELEFONO', [
  [String.raw`(\+?502[\s\-]?)?([2-7])(\d{3})([\s\-]?)(\d{4})`, keep, keep, DIGITS, keep, DIGITS],
], DIGITS, '+502 5555-1234')
domain('GT_L1_TELEFONO', 'GT_TELEFONO',
  byName(['tel|tel[eé]fono[a-z0-9_]*|tel_?(fijo|casa|oficina|trabajo|contacto|celular|m[oó]vil)|celular[a-z0-9_]*|cel|m[oó]vil|whats_?app|n(o|ro|um|umero)_?(tel|tel[eé]fono|celular|cel|contacto)|fax|phone[a-z0-9_]*|mobile[a-z0-9_]*', 0.85]),
  byPattern([
    [String.raw`(\+?502[\s\-]?)?[2-7]\d{3}[\s\-]?\d{4}`, 0.85],
  ], { reject: 0.3 }))

// Guatemalan addresses count the streets: "5a. Avenida 12-34, Zona 10" is the fifth avenue, between
// the twelfth and thirteenth streets, house 34, in zone 10. Outside the grid they name the colonia,
// the lote and the manzana, or the kilometre of a road. The whole line becomes a fictitious one.
const ordinal = (n) => `${n}a.`
const NAMED_STREETS = ['Avenida Las Américas', 'Avenida La Reforma', 'Avenida Petapa', 'Avenida Bolívar', 'Avenida Hincapié', 'Calzada Roosevelt', 'Calzada Aguilar Batres', 'Calzada San Juan', 'Calzada La Paz', 'Boulevard Los Próceres', 'Boulevard Liberación', 'Boulevard Vista Hermosa', 'Boulevard El Naranjo', 'Diagonal 6', 'Diagonal 12', 'Anillo Periférico', 'Vía 5', 'Ruta 6']
lookup('GT_DIRECCION', 'gt-direcciones.txt', (() => {
  const random = seeded(57)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const num = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1))
  const pad = (n) => String(n).padStart(2, '0')
  const zone = () => pick([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21])
  const out = new Set()
  while (out.size < 4000) {
    const r = random()
    const house = `${num(0, 30)}-${pad(num(1, 99))}`
    if (r < 0.35) out.add(`${ordinal(num(1, 20))} ${pick(['Avenida', 'Calle'])} ${house}, Zona ${zone()}`)
    else if (r < 0.5) out.add(`${num(1, 35)} ${pick(['Avenida', 'Calle'])} ${house}, Zona ${zone()}`)
    else if (r < 0.65) out.add(`${pick(NAMED_STREETS)} ${house}, Zona ${zone()}`)
    else if (r < 0.8) out.add(`Lote ${num(1, 60)}, Manzana ${pick(['A', 'B', 'C', 'D', 'E', 'F'])}, ${pick(COLONIAS)}`)
    else if (r < 0.9) out.add(`${ordinal(num(1, 12))} ${pick(['Avenida', 'Calle'])} ${house}, ${pick(COLONIAS)}`)
    else out.add(`Km ${num(8, 60)}.${num(0, 9)} Carretera a ${pick(['El Salvador', 'Antigua Guatemala', 'Mazatenango', 'Puerto Barrios', 'Cobán', 'Chimaltenango', 'Escuintla', 'Jalapa'])}`)
  }
  return [...out]
})(), '5a. Avenida 12-34, Zona 10', 'PRESERVE_LOOKUP_FILE')
domain('GT_L1_DIRECCION', 'GT_DIRECCION',
  byName(['(?<!(mac|ip|e_?mail|web|url|correo)_?)direcci[oó]n(?!_?(ip|mac|email|e_?mail|correo|electr[oó]nica|web|url|tipo|id|general|regional|departamental))[a-z0-9_]*|domicilio[a-z0-9_]*|dom_?(residencia|particular|laboral|cliente)|residencia|lugar_?(de_?)?residencia|(?<!(mac|ip|e_?mail|web|url)_?)address(?!_?(ip|mac|email|e_?mail|web|url|type|id))[a-z0-9_]*', 0.8]),
  byType(STRING(6)),
  byPattern([
    [String.raw`(?i)(\d{1,2}\s*[a-z]{0,2}\.?\s+)?(avenida|av|ave|calle|diagonal|calzada|boulevard|blvd|bulevar|v[ií]a|ruta|callej[oó]n|anillo\s+perif[eé]rico)\.?\s+[a-záéíóúñ0-9.' ]{0,40}?\d{1,3}\s*-\s*\d{1,3}.*`, 0.8],
    // A colonia or an aldea on its own is a place, not an address: the line needs a number or a comma too.
    [String.raw`(?i).*[\d,].*\b(colonia|col|residencial(es)?|condominio|lotificaci[oó]n|barrio|aldea|caser[ií]o|asentamiento)\.?\s+[a-záéíóúñ0-9.' ]{1,40}.*`, 0.7],
    [String.raw`(?i).*\bzona\s+\d{1,2}\b.*`, 0.7],
    [String.raw`(?i)k(m|il[oó]metro)\.?\s*\d{1,3}([.,]\d)?\s+(carretera|ruta|autopista).*`, 0.7],
  ], { reject: 0.2 }))

domain('GT_L1_DIRECCION_COMPLEMENTO', 'GT_CM_ALFANUM',
  byName(['lote|manzana|mz|sector|casa_?(n(o|ro|um|umero))?|apartamento|apto|local|nivel(?!_?(educativo|acad[eé]mico|de_?estudios|escolaridad))|piso|torre|n(o|ro|um|umero)_?(casa|puerta|apartamento)|complemento(_?direcci[oó]n)?|referencia_?(de_?)?(direcci[oó]n|domicilio)', 0.7]))

// ── L1 · Banking and payments ───────────────────────────────────────────────

// A Guatemalan IBAN holds the bank (four characters), the currency, the kind of account and sixteen
// characters of account. The plugin's IBAN algorithm masks the account — sixteen characters of the
// compact form, nineteen of the printed one — and recomputes the two IBAN check digits.
algorithm('GT_IBAN_COMPACTO', 'iban.IBAN', { validateInput: false, numCharsToMask: 16 }, 'GT82TRAJ01020000001210029690')
algorithm('GT_IBAN_IMPRESO', 'iban.IBAN', { validateInput: false, numCharsToMask: 19 }, 'GT82 TRAJ 0102 0000 0012 1002 9690')
decompose('GT_CUENTA', [
  [String.raw`(?i)(GT\d{2}[A-Z0-9]{4}\d{20})`, apply('GT_IBAN_COMPACTO')],
  [String.raw`(?i)(GT\d{2} [A-Z0-9]{4} \d{4} \d{4} \d{4} \d{4} \d{4})`, apply('GT_IBAN_IMPRESO')],
], DIGITS, '3001234567')
domain('GT_L1_CUENTA_BANCARIA', 'GT_CUENTA',
  byName(['cuenta_?(bancaria|banco|monetaria|corriente|ahorro|sueldo|planilla|abono|dep[oó]sito|destino|origen)|n(o|ro|um|umero)_?(de_?)?(cuenta|cta)|nro_?cta|num_?cta|cta_?(cte|corriente|ahorro|monetaria|bancaria)|iban|account_?(no|num|number)|bank_?account', 0.85]),
  // An account number has no shape of its own; only an IBAN does, and a column of plain numbers is not rejected for it.
  byPattern([[String.raw`GT\d{2}\s?[A-Z0-9]{4}(\s?\d{4}){5}`, 0.9]], { reject: 0 }))

// Payment Card fails a row that has no digits to mask; only values shaped like a card reach it.
decompose('GT_TARJETA', [[String.raw`(\d[\d\s\-]{11,22}\d)`, apply(ENGINE.CREDIT_CARD)]], keep, '4162 0935 0038 1234')
domain('GT_L1_TARJETA', 'GT_TARJETA',
  byName(['tarjeta(_?(cr[eé]dito|d[eé]bito|n(o|ro|um|umero)))?|n(o|ro|um|umero)_?tarjeta|pan|card_?(no|num|number)|credit_?card|tc_?(numero|num|nro)', 0.85]),
  // An IMEI is 15 Luhn-valid digits too: 15-digit cards are American Express (34, 37), and the rest
  // is left to the device domain. 0.9, not 1, so that a column name still wins.
  byPattern([[String.raw`3[47]\d{13}|[1-9]\d{12,13}|[1-9]\d{15,18}`, 0.9, { checksum: 'LUHN', clean: String.raw`[\s\-]` }]], { reject: 0.3 }))

// ── L1 · Network, devices, vehicles, property ───────────────────────────────

algorithm('GT_OCTETO', 'characterMapping.NumericMapping', { minValue: 1, maxValue: 254 }, '10')
decompose('GT_IP', [
  [String.raw`(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})`, apply('GT_OCTETO'), apply('GT_OCTETO'), apply('GT_OCTETO'), apply('GT_OCTETO')],
], apply('GT_CM_HEX'), '190.56.45.12')
domain('GT_L1_IP', 'GT_IP',
  byName(['ip|ip_?(address|addr|origen|destino|cliente|usuario|acceso|login|remota|publica)|direcci[oó]n_?ip|dir_?ip|ipv[46]|remote_?addr(ess)?|client_?ip|host_?ip', 0.85]),
  byPattern([
    [String.raw`((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)`, 1],
    [String.raw`[0-9A-Fa-f]{1,4}(:[0-9A-Fa-f]{0,4}){2,7}`, 0.9],
  ], { reject: 0.3 }))

domain('GT_L1_DISPOSITIVO', 'GT_CM_HEX',
  byName(['imei|imsi|iccid|mac|mac_?address|direcci[oó]n_?mac|device_?(id|uuid|serial)|id_?(dispositivo|equipo|celular)|serial_?(equipo|celular|dispositivo)|advertising_?id|idfa|gaid|session_?id|id_?sesi[oó]n', 0.8]),
  byPattern([
    [String.raw`([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}`, 1],
    [String.raw`\d{15}`, 0.8, { checksum: 'LUHN' }],
  ], { reject: 0.3 }))

domain('GT_L1_COOKIE', 'GT_CM_ALFANUM',
  byName(['cookie(_?(id|value|valor|nombre))?|cookies|_?ga|_?gid|fbp|fbclid|utm_?(source|medium|campaign|term|content)|id_?(navegador|browser|visitante)|visitor_?id|tracking_?id|client_?id', 0.8]))

// Plates: a letter for the use — P particular, M motocicleta, C comercial, A alquiler, O oficial, U
// urbano, TC transporte de carga, CD cuerpo diplomático, MI misión internacional — three digits and
// three letters, `P 123BCD`. The letter of the use stays; digits and letters are mapped.
const PLATE_USE = 'P|M|C|A|O|U|TC|TRC|CD|CC|MI|E|DIS'
decompose('GT_PLACA', [
  [`(${PLATE_USE})([\\s\\-]?)(\\d{3})([\\s\\-]?)([A-Z]{3})`, keep, keep, DIGITS, keep, apply('GT_CM_LETRAS')],
], apply('GT_CM_DIGITOS_LETRAS'), 'P 123BCD')
domain('GT_L1_PLACA', 'GT_PLACA',
  byName(['placa(_?(veh[ií]culo|carro|moto|automotor))?|n(o|ro|um|umero)_?placa|matr[ií]cula_?(veh[ií]culo|automotor)|license_?plate|plate(_?(no|number))?', 0.85]),
  byPattern([[`(${PLATE_USE})[\\s\\-]?\\d{3}[\\s\\-]?[A-Z]{3}`, 0.8]], { reject: 0.3 }))

domain('GT_L1_VEHICULO', 'GT_CM_ALFANUM',
  byName(['vin|chasis|n(o|ro|um|umero)_?(chasis|motor|serie|vin)|motor_?n(o|ro|um|umero)|tarjeta_?(de_?)?circulaci[oó]n|certificado_?(de_?)?propiedad_?(veh[ií]culo)?', 0.85]),
  byPattern([[String.raw`[A-HJ-NPR-Z0-9]{17}`, 0.7]], { reject: 0.3 }))

// The Registro General de la Propiedad identifies a property by finca, folio and libro; the
// cadastre, by its matrícula fiscal. Both lead to the home and its owner.
domain('GT_L1_INMUEBLE', 'GT_CM_ALFANUM',
  byName(['finca(_?(n(o|ro|um|umero)|registral))?|folio(_?(registral|real))?|libro(_?registral)?|n(o|ro|um|umero)_?(finca|inmueble|catastral|predio)|matr[ií]cula_?(fiscal|inmueble|registral)|c[oó]digo_?catastral|catastro|inscripci[oó]n_?registral', 0.8]))

domain('GT_L1_CONTRATO', 'GT_CM_ALFANUM',
  byName(['n(o|ro|um|umero)_?(contrato|p[oó]liza|cr[eé]dito|pr[eé]stamo|solicitud|expediente_?(administrativo|interno)|referencia|cliente|socio|suscriptor|contador|medidor|servicio|caso|ticket|beneficio)|contrato_?(n(o|ro|um|umero))|c[oó]digo_?(cliente|socio|empleado|afiliado)|id_?(cliente|socio|empleado|afiliado)|n(o|ro)_?empleado|c[oó]digo_?(de_?)?empleado', 0.7]))

domain('GT_L1_USUARIO', 'GT_CM_ALFANUM',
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
domain('GT_L1_CREDENCIAL', 'GT_REDACTAR',
  byName(['contrase[nñ]a|clave(?!_?(catastral|primaria|for[aá]nea|valor|producto))|password|passwd|pwd|pass|hash_?(clave|contrasena|password)|pin|c[oó]digo_?(seguridad|verificaci[oó]n|acceso|otp)|cvv|cvc|token(_?(acceso|refresh|api))?|access_?token|refresh_?token|api_?key|llave_?(api|privada)|secreto|secret|otp|pregunta_?secreta|respuesta_?secreta|frase_?semilla|seed_?phrase', 0.9]),
  byPattern(PASSWORD_HASHES, { reject: 0.3 }))

decompose('GT_COORDENADA', [
  // The integer part and first decimal stay (about 11 km): the place is generalized, not moved.
  [String.raw`(-?\d{1,3}[.,]\d)(\d+)\s*([,;])\s*(-?\d{1,3}[.,]\d)(\d+)`, keep, DIGITS, keep, keep, DIGITS],
  [String.raw`(-?\d{1,3}[.,]\d)(\d+)`, keep, DIGITS],
], keep, '14.613820')
domain('GT_L1_GEOLOCALIZACION', 'GT_COORDENADA',
  byName(
    ['lat|latitud|lon|lng|longitud|coordenadas?|coord_?[xy]|geo_?(lat|lon|lng|loc|localizacion|posicion)|georreferenciaci[oó]n|geolocalizaci[oó]n|gps(_?(ubicaci[oó]n|posici[oó]n|coordenadas))?|ubicaci[oó]n_?gps', 0.85],
    ['long', 0.5],
  ),
  byPattern([
    [String.raw`1[3-7]\.\d{3,}\s*,\s*-(8[89]|9[0-2])\.\d{3,}`, 0.9],
    [String.raw`-(8[89]|9[0-2])\.\d{4,}`, 0.5],
    [String.raw`1[3-7]\.\d{4,}`, 0.4],
  ], { reject: 0.3 }))

// ── L1 · Free text ──────────────────────────────────────────────────────────

algorithm('GT_TEXTO_LIBRE', 'freeTextRedaction.FreeTextRedaction', {
  regularExpressions: [
    String.raw`(?<!\d)\d{4}[\s\-]?\d{5}[\s\-]?\d{4}(?!\d)`,
    String.raw`(?<![\dA-Za-z])\d{4,10}-[\dK](?![\dA-Za-z])`,
    String.raw`[\w.+\-]+@[\w\-]+(\.[\w\-]+)+`,
    String.raw`(?<![\d\-])(\+?502[\s\-]?)?[2-7]\d{3}[\s\-]?\d{4}(?![\d\-])`,
    String.raw`(?<!\d)\d{13,19}(?!\d)`,
    String.raw`(?<![A-Za-z])(P|M|C|A|O|U|TC|CD|MI)[\s\-]?\d{3}[\s\-]?[A-Z]{3}(?![A-Za-z\d])`,
    String.raw`(?<!\d)(\d{1,3}\.){3}\d{1,3}(?!\d)`,
    String.raw`(?i)GT\d{2}\s?[A-Z0-9]{4}(\s?\d{4}){5}`,
  ].map((patternString) => ({ patternString })),
  regExRedactValue: '[DATO]',
  lookupFile: { uri: file('gt-texto-nombres.txt', unique([...DETECTABLE(GIVEN_NAMES), ...DETECTABLE(SURNAMES)].flatMap((v) => [v, v.toUpperCase(), fold(v), fold(v).toUpperCase()]))) },
  lookupFileRedactValue: '[NOMBRE]',
  isDenyList: true,
}, 'Cliente Tzul, DPI 1234 56789 0101, correo p.tzul@gmail.com, cel 5555-1234')

// Free Text Redaction looks at one word at a time, and the CUI is written with spaces (1234 56789
// 0101), like many phone numbers, plates and the IBAN. A Regex Decompose first redacts those spaced
// forms in the text; the redaction then finds the rest word by word.
const SPACED = `(?<![A-Za-z\\d])(?:${[
  String.raw`\d{4} \d{5} \d{4}`,
  String.raw`(?:\+?502 )?[2-7]\d{3} \d{4}`,
  String.raw`GT\d{2}(?: [A-Z\d]{4}){6}`,
  String.raw`(?:P|M|C|A|O|U|TC|CD|MI) \d{3} ?[A-Z]{3}`,
].join('|')})(?![A-Za-z\\d])`
const ANY = String.raw`([\s\S]*?)`
const DATO = redactAs('[DATO]')
// Up to four of them, the most first: a pattern matches the whole value.
decompose('GT_TEXTO_ESPACIADO', [4, 3, 2, 1].map((n) => [
  `${ANY}(${SPACED})`.repeat(n) + String.raw`([\s\S]*)`,
  ...Array.from({ length: n }, () => [keep, DATO]).flat(), keep,
]), keep, 'DPI 1234 56789 0101, cel 5555 1234')
chain('GT_TEXTO_LIBRE_TODO', ['GT_TEXTO_ESPACIADO', 'GT_TEXTO_LIBRE'], 'Cliente Tzul, DPI 1234 56789 0101, NIT 576937-K, correo p.tzul@gmail.com, cel 5555 1234, placa P 123 BCD')

domain('GT_L1_TEXTO_LIBRE', 'GT_TEXTO_LIBRE_TODO',
  byName(['observaci[oó]n(es)?|obs|comentarios?|notas?|anotaci[oó]n(es)?|descripci[oó]n_?(queja|reclamo|solicitud|caso|hechos|novedad|atenci[oó]n|denuncia)|detalle_?(reclamo|solicitud|caso|atenci[oó]n)|hechos|relato|justificaci[oó]n|(?<!(id|cd|cod|codigo|tipo|fecha|estado|num|nro)_?)mensaje(?!_?(id|tipo|codigo|fecha|estado|cola|log))|texto(_?libre)?|resumen_?(caso|atenci[oó]n)|queja|reclamo|denuncia_?texto|remarks?|comments?|notes?|free_?text|memo', 0.6]),
  byType(STRING(30)),
  byPattern([
    [String.raw`\d{4}\s\d{5}\s\d{4}`, 0.7],
    [String.raw`[\w.+\-]+@[\w\-]+\.[A-Za-z]{2,}`, 0.7],
    [String.raw`[2-7]\d{3}-\d{4}`, 0.6],
  ], { reject: 0, partial: true }))

// ── L2 · Quasi-identifiers ──────────────────────────────────────────────────

// Small shifts: large enough to break the link to the person, small enough that ages and school
// years move for few people.
algorithm('GT_FECHA_NACIMIENTO', 'dateAlgorithms.DateShift', { minRange: -60, maxRange: 60, unit: 'DAYS', roll: false }, '1985-07-20')
algorithm('GT_FECHA_EVENTO', 'dateAlgorithms.DateShift', { minRange: -30, maxRange: 30, unit: 'DAYS', roll: false }, '2021-03-15')

domain('GT_L2_FECHA_NACIMIENTO', 'GT_FECHA_NACIMIENTO',
  byName(['(fecha|fec|fch|f)_?(de_?)?nac(imiento)?|fnac|fechanac(imiento)?|cumplea[nñ]os|dob|date_?of_?birth|birth_?date|birthday', 0.9]),
  byType(...DATES, STRING(6)))

// The decade stays and the unit is masked.
decompose('GT_ANIO', [[String.raw`(\d{3})(\d)`, keep, DIGITS]], keep, '1985')
domain('GT_L2_ANIO_NACIMIENTO', 'GT_ANIO',
  byName(['a[nñ]o_?(de_?)?nac(imiento)?|anio_?nac(imiento)?|year_?of_?birth|birth_?year|yob', 0.9]),
  byType(NUMBER(0, 4), STRING(0, 4)))

// 37 becomes 3x. From 100 on, 90.
decompose('GT_EDAD', [
  [String.raw`([1-9]\d{2,})`, redactAs('90')],
  [String.raw`([1-9])(\d)([.,]\d+)`, keep, DIGITS, keep],
  [String.raw`([1-9])(\d)`, keep, DIGITS],
  [String.raw`(\d)`, DIGITS],
], keep, '37')
domain('GT_L2_EDAD', 'GT_EDAD',
  byName(['edad(_?(actual|a[nñ]os|anios|paciente|afiliado|cliente|al_?(ingreso|diagn[oó]stico|fallecimiento)))?|grupo_?etario|rango_?(de_?)?edad|quinquenio|age(_?(years|group))?', 0.85]),
  byType(NUMBER(0, 6), STRING(0, 6)))

domain('GT_L2_FECHA_EVENTO', 'GT_FECHA_EVENTO',
  byName(['(fecha|fec|fch|f)_?(de_?)?(defunci[oó]n|fallecimiento|muerte|matrimonio|uni[oó]n_?de_?hecho|divorcio|ingreso|egreso|alta|baja|retiro|contrataci[oó]n|despido|jubilaci[oó]n|hospitalizaci[oó]n|internamiento|diagn[oó]stico|atenci[oó]n|consulta|parto|captura|detenci[oó]n|condena|emisi[oó]n(_?(dpi|documento))?|vencimiento_?dpi|vacunaci[oó]n|cirug[ií]a|accidente|suspensi[oó]n_?igss)|fec_?(exp|emision|defuncion|ingreso|egreso|baja)|date_?of_?(death|marriage|hire|admission|discharge)', 0.8]),
  byType(...DATES, STRING(6)))

// Each vocabulary replaced within itself: M/F stays M/F.
decompose('GT_SEXO', [
  ['(?i)(femenino|masculino)', apply(lookup('GT_SEXO_FEMENINO_MASCULINO', 'gt-sexo-femenino-masculino.txt', ['Femenino', 'Masculino']))],
  ['(?i)(mujer|hombre)', apply(lookup('GT_SEXO_MUJER_HOMBRE', 'gt-sexo-mujer-hombre.txt', ['Mujer', 'Hombre']))],
  ['(?i)(female|male)', apply(lookup('GT_SEXO_FEMALE_MALE', 'gt-sexo-female-male.txt', ['Female', 'Male']))],
  ['(?i)([fm])', apply(lookup('GT_SEXO_F_M', 'gt-sexo-f-m.txt', ['F', 'M']))],
  ['(?i)([hm])', apply(lookup('GT_SEXO_H_M', 'gt-sexo-h-m.txt', ['H', 'M']))],
  ['([12])', apply(lookup('GT_SEXO_1_2', 'gt-sexo-1-2.txt', ['1', '2']))],
], keep, 'F')
domain('GT_L2_SEXO', 'GT_SEXO',
  byName(['sexo(_?(biol[oó]gico|al_?nacer|paciente|afiliado|cliente))?|(tp|tipo|cod|cd|id)_?sexo|g[eé]nero(?!_?(identidad|autopercibido))|sex|gender(?!_?identity)', 0.85]),
  // A column of single letters is the sex on its own; the words are stronger evidence.
  byList([
    ['gt-detectar-sexo.txt', ['femenino', 'masculino', 'mujer', 'hombre', 'female', 'male'], 0.8],
    ['gt-detectar-sexo-letra.txt', ['f', 'm', 'h'], 0.6],
  ], { reject: 0.5 }))

const PERSONAL_WORDS = new Set([...GIVEN_NAMES, ...SURNAMES].map((w) => fold(w).toLowerCase()))
const DEPARTMENT_NAMES = new Set([...DEPARTMENTS, 'El Quiché', 'Guatemala'].map((n) => fold(n).toLowerCase()))
const placeNames = (list) => unique(list.flatMap(spellingsOf))
  .filter((n) => !PERSONAL_WORDS.has(fold(n).toLowerCase()) && !DEPARTMENT_NAMES.has(fold(n).toLowerCase()))

domain('GT_L2_MUNICIPIO', 'GT_MUNICIPIO',
  byName(['municipio(?!_?(cod|codigo|id))(_?(residencia|nacimiento|domicilio|vecindad|extendido))?|ciudad(_?(residencia|nacimiento|domicilio|cliente))?|(nom|nombre|desc)_?(municipio|ciudad)|lugar_?(de_?)?nacimiento|mupio|muni|city|town', 0.85]),
  byList([['gt-detectar-municipios.txt', placeNames(MUNICIPIOS), 0.8]], { reject: 0.4 }))

domain('GT_L2_CODIGO_MUNICIPIO', 'GT_CODIGO_MUNICIPIO',
  byName(['(cod|codigo|cd|id)_?(municipio|mun|mupio|ciudad|lugar)(_?(ine|censo|res|residencia|nac|nacimiento))?|(cod|codigo)_?(ine|geogr[aá]fico)|codmun|codmupio', 0.85]),
  byPattern([[String.raw`(0[1-9]|1\d|2[0-2])(0[1-9]|[1-2]\d|3[0-3])`, 0.4]], { reject: 0.3 }))

// Below the municipio are the aldeas, caseríos, cantones, parajes and fincas: a few hundred people
// each, and the address of most rural households.
lookup('GT_AREA_RURAL', 'gt-area-rural.txt', ['Área rural'], 'Aldea Chuicutama', 'PRESERVE_LOOKUP_FILE')
domain('GT_L2_LUGAR_POBLADO', 'GT_AREA_RURAL',
  byName(['aldea(_?(residencia|nombre))?|caser[ií]o|cant[oó]n|paraje|lugar_?poblado|centro_?poblado|comunidad(_?rural)?|finca_?(nombre|residencia)|parcelamiento|microrregi[oó]n', 0.85]))

lookup('GT_COLONIA', 'gt-colonias.txt', COLONIAS, 'Colonia Kaminal Juyú', 'PRESERVE_LOOKUP_FILE')
domain('GT_L2_COLONIA', 'GT_COLONIA',
  byName(['colonia|col(?!_?(umna|or))|residencial(es)?|condominio|lotificaci[oó]n|asentamiento|barrio(_?(residencia|domicilio))?|(nom|nombre)_?(colonia|barrio|residencial|condominio)|neighbou?rhood', 0.8]))

// Five digits: the first two are the departamento.
decompose('GT_CODIGO_POSTAL', [[String.raw`(\d{2})(\d{3})`, keep, redactAs('001')]], keep, '01010')
domain('GT_L2_CODIGO_POSTAL', 'GT_CODIGO_POSTAL',
  byName(['c[oó]digo_?postal|cod_?postal|codpostal|zip(_?code)?|postal_?code|cp', 0.85]),
  byType(STRING(5, 5), NUMBER(0, 5)))

// The Código Civil recognizes the unión de hecho beside marriage.
const MARITAL = ['Soltero/a', 'Casado/a', 'Unido/a', 'Separado/a', 'Divorciado/a', 'Viudo/a']
categorical('GT_ESTADO_CIVIL', 'gt-estado-civil.txt', MARITAL, 'Unión de hecho', ['1', '2', '3', '4', '5', '6'])
domain('GT_L2_ESTADO_CIVIL', 'GT_ESTADO_CIVIL',
  byName(['estado_?civil|est_?civil|(cod|tipo|id)_?estado_?civil|situaci[oó]n_?conyugal|uni[oó]n_?de_?hecho|marital_?status|civil_?status', 0.85]),
  byList([['gt-detectar-estado-civil.txt', [...MARITAL, 'soltero', 'soltera', 'casado', 'casada', 'unido', 'unida', 'unión de hecho', 'union de hecho', 'separado', 'separada', 'divorciado', 'divorciada', 'viudo', 'viuda'], 0.7]], { reject: 0.4 }))

// Nationality is no sensitive data in article 9.2, but in a mostly Guatemalan base a foreign
// nationality narrows the crowd quickly.
const NATIONALITIES = ['Guatemalteca', 'Salvadoreña', 'Hondureña', 'Nicaragüense', 'Mexicana', 'Beliceña', 'Costarricense', 'Estadounidense', 'Colombiana', 'Venezolana', 'Cubana', 'Española', 'Coreana']
lookup('GT_NACIONALIDAD', 'gt-nacionalidades.txt', NATIONALITIES, 'Panameña')
domain('GT_L2_NACIONALIDAD', 'GT_NACIONALIDAD',
  byName(['nacionalidad|pa[ií]s_?(de_?)?(nacimiento|origen|nacionalidad|procedencia)|ciudadan[ií]a|nationality|citizenship|country_?of_?birth|persona_?retornada|deportad[oa]', 0.85]),
  byList([['gt-detectar-nacionalidades.txt', [...NATIONALITIES, 'guatemalteco', 'salvadoreño', 'hondureño', 'mexicano', 'beliceño', 'costarricense', 'estadounidense', 'colombiano', 'venezolano', 'cubano', 'español', 'guatemala', 'el salvador', 'honduras', 'méxico', 'belice', 'nicaragua', 'estados unidos', 'extranjero', 'extranjera'], 0.7]], { reject: 0.4 }))

lookup('GT_OCUPACION', 'gt-ocupaciones.txt', ['Empleado administrativo', 'Vendedor', 'Cajero', 'Piloto', 'Repartidor', 'Albañil', 'Maestro de obra', 'Maestro', 'Enfermero', 'Médico', 'Perito contador', 'Abogado y notario', 'Ingeniero', 'Programador', 'Recepcionista', 'Conserje', 'Agente de seguridad', 'Cocinero', 'Mesero', 'Electricista', 'Fontanero', 'Mecánico', 'Agricultor', 'Jornalero', 'Tejedora', 'Operario de maquila', 'Asesor de ventas', 'Agente de call center', 'Bodeguero', 'Estilista', 'Costurera', 'Comerciante', 'Ama de casa', 'Estudiante', 'Jubilado'], 'Gerente de operaciones')
decompose('GT_OCUPACION_O_CODIGO', [
  // Clasificación Internacional Uniforme de Ocupaciones: four digits.
  [String.raw`(\d{2,5})`, DIGITS],
], apply('GT_OCUPACION'), 'Gerente de operaciones')
domain('GT_L2_OCUPACION', 'GT_OCUPACION_O_CODIGO',
  byName(
    ['ocupaci[oó]n|profesi[oó]n(_?u_?oficio)?|oficio|ciuo|(cod|codigo)_?(ocupacion|profesion|ciuo)|puesto_?(de_?)?trabajo|categor[ií]a_?ocupacional|cargo_?(actual|empleado)|occupation|profession|job_?title', 0.8],
    ['cargo|puesto', 0.5],
  ))

lookup('GT_EMPLEADOR', 'gt-empleadores.txt', ['Distribuidora El Quetzal, S.A.', 'Constructora Los Volcanes, S.A.', 'Transportes La Ceiba, S.A.', 'Supermercados La Bendición, S.A.', 'Industrias del Pacífico, S.A.', 'Clínica Santa Teresa, S.A.', 'Colegio Nuevo Amanecer', 'Servicios Integrales del Altiplano, S.A.', 'Agroexportadora El Volcán, S.A.', 'Comercial Los Almendros, S.A.', 'Soluciones Digitales Centroamericanas, S.A.', 'Restaurante Sabor Chapín, S.A.', 'Hotel Mirador del Lago, S.A.', 'Laboratorio Vida Sana, S.A.', 'Seguridad Atalaya, S.A.', 'Textiles La Aguja, S.A.', 'Repuestos del Oriente, S.A.', 'Farmacia El Buen Vecino', 'Logística Puerto Quetzal, S.A.', 'Cooperativa Agrícola La Unión, R.L.', 'Fundación Manos Unidas', 'Panadería Pan de Casa', 'Despacho Contable Asociados, S.A.', 'Beneficio de Café Los Naranjos, S.A.'], 'Cervecería Centro Americana, S.A.', 'PRESERVE_LOOKUP_FILE')
domain('GT_L2_EMPLEADOR', 'GT_EMPLEADOR',
  byName(['empleador(_?(nombre|raz[oó]n_?social|nit))?|(nombre|nom)_?(empleador|empresa_?donde_?trabaja|patrono)|empresa_?(donde_?)?(trabaja|labora)|lugar_?(de_?)?trabajo|patrono(_?nombre)?|employer(_?name)?|workplace', 0.9]))

const EDUCATION = ['Ninguno', 'Preprimaria', 'Primaria', 'Básico', 'Diversificado', 'Técnico', 'Licenciatura', 'Maestría', 'Doctorado']
categorical('GT_ESCOLARIDAD', 'gt-escolaridad.txt', EDUCATION, 'Diversificado incompleto', ['1', '2', '3', '4', '5', '6', '7', '8', '9'])
domain('GT_L2_ESCOLARIDAD', 'GT_ESCOLARIDAD',
  byName(['escolaridad|nivel_?(educativo|de_?estudios|acad[eé]mico|alcanzado|de_?escolaridad)|grado_?(de_?)?(estudio|escolaridad)|m[aá]ximo_?nivel|a[nñ]os_?(de_?)?estudio|education(_?level)?', 0.8]),
  byList([['gt-detectar-escolaridad.txt', [...EDUCATION, 'preprimaria', 'primaria', 'básico', 'basico', 'básicos', 'diversificado', 'bachiller', 'perito', 'magisterio', 'técnico', 'universitario', 'licenciatura', 'maestría', 'ninguno', 'analfabeta'], 0.6]], { reject: 0.4 }))

lookup('GT_CENTRO_EDUCATIVO', 'gt-centros-educativos.txt', ['Escuela Oficial Rural Mixta Aldea El Rosario', 'Escuela Oficial Urbana Mixta Número 12', 'Instituto Nacional de Educación Básica', 'Instituto Nacional de Educación Diversificada', 'Colegio Nuestra Señora del Rosario', 'Liceo Guatemala', 'Escuela de Párvulos Número 3', 'Instituto Técnico de Capacitación', 'Universidad Nacional', 'Colegio Bilingüe Los Pinos', 'Escuela Normal Bilingüe Intercultural', 'Centro Educativo Comunitario'], 'Universidad de San Carlos de Guatemala')
domain('GT_L2_CENTRO_EDUCATIVO', 'GT_CENTRO_EDUCATIVO',
  byName(['centro_?(escolar|educativo)|establecimiento_?(educativo)?|(nombre|nom)_?(centro_?educativo|escuela|colegio|instituto|instituci[oó]n_?educativa|universidad|establecimiento)|instituci[oó]n_?educativa|escuela|colegio|instituto|universidad|c[oó]digo_?(de_?)?establecimiento|school(_?name)?|university', 0.75]))

// Capped at 5 as text: large households are rare, and a rare count identifies.
decompose('GT_CONTEO_LIMITADO', [[String.raw`([0-5])`, keep], [String.raw`(\d+)`, redactAs('5')]], keep, '9')
domain('GT_L2_PERSONAS_A_CARGO', 'GT_CONTEO_LIMITADO',
  byName(['personas_?a_?cargo|n(o|ro|um|umero)_?(de_?)?(hijos|dependientes|personas_?a_?cargo)|cant(idad)?_?(hijos|dependientes|personas_?hogar|miembros)|hijos|dependientes|personas_?(en_?el_?)?hogar|tama[nñ]o_?(del_?)?hogar|miembros_?(del_?)?hogar|number_?of_?children|dependents', 0.8]),
  byType(NUMBER(0, 4), STRING(0, 4)))

// ── L3 · Sensitive data (art. 9.2) ──────────────────────────────────────────
//
// Article 9.2 of Decreto 57-2008: data on the physical or moral characteristics of a person, or facts
// or circumstances of their private life or activity — personal habits, racial and ethnic origin,
// political ideologies and opinions, religious beliefs or convictions, physical and mental health,
// sexual preference or life, moral and family situation and other intimate matters of a similar
// nature. The bills before Congress add biometric and genetic data and trade-union membership.

// The 2018 census asked each person for their pueblo: Maya 41.7 %, Ladino 56.0 %, Xinka 1.8 %,
// Garífuna 0.1 %, Afrodescendiente, Creole or Afromestizo 0.2 %.
const PUEBLOS = ['Maya', 'Garífuna', 'Xinka', 'Afrodescendiente / Creole / Afromestizo', 'Ladino', 'Extranjero']
categorical('GT_PUEBLO', 'gt-pueblos.txt', PUEBLOS, 'Mestizo', ['1', '2', '3', '4', '5', '6'])
domain('GT_L3_PUEBLO', 'GT_PUEBLO',
  byName(['pueblo(_?(de_?)?(pertenencia|ind[ií]gena|origen))?|etnia|origen_?([eé]tnico|racial)|grupo_?[eé]tnico|pertenencia_?[eé]tnica|autoidentificaci[oó]n(_?[eé]tnica)?|(cod|codigo|tipo|id)_?(etnia|pueblo|origen_?etnico)|raza|ind[ií]gena|maya|ladino|garífuna|xinka|ethnicity|race', 0.95]),
  byList([['gt-detectar-pueblos.txt', [...PUEBLOS, 'maya', 'garífuna', 'garifuna', 'xinka', 'xinca', 'afrodescendiente', 'creole', 'afromestizo', 'ladino', 'ladina', 'mestizo', 'indígena', 'extranjero'], 0.9],
    // Belonging is often a census code: it backs up the column name but decides nothing alone.
    ['gt-detectar-codigos-banderas.txt', ['s', 'n', 'sí', 'no', '1', '2', '3', '4', '5', '6'], 0.3],
  ], { reject: 0.4 }))

// The 22 Mayan linguistic communities, Garífuna, Xinka and Spanish. The language a person learned
// first points at a region, often at a handful of municipios.
const COMMUNITIES = ['Achi', 'Akateka', 'Awakateka', 'Ch’orti’', 'Chalchiteka', 'Chuj', 'Itza’', 'Ixil', 'Jakalteka (Popti’)', 'K’iche’', 'Kaqchikel', 'Mam', 'Mopan', 'Poqomam', 'Poqomchi’', 'Q’anjob’al', 'Q’eqchi’', 'Sakapulteka', 'Sipakapense', 'Tektiteka', 'Tz’utujil', 'Uspanteka', 'Garífuna', 'Xinka', 'Español']
const ASCII_COMMUNITIES = COMMUNITIES.map((c) => c.replace(/’/g, "'"))
categorical('GT_COMUNIDAD_LINGUISTICA', 'gt-comunidades-linguisticas.txt', ['Español', 'K’iche’', 'Q’eqchi’', 'Kaqchikel', 'Mam', 'Otro idioma maya', 'Garífuna', 'Xinka', 'Otro'], 'Q’anjob’al')
domain('GT_L3_COMUNIDAD_LINGUISTICA', 'GT_COMUNIDAD_LINGUISTICA',
  byName(['comunidad_?ling[uü][ií]stica|idioma(_?(materno|maya|ind[ií]gena|nativo|que_?habla))?|lengua(_?(materna|ind[ií]gena|maya|nativa))?|habla_?(idioma|lengua)|(cod|codigo)_?(idioma|comunidad_?linguistica)|mother_?tongue|native_?language', 0.9]),
  byList([['gt-detectar-comunidades-linguisticas.txt', [...COMMUNITIES, ...ASCII_COMMUNITIES, 'kiche', 'quiché', 'qeqchi', 'kekchi', 'cakchiquel', 'kanjobal', 'tzutujil', 'chorti', 'popti', 'jakalteko', 'pocomchi', 'pocomam', 'castellano', 'español', 'maya'], 0.8]], { reject: 0.4 }))

// The Constitution, article 31, forbids registers of political filiation except those of the
// electoral authorities and the parties themselves.
const IDEOLOGIES = ['Izquierda', 'Centroizquierda', 'Centro', 'Centroderecha', 'Derecha', 'Independiente', 'Prefiere no responder']
categorical('GT_IDEOLOGIA_POLITICA', 'gt-ideologias-politicas.txt', IDEOLOGIES, 'Oficialista')
domain('GT_L3_IDEOLOGIA_POLITICA', 'GT_IDEOLOGIA_POLITICA',
  byName(['ideolog[ií]a(_?pol[ií]tica)?|opini[oó]n_?pol[ií]tica|orientaci[oó]n_?pol[ií]tica|tendencia_?pol[ií]tica|preferencia_?(pol[ií]tica|partidaria|electoral)|intenci[oó]n_?(de_?)?voto|simpat[ií]a_?pol[ií]tica|political_?(opinion|orientation|view)|voting_?intention', 0.9]),
  byList([['gt-detectar-ideologias-politicas.txt', [...IDEOLOGIES, 'izquierda', 'derecha', 'centro', 'progresista', 'conservador', 'independiente', 'indeciso', 'voto nulo', 'ninguno'], 0.7]], { reject: 0.4 }))

// Parties registered with the Tribunal Supremo Electoral.
const PARTIES = ['Vamos', 'Unidad Nacional de la Esperanza (UNE)', 'Valor', 'Cabal', 'Movimiento Semilla', 'Todos', 'Partido Unionista', 'Visión con Valores (VIVA)', 'Azul', 'Victoria', 'Elefante', 'Nosotros', 'Unidos', 'Sin afiliación']
categorical('GT_PARTIDO', 'gt-partidos.txt', PARTIES, 'Compromiso, Renovación y Orden (CREO)')
domain('GT_L3_AFILIACION_PARTIDARIA', 'GT_PARTIDO',
  byName(['partido(_?pol[ií]tico)?(_?(afiliaci[oó]n|nombre))?|afiliaci[oó]n_?(pol[ií]tica|partidaria|partido)|afiliado_?partido|filiaci[oó]n_?pol[ií]tica|militancia(_?pol[ií]tica)?|militante|(cod|codigo|nombre|nom)_?partido|political_?party|party_?membership', 0.95]),
  byList([['gt-detectar-partidos.txt', [...PARTIES, 'UNE', 'VIVA', 'CREO', 'Semilla', 'Unionista', 'Vamos', 'Cabal', 'Valor', 'FCN', 'URNG'], 0.8]], { reject: 0.4 }))

const RELIGIONS = ['Católica', 'Evangélica', 'Testigo de Jehová', 'Iglesia de Jesucristo de los Santos de los Últimos Días', 'Adventista', 'Espiritualidad maya', 'Judía', 'Musulmana', 'Otra', 'Ninguna']
categorical('GT_RELIGION', 'gt-religiones.txt', RELIGIONS, 'Ortodoxa')
domain('GT_L3_RELIGION', 'GT_RELIGION',
  byName(['religi[oó]n|creencia_?(religiosa|espiritual)|convicci[oó]n_?(religiosa|espiritual)|credo|confesi[oó]n_?religiosa|culto|iglesia(_?(a_?la_?que_?pertenece|nombre))?|denominaci[oó]n_?religiosa|espiritualidad(_?maya)?|(cod|codigo|tipo)_?religion|religion|church', 0.95]),
  byList([['gt-detectar-religiones.txt', [...RELIGIONS, 'católico', 'catolico', 'cristiano', 'cristiana', 'evangélico', 'protestante', 'adventista', 'testigo de jehová', 'mormón', 'espiritualidad maya', 'judío', 'musulmán', 'ateo', 'agnóstico', 'ninguna', 'ninguno'], 0.9]], { reject: 0.4 }))

// "Características … morales": convictions and conscience, beside the religious ones.
domain('GT_L3_CONVICCION_MORAL', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['convicci[oó]n(es)?_?(filos[oó]ficas?|morales?|personales?)|creencias?_?(filos[oó]ficas?|morales?|personales?)|caracter[ií]sticas?_?morales?|objeci[oó]n_?(de_?)?conciencia|objetor_?(de_?)?conciencia|valores_?morales|beliefs?|philosophical_?beliefs?', 0.9]))

domain('GT_L3_AFILIACION_SINDICAL', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['sindicato(_?(nombre|afiliado|afiliaci[oó]n|codigo))?|sindicalizado|afiliado_?sindicato|afiliaci[oó]n_?sindical|cuota_?sindical|descuento_?sindical|aporte_?sindical|pacto_?colectivo|inamovilidad_?sindical|directivo_?sindical|trade_?union|union_?member(ship)?', 0.95]),
  byList([['gt-detectar-sindicatos.txt', ['STEG', 'SNTSG', 'UNSITRAGUA', 'CGTG', 'CUSG', 'CNSP', 'STINDE', 'Sindicato de Trabajadores', 'sindicalizado', 'afiliado'], 0.6]], { reject: 0.3 }))

// "Características físicas": height and weight keep their unit and first figure, the features that
// describe a person are suppressed.
decompose('GT_MEDIDA_CORPORAL', [
  [String.raw`(1|2)(\d{2})(\s*cm)?`, keep, CM, keep],
  [String.raw`([12][.,])(\d{1,2})(\s*m)?`, keep, CM, keep],
  [String.raw`([1-9])(\d{1,2})([.,]\d+)?(\s*(?:kg|lb|lbs|libras|kilos))?`, keep, CM, keep, keep],
], keep, '165')
domain('GT_L3_MEDIDA_CORPORAL', 'GT_MEDIDA_CORPORAL',
  byName(['estatura|talla(?!_?(ropa|camisa|zapato|calzado|pantal[oó]n))|altura_?(persona|paciente|cm|m)?|peso(?!_?(paquete|producto|neto|bruto|env[ií]o|carga|art[ií]culo|item|bulto|caja|mercader[ií]a|unitario|total|molecular))(_?(kg|lb|corporal|paciente|actual))?|height|weight|stature', 0.85]))

domain('GT_L3_RASGOS_FISICOS', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['color_?(de_?)?(ojos|piel|cabello|pelo|tez)|tez|complexi[oó]n|se[nñ]as_?particulares|se[nñ]a_?particular|tatuajes?|cicatri(z|ces)|rasgos_?(f[ií]sicos|faciales)|caracter[ií]sticas?_?f[ií]sicas?|eye_?colou?r|skin_?colou?r|hair_?colou?r|distinguishing_?marks|tattoos?', 0.9]))

domain('GT_L3_BIOMETRICO', 'GT_REDACTAR',
  byName(['biometr[ií]a[a-z_]*|biom[eé]trico[a-z_]*|huella(_?dactilar)?(_?(template|plantilla|imagen|hash))?|huellas|dactilar|template_?(facial|huella|biometrico)|plantilla_?(facial|biom[eé]trica)|rostro_?(hash|template)|reconocimiento_?facial|fotograf[ií]a(_?(dpi|documento|rostro))?|foto_?(dpi|rostro|perfil)|firma_?(biom[eé]trica|digitalizada|electr[oó]nica)|iris|voz_?(biom[eé]trica|template)|fingerprints?|face_?(template|hash|encoding)|biometric[a-z_]*', 0.9]),
  byType(STRING()))

domain('GT_L3_GENETICO', 'GT_REDACTAR',
  byName(['adn|dna|gen[eé]tic[oa]s?|datos?_?gen[eé]ticos?|genoma|genotip[a-z_]*|prueba_?(gen[eé]tica|de_?adn|de_?paternidad|de_?filiaci[oó]n)|perfil_?gen[eé]tico|mutaci[oó]n|brca[12]?|cariotipo|tamizaje_?neonatal|genetic[a-z_]*', 0.9]),
  // A nucleotide sequence (IUPAC letters) long enough not to be a word.
  byPattern([[String.raw`[ACGTUN]{24,}`, 0.9]], { reject: 0.3 }))

const ORIENTATIONS = ['Heterosexual', 'Gay', 'Lesbiana', 'Bisexual', 'Pansexual', 'Asexual', 'Otra', 'Prefiere no responder']
categorical('GT_ORIENTACION_SEXUAL', 'gt-orientaciones-sexuales.txt', ORIENTATIONS, 'Homosexual')
domain('GT_L3_ORIENTACION_SEXUAL', 'GT_ORIENTACION_SEXUAL',
  byName(['orientaci[oó]n_?sexual|preferencias?_?sexuales?|(cod|codigo|tipo)_?orientacion_?sexual|sexual_?orientation', 0.95]),
  byList([['gt-detectar-orientaciones-sexuales.txt', [...ORIENTATIONS, 'hetero', 'homosexual', 'lgbti', 'lgbtiq+', 'queer'], 0.8]], { reject: 0.4 }))

domain('GT_L3_VIDA_SEXUAL', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['vida_?sexual|actividad_?sexual|conducta_?sexual|pr[aá]cticas?_?sexuales?|parejas?_?sexuales?|n(o|ro|um|umero)_?parejas|sexualmente_?activ[oa]|inicio_?(de_?)?(la_?)?vida_?sexual|relaciones_?sexuales|sex(ual)?_?life|sexual_?(activity|behavio(u)?r|partners)', 0.9]))

const IDENTITIES = ['Mujer cisgénero', 'Hombre cisgénero', 'Mujer trans', 'Hombre trans', 'Persona no binaria', 'Otra', 'Prefiere no responder']
categorical('GT_IDENTIDAD_GENERO', 'gt-identidades-genero.txt', IDENTITIES, 'Transgénero')
domain('GT_L3_IDENTIDAD_GENERO', 'GT_IDENTIDAD_GENERO',
  byName(['identidad_?(de_?)?g[eé]nero|(cod|codigo|tipo)_?identidad_?genero|g[eé]nero_?(autopercibido|identitario)|expresi[oó]n_?de_?g[eé]nero|transg[eé]nero|persona_?trans|nombre_?(social|identitario)|pronombres?|gender_?identity', 0.95]),
  byList([['gt-detectar-identidades-genero.txt', [...IDENTITIES, 'cisgénero', 'cis', 'transgénero', 'trans', 'no binario', 'no binaria', 'mujer', 'hombre'], 0.7]], { reject: 0.4 }))

// "Situación moral y familiar" and "hábitos personales", named by article 9.2 itself.
domain('GT_L3_SITUACION_FAMILIAR', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['situaci[oó]n_?(moral|familiar)|composici[oó]n_?familiar|v[ií]nculo_?familiar|convivencia|vive_?con|estructura_?familiar|antecedentes_?familiares(?!_?(m[eé]dicos|patol[oó]gicos))|referencias?_?morales|conducta_?(moral|personal)|reputaci[oó]n|hijos_?fuera_?(del_?)?matrimonio|paternidad_?(reconocida|declarada)|filiaci[oó]n(?!_?pol[ií]tica)|pensi[oó]n_?alimenticia_?(demanda|juicio)', 0.85]))

domain('GT_L3_HABITOS', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['h[aá]bitos?(_?(personales|de_?consumo|de_?navegaci[oó]n|alimenticios|de_?vida))?|estilo_?de_?vida|preferencias?(_?(de_?consumo|personales|de_?navegaci[oó]n))|perfil(_?(de_?)?(consumo|navegaci[oó]n|comportamiento))|comportamiento_?(de_?)?(compra|navegaci[oó]n|usuario)|intereses|gustos|historial_?(de_?)?(navegaci[oó]n|b[uú]squeda|compras)|browsing_?history|habits?', 0.85]))

// Victims: the Ley contra el Femicidio (Decreto 22-2008), the Ley contra la Violencia Sexual,
// Explotación y Trata de Personas (Decreto 9-2009) and the law on domestic violence (Decreto 97-96)
// protect the identity of the victim; the Programa Nacional de Resarcimiento keeps the victims of the
// internal armed conflict.
domain('GT_L3_VICTIMA', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['v[ií]ctima(_?(de_?)?(violencia(_?(contra_?la_?mujer|intrafamiliar|sexual|econ[oó]mica))?|delito|trata|conflicto(_?armado)?|desaparici[oó]n|abuso))?|agraviad[oa]|femicidio|violencia_?(contra_?la_?mujer|intrafamiliar|dom[eé]stica|sexual|econ[oó]mica)|tipo_?(de_?)?violencia|medidas?_?(de_?)?(seguridad|protecci[oó]n)|orden_?(de_?)?alejamiento|trata_?(de_?)?personas|resarcimiento|pnr|desplazad[oa]|desaparecid[oa]', 0.9]))

// ── SALUD · Health data (art. 9.2: "estados de salud físicos o psíquicos") ──

domain('GT_SALUD_IDENTIFICADOR', 'GT_CM_ALFANUM',
  byName(
    ['n(o|ro|um|umero)_?(expediente(_?cl[ií]nico)?|hc|historia(_?cl[ií]nica)?|ingreso|atenci[oó]n|consulta|referencia_?m[eé]dica|receta|registro_?m[eé]dico)|expediente_?(cl[ií]nico|m[eé]dico)|historia_?cl[ií]nica|hc_?(n(o|ro|um|umero))?|registro_?m[eé]dico_?(paciente)?|c[oó]digo_?(paciente|expediente)|id_?paciente', 0.85],
    ['expediente|atenci[oó]n|ingreso|consulta', 0.55],
  ))

const COVERAGE = ['IGSS', 'MSPAS (red pública)', 'Sanidad Militar', 'Seguro médico privado', 'Clínica de la empresa', 'Sin cobertura']
decompose('GT_COBERTURA_SALUD', [
  [FLAG, apply('GT_BANDERA')],
  [String.raw`(\d{1,8})`, DIGITS],
], apply(lookup('GT_COBERTURA', 'gt-cobertura-salud.txt', COVERAGE, undefined, 'PRESERVE_LOOKUP_FILE')), 'IGSS')
domain('GT_SALUD_COBERTURA', 'GT_COBERTURA_SALUD',
  byName(['cobertura(_?(m[eé]dica|de_?salud|social))?|seguro_?(m[eé]dico|salud)|r[eé]gimen(_?(de_?)?salud)?|proveedor_?(de_?)?salud|igss_?(cobertura|programa|derecho)|mspas|sanidad_?militar|aseguradora_?(m[eé]dica|salud)|plan_?m[eé]dico', 0.85]),
  byList([['gt-detectar-cobertura.txt', [...COVERAGE, 'igss', 'mspas', 'sanidad militar', 'privado', 'sin cobertura', 'público', 'red pública'], 0.8]], { reject: 0.4 }))

const ICD10 = ['I10', 'E11', 'E78', 'J45', 'J06', 'J02', 'J20', 'K29', 'K21', 'K59', 'M54', 'M17', 'M25', 'N39', 'N20', 'R51', 'R10', 'H10', 'H66', 'L23', 'L30', 'B34', 'A09', 'E03', 'E66', 'D50', 'I83', 'K80', 'K40', 'S93', 'S60', 'Z00', 'J30', 'J32', 'G43', 'M79', 'R05']
const ICD10_DECIMAL = ['E11.9', 'E78.5', 'J45.9', 'J06.9', 'J02.9', 'J20.9', 'K29.7', 'K21.9', 'K59.0', 'M54.5', 'M17.9', 'N39.0', 'N20.0', 'R10.4', 'H10.9', 'H66.9', 'L23.9', 'L30.9', 'B34.9', 'A09.9', 'E03.9', 'E66.9', 'D50.9', 'I83.9', 'K80.2', 'K40.9', 'S93.4', 'S60.0', 'Z00.0', 'J30.4', 'J32.9', 'G43.9', 'M79.1']
decompose('GT_DIAGNOSTICO', [
  [String.raw`([A-TV-Za-tv-z]\d{2}\.\d{1,2})`, apply(lookup('GT_CIE10_DECIMAL', 'gt-cie10-decimal.txt', ICD10_DECIMAL, undefined, 'PRESERVE_LOOKUP_FILE'))],
  [String.raw`([A-TV-Za-tv-z]\d{2,3}X?)`, apply(lookup('GT_CIE10', 'gt-cie10.txt', ICD10, undefined, 'PRESERVE_LOOKUP_FILE'))],
  [FLAG, apply('GT_BANDERA')],
], apply(lookup('GT_DIAGNOSTICO_TEXTO', 'gt-diagnosticos.txt', ['Hipertensión arterial', 'Diabetes mellitus tipo 2', 'Asma', 'Lumbalgia', 'Gastritis crónica', 'Faringitis aguda', 'Infección del tracto urinario', 'Migraña', 'Hipotiroidismo', 'Dislipidemia', 'Obesidad', 'Artrosis de rodilla', 'Bronquitis aguda', 'Amigdalitis aguda', 'Dermatitis de contacto', 'Otitis media aguda', 'Esguince de tobillo', 'Conjuntivitis', 'Anemia ferropénica', 'Enfermedad por reflujo gastroesofágico', 'Síndrome de intestino irritable', 'Tendinitis', 'Sinusitis aguda', 'Cefalea tensional', 'Várices', 'Hernia inguinal', 'Litiasis renal', 'Colelitiasis', 'Gastroenteritis aguda', 'Control de salud'])), 'F33.1')
domain('GT_SALUD_DIAGNOSTICO', 'GT_DIAGNOSTICO',
  byName(['diagn[oó]stico[a-z_]*|dx(_?(principal|secundario|ingreso|egreso)[0-9]?)?|cie_?10|cie(_?(10|11|principal))?|(cod|codigo)_?(diagnostico|dx|cie)|impresi[oó]n_?cl[ií]nica|impresi[oó]n_?diagn[oó]stica|enfermedad(es)?[a-z_]*|patolog[ií]a|comorbilidad(es)?|antecedentes?_?(m[eé]dicos|patol[oó]gicos|cl[ií]nicos|personales)|causa_?(de_?)?(muerte|defunci[oó]n|suspensi[oó]n|hospitalizaci[oó]n|consulta)|motivo_?(de_?)?(consulta|suspensi[oó]n|hospitalizaci[oó]n)|alergias?|diagnos(is|es)|icd_?(10|11)?', 0.85]),
  // 0.5: codes shaped like ICD-10 appear in other catalogs too; the name has to agree.
  byPattern([[String.raw`[A-TV-Za-tv-z]\d{2}(\.\d{1,2}|\d|X)?`, 0.5]], { reject: 0.3 }))

decompose('GT_PROCEDIMIENTO', [[String.raw`(\d{4,6})`, DIGITS]], apply(lookup('GT_PROCEDIMIENTO_TEXTO', 'gt-procedimientos.txt', ['Consulta médica general', 'Consulta de emergencia', 'Hematología completa', 'Glucosa en sangre', 'Examen de orina', 'Creatinina', 'Radiografía de tórax', 'Ultrasonido abdominal', 'Electrocardiograma', 'Control prenatal'])), 'Prueba de carga viral para VIH')
domain('GT_SALUD_PROCEDIMIENTO', 'GT_PROCEDIMIENTO',
  byName(['procedimiento(_?(m[eé]dico|quir[uú]rgico|realizado|autorizado))?|(cod|codigo)_?(procedimiento|prestaci[oó]n|servicio_?salud)|prestaci[oó]n_?(m[eé]dica|de_?salud)|examen_?(ordenado|realizado)|cirug[ií]a(_?realizada)?|intervenci[oó]n_?quir[uú]rgica|medical_?procedure', 0.85]))

const MEDICATIONS = ['Acetaminofén', 'Ibuprofeno', 'Diclofenaco', 'Metformina', 'Glibenclamida', 'Losartán', 'Enalapril', 'Amlodipino', 'Atorvastatina', 'Omeprazol', 'Levotiroxina', 'Amoxicilina', 'Cefalexina', 'Salbutamol', 'Loratadina', 'Hidroclorotiazida', 'Ácido acetilsalicílico', 'Prednisona', 'Azitromicina', 'Sulfato ferroso', 'Ácido fólico', 'Complejo B']
categorical('GT_MEDICAMENTO', 'gt-medicamentos.txt', MEDICATIONS, 'Sertralina 50 mg')
domain('GT_SALUD_MEDICAMENTO', 'GT_MEDICAMENTO',
  byName(['medicamentos?(_?(recetado|prescrito|entregado|despachado|nombre|uso))?|f[aá]rmacos?|principio_?activo|receta(_?m[eé]dica)?|prescripci[oó]n(_?medicamento)?|posolog[ií]a|tratamiento_?farmacol[oó]gico|(cod|codigo)_?medicamento|medications?|drugs?_?prescribed', 0.85]),
  byList([['gt-detectar-medicamentos.txt', [...MEDICATIONS, 'acetaminofen', 'sertralina', 'fluoxetina', 'escitalopram', 'quetiapina', 'clonazepam', 'alprazolam', 'lorazepam', 'litio', 'metilfenidato', 'risperidona', 'olanzapina', 'haloperidol', 'tenofovir', 'emtricitabina', 'dolutegravir', 'efavirenz', 'insulina', 'warfarina', 'levetiracetam', 'ácido valproico', 'misoprostol', 'levonorgestrel', 'anticonceptivo'], 0.7]], { reject: 0.3 }))

domain('GT_SALUD_TEXTO_CLINICO', 'GT_TEXTO_LIBRE_TODO',
  byName(['anamnesis|evoluci[oó]n(_?(m[eé]dica|cl[ií]nica|enfermer[ií]a))?|historia_?de_?la_?enfermedad|enfermedad_?actual|examen_?f[ií]sico|plan_?(de_?)?(manejo|tratamiento)|indicaciones_?m[eé]dicas|conducta(_?m[eé]dica)?|epicrisis|resumen_?(de_?)?(alta|egreso|atenci[oó]n)|nota_?(m[eé]dica|de_?enfermer[ií]a|cl[ií]nica)|notas?_?(m[eé]dicas|cl[ií]nicas)|triage(_?texto)?|informe_?(patolog[ií]a|radiolog[ií]a|m[eé]dico)|clinical_?notes?|discharge_?summary', 0.85]),
  byType(STRING(30)))

domain('GT_SALUD_RESULTADO_EXAMEN', 'GT_CM_ALFANUM',
  byName(
    ['resultado_?(del_?)?(examen|prueba|laboratorio|pcr|serolog[ií]a|biopsia|glucosa|citolog[ií]a|papanicolaou)|(examen|prueba)_?(resultado|laboratorio)|glucemia|hemoglobina_?glicosilada|hba1c|colesterol|imc|presi[oó]n_?arterial|prueba_?(de_?)?embarazo|toxicol[oó]gico|alcoholemia|lab_?results?|test_?results?', 0.8],
    ['resultado|prueba', 0.5],
  ))

// The Ley General para el Combate del VIH y del SIDA (Decreto 27-2000) orders confidentiality.
domain('GT_SALUD_VIH', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['vih(_?(estado|resultado|prueba|diagn[oó]stico|positivo))?|hiv|sida|aids|serolog[ií]a_?(vih|hiv)|estado_?serol[oó]gico|carga_?viral|cd4|tar|antirretroviral(es)?|its|ets|infecci[oó]n(es)?_?(de_?)?transmisi[oó]n_?sexual|s[ií]filis|hepatitis_?[bc]|tuberculosis|tb', 0.9]))

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
domain('GT_SALUD_GRUPO_SANGUINEO', ENGINE.BLOOD_TYPE,
  byName(['grupo_?sangu[ií]neo|tipo_?(de_?)?sangre|rh|factor_?rh|gs_?rh|grupo_?rh|abo(_?rh)?|blood_?(type|group)', 0.9]),
  byList([['gt-detectar-grupos-sanguineos.txt', [...BLOOD_GROUPS, '0+', '0-', 'a positivo', 'a negativo', 'b positivo', 'b negativo', 'ab positivo', 'ab negativo', 'o positivo', 'o negativo'], 0.9]], { reject: 0.4 }))

const DISABILITIES = ['Física o motora', 'Auditiva', 'Visual', 'Sordoceguera', 'Intelectual', 'Psicosocial', 'Múltiple', 'Ninguna']
categorical('GT_DISCAPACIDAD', 'gt-discapacidades.txt', DISABILITIES, 'Trastorno del espectro autista')
domain('GT_SALUD_DISCAPACIDAD', 'GT_DISCAPACIDAD',
  byName(['discapacidad[a-z_]*|(tipo|cod|codigo|categoria)_?discapacidad|persona_?con_?discapacidad|pcd|conadi|carn[eé]_?(de_?)?discapacidad|condici[oó]n_?(de_?)?discapacidad|necesidades_?(educativas_?)?especiales|movilidad_?reducida|disabilit(y|ies)', 0.9]),
  byList([['gt-detectar-discapacidades.txt', [...DISABILITIES, 'física', 'motora', 'auditiva', 'sordera', 'visual', 'ceguera', 'intelectual', 'cognitiva', 'psicosocial', 'mental', 'múltiple', 'autismo', 'ninguna', 'no aplica'], 0.6]], { reject: 0.3 }))

categorical('GT_APTITUD_LABORAL', 'gt-aptitud-laboral.txt', ['Apto', 'Apto con restricciones', 'No apto', 'Pendiente'], 'No apto temporalmente')
domain('GT_SALUD_OCUPACIONAL', 'GT_APTITUD_LABORAL',
  byName(['aptitud_?(laboral|m[eé]dica)|concepto_?(de_?)?aptitud|examen_?(m[eé]dico_?)?(ocupacional|preempleo|de_?ingreso|de_?retiro|peri[oó]dico)|accidente_?(de_?)?trabajo|enfermedad_?(laboral|profesional|com[uú]n)|riesgo_?profesional|suspensi[oó]n(_?(igss|m[eé]dica|laboral|d[ií]as))?|d[ií]as_?(de_?)?suspensi[oó]n|incapacidad(_?(m[eé]dica|laboral|d[ií]as))?|licencia_?(m[eé]dica|por_?enfermedad|de_?maternidad)|ausentismo|comit[eé]_?(bipartito|de_?seguridad)', 0.85]),
  byList([['gt-detectar-aptitud-laboral.txt', ['apto', 'no apto', 'apto con restricciones', 'pendiente', 'apto con recomendaciones'], 0.6]], { reject: 0.3 }))

domain('GT_SALUD_REPRODUCTIVA', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['embarazo|embarazada|gestante|gestaci[oó]n|edad_?gestacional|semanas_?(de_?)?gestaci[oó]n|fur|fum|fecha_?[uú]ltima_?(regla|menstruaci[oó]n)|control_?prenatal|prenatal|parto(_?tipo)?|ces[aá]rea|aborto|m[eé]todo_?(de_?)?planificaci[oó]n|planificaci[oó]n_?familiar|anticoncepci[oó]n|anticonceptivo|fertilidad|salud_?(sexual|reproductiva)|pregnan(t|cy)|contracepti(on|ve)', 0.9]))

domain('GT_SALUD_MENTAL', 'GT_CATEGORIA_SUPRIMIDA',
  byName(['salud_?mental|trastorno[a-z_]*|psiqui[aá]tri[a-z_]*|psicol[oó]gi[a-z_]*|depresi[oó]n|ansiedad|suicid[a-z_]*|intento_?(de_?)?suicidio|autolesi[oó]n|consumo_?(de_?)?(sustancias|alcohol|drogas)|adicci[oó]n(es)?|alcoholismo|tabaquismo|mental_?health', 0.9]))

// ── FIN · Financial and tax data ────────────────────────────────────────────

// Article 22.2 keeps as confidential what the Ley de Bancos y Grupos Financieros (Decreto 19-2002)
// keeps under bank secrecy; credit history needs masking all the same.
decompose('GT_HISTORIAL_CREDITICIO', [
  [String.raw`(\d{1,4})`, DIGITS],
  [FLAG, apply('GT_BANDERA')],
], apply(lookup('GT_ESTADO_CREDITO', 'gt-estados-credito.txt', ['Al día', 'Mora de 30 días', 'Mora de 60 días', 'Mora de 90 días', 'Mora de 120 días o más', 'Reportado negativamente', 'En cobro judicial', 'Reestructurado', 'Castigado', 'Sin historial crediticio'])), 'Reportado en el buró de crédito')
domain('GT_FIN_HISTORIAL_CREDITICIO', 'GT_HISTORIAL_CREDITICIO',
  byName(['historial_?(crediticio|de_?cr[eé]dito)|bur[oó]_?(de_?)?cr[eé]dito|infornet|transunion|equifax|sib_?riesgo|central_?de_?riesgos?|score(_?(crediticio|interno))?|puntaje_?(de_?)?cr[eé]dito|calificaci[oó]n_?(de_?)?(riesgo|cr[eé]dito|cartera|deudor)|categor[ií]a_?(de_?)?(riesgo|deudor)|d[ií]as_?(de_?)?mora|altura_?(de_?)?mora|estado_?(de_?)?(cr[eé]dito|cartera|obligaci[oó]n)|morosidad|moroso|cobro_?judicial|credit_?score|credit_?rating', 0.9]))

domain('GT_FIN_DEUDA', ENGINE.CM_NUMERIC,
  byName(['saldo_?(deuda|cr[eé]dito|capital|obligaci[oó]n|cartera|en_?mora|adeudado)|monto_?(de_?la_?)?(deuda|cuota|obligaci[oó]n|cr[eé]dito|pr[eé]stamo|mora|desembolsado)|deuda(_?total)?|l[ií]mite_?(de_?)?(cr[eé]dito|tarjeta)|cupo_?(de_?)?cr[eé]dito|cuota_?mensual|loan_?(amount|balance)|outstanding_?balance|debt', 0.85]),
  byType(NUMBER()))

domain('GT_FIN_INGRESOS', ENGINE.CM_NUMERIC,
  byName(['salario(_?(b[aá]sico|mensual|bruto|neto|nominal|ordinario))?|sueldo(_?(b[aá]sico|mensual|bruto|neto))?|ingresos?(_?(mensuales?|totales?|familiares?|declarados?|netos?))?|remuneraci[oó]n|devengado|honorarios|bonificaci[oó]n_?incentivo|bono_?14|aguinaldo|salario_?(cotizable|afecto)|ingreso_?(base|familiar)|salary|income|wages?', 0.85]),
  byType(NUMBER()))

domain('GT_FIN_PATRIMONIO', ENGINE.CM_NUMERIC,
  byName(['patrimonio(_?(neto|l[ií]quido))?|activos?_?(totales?)?|valor_?(del_?)?(inmueble|veh[ií]culo|bienes|aval[uú]o|fiscal|comercial|catastral)|aval[uú]o|saldo_?(cuenta|ahorro|dep[oó]sito|inversi[oó]n)|dep[oó]sito_?a_?plazo|inversiones|net_?worth|account_?balance', 0.85]),
  byType(NUMBER()))

domain('GT_FIN_PENSION', ENGINE.CM_NUMERIC,
  byName(['pensi[oó]n(_?(monto|mensual|valor|ivs|igss))?|monto_?(pensi[oó]n|jubilaci[oó]n|beneficio|subsidio|aporte)|valor_?(pensi[oó]n|subsidio|beneficio)|clases_?pasivas|cuota_?alimenticia|pension_?amount', 0.9]),
  byType(NUMBER()))

// Remittances are about a fifth of the economy: the amount says who supports the family from abroad.
domain('GT_FIN_REMESAS', ENGINE.CM_NUMERIC,
  byName(['remesa[a-z0-9_]*|monto_?remesa|env[ií]o_?(de_?)?(dinero|remesa)|receptor_?(de_?)?remesas|recibe_?remesas|remittance[a-z_]*|money_?transfer', 0.9]),
  byType(NUMBER()))

// Article 24 of the Constitution: it is punishable to reveal the amount of taxes paid, profits,
// losses, costs and any other information on the accounts of a person or company.
domain('GT_FIN_TRIBUTARIO', ENGINE.CM_NUMERIC,
  byName(['impuesto_?(pagado|anual|determinado|a_?pagar)|monto_?(impuesto|isr|iva|iso|retenci[oó]n)|isr(_?(anual|mensual|retenido|pagado|a_?pagar))?|iva_?(pagado|cr[eé]dito|d[eé]bito|a_?pagar)|iso(_?pagado)?|renta_?(imponible|neta|bruta)|base_?imponible|utilidad(es)?(_?(neta|bruta|del_?ejercicio))?|p[eé]rdida(s)?(_?del_?ejercicio)?|costos?_?(de_?)?ventas|retenci[oó]n_?(isr|iva)|tax_?(paid|amount|due)|taxable_?income', 0.85]),
  byType(NUMBER()))

const PROGRAMMES = ['Bono Social', 'Bolsa Social', 'Comedor Social', 'Beca Social', 'Aporte al Adulto Mayor', 'Programa de fertilizantes', 'Ninguno']
categorical('GT_PROGRAMA_SOCIAL', 'gt-programas-sociales.txt', PROGRAMMES, 'Bono Familia')
domain('GT_FIN_PROGRAMA_SOCIAL', 'GT_PROGRAMA_SOCIAL',
  byName(['programa_?social|beneficiario_?(programa|subsidio|bono|aporte)|subsidio(_?(energ[ií]a|transporte|tipo))?|bono_?(social|familia|seguro)|bolsa_?social|beca_?social|aporte_?(econ[oó]mico_?)?(al_?)?adulto_?mayor|transferencia_?monetaria|ayuda_?(social|estatal|humanitaria)|mides|social_?programme', 0.9]),
  byList([['gt-detectar-programas-sociales.txt', [...PROGRAMMES, 'bono social', 'bolsa social', 'bono familia', 'adulto mayor', 'comedor social', 'beca social', 'ninguno'], 0.8],
    ['gt-detectar-codigos-banderas.txt', ['s', 'n', 'sí', 'no', '1', '2', '3', '4', '5', '6'], 0.3],
  ], { reject: 0.4 }))

const TENURES = ['Propia totalmente pagada', 'Propia pagándose', 'Alquilada', 'Cedida o prestada', 'Propiedad comunal', 'Otra']
categorical('GT_TENENCIA_VIVIENDA', 'gt-tenencia-vivienda.txt', TENURES, 'Ocupada de hecho')
domain('GT_FIN_VIVIENDA', 'GT_TENENCIA_VIVIENDA',
  byName(['tenencia_?(de_?)?(la_?)?vivienda|tipo_?(de_?)?tenencia|vivienda_?(propia|alquilada|tipo_?tenencia)|condici[oó]n_?(de_?)?(la_?)?vivienda|ocupaci[oó]n_?vivienda|housing_?tenure', 0.9]),
  byList([['gt-detectar-tenencia-vivienda.txt', [...TENURES, 'propia', 'alquilada', 'alquiler', 'prestada', 'cedida', 'comunal', 'usufructo'], 0.6]], { reject: 0.3 }))

// ── PENAL · Criminal records and proceedings ────────────────────────────────

// The Organismo Judicial issues the certificate of antecedentes penales and the Policía Nacional
// Civil that of antecedentes policiacos. Article 22 of the Constitution: records do not restrict the
// rights of the person — they are still data about their private life.
categorical('GT_ANTECEDENTES', 'gt-antecedentes.txt', ['No registra antecedentes', 'Registra antecedentes', 'Sindicado', 'Condenado', 'Absuelto', 'Sobreseído', 'Sin información'], 'Condenado por hurto en 2019')
domain('GT_PENAL_ANTECEDENTES', 'GT_ANTECEDENTES',
  byName(
    ['antecedentes?(_?(penales|policiacos|policiales|judiciales))?|carencia_?(de_?)?antecedentes|certificado_?(de_?)?antecedentes|condena(_?(penal|tipo))?|delito(_?(tipo|cometido))?|tipo_?(de_?)?delito|situaci[oó]n_?jur[ií]dica|privad[oa]_?(de_?)?libertad|recluso|reo|orden_?(de_?)?captura|sindicado|criminal_?record', 0.95],
    ['estado_?(del_?)?proceso|sentencia|fallo', 0.55],
  ))

// Court and prosecution files: the Ministerio Público and the courts number a case by office, year and
// correlative. The office and the year stay; the correlative is masked.
decompose('GT_EXPEDIENTE_JUDICIAL', [
  [String.raw`([A-Za-z]{1,4}\d{0,5})([\s\-])(\d{4})([\s\-])(\d{1,6})`, keep, keep, keep, keep, DIGITS],
  [String.raw`(\d{5})([\s\-])(\d{4})([\s\-])(\d{1,6})`, keep, keep, keep, keep, DIGITS],
  [String.raw`(\d{1,6})([\s\-/])(\d{4})`, DIGITS, keep, keep],
], CM, 'MP001-2024-12345')
domain('GT_PENAL_EXPEDIENTE', 'GT_EXPEDIENTE_JUDICIAL',
  byName(
    ['n(o|ro|um|umero)_?(de_?)?(expediente_?(judicial|penal|fiscal)|causa|proceso_?(judicial|penal)|denuncia|carpeta_?(fiscal|judicial))|expediente_?(judicial|penal|fiscal|mp)|carpeta_?(fiscal|judicial)|causa_?penal|referencia_?(judicial|fiscal)|n[uú]mero_?[uú]nico_?(de_?)?(caso|expediente)', 0.9],
    ['expediente|causa|proceso', 0.5],
  ),
  byPattern([[String.raw`[A-Z]{1,4}\d{0,5}-\d{4}-\d{1,6}`, 0.6], [String.raw`\d{5}-\d{4}-\d{1,6}`, 0.6]], { reject: 0.3 }))

// ── Preset ──────────────────────────────────────────────────────────────────

const referenced = JSON.stringify([domains, algorithms.map((x) => x.config)])
const orphans = algorithms.filter((a) => !referenced.includes(`"${a.name}"`))
if (orphans.length) throw new Error(`algorithms nobody uses: ${orphans.map((a) => a.name).join(', ')}`)
const noInput = algorithms.filter((a) => a.input === undefined)
if (noInput.length) throw new Error(`algorithms without a sample input: ${noInput.map((a) => a.name).join(', ')}`)

// The essential pack: identity documents, names, contact, address and birth date. Loading it brings
// these domains and only what they lean on; the extended pack is everything.
const ESSENTIAL = [
  'GT_L1_CUI', 'GT_L1_NIT', 'GT_L1_DOCUMENTO_EXTRANJERO', 'GT_L1_PASAPORTE',
  'GT_L1_NOMBRE', 'GT_L1_APELLIDO', 'GT_L1_NOMBRE_COMPLETO', 'GT_L1_EMAIL', 'GT_L1_TELEFONO',
  'GT_L1_DIRECCION', 'GT_L1_DIRECCION_COMPLEMENTO', 'GT_L2_FECHA_NACIMIENTO',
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
  region: 'central-america',
  country: 'GT',
  name: {
    en: 'Guatemala — Ley de Acceso a la Información Pública (Decreto 57-2008)',
    'pt-BR': 'Guatemala — Ley de Acceso a la Información Pública (Decreto 57-2008)',
    es: 'Guatemala — Ley de Acceso a la Información Pública (Decreto 57-2008)',
  },
  summary: {
    en: 'Discovers and masks Guatemalan personal data. Guatemala has no general data protection law; the set follows the nearest rule in force, the Access to Public Information Law (Decree 57-2008), whose article 9 defines personal and sensitive data, with the Constitution (arts. 24 and 31) and the computer crimes of the Penal Code: direct identifiers (CUI and NIT with a valid check digit, passport, names, contact, address, accounts, plates), quasi-identifiers (birth date, municipio, postal code), the sensitive data of article 9.2 — physical and moral characteristics, personal habits, ethnic origin and linguistic community, political opinions and party membership, religious beliefs, sexual preference and life, moral and family situation —, health, biometric and genetic data, financial and tax data and criminal records.',
    'pt-BR': 'Descobre e mascara dados pessoais guatemaltecos. A Guatemala não tem lei geral de proteção de dados; o set segue a norma vigente mais próxima, a Ley de Acceso a la Información Pública (Decreto 57-2008), cujo artigo 9 define dados pessoais e sensíveis, com a Constituição (arts. 24 e 31) e os crimes informáticos do Código Penal: identificadores diretos (CUI e NIT com dígito verificador válido, passaporte, nomes, contato, endereço, contas, placas), quase-identificadores (data de nascimento, município, código postal), os dados sensíveis do artigo 9.2 — características físicas e morais, hábitos pessoais, origem étnica e comunidade linguística, opiniões políticas e filiação partidária, crenças religiosas, preferência e vida sexual, situação moral e familiar —, dados de saúde, biométricos e genéticos, dados financeiros e tributários e antecedentes criminais.',
    es: 'Descubre y enmascara datos personales guatemaltecos. Guatemala no tiene una ley general de protección de datos; el set sigue la norma vigente más cercana, la Ley de Acceso a la Información Pública (Decreto 57-2008), cuyo artículo 9 define los datos personales y sensibles, junto con la Constitución (arts. 24 y 31) y los delitos informáticos del Código Penal: identificadores directos (CUI y NIT con dígito verificador válido, pasaporte, nombres, contacto, dirección, cuentas, placas), cuasi-identificadores (fecha de nacimiento, municipio, código postal), los datos sensibles del artículo 9.2 — características físicas y morales, hábitos personales, origen étnico y comunidad lingüística, opiniones políticas y afiliación partidaria, creencias religiosas, preferencia y vida sexual, situación moral y familiar —, datos de salud, biométricos y genéticos, datos financieros y tributarios y antecedentes penales.',
  },
  profileSet: {
    name: `GT - Decreto 57-2008 - v${VERSION}`,
    description: 'Decreto 57-2008 - datos personales y sensibles',
    threshold: 60,
    classifiers: classifiers.map((c) => c.name),
  },
  packs: {
    essential: {
      description: 'Paquete esencial del Decreto 57-2008',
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
