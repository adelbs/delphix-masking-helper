#!/usr/bin/env node
/**
 * Checks the Nicaragua (Ley 787) preset.
 *
 *   node presets/nicaragua-ley-787/verify.mjs               # classifiers, then algorithms
 *   node presets/nicaragua-ley-787/verify.mjs classifiers   # only the local profiling check
 *   node presets/nicaragua-ley-787/verify.mjs algorithms    # only masking, against the app
 *
 * Classifiers run through classifiers/, the same evaluator the classifier test uses: every
 * configuration is reviewed, then a battery of columns — well named, badly named and unrelated —
 * is profiled with the whole set at its threshold. The table that generalizes municipios is audited
 * offline. Algorithms run in the app (DLPX_URL, default http://localhost:3000), which needs the
 * Delphix jars in lib/; every cédula they write is checked against its check letter.
 */
import fs from 'node:fs'
import nodePath from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = nodePath.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const kit = require('../../classifiers')
const preset = JSON.parse(fs.readFileSync(nodePath.join(HERE, 'preset.json'), 'utf8'))
const FILES_URL = `${pathToFileURL(nodePath.join(HERE, 'files')).href}/`
const resolve = (config) => JSON.parse(JSON.stringify(config).replaceAll('preset-file://', FILES_URL))
const API = process.env.DLPX_URL ?? 'http://localhost:3000'
const only = process.argv[2]
let failures = 0

// ── Check letter ────────────────────────────────────────────────────────────

/** The cédula: the thirteen digits modulo 23, written as a letter of an alphabet without I, O and Z. */
const CEDULA_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXY'
const cedulaLetter = (digits) => CEDULA_LETTERS[Number(BigInt(digits) % 23n)]
const CEDULA = /^(\d{3})([\s\-]?)(\d{2})(\d{2})(\d{2})([\s\-]?)(\d{4})([A-Za-z])$/
const validCedula = (v) => {
  const m = CEDULA.exec(v)
  return !!m && cedulaLetter(v.replace(/\D/g, '')) === m[8].toUpperCase()
}

// ── Test data ───────────────────────────────────────────────────────────────

let seed = 787
const random = () => {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1))
const pick = (list) => list[Math.floor(random() * list.length)]
const many = (make, n = 40) => Array.from({ length: n }, (_, i) => make(i))
const source = (name) => fs.readFileSync(nodePath.join(HERE, 'source', name), 'utf8').split('\n').filter(Boolean)
const GIVEN = source('nombres.txt')
const SURNAMES = source('apellidos.txt')
const BARRIOS = source('barrios.txt')
const NOT_DETECTED = ['Luna', 'Rosa', 'Mora', 'Flor', 'Gloria', 'Esperanza', 'Mercedes', 'Dolores', 'Rosario', 'Socorro', 'Concepción', 'Guadalupe', 'Amparo', 'Santos', 'Natividad', 'Valle', 'Vega', 'Palma', 'Laguna', 'Prado', 'Bravo', 'Gallo', 'Mena', 'Rayo', 'Lira', 'Selva', 'Corea', 'Taylor', 'Brown', 'Wright', 'Hunter', 'Bent', 'Downs', 'Hooker', 'Martin', 'Thomas', 'Lee', 'Silva', 'Martina', 'Paula', 'Reyna', 'Mercado', 'Sevilla', 'Granera']
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '')
const DETECTABLE = (list) => list.filter((w) => fold(w).length > 3 && !NOT_DETECTED.includes(w))
const MUNICIPIOS = source('municipios.tsv').map((l) => {
  const [code, name, departmentCode, department, , , population, cedulaCode, aliases = ''] = l.split('\t')
  return { code, name, departmentCode, department, population: Number(population), cedulaCode, aliases: aliases ? aliases.split(',') : [] }
})
// A municipio is large at 20,000 inhabitants, or as the largest of a departamento that has none.
const LARGE_SET = new Set(MUNICIPIOS.filter((m) => m.population >= 20000 || (
  !MUNICIPIOS.some((x) => x.departmentCode === m.departmentCode && x.population >= 20000)
  && m.population === Math.max(...MUNICIPIOS.filter((x) => x.departmentCode === m.departmentCode).map((x) => x.population)))))
const isLarge = (m) => LARGE_SET.has(m)
const PERSONAL = new Set([...GIVEN, ...SURNAMES].map((w) => fold(w).toLowerCase()))
const DEPARTMENTS = new Set([...MUNICIPIOS.map((m) => m.department), 'RACCN', 'RACCS', 'RAAN', 'RAAS'].map((n) => fold(n).toLowerCase()))
const SMALL = MUNICIPIOS.filter((m) => !isLarge(m))
const SMALL_NAMES = SMALL.filter((m) => !PERSONAL.has(fold(m.name).toLowerCase()) && !DEPARTMENTS.has(fold(m.name).toLowerCase())).map((m) => m.name)
const LARGE_NAMES = MUNICIPIOS.filter(isLarge).map((m) => m.name)

const pad = (n, w) => String(n).padStart(w, '0')
const digits = (n) => many(() => int(0, 9), n).join('')
const luhn = (prefix, length) => {
  const ds = [...prefix].map(Number)
  while (ds.length < length - 1) ds.push(int(0, 9))
  const sum = ds.slice().reverse().reduce((s, d, i) => s + (i % 2 === 0 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d), 0)
  return ds.join('') + String((10 - (sum % 10)) % 10)
}
/** A valid cédula, compact: municipio of birth, date of birth, sequence and letter. */
const cedulaOf = () => {
  const body = `${pick([...MUNICIPIOS.map((m) => m.cedulaCode), '888'])}${pad(int(1, 31), 2)}${pad(int(1, 12), 2)}${pad(int(0, 99), 2)}${pad(int(0, 9999), 4)}`
  return `${body}${cedulaLetter(body)}`
}
const hyphens = (c) => `${c.slice(0, 3)}-${c.slice(3, 9)}-${c.slice(9)}`
const cedula = () => hyphens(cedulaOf())
const rucJuridico = () => `J${pick(['031', '051', '071', '081'])}${digits(10)}`
const iso = (y0, y1) => `${int(y0, y1)}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`
const fullName = () => `${pick(DETECTABLE(GIVEN))}${random() < 0.4 ? ` ${pick(DETECTABLE(GIVEN))}` : ''} ${pick(DETECTABLE(SURNAMES))} ${pick(DETECTABLE(SURNAMES))}`
const phone = () => pick([`${pick([2, 5, 7, 8])}${int(100, 999)}-${int(1000, 9999)}`, `+505 ${pick([2, 5, 7, 8])}${int(100, 999)} ${int(1000, 9999)}`, `(505) ${pick([8, 7])}${int(100, 999)}-${int(1000, 9999)}`, `505${pick([8, 5])}${int(1000000, 9999999)}`])
const LANDMARKS = ['la Rotonda El Güegüense', 'el Parque Central', 'la Iglesia El Calvario', 'el Hospital Militar', 'la UNI', 'el Mercado Oriental']
const DIRECTIONS = ['al sur', 'al norte', 'al lago', 'arriba', 'abajo', 'a la montaña']
const address = () => pick([
  `De ${pick(LANDMARKS)} ${int(1, 5)} cuadras ${pick(DIRECTIONS)}, ${pick(BARRIOS)}`,
  `De ${pick(LANDMARKS)} ${int(1, 3)} c. ${pick(DIRECTIONS)}, ${int(1, 2)} c. ${pick(DIRECTIONS)}, casa #${int(1, 120)}`,
  `Barrio ${pick(BARRIOS)}, casa N.° ${int(1, 400)}`,
  `Km ${int(4, 40)} Carretera a Masaya, ${int(100, 900)} varas al sur`,
])
const letters = (n, set = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') => many(() => pick(set), n).join('')
const plate = () => `${pick(['M', 'LE', 'CH', 'GR', 'MY', 'ES'])} ${int(100, 999)}-${int(100, 999)}`
const iban = () => {
  const bban = `${pick(['BAPR', 'BCCE', 'BAMC', 'LAFI'])}${digits(20)}`
  const moved = `${bban}NI00`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))
  let r = 0
  for (const ch of moved) r = (r * 10 + Number(ch)) % 97
  return `NI${pad(98 - r, 2)}${bban}`
}
const printed = (v) => v.replace(/(.{4})(?=.)/g, '$1 ')

// ── Classifiers ─────────────────────────────────────────────────────────────

const SQL = { varchar: 12, char: 1, number: 2, integer: 4, date: 91, timestamp: 93, clob: 2005 }
const col = (name, type, length, values, expect) => ({ name, sqlType: SQL[type], length, values, expect })

const COLUMNS = [
  // L1 — well named
  col('NUMERO_DOCUMENTO', 'varchar', 16, many(cedula), 'NI_L1_CEDULA'),
  col('CEDULA', 'varchar', 16, many(cedula), 'NI_L1_CEDULA'),
  col('CEDULA_CLIENTE', 'varchar', 14, many(cedulaOf), 'NI_L1_CEDULA'),
  col('RUC', 'varchar', 14, many(() => pick([rucJuridico(), cedulaOf()])), 'NI_L1_RUC'),
  col('RUC_PROVEEDOR', 'varchar', 14, many(rucJuridico), 'NI_L1_RUC'),
  col('RAZON_SOCIAL', 'varchar', 80, many(() => `Distribuidora ${pick(['El Güegüense', 'Las Segovias', 'Xolotlán'])} ${int(1, 99)}, S.A.`), 'NI_L1_RAZON_SOCIAL'),
  col('PASAPORTE', 'varchar', 10, many(() => `${letters(1)}${int(10000000, 99999999)}`), 'NI_L1_PASAPORTE'),
  col('CEDULA_RESIDENCIA', 'varchar', 12, many(() => `${int(100000, 999999)}`), 'NI_L1_DOCUMENTO_EXTRANJERO'),
  col('PARTIDA_NACIMIENTO', 'varchar', 20, many(() => `Tomo ${int(1, 400)}, Folio ${int(1, 300)}`), 'NI_L1_ACTA'),
  col('NUMERO_INSS', 'varchar', 10, many(() => String(int(10000000, 99999999))), 'NI_L1_SEGURIDAD_SOCIAL'),
  col('LICENCIA_CONDUCIR', 'varchar', 16, many(cedula), 'NI_L1_LICENCIA'),
  col('REGISTRO_MINSA', 'varchar', 8, many(() => String(int(1000, 30000))), 'NI_L1_REGISTRO_PROFESIONAL'),
  col('CARNET_UNIVERSITARIO', 'varchar', 10, many(() => `${int(2010, 2025)}-${int(1000, 9999)}`), 'NI_L1_CODIGO_ESTUDIANTE'),
  col('PRIMER_NOMBRE', 'varchar', 30, many(() => pick(DETECTABLE(GIVEN))), 'NI_L1_NOMBRE'),
  col('PRIMER_APELLIDO', 'varchar', 30, many(() => pick(SURNAMES)), 'NI_L1_APELLIDO'),
  col('APELLIDOS', 'varchar', 60, many(() => `${pick(SURNAMES)} ${pick(SURNAMES)}`), 'NI_L1_APELLIDO'),
  col('NOMBRE_COMPLETO', 'varchar', 120, many(fullName), 'NI_L1_NOMBRE_COMPLETO'),
  col('NOMBRE_CLIENTE', 'varchar', 120, many(fullName), 'NI_L1_NOMBRE_COMPLETO'),
  col('NOMBRE', 'varchar', 120, many(fullName), 'NI_L1_NOMBRE_COMPLETO'),
  col('CORREO_ELECTRONICO', 'varchar', 100, many(() => `${fold(pick(GIVEN)).toLowerCase()}.${int(1, 999)}@gmail.com`), 'NI_L1_EMAIL'),
  col('EMAIL', 'varchar', 100, many(() => `contacto${int(1, 999)}@empresa.com.ni`), 'NI_L1_EMAIL'),
  col('TELEFONO', 'varchar', 16, many(phone), 'NI_L1_TELEFONO'),
  col('CELULAR', 'varchar', 14, many(() => `${pick([8, 7, 5])}${int(100, 999)}-${int(1000, 9999)}`), 'NI_L1_TELEFONO'),
  col('DIRECCION', 'varchar', 150, many(address), 'NI_L1_DIRECCION'),
  col('DOMICILIO', 'varchar', 150, many(address), 'NI_L1_DIRECCION'),
  col('APARTAMENTO', 'varchar', 8, many(() => `Apto. ${int(1, 6)}${pick(['A', 'B', 'C'])}`), 'NI_L1_DIRECCION_COMPLEMENTO'),
  col('NUMERO_CUENTA', 'varchar', 16, many(() => digits(10)), 'NI_L1_CUENTA_BANCARIA'),
  col('NUMERO_TARJETA', 'varchar', 19, many(() => luhn('4', 16)), 'NI_L1_TARJETA'),
  col('IP_ORIGEN', 'varchar', 15, many(() => `${int(1, 223)}.${int(0, 255)}.${int(0, 255)}.${int(1, 254)}`), 'NI_L1_IP'),
  col('MAC_ADDRESS', 'varchar', 17, many(() => many(() => int(0, 255).toString(16).padStart(2, '0'), 6).join(':')), 'NI_L1_DISPOSITIVO'),
  col('IMEI', 'varchar', 15, many(() => luhn('35', 15)), 'NI_L1_DISPOSITIVO'),
  col('COOKIE_ID', 'varchar', 40, many(() => `GA1.2.${int(100000000, 999999999)}.${int(1600000000, 1799999999)}`), 'NI_L1_COOKIE'),
  col('PLACA', 'varchar', 10, many(plate), 'NI_L1_PLACA'),
  col('NUMERO_CHASIS', 'varchar', 17, many(() => many(() => pick('ABCDEFGHJKLMNPRSTUVWXYZ0123456789'), 17).join('')), 'NI_L1_VEHICULO'),
  col('NUMERO_FINCA', 'varchar', 16, many(() => `${int(10000, 99999)}`), 'NI_L1_INMUEBLE'),
  col('NUMERO_CONTRATO', 'varchar', 12, many(() => `CT-${int(100000, 999999)}`), 'NI_L1_CONTRATO'),
  col('USUARIO', 'varchar', 30, many(() => `${fold(pick(GIVEN)).toLowerCase()}${int(1, 99)}`), 'NI_L1_USUARIO'),
  col('CONTRASENA', 'varchar', 60, many(() => `$2a$10$${many(() => pick('abcdefghijklmnopqrstuvwxyz0123456789'), 53).join('')}`), 'NI_L1_CREDENCIAL'),
  col('LATITUD', 'varchar', 12, many(() => `12.${int(100000, 999999)}`), 'NI_L1_GEOLOCALIZACION'),
  col('OBSERVACIONES', 'clob', 4000, many(() => `Cliente solicita actualizar datos. Cédula ${cedula()}, correo ${fold(pick(GIVEN)).toLowerCase()}@gmail.com.`), 'NI_L1_TEXTO_LIBRE'),

  // L1 — badly named: only the values can tell
  col('CAMPO1', 'varchar', 16, many(cedula), 'NI_L1_CEDULA'),
  col('CAMPO2', 'varchar', 30, many(() => pick(DETECTABLE(GIVEN))), 'NI_L1_NOMBRE'),
  col('CAMPO3', 'varchar', 30, many(() => pick(DETECTABLE(SURNAMES))), 'NI_L1_APELLIDO'),
  col('CAMPO4', 'varchar', 120, many(fullName), 'NI_L1_NOMBRE_COMPLETO'),
  col('CAMPO5', 'varchar', 100, many(() => `${fold(pick(GIVEN)).toLowerCase()}@hotmail.com`), 'NI_L1_EMAIL'),
  col('CAMPO6', 'varchar', 14, many(() => `+505 8${int(100, 999)} ${int(1000, 9999)}`), 'NI_L1_TELEFONO'),
  col('CAMPO7', 'varchar', 150, many(address), 'NI_L1_DIRECCION'),
  col('CAMPO8', 'varchar', 19, many(() => luhn('5', 16)), 'NI_L1_TARJETA'),
  col('CAMPO9', 'varchar', 15, many(() => `192.168.${int(0, 255)}.${int(1, 254)}`), 'NI_L1_IP'),
  col('CAMPO11', 'varchar', 14, many(rucJuridico), 'NI_L1_RUC'),
  col('CAMPO14', 'varchar', 34, many(iban), 'NI_L1_CUENTA_BANCARIA'),
  col('CAMPO15', 'varchar', 14, many(cedulaOf), 'NI_L1_CEDULA'),
  col('TXT', 'clob', 4000, many(() => `Paciente ${pick(DETECTABLE(GIVEN))} ${pick(DETECTABLE(SURNAMES))}, cédula ${cedula()}, tel 8${int(100, 999)}-${int(1000, 9999)}.`), 'NI_L1_TEXTO_LIBRE'),

  // L2
  col('FECHA_NACIMIENTO', 'date', 0, many(() => iso(1940, 2010)), 'NI_L2_FECHA_NACIMIENTO'),
  col('FEC_NAC', 'varchar', 10, many(() => iso(1940, 2010)), 'NI_L2_FECHA_NACIMIENTO'),
  col('fechaNacimiento', 'timestamp', 0, many(() => iso(1940, 2010)), 'NI_L2_FECHA_NACIMIENTO'),
  col('ANIO_NACIMIENTO', 'number', 4, many(() => String(int(1940, 2010))), 'NI_L2_ANIO_NACIMIENTO'),
  col('EDAD', 'number', 3, many(() => String(int(0, 99))), 'NI_L2_EDAD'),
  col('FECHA_DEFUNCION', 'date', 0, many(() => iso(2000, 2025)), 'NI_L2_FECHA_EVENTO'),
  col('FECHA_INGRESO', 'date', 0, many(() => iso(1990, 2025)), 'NI_L2_FECHA_EVENTO'),
  col('SEXO', 'char', 1, many(() => pick(['F', 'M'])), 'NI_L2_SEXO'),
  col('GENERO', 'varchar', 10, many(() => pick(['Femenino', 'Masculino'])), 'NI_L2_SEXO'),
  col('MUNICIPIO', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'NI_L2_MUNICIPIO'),
  col('LUGAR_NACIMIENTO', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'NI_L2_MUNICIPIO'),
  col('CAMPO12', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'NI_L2_MUNICIPIO'),
  col('COD_MUNICIPIO', 'varchar', 4, many(() => pick(MUNICIPIOS).code), 'NI_L2_CODIGO_MUNICIPIO'),
  col('COMARCA', 'varchar', 40, many(() => `Comarca ${pick(['El Chompipe', 'Las Banderas', 'San Isidro de la Cruz Verde', 'El Ojoche'])}`), 'NI_L2_LUGAR_POBLADO'),
  col('BARRIO', 'varchar', 60, many(() => pick(BARRIOS)), 'NI_L2_BARRIO'),
  col('CODIGO_POSTAL', 'varchar', 5, many(() => `${pad(int(10, 93), 2)}${pad(int(0, 999), 3)}`), 'NI_L2_CODIGO_POSTAL'),
  col('ESTADO_CIVIL', 'varchar', 30, many(() => pick(['Soltero', 'Casado', 'Unión de hecho estable', 'Viudo'])), 'NI_L2_ESTADO_CIVIL'),
  col('NACIONALIDAD', 'varchar', 20, many(() => pick(['Nicaragüense', 'Hondureña', 'Costarricense'])), 'NI_L2_NACIONALIDAD'),
  col('PROFESION', 'varchar', 60, many(() => pick(['Maestro', 'Conductor', 'Enfermera'])), 'NI_L2_OCUPACION'),
  col('NOMBRE_EMPLEADOR', 'varchar', 80, many(() => `Distribuidora ${int(1, 99)}, S.A.`), 'NI_L2_EMPLEADOR'),
  col('NIVEL_EDUCATIVO', 'varchar', 40, many(() => pick(['Secundaria', 'Primaria', 'Universitario'])), 'NI_L2_ESCOLARIDAD'),
  col('CENTRO_EDUCATIVO', 'varchar', 80, many(() => `Instituto ${pick(['Rubén Darío', 'Miguel Larreynaga'])}`), 'NI_L2_CENTRO_EDUCATIVO'),
  col('PERSONAS_A_CARGO', 'number', 2, many(() => String(int(0, 8))), 'NI_L2_PERSONAS_A_CARGO'),

  // L3
  col('ORIGEN_ETNICO', 'varchar', 30, many(() => pick(['Miskitu', 'Mayangna', 'Creole', 'Garífuna', 'Ninguno'])), 'NI_L3_ORIGEN_ETNICO'),
  col('CAMPO13', 'varchar', 30, many(() => pick(['Miskitu', 'Mayangna', 'Creole', 'Garífuna', 'Rama'])), 'NI_L3_ORIGEN_ETNICO'),
  col('PUEBLO_INDIGENA', 'varchar', 30, many(() => pick(['Miskitu', 'Mayangna', 'Chorotega', 'Ninguno'])), 'NI_L3_ORIGEN_ETNICO'),
  col('LENGUA_MATERNA', 'varchar', 30, many(() => pick(['Español', 'Miskitu', 'Mayangna', 'Inglés criollo'])), 'NI_L3_LENGUA_MATERNA'),
  col('RELIGION', 'varchar', 40, many(() => pick(['Católica', 'Evangélica', 'Morava', 'Ninguna'])), 'NI_L3_RELIGION'),
  col('OBJECION_CONCIENCIA', 'varchar', 60, many(() => pick(['Transfusiones', 'Ninguna'])), 'NI_L3_CONVICCION_MORAL'),
  col('INTENCION_VOTO', 'varchar', 40, many(() => pick(['Izquierda', 'Derecha', 'Centro'])), 'NI_L3_IDEOLOGIA_POLITICA'),
  col('PARTIDO_POLITICO', 'varchar', 60, many(() => pick(['FSLN', 'PLC', 'PLI', 'ALN', 'YATAMA'])), 'NI_L3_AFILIACION_PARTIDARIA'),
  col('CUOTA_SINDICAL', 'char', 1, many(() => pick(['S', 'N'])), 'NI_L3_AFILIACION_SINDICAL'),
  col('ESTATURA', 'number', 3, many(() => String(int(140, 195))), 'NI_L3_MEDIDA_CORPORAL'),
  col('COLOR_OJOS', 'varchar', 20, many(() => pick(['Café', 'Negro', 'Verde'])), 'NI_L3_RASGOS_FISICOS'),
  col('HUELLA_DACTILAR', 'varchar', 200, many(() => many(() => pick('ABCDEF0123456789'), 64).join('')), 'NI_L3_BIOMETRICO'),
  col('PRUEBA_ADN', 'varchar', 200, many(() => 'AGTC'.repeat(10)), 'NI_L3_GENETICO'),
  col('ORIENTACION_SEXUAL', 'varchar', 30, many(() => pick(['Heterosexual', 'Gay', 'Bisexual'])), 'NI_L3_ORIENTACION_SEXUAL'),
  col('VIDA_SEXUAL_ACTIVA', 'char', 1, many(() => pick(['S', 'N'])), 'NI_L3_VIDA_SEXUAL'),
  col('IDENTIDAD_GENERO', 'varchar', 30, many(() => pick(['Mujer trans', 'Hombre cisgénero'])), 'NI_L3_IDENTIDAD_GENERO'),
  col('CONDICION_MIGRATORIA', 'varchar', 30, many(() => pick(['Residente permanente', 'Refugiado', 'Residente temporal'])), 'NI_L3_CONDICION_MIGRATORIA'),
  col('VICTIMA_VIOLENCIA', 'char', 1, many(() => pick(['S', 'N'])), 'NI_L3_VICTIMA'),

  // SALUD
  col('NUMERO_EXPEDIENTE_CLINICO', 'varchar', 12, many(() => String(int(100000, 9999999))), 'NI_SALUD_IDENTIFICADOR'),
  col('EMPRESA_MEDICA', 'varchar', 30, many(() => pick(['INSS Régimen integral', 'MINSA', 'Seguro privado'])), 'NI_SALUD_COBERTURA'),
  col('DIAGNOSTICO', 'varchar', 6, many(() => pick(['E11.9', 'I10', 'J45.9', 'F32.1'])), 'NI_SALUD_DIAGNOSTICO'),
  col('CAUSA_DEFUNCION', 'varchar', 6, many(() => pick(['I219', 'C509', 'X954', 'J189'])), 'NI_SALUD_DIAGNOSTICO'),
  col('CODIGO_PROCEDIMIENTO', 'varchar', 6, many(() => String(int(10000, 999999))), 'NI_SALUD_PROCEDIMIENTO'),
  col('MEDICAMENTO', 'varchar', 40, many(() => pick(['Sertralina', 'Acetaminofén', 'Metformina'])), 'NI_SALUD_MEDICAMENTO'),
  col('EVOLUCION', 'clob', 4000, many(() => `Paciente refiere dolor abdominal de ${int(1, 9)} días de evolución.`), 'NI_SALUD_TEXTO_CLINICO'),
  col('RESULTADO_EXAMEN', 'varchar', 12, many(() => pick(['Normal', 'Alterado'])), 'NI_SALUD_RESULTADO_EXAMEN'),
  col('PRUEBA_VIH', 'varchar', 12, many(() => pick(['Reactivo', 'No reactivo'])), 'NI_SALUD_VIH'),
  col('GRUPO_SANGUINEO', 'varchar', 4, many(() => pick(['A+', 'O-', 'AB+', 'O+'])), 'NI_SALUD_GRUPO_SANGUINEO'),
  col('TIPO_DISCAPACIDAD', 'varchar', 40, many(() => pick(['Física o motora', 'Visual', 'Auditiva', 'Ninguna'])), 'NI_SALUD_DISCAPACIDAD'),
  col('APTITUD_LABORAL', 'varchar', 30, many(() => pick(['Apto', 'No apto'])), 'NI_SALUD_OCUPACIONAL'),
  col('EMBARAZADA', 'char', 1, many(() => pick(['S', 'N'])), 'NI_SALUD_REPRODUCTIVA'),
  col('TRASTORNO_MENTAL', 'varchar', 60, many(() => pick(['Depresión', 'Ansiedad'])), 'NI_SALUD_MENTAL'),

  // FIN
  col('HISTORIAL_CREDITICIO', 'varchar', 40, many(() => pick(['Al día', 'Atraso de 30 días'])), 'NI_FIN_HISTORIAL_CREDITICIO'),
  col('SALDO_DEUDA', 'number', 10, many(() => String(int(100, 200000))), 'NI_FIN_DEUDA'),
  col('SALDO_CUENTA', 'number', 12, many(() => String(int(100, 2000000))), 'NI_FIN_SALDOS_MOVIMIENTOS'),
  col('SALARIO', 'number', 8, many(() => String(int(8000, 300000))), 'NI_FIN_INGRESOS'),
  col('VALOR_TASACION', 'number', 10, many(() => String(int(500000, 40000000))), 'NI_FIN_PATRIMONIO'),
  col('MONTO_PENSION', 'number', 8, many(() => String(int(5000, 90000))), 'NI_FIN_PENSION'),
  col('MONTO_REMESA', 'number', 8, many(() => String(int(100, 9000))), 'NI_FIN_REMESAS'),
  col('IR_ANUAL', 'number', 10, many(() => String(int(500, 900000))), 'NI_FIN_TRIBUTARIO'),
  col('BENEFICIARIO_HAMBRE_CERO', 'char', 1, many(() => pick(['S', 'N'])), 'NI_FIN_PROGRAMA_SOCIAL'),
  col('TENENCIA_VIVIENDA', 'varchar', 40, many(() => pick(['Propia', 'Alquilada', 'Cedida'])), 'NI_FIN_VIVIENDA'),

  // PENAL
  col('ANTECEDENTES_PENALES', 'varchar', 60, many(() => pick(['No registra antecedentes', 'Registra antecedentes'])), 'NI_PENAL_ANTECEDENTES'),
  col('NUMERO_EXPEDIENTE_JUDICIAL', 'varchar', 24, many(() => `${pad(int(1, 99999), 6)}-ORM${int(1, 4)}-${int(2015, 2026)}-${pick(['PN', 'CV', 'FA', 'LA'])}`), 'NI_PENAL_EXPEDIENTE'),
  col('MULTA_TRANSITO', 'varchar', 40, many(() => pick(['Multa de tránsito', 'Sin faltas', 'Retención de licencia'])), 'NI_PENAL_FALTA_ADMINISTRATIVA'),

  // Not personal data: nothing should be assigned
  col('ID', 'integer', 10, many((i) => String(i + 1)), ''),
  col('RUTA_ARCHIVO', 'varchar', 200, many(() => `/datos/archivo${int(1, 99)}.txt`), ''),
  col('NOMBRE_PRODUCTO', 'varchar', 80, many(() => pick(['Arroz 80/20 5 lb', 'Frijoles rojos 1 lb', 'Café molido 1 lb'])), ''),
  col('VALOR_VENTA', 'number', 12, many(() => String(int(1000, 99999999))), ''),
  col('FECHA_CREACION', 'date', 0, many(() => iso(2015, 2025)), ''),
  col('FECHA_FACTURA', 'date', 0, many(() => iso(2015, 2025)), ''),
  col('CODIGO', 'varchar', 10, many(() => `A-${int(100, 999)}`), ''),
  col('DESCRIPCION_PRODUCTO', 'varchar', 400, many(() => 'Producto de consumo masivo, empaque de cartón reciclable.'), ''),
  col('ESTADO', 'varchar', 10, many(() => pick(['ACTIVO', 'INACTIVO'])), ''),
  col('CANTIDAD', 'number', 6, many(() => String(int(1, 500))), ''),
  col('SKU', 'varchar', 12, many(() => `SKU${int(10000, 99999)}`), ''),
  col('ID_TRANSACCION', 'varchar', 36, many(() => `TX${int(100000, 999999)}`), ''),
  col('AREA', 'varchar', 40, many(() => pick(['Financiera', 'Operaciones'])), ''),
  col('DEPARTAMENTO', 'varchar', 30, many(() => pick(['Managua', 'León', 'Matagalpa', 'Estelí', 'Costa Caribe Norte'])), ''),
  col('COD_BANCO', 'varchar', 4, many(() => pick(['0001', '0012', '0023'])), ''),
  col('URL_PAGINA', 'varchar', 200, many(() => `https://www.ejemplo.com.ni/p/${int(1, 999)}`), ''),
  col('TIPO_DOCUMENTO', 'varchar', 4, many(() => pick(['CED', 'RUC', 'PAS'])), ''),
  col('MONEDA', 'varchar', 3, many(() => pick(['NIO', 'USD'])), ''),
  col('CATEGORIA', 'varchar', 30, many(() => pick(['Abarrotes', 'Panadería'])), ''),
  col('IDIOMA', 'varchar', 5, many(() => pick(['es-NI', 'en', 'es'])), ''),
  col('VALOR_DEFECTO', 'varchar', 20, many(() => pick(['0', 'N/A', 'true'])), ''),
  col('ORDEN', 'number', 4, many(() => String(int(1, 99))), ''),
  col('CONDICION', 'varchar', 10, many(() => pick(['Nuevo', 'Usado'])), ''),
  col('ESTADO_PEDIDO', 'varchar', 10, many(() => pick(['Abierto', 'Cerrado', 'Pendiente'])), ''),
  col('ID_MENSAJE', 'varchar', 36, many(() => `MSG${int(100000, 999999)}`), ''),
  col('FECHA_FIN', 'date', 0, many(() => iso(2015, 2025)), ''),
  col('NOMBRE_ARCHIVO', 'varchar', 60, many(() => `reporte_${int(1, 99)}.pdf`), ''),
  col('PESO_PAQUETE_KG', 'number', 6, many(() => `${int(1, 99)}.5`), ''),
  col('NUMERO_FACTURA', 'varchar', 12, many(() => `FAC-${int(100000, 999999)}`), ''),
  // Short names of packaged systems (a core banking table, say): nothing but the values to go by.
  col('PFNOM', 'char', 60, many(fullName), 'NI_L1_NOMBRE_COMPLETO'),
  col('PFMAIL', 'char', 80, many(() => `${fold(pick(SURNAMES)).toLowerCase().replace(/\s/g, '')}.${int(1, 99)}@correo.com`), 'NI_L1_EMAIL'),
  col('PFSX', 'char', 1, many(() => pick(['F', 'M'])), 'NI_L2_SEXO'),
  col('DSPIMEI', 'char', 15, many(() => luhn('35', 15)), 'NI_L1_DISPOSITIVO'),
  col('USPWD', 'char', 60, many(() => `$2b$12$${many(() => pick('./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'), 53).join('')}`), 'NI_L1_CREDENCIAL'),
  col('LBSEQ', 'clob', 4000, many(() => many(() => pick('ACGT'), 60).join('')), 'NI_L3_GENETICO'),
  col('PFDOC', 'char', 20, many(cedula), 'NI_L1_CEDULA'),
  col('PFTEL', 'char', 20, many(() => `+505 ${pick([2, 8])}${int(100, 999)} ${int(1000, 9999)}`), 'NI_L1_TELEFONO'),
]

function verifyClassifiers() {
  const readFile = (address) => fs.readFileSync(fileURLToPath(address), 'utf8')
  const resolved = preset.classifiers.map((c) => ({ name: c.name, domain: c.domain, framework: c.framework, config: resolve(c.config) }))

  let hints = 0
  for (const c of resolved) {
    const { errors, limitations, hints: h } = kit.reviewClassifier(c.framework, c.config)
    hints += h.length
    for (const issue of [...errors, ...limitations]) {
      failures++
      console.log(`  ✗ ${c.name}: ${issue.severity} ${issue.code} — ${issue.message}`)
    }
    for (const issue of h) console.log(`  · ${c.name}: hint ${issue.code} — ${issue.message}`)
  }
  console.log(`reviewed ${resolved.length} classifiers (${hints} hints)`)

  const covered = new Set(COLUMNS.map((c) => c.expect).filter(Boolean))
  const uncovered = preset.domains.map((d) => d.name).filter((d) => !covered.has(d))
  if (uncovered.length) { failures++; console.log(`  ✗ domains with no test column: ${uncovered.join(', ')}`) }

  const profile = (classifiers, expectOf, label) => {
    let passed = 0
    for (const column of COLUMNS) {
      const expect = expectOf(column)
      const field = { name: column.name, parent: null, sqlType: column.sqlType, length: column.length || null, autoIncrement: false, values: column.values }
      const result = kit.evaluateField({ classifiers, field, threshold: preset.profileSet.threshold, readFile })
      if (result.assigned === expect) { passed++; continue }
      failures++
      const ranking = result.ranking.slice(0, 3).map((r) => `${r.domain} ${r.percent}%`).join(', ')
      console.log(`  ✗ ${label}${column.name}: expected ${expect || '(none)'}, got ${result.assigned || '(none)'} — ${ranking}`)
    }
    return passed
  }
  const negatives = COLUMNS.filter((c) => !c.expect).length
  console.log(`profiled ${COLUMNS.length} columns (${negatives} not personal data): ${profile(resolved, (c) => c.expect, '')} as expected`)

  // The same columns as a database may hand them over: CHAR values padded with spaces, and codes of
  // digits kept as text with zeros on the left. Each must still land where its bare twin does.
  const TEXT_TYPES = new Set([SQL.char, SQL.varchar, SQL.clob])
  const paddedColumns = COLUMNS.flatMap((column) => [
    ...(TEXT_TYPES.has(column.sqlType) ? [{ ...column, how: 'spaces', values: column.values.map((v) => v.padEnd(Math.max(column.length, v.length + 3))) }] : []),
    ...(TEXT_TYPES.has(column.sqlType) && column.values.every((v) => /^\d+$/.test(v)) ? [{ ...column, how: 'zeros', values: column.values.map((v) => v.padStart(Math.max(column.length, v.length + 2), '0')) }] : []),
  ])
  let paddedPassed = 0
  for (const column of paddedColumns) {
    const field = { name: column.name, parent: null, sqlType: column.sqlType, length: column.length || null, autoIncrement: false, values: column.values }
    const result = kit.evaluateField({ classifiers: resolved, field, threshold: preset.profileSet.threshold, readFile })
    if (result.assigned === column.expect) { paddedPassed++; continue }
    failures++
    const ranking = result.ranking.slice(0, 3).map((r) => `${r.domain} ${r.percent}%`).join(', ')
    console.log(`  ✗ ${column.name} padded with ${column.how}: expected ${column.expect || '(none)'}, got ${result.assigned || '(none)'} — ${ranking}`)
  }
  console.log(`profiled ${paddedColumns.length} padded columns: ${paddedPassed} as expected`)

  // The essential pack runs only the classifiers of its domains. Its columns must still land where
  // they did, and no other column may be taken for one of its domains.
  const essential = new Set(preset.packs.essential.domains)
  const pack = resolved.filter((c) => essential.has(c.domain))
  // Columns whose own domain is left out of the pack, and that a pack domain rightly takes then.
  const ALSO = { LICENCIA_CONDUCIR: 'NI_L1_CEDULA' }
  const packPassed = profile(pack, (c) => (essential.has(c.expect) ? c.expect : (ALSO[c.name] ?? '')), 'essential pack, ')
  console.log(`profiled ${COLUMNS.length} columns with the essential pack (${pack.length} classifiers): ${packPassed} as expected`)
}

// ── Municipios, offline ─────────────────────────────────────────────────────
//
// Every small municipio must become a large one of the same departamento — written with its provincia
// and by its code; by its name alone, unless the name is shared with a large one.

const readTable = (name) => new Map(fs.readFileSync(nodePath.join(HERE, 'files', name), 'utf8').split('\n').filter(Boolean).map((l) => l.split('|')))

function verifyGeneralization() {
  const table = readTable('ni-municipios-generalizados.txt')
  const codes = readTable('ni-codigos-municipio-generalizados.txt')
  const byCode = new Map(MUNICIPIOS.map((m) => [m.code, m]))
  const key = (n) => fold(n).toLowerCase()
  const byName = new Map()
  for (const m of MUNICIPIOS) for (const n of [m.name, ...m.aliases]) byName.set(key(n), [...(byName.get(key(n)) ?? []), m])
  const largeNames = new Set(LARGE_NAMES)
  let ok = 0
  let shared = 0
  let shown = 0
  for (const m of MUNICIPIOS) {
    const problems = []
    const withDepartment = table.get(`${m.name} - ${m.department}`)
    const alone = table.get(m.name)
    const code = codes.get(m.code)
    const homonyms = byName.get(key(m.name))
    if (isLarge(m)) {
      if (withDepartment || alone || code) problems.push('a large municipio is generalized')
    } else {
      if (homonyms.length > 1) shared++
      if (homonyms.some((x) => isLarge(x) && x.departmentCode === m.departmentCode)) { if (withDepartment) problems.push('a name shared with a large municipio of its departamento is generalized') }
      else if (!withDepartment || !withDepartment.endsWith(` - ${m.department}`) || !largeNames.has(withDepartment.slice(0, -` - ${m.department}`.length))) problems.push(`with its departamento: ${withDepartment ?? 'not in the table'}`)
      if (homonyms.some((x) => isLarge(x))) { if (alone) problems.push('a name shared with a large municipio is generalized') }
      else if (!alone || !largeNames.has(alone)) problems.push(`by name: ${alone ?? 'not in the table'}`)
      const target = code && byCode.get(code)
      if (!target || !isLarge(target) || target.departmentCode !== m.departmentCode) problems.push(`code ${m.code} → ${code}`)
    }
    if (problems.length) { failures++; if (shown++ < 15) console.log(`  ✗ ${m.name}/${m.department} (${m.population}): ${problems.join('; ')}`) }
    else ok++
  }
  console.log(`municipios: ${ok} of ${MUNICIPIOS.length} generalized as expected (${shared} small ones share a name)`)
}

// ── Algorithms ──────────────────────────────────────────────────────────────

const words = (s) => s.trim().split(/\s+/).length
const sameShape = (i, o) => i.length === o.length && i.replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '9') === o.replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '9')
const digitShape = (i, o) => i.length === o.length && i.replace(/\d/g, '9') === o.replace(/\d/g, '9')
const CEDULA_AWARE = new Set(['NI_L1_CEDULA', 'NI_L1_RUC', 'NI_L1_PASAPORTE', 'NI_L1_DOCUMENTO_EXTRANJERO', 'NI_L1_SEGURIDAD_SOCIAL', 'NI_L1_LICENCIA'])
const BLOCKS = [[1, 9], [41, 48], [81, 93], [121, 130], [161, 166], [201, 204], [241, 248], [281, 291], [321, 329], [361, 366], [401, 409], [441, 454], [481, 493], [521, 526], [561, 570], [601, 629]]
const blockOf = (code) => (code === '888' ? 'abroad' : BLOCKS.findIndex(([lo, hi]) => Number(code) >= lo && Number(code) <= hi))
/**
 * A masked cédula: a valid letter, the same separators, a municipio of the same block, the year kept,
 * a day still of every month, and something changed.
 */
const cedulaCheck = (i, o) => {
  const a = CEDULA.exec(i)
  const b = CEDULA.exec(o)
  if (!a || !b || !validCedula(o) || !sameShape(i, o) || o === i) return false
  if (blockOf(a[1]) !== blockOf(b[1]) || a[5] !== b[5]) return false
  if (Number(a[3]) <= 28 && Number(a[4]) <= 12) return Number(b[3]) >= 1 && Number(b[3]) <= 28 && Number(b[4]) >= 1 && Number(b[4]) <= 12
  return a[3] === b[3] && a[4] === b[4]
}
/** A masked RUC: a cédula stays a valid cédula; a legal person keeps the letter and the first three digits. */
const rucCheck = (i, o) => (CEDULA.test(i) ? cedulaCheck(i, o) : o[0] === i[0] && o.slice(0, 4) === i.slice(0, 4) && digitShape(i, o) && o !== i)
const docCheck = (i, o) => (CEDULA.test(i) ? cedulaCheck(i, o) : /^[A-Za-z]\d{13}$/.test(i) ? rucCheck(i, o) : sameShape(i, o))
const SAMPLE_CEDULA = '001-150385-0012K'
const MASKING = {
  NI_L1_CEDULA: { inputs: [SAMPLE_CEDULA, '0011503850012K', '281-300190-0005P', '888-010199-0001A', '001-150385-0012k', 'C01234567', 'J0310000001960', ...many(cedula, 10)], check: (i, o) => (/^\d{3}-\d{6}-\d{4}[A-Z]$/.test(i) && !validCedula(i) ? validCedula(o) && sameShape(i, o) : docCheck(i, o)) },
  NI_L1_RUC: {
    inputs: ['J0310000001960', 'J0310000001960', SAMPLE_CEDULA, ...many(rucJuridico, 10), ...many(cedulaOf, 10)],
    check: rucCheck,
  },
  NI_L1_RAZON_SOCIAL: { inputs: ['Cervecería Centroamericana, S.A.'] },
  NI_L1_PASAPORTE: { inputs: ['C01234567', SAMPLE_CEDULA], check: docCheck },
  NI_L1_DOCUMENTO_EXTRANJERO: { inputs: ['000123456', SAMPLE_CEDULA], check: docCheck },
  NI_L1_ACTA: { inputs: ['Tomo 12, Folio 34, Partida 567'] },
  NI_L1_SEGURIDAD_SOCIAL: { inputs: [SAMPLE_CEDULA, '12345678'], check: (i, o) => (CEDULA.test(i) ? cedulaCheck(i, o) : digitShape(i, o)) },
  NI_L1_LICENCIA: { inputs: [SAMPLE_CEDULA], check: cedulaCheck },
  NI_L1_REGISTRO_PROFESIONAL: { inputs: ['12345'], check: digitShape },
  NI_L1_CODIGO_ESTUDIANTE: { inputs: ['2019-1234', 'A123BCD'], check: sameShape },
  NI_L1_NOMBRE: { inputs: ['Yahoska', 'JUAN CARLOS', 'María de los Ángeles'], check: (i, o) => words(i) === words(o) && (!/ de /.test(i) || / de /.test(o)) },
  NI_L1_APELLIDO: { inputs: ['Jarquín', 'OBANDO JARQUÍN', 'De la Rocha Jarquín'], check: (i, o) => words(i) === words(o) && (!/^De la /.test(i) || /^De la /.test(o)) },
  NI_L1_NOMBRE_COMPLETO: {
    inputs: ['Yahoska Jarquín', 'JUAN CARLOS OBANDO', 'Juan Carlos Obando Jarquín', 'Ana Lucía Pérez de los Santos', 'OBANDO JARQUÍN, JUAN CARLOS'],
    check: (i, o) => words(i) === words(o) && [' de ', ' de los '].every((w) => i.includes(w) === o.includes(w)),
  },
  NI_L1_EMAIL: { inputs: ['yahoska.jarquin@gmail.com', 'josé.núñez@empresa.com.ni'], check: (i, o) => /@[^@]+\.test$/.test(o) },
  NI_L1_TELEFONO: {
    inputs: ['8888-1234', '2266 1234', '+505 8765 4321', '(505) 7712-3456', '50588881234', '88881234'],
    // The country code and the first digit of the number stay, and the length does too.
    check: (i, o) => digitShape(i, o) && o.replace(/\D/g, '').slice(-8)[0] === i.replace(/\D/g, '').slice(-8)[0] && o.replace(/\D/g, '').slice(0, -8) === i.replace(/\D/g, '').slice(0, -8) && o !== i,
  },
  NI_L1_DIRECCION: { inputs: ['Del Colegio Teresiano 1 c. al lago, casa #12', 'Bolonia, de la Óptica Nicaragüense 2 c. abajo'] },
  NI_L1_DIRECCION_COMPLEMENTO: { inputs: ['Apto. 3B', 'Casa B-12'] },
  NI_L1_CUENTA_BANCARIA: {
    inputs: ['100123456', 'NI45BAPR00000013000003558124', ...many(iban, 3), ...many(() => printed(iban()), 3)],
    check: (i, o) => (i.startsWith('NI') ? validIban(o) && o.replace(/\s/g, '').slice(4, 8) === i.replace(/\s/g, '').slice(4, 8) && o.length === i.length && o !== i : digitShape(i, o)),
  },
  NI_L1_TARJETA: { inputs: ['4162 0935 0038 1234'] },
  NI_L1_IP: { inputs: ['186.77.205.12', '2803:d100::1'], check: (i, o) => (i.includes('.') ? o.split('.').every((p) => Number(p) >= 1 && Number(p) <= 254) : /^[0-9a-f:]+$/i.test(o)) },
  NI_L1_DISPOSITIVO: { inputs: ['3c:22:fb:9a:10:e4', '356938035643809'], check: (i, o) => (i.includes(':') ? /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(o) : /^\d{15}$/.test(o)) },
  NI_L1_COOKIE: { inputs: ['GA1.2.123456789.1700000000'], check: sameShape },
  NI_L1_PLACA: { inputs: ['M 123-456', 'M123456', 'LE 12345', 'CH-123456'], check: (i, o) => sameShape(i, o) && o.replace(/\d/g, '') === i.replace(/\d/g, '') && o !== i },
  NI_L1_VEHICULO: { inputs: ['1HGCM82633A004352'], check: sameShape },
  NI_L1_INMUEBLE: { inputs: ['Finca 12345, Tomo 678, Folio 90'] },
  NI_L1_CONTRATO: { inputs: ['CT-123456'] },
  NI_L1_USUARIO: { inputs: ['@yahoska_jarquin'] },
  NI_L1_CREDENCIAL: { inputs: ['Clave#2024'], check: (i, o) => /^X+$/.test(o) },
  NI_L1_GEOLOCALIZACION: { inputs: ['12.136389', '12.136389,-86.251389'], check: (i, o) => o.slice(0, 4) === i.slice(0, 4) },
  NI_L1_TEXTO_LIBRE: {
    inputs: [
      `Cliente Jarquín, cédula ${SAMPLE_CEDULA}, RUC J0310000001960, correo y.jarquin@gmail.com, cel 8888-1234.`,
      'Placa M 123-456, tel +505 8888 1234, cuenta NI45 BAPR 0000 0013 0000 0355 8124, cédula 001 150385 0012K.',
    ],
    check: (i, o) => !/\d{4}|y\.jarquin@gmail\.com|Jarquín|123-456/.test(o),
  },
  NI_L2_FECHA_NACIMIENTO: { inputs: ['1985-07-20', '2012-01-15'], check: (i, o) => Math.abs(new Date(o.slice(0, 10)) - new Date(i)) <= 60 * 864e5 },
  NI_L2_ANIO_NACIMIENTO: { inputs: ['1985'], check: (i, o) => o.startsWith('198'), same: true },
  NI_L2_EDAD: { inputs: ['37', '7', '104'], check: (i, o) => (i === '104' ? o === '90' : i.length === 1 || o[0] === i[0]), same: true },
  NI_L2_FECHA_EVENTO: { inputs: ['2021-03-15'] },
  NI_L2_SEXO: { inputs: ['F', 'M', 'Femenino', 'masculino', 'Hombre', '1'], same: true },
  NI_L2_MUNICIPIO: { inputs: ['Dipilto', 'Managua', 'SAN JUAN DE LIMAY', 'Dipilto - Nueva Segovia', 'León', 'Totogalpa', 'El Castillo'], same: true },
  NI_L2_CODIGO_MUNICIPIO: { inputs: ['0530', '5525', '530', '3540'], same: true },
  NI_L2_LUGAR_POBLADO: { inputs: ['Comarca El Chompipe'] },
  NI_L2_BARRIO: { inputs: ['Villa Venezuela'], same: true },
  NI_L2_CODIGO_POSTAL: { inputs: ['14010'], check: (i, o) => o === '14000' },
  NI_L2_ESTADO_CIVIL: { inputs: ['Acompañado', '2'], same: true },
  NI_L2_NACIONALIDAD: { inputs: ['Panameña'], same: true },
  NI_L2_OCUPACION: { inputs: ['Gerente de operaciones', '2221'] },
  NI_L2_EMPLEADOR: { inputs: ['Banco de la Producción, S.A.'] },
  NI_L2_ESCOLARIDAD: { inputs: ['Bachiller incompleto', '7'], same: true },
  NI_L2_CENTRO_EDUCATIVO: { inputs: ['Universidad Nacional Autónoma de Nicaragua'] },
  NI_L2_PERSONAS_A_CARGO: { inputs: ['9', '2'], check: (i, o) => Number(o) <= 5, same: true },
  NI_L3_ORIGEN_ETNICO: { inputs: ['Sumu', '3', 'N'], same: true },
  NI_L3_LENGUA_MATERNA: { inputs: ['Panamahka', '2', 'S'], same: true },
  NI_L3_IDEOLOGIA_POLITICA: { inputs: ['Oficialista'], same: true },
  NI_L3_AFILIACION_PARTIDARIA: { inputs: ['Movimiento Renovador Sandinista (MRS)', 'S'], same: true },
  NI_L3_RELIGION: { inputs: ['Ortodoxa', 'N'], same: true },
  NI_L3_CONVICCION_MORAL: { inputs: ['Se niega a transfusiones'] },
  NI_L3_AFILIACION_SINDICAL: { inputs: ['ANDEN', 'S'], same: true },
  NI_L3_MEDIDA_CORPORAL: { inputs: ['165', '1.65 m', '68 kg'], check: (i, o) => o.length === i.length && o[0] === i[0], same: true },
  NI_L3_RASGOS_FISICOS: { inputs: ['Cicatriz en la mejilla izquierda'] },
  NI_L3_BIOMETRICO: { inputs: ['A1B2C3D4E5F6'] },
  NI_L3_GENETICO: { inputs: ['BRCA1 positivo'] },
  NI_L3_ORIENTACION_SEXUAL: { inputs: ['Homosexual'], same: true },
  NI_L3_VIDA_SEXUAL: { inputs: ['Activa'] },
  NI_L3_IDENTIDAD_GENERO: { inputs: ['Transgénero'], same: true },
  NI_L3_CONDICION_MIGRATORIA: { inputs: ['Indocumentado', 'S'], same: true },
  NI_L3_VICTIMA: { inputs: ['Violencia intrafamiliar', 'S'], same: true },
  NI_SALUD_IDENTIFICADOR: { inputs: ['EXP-2024-00123'] },
  NI_SALUD_COBERTURA: { inputs: ['Empresa médica previsional', '12345'], same: true },
  NI_SALUD_DIAGNOSTICO: { inputs: ['F33.1', 'B24X', 'E119', 'Depresión mayor'], same: true },
  NI_SALUD_PROCEDIMIENTO: { inputs: ['901234', 'Prueba de carga viral para VIH'], same: true },
  NI_SALUD_MEDICAMENTO: { inputs: ['Sertralina 50 mg'] },
  NI_SALUD_TEXTO_CLINICO: { inputs: [`Paciente Jarquín, cédula ${SAMPLE_CEDULA}, consulta por cefalea.`], check: (i, o) => !o.includes('150385') },
  NI_SALUD_RESULTADO_EXAMEN: { inputs: ['Reactivo'] },
  NI_SALUD_VIH: { inputs: ['Reactivo', 'S'], same: true },
  NI_SALUD_GRUPO_SANGUINEO: { inputs: ['O+'], same: true },
  NI_SALUD_DISCAPACIDAD: { inputs: ['Trastorno del espectro autista', 'N'], same: true },
  NI_SALUD_OCUPACIONAL: { inputs: ['No apto temporalmente', 'S'], same: true },
  NI_SALUD_REPRODUCTIVA: { inputs: ['12 semanas de gestación', 'S'], same: true },
  NI_SALUD_MENTAL: { inputs: ['Trastorno bipolar'] },
  NI_FIN_HISTORIAL_CREDITICIO: { inputs: ['Reportado en la central de riesgos', '745', 'N'], same: true },
  NI_FIN_DEUDA: { inputs: ['54000'] },
  NI_FIN_SALDOS_MOVIMIENTOS: { inputs: ['125400'] },
  NI_FIN_INGRESOS: { inputs: ['46120'] },
  NI_FIN_PATRIMONIO: { inputs: ['4800000'] },
  NI_FIN_PENSION: { inputs: ['24250'] },
  NI_FIN_REMESAS: { inputs: ['2500'] },
  NI_FIN_TRIBUTARIO: { inputs: ['18450'] },
  NI_FIN_PROGRAMA_SOCIAL: { inputs: ['Bono Productivo Alimentario', 'S'], same: true },
  NI_FIN_VIVIENDA: { inputs: ['Ocupada sin título'], same: true },
  NI_PENAL_ANTECEDENTES: { inputs: ['Condenado por robo en 2019', 'S'], same: true },
  NI_PENAL_EXPEDIENTE: {
    inputs: ['001234-ORM4-2024-PN', '000123-ORM1-2019-CV', '1234/2023'],
    check: (i, o) => digitShape(i, o) && o.replace(/^\d+/, '') === i.replace(/^\d+/, '') && o !== i,
  },
  NI_PENAL_FALTA_ADMINISTRATIVA: { inputs: ['Retención de licencia por 30 días', 'S'], same: true },
}

/** ISO 13616: the IBAN moved to the end, letters to numbers, modulus 97 is 1. */
function validIban(v) {
  const s = v.replace(/\s/g, '').toUpperCase()
  const moved = `${s.slice(4)}${s.slice(0, 4)}`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))
  let r = 0
  for (const ch of moved) r = (r * 10 + Number(ch)) % 97
  return r === 1
}

const fileValues = new Map()
const has = (file, value) => {
  if (!fileValues.has(file)) {
    fileValues.set(file, new Set(fs.readFileSync(nodePath.join(HERE, 'files', file), 'utf8').split('\n').filter(Boolean).map((v) => v.toLowerCase())))
  }
  return fileValues.get(file).has(value.toLowerCase())
}
/** true or false for a S/N flag, null for anything else. */
const flag = (i, o) => (/^[SN]$/i.test(i) ? /^[SN]$/i.test(o) : null)
const SUPPRESSED = 'Sin información'
const LARGE = new Set(LARGE_NAMES.map((n) => n.toLowerCase()))
const PARTICLE = /^(de|del|la|las|los|y|e|san|santa)$/i
const EXPECT = {
  NI_L1_NOMBRE: (i, o) => o.split(/\s+/).every((w) => PARTICLE.test(w) || has('ni-nombres.txt', w)),
  NI_L1_APELLIDO: (i, o) => o.split(/\s+/).every((w) => PARTICLE.test(w) || has('ni-apellidos.txt', w)),
  NI_L1_NOMBRE_COMPLETO: (i, o) => i.includes(',') || (has('ni-nombres.txt', o.split(/\s+/)[0]) && has('ni-apellidos.txt', o.split(/\s+/).at(-1))),
  NI_L1_RAZON_SOCIAL: (i, o) => has('ni-razones-sociales.txt', o),
  NI_L1_DIRECCION: (i, o) => has('ni-direcciones.txt', o),
  NI_L2_SEXO: (i, o) => ({ f: ['f', 'm'], m: ['f', 'm'], femenino: ['femenino', 'masculino'], masculino: ['femenino', 'masculino'], hombre: ['mujer', 'hombre'], 1: ['1', '2'] })[i.toLowerCase()].includes(o.toLowerCase()),
  // Dipilto becomes Ocotal; Managua and León stay; written with its departamento, so does the result.
  NI_L2_MUNICIPIO: (i, o) => ({ Managua: o === 'Managua', León: o === 'León', Dipilto: o === 'Ocotal', 'Dipilto - Nueva Segovia': o === 'Ocotal - Nueva Segovia' })[i] ?? LARGE.has(o.toLowerCase()),
  NI_L2_CODIGO_MUNICIPIO: (i, o) => (['5525', '3540'].includes(i) ? o === i : o.length === i.length && o.padStart(4, '0').slice(0, 2) === i.padStart(4, '0').slice(0, 2) && o !== i),
  NI_L2_BARRIO: (i, o) => has('ni-barrios.txt', o),
  NI_L2_LUGAR_POBLADO: (i, o) => o === 'Zona rural',
  NI_L2_NACIONALIDAD: (i, o) => has('ni-nacionalidades.txt', o),
  NI_L2_ESTADO_CIVIL: (i, o) => (/^\d$/.test(i) ? /^[1-6]$/.test(o) : has('ni-estado-civil.txt', o)),
  NI_L2_OCUPACION: (i, o) => (/^\d+$/.test(i) ? /^\d{4}$/.test(o) : has('ni-ocupaciones.txt', o)),
  NI_L2_EMPLEADOR: (i, o) => has('ni-empleadores.txt', o),
  NI_L2_ESCOLARIDAD: (i, o) => (/^\d+$/.test(i) ? has('ni-escolaridad-codigos.txt', o) : has('ni-escolaridad.txt', o)),
  NI_L2_CENTRO_EDUCATIVO: (i, o) => has('ni-centros-educativos.txt', o),
  NI_L3_ORIGEN_ETNICO: (i, o) => flag(i, o) ?? (/^\d+$/.test(i) ? has('ni-origenes-etnicos-codigos.txt', o) : has('ni-origenes-etnicos.txt', o)),
  NI_L3_LENGUA_MATERNA: (i, o) => flag(i, o) ?? (/^\d+$/.test(i) ? has('ni-lenguas-maternas-codigos.txt', o) : has('ni-lenguas-maternas.txt', o)),
  NI_L3_RELIGION: (i, o) => flag(i, o) ?? has('ni-religiones.txt', o),
  NI_L3_CONVICCION_MORAL: (i, o) => o === SUPPRESSED,
  NI_L3_IDEOLOGIA_POLITICA: (i, o) => has('ni-ideologias-politicas.txt', o),
  NI_L3_AFILIACION_PARTIDARIA: (i, o) => flag(i, o) ?? has('ni-partidos.txt', o),
  NI_L3_AFILIACION_SINDICAL: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  NI_L3_RASGOS_FISICOS: (i, o) => o === SUPPRESSED,
  NI_L3_ORIENTACION_SEXUAL: (i, o) => has('ni-orientaciones-sexuales.txt', o),
  NI_L3_VIDA_SEXUAL: (i, o) => o === SUPPRESSED,
  NI_L3_IDENTIDAD_GENERO: (i, o) => has('ni-identidades-genero.txt', o),
  NI_L3_CONDICION_MIGRATORIA: (i, o) => flag(i, o) ?? has('ni-condiciones-migratorias.txt', o),
  NI_L3_VICTIMA: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  NI_SALUD_COBERTURA: (i, o) => (/^\d+$/.test(i) ? digitShape(i, o) : has('ni-cobertura-salud.txt', o)),
  NI_SALUD_DIAGNOSTICO: (i, o) => (/\.\d/.test(i) ? has('ni-cie10-decimal.txt', o) : /^[A-Z]\d{2,3}X?$/i.test(i) ? has('ni-cie10.txt', o) : has('ni-diagnosticos.txt', o)),
  NI_SALUD_PROCEDIMIENTO: (i, o) => (/^\d+$/.test(i) ? digitShape(i, o) : has('ni-procedimientos.txt', o)),
  NI_SALUD_MEDICAMENTO: (i, o) => has('ni-medicamentos.txt', o),
  NI_SALUD_VIH: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  NI_SALUD_GRUPO_SANGUINEO: (i, o) => BLOOD_GROUPS.has(o),
  NI_SALUD_DISCAPACIDAD: (i, o) => flag(i, o) ?? has('ni-discapacidades.txt', o),
  NI_SALUD_OCUPACIONAL: (i, o) => flag(i, o) ?? has('ni-aptitud-laboral.txt', o),
  NI_SALUD_REPRODUCTIVA: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  NI_SALUD_MENTAL: (i, o) => o === SUPPRESSED,
  NI_FIN_HISTORIAL_CREDITICIO: (i, o) => flag(i, o) ?? (/^\d+$/.test(i) ? digitShape(i, o) : has('ni-estados-credito.txt', o)),
  NI_FIN_PROGRAMA_SOCIAL: (i, o) => flag(i, o) ?? has('ni-programas-sociales.txt', o),
  NI_FIN_VIVIENDA: (i, o) => has('ni-tenencia-vivienda.txt', o),
  NI_PENAL_ANTECEDENTES: (i, o) => flag(i, o) ?? has('ni-antecedentes.txt', o),
  NI_PENAL_FALTA_ADMINISTRATIVA: (i, o) => flag(i, o) ?? has('ni-faltas-administrativas.txt', o),
}

async function mask(framework, config, input, additionalAlgorithms) {
  const res = await fetch(`${API}/api/mask`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ framework, config, input, additionalAlgorithms }),
  })
  return res.json()
}
async function maskBatch(framework, config, inputs, additionalAlgorithms) {
  const out = []
  for (let i = 0; i < inputs.length; i += 2500) {
    const res = await fetch(`${API}/api/mask-batch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ framework, config, inputs: inputs.slice(i, i + 2500), additionalAlgorithms }),
    })
    const body = await res.json()
    if (!body.results) throw new Error(JSON.stringify(body).slice(0, 300))
    out.push(...body.results.map((r) => r.output ?? null))
  }
  return out
}

// Algorithms that come with the engine (presets/_lib/engine-algorithms.mjs) are not in the set: they
// run through a chain whose first step changes nothing — a chain takes two — and the runner finds
// them in its own catalog.
const ENGINE_IDENTITY = {
  name: 'VERIFY_IDENTITY', className: 'algorithm.plugin.decompose.RegexDecompose',
  config: { maskPatterns: [{ regex: '(.*)', actions: [{ type: 'PRESERVE' }] }], fallbackAction: { type: 'PRESERVE' }, requireMask: false },
}
const engineRun = (name) => ({ framework: 'algorithm.plugin.stringAlgorithmChain.StringAlgorithmChain', config: { algorithmReferences: [{ name: ENGINE_IDENTITY.name }, { name }] } })
const withIdentity = (list) => [...list, ENGINE_IDENTITY]
const BLOOD_GROUPS = new Set(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])

async function verifyAlgorithms() {
  // An amount masked by the engine's CM Numeric keeps its number of digits: the same order of magnitude.
  const digitCount = (v) => String(v).replace(/\D/g, '').length
  for (const d of preset.domains) {
    if (d.algorithm !== 'dlpx-core:CM Numeric' || !MASKING[d.name]) continue
    const own = MASKING[d.name].check
    MASKING[d.name].check = (i, o) => digitCount(i) === digitCount(o) && (!own || own(i, o))
  }
  const byName = new Map(preset.algorithms.map((a) => [a.name, a]))
  // Each test sends only what the algorithm reaches, as the tester does.
  const reach = (name, seen = new Set()) => {
    if (seen.has(name) || !byName.has(name)) return seen
    seen.add(name)
    for (const [, ref] of JSON.stringify(byName.get(name).config).matchAll(/"name":"([^"]+)"/g)) reach(ref, seen)
    return seen
  }
  const closure = new Map()
  const additionalFor = (name) => {
    if (!closure.has(name)) closure.set(name, [...reach(name)].map((n) => byName.get(n)).map((a) => ({ name: a.name, className: a.framework, config: resolve(a.config) })))
    return closure.get(name)
  }
  const missing = preset.domains.map((d) => d.name).filter((d) => !MASKING[d])
  if (missing.length) { failures++; console.log(`  ✗ domains with no masking test: ${missing.join(', ')}`) }
  const run = (algorithmName, input) => { const algo = byName.get(algorithmName) ?? engineRun(algorithmName); return mask(algo.framework, resolve(algo.config), input, withIdentity(additionalFor(algorithmName))).catch((err) => ({ error: err.message })) }
  const runMany = (algorithmName, inputs) => { const algo = byName.get(algorithmName); return maskBatch(algo.framework, resolve(algo.config), inputs, withIdentity(additionalFor(algorithmName))) }

  const jobs = preset.domains.flatMap((d) => (MASKING[d.name]?.inputs ?? []).map((input) => ({ domain: d, input })))
  for (const a of preset.algorithms) {
    if (a.input === undefined) { failures++; console.log(`  ✗ ${a.name} has no sample input`) }
    else jobs.push({ domain: { name: a.name, algorithm: a.name }, input: a.input, sample: true })
  }
  const TYPED = new Set(['NI_L2_FECHA_NACIMIENTO', 'NI_L2_FECHA_EVENTO', 'NI_FIN_DEUDA', 'NI_FIN_SALDOS_MOVIMIENTOS', 'NI_FIN_INGRESOS', 'NI_FIN_PATRIMONIO', 'NI_FIN_PENSION', 'NI_FIN_REMESAS', 'NI_FIN_TRIBUTARIO'])
  for (const d of preset.domains.filter((x) => !TYPED.has(x.name))) {
    for (const input of ['N/A', 'sin información', '-']) jobs.push({ domain: d, input, placeholder: true })
  }
  let passed = 0
  let next = 0
  const lines = []
  async function worker() {
    while (next < jobs.length) {
      const { domain, input, placeholder, sample } = jobs[next++]
      const test = MASKING[domain.name]
      const out = await run(domain.algorithm, input)
      const output = out.output
      const problem = output == null ? `error: ${out.error}`
        : placeholder || sample ? null
        : !test.same && output === input ? 'unchanged'
          : test.check && !test.check(input, output) ? 'check failed'
            : EXPECT[domain.name] && !EXPECT[domain.name](input, output) ? 'not in the expected vocabulary' : null
      if (problem) { failures++; lines.push(`  ✗ ${domain.name} (${domain.algorithm}) ${JSON.stringify(input)} → ${JSON.stringify(output)} ${problem}`) }
      else passed++
      if (process.env.VERBOSE) lines.push(`    ${domain.name} ${JSON.stringify(input)} → ${JSON.stringify(output)}`)
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  console.log(lines.sort().join('\n'))
  console.log(`masked ${jobs.length} values: ${passed} as expected`)

  // Padding: a CHAR column fills a value with spaces, and a code kept as text may come with zeros
  // on the left. The padded value must mask as the bare one does — around the spaces, after the
  // zeros — so that it still joins its unpadded twin in another table.
  const same = (bare, out) => out.trim() === bare.trim()
  const sameNumber = (bare, out) => out.replace(/^0+(?=\d)/, '') === bare.replace(/^0+(?=\d)/, '') && out.length >= bare.length
  const isDomain = new Set(preset.domains.map((d) => d.name))
  const padded = jobs.filter((j) => !j.placeholder && isDomain.has(j.domain.name) && !TYPED.has(j.domain.name)).flatMap(({ domain, input }) => [
    { domain, input, value: `${input}   `, fits: same },
    { domain, input, value: `  ${input}`, fits: same },
    ...(/^\d{2,}$/.test(input) ? [{ domain, input, value: `00${input}`, fits: sameNumber }] : []),
  ])
  let paddedPassed = 0
  const paddedLines = []
  let nextPadded = 0
  async function paddedWorker() {
    while (nextPadded < padded.length) {
      const { domain, input, value, fits } = padded[nextPadded++]
      const algo = byName.get(domain.algorithm) ?? engineRun(domain.algorithm)
      const runOne = (x) => mask(algo.framework, resolve(algo.config), x, withIdentity(additionalFor(domain.algorithm))).catch((err) => ({ error: err.message }))
      const [bare, out] = await Promise.all([runOne(input), runOne(value)])
      if (bare.output != null && out.output != null && fits(bare.output, out.output)) { paddedPassed++; continue }
      failures++
      paddedLines.push(`  ✗ padded ${domain.name} ${JSON.stringify(value)} → ${JSON.stringify(out.output ?? out.error)}, bare ${JSON.stringify(input)} → ${JSON.stringify(bare.output ?? bare.error)}`)
    }
  }
  await Promise.all(Array.from({ length: 6 }, paddedWorker))
  console.log(paddedLines.sort().join('\n'))
  console.log(`masked ${padded.length} padded values: ${paddedPassed} as their bare value`)

  // Cédulas stay cédulas: thousands of distinct valid inputs give as many distinct valid outputs, the
  // same whether written with hyphens or without, and with the letter in lower case.
  const cedulas = [...new Set(many(cedulaOf, 6000))]
  const [compact, written, lower] = await Promise.all([runMany('NI_CEDULA', cedulas), runMany('NI_CEDULA', cedulas.map(hyphens)), runMany('NI_CEDULA', cedulas.map((c) => c.toLowerCase()))])
  const invalid = compact.filter((o, k) => !o || !cedulaCheck(cedulas[k], o)).length
  const inconsistent = compact.filter((o, k) => o !== written[k]?.replace(/-/g, '') || o.toLowerCase() !== lower[k]).length
  const letters = new Set(compact.map((o) => o?.at(-1)))
  if (invalid || new Set(compact).size !== cedulas.length || inconsistent) { failures++; console.log(`  ✗ cédula: ${cedulas.length} inputs, ${invalid} invalid, ${new Set(compact).size} distinct, ${inconsistent} differ with hyphens or lower case`) }
  else console.log(`cédula: ${cedulas.length} distinct inputs, all valid, ${new Set(compact).size} distinct outputs (${letters.size} letters), the same with hyphens and in lower case`)
  // Without the letter, the same digits.
  const bare = await runMany('NI_CEDULA', cedulas.map((c) => c.slice(0, 13)))
  const bareDiffer = bare.filter((o, k) => o !== compact[k]?.slice(0, 13)).length
  if (bareDiffer) { failures++; console.log(`  ✗ cédula without its letter: ${bareDiffer} of ${cedulas.length} differ from the digits of the full one`) }
  else console.log('cédula: without its letter, the same thirteen digits')

  // RUCs of legal persons: distinct inputs, distinct outputs; the J and the first three digits stay.
  const rucs = [...new Set(many(rucJuridico, 3000))]
  const rucOut = await runMany('NI_RUC', rucs)
  const rucBad = rucOut.filter((o, k) => !o || !rucCheck(rucs[k], o)).length
  if (rucBad || new Set(rucOut).size !== rucs.length) { failures++; console.log(`  ✗ RUC: ${rucs.length} inputs gave ${new Set(rucOut).size} distinct outputs, ${rucBad} wrong`) }
  else console.log(`RUC: ${rucs.length} distinct RUCs of legal persons, ${new Set(rucOut).size} distinct outputs, letter and first three digits kept`)
}

if (only !== 'algorithms') { verifyClassifiers(); verifyGeneralization() }
if (only !== 'classifiers') await verifyAlgorithms()
console.log(failures ? `\n${failures} problem(s)` : '\nall good')
process.exit(failures ? 1 : 0)
