#!/usr/bin/env node
/**
 * Checks the Dominican Republic (Ley 172-13) preset.
 *
 *   node presets/dominicana-ley-172-13/verify.mjs               # classifiers, then algorithms
 *   node presets/dominicana-ley-172-13/verify.mjs classifiers   # only the local profiling check
 *   node presets/dominicana-ley-172-13/verify.mjs algorithms    # only masking, against the app
 *
 * Classifiers run through classifiers/, the same evaluator the classifier test uses: every
 * configuration is reviewed, then a battery of columns — well named, badly named and unrelated —
 * is profiled with the whole set at its threshold. The table that generalizes municipios is audited
 * offline. Algorithms run in the app (DLPX_URL, default http://localhost:3000), which needs the
 * Delphix jars in lib/; every cédula and RNC they write is checked against its check-digit rule.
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

// ── Check digits ────────────────────────────────────────────────────────────

/** Luhn over all the digits. */
const luhnOk = (v) => {
  const d = v.replace(/\D/g, '')
  const sum = [...d].reverse().reduce((s, c, i) => { let x = Number(c); if (i % 2) { x *= 2; if (x > 9) x -= 9 } return s + x }, 0)
  return sum % 10 === 0
}
const validCedula = (v) => /^\d{3}-?\d{7}-?\d$/.test(v) && luhnOk(v)
/** RNC: weights 7 9 8 6 5 4 3 2, modulus 11; remainder 0 gives 2, 1 gives 1, else eleven minus it. */
const RNC_WEIGHTS = [7, 9, 8, 6, 5, 4, 3, 2]
const rncDigit = (body) => {
  const r = [...body].reduce((a, c, i) => a + Number(c) * RNC_WEIGHTS[i], 0) % 11
  return String((10 - r) % 9 + 1)
}
const validRnc = (v) => { const d = v.replace(/\D/g, ''); return d.length === 9 && rncDigit(d.slice(0, 8)) === d[8] }

// ── Test data ───────────────────────────────────────────────────────────────

let seed = 172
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
const SECTORES = source('sectores.txt')
const DETECTABLE = (list) => list.filter((w) => w.normalize('NFD').replace(/\p{M}/gu, '').length > 3 && !['Luna', 'Rosa', 'Mora', 'Read', 'Then', 'Martes', 'Fortuna', 'Familia', 'Bueno', 'Blanco', 'Antigua', 'Simón'].includes(w))
const MUNICIPIOS = source('municipios.tsv').map((l) => {
  const [code, name, departmentCode, department, , , population, aliases = ''] = l.split('\t')
  return { code, name, departmentCode, department, population: Number(population), aliases: aliases ? aliases.split(',') : [] }
})
// A municipio is large at 20,000 inhabitants, or as the largest of a provincia that has none.
const LARGE_SET = new Set(MUNICIPIOS.filter((m) => m.population >= 20000 || (
  !MUNICIPIOS.some((x) => x.departmentCode === m.departmentCode && x.population >= 20000)
  && m.population === Math.max(...MUNICIPIOS.filter((x) => x.departmentCode === m.departmentCode).map((x) => x.population)))))
const isLarge = (m) => LARGE_SET.has(m)
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '')
const PERSONAL = new Set([...GIVEN, ...SURNAMES].map((w) => fold(w).toLowerCase()))
const PROVINCES = new Set([...MUNICIPIOS.map((m) => m.department), 'Salcedo', 'Santo Domingo'].map((n) => fold(n).toLowerCase()))
const SMALL = MUNICIPIOS.filter((m) => !isLarge(m))
const SMALL_NAMES = SMALL.filter((m) => !PERSONAL.has(fold(m.name).toLowerCase()) && !PROVINCES.has(fold(m.name).toLowerCase())).map((m) => m.name)
const LARGE_NAMES = MUNICIPIOS.filter(isLarge).map((m) => m.name)

const pad = (n, w) => String(n).padStart(w, '0')
const digits = (n) => many(() => int(0, 9), n).join('')
const luhn = (prefix, length) => {
  const ds = [...prefix].map(Number)
  while (ds.length < length - 1) ds.push(int(0, 9))
  const sum = ds.slice().reverse().reduce((s, d, i) => s + (i % 2 === 0 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d), 0)
  return ds.join('') + String((10 - (sum % 10)) % 10)
}
/** A valid cédula, compact. */
const cedulaOf = () => luhn(pick(['001', '402', '031', '026', '223', '047', '056', '037', '012', '093']), 11)
const hyphens = (c) => `${c.slice(0, 3)}-${c.slice(3, 10)}-${c.slice(10)}`
const cedula = () => hyphens(cedulaOf())
const rncOf = (first = 5) => { const body = `${first}${digits(7)}`; return `${body}${rncDigit(body)}` }
const rncWritten = (r) => `${r[0]}-${r.slice(1, 3)}-${r.slice(3, 8)}-${r[8]}`
const iso = (y0, y1) => `${int(y0, y1)}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`
const fullName = () => `${pick(DETECTABLE(GIVEN))}${random() < 0.4 ? ` ${pick(DETECTABLE(GIVEN))}` : ''} ${pick(DETECTABLE(SURNAMES))} ${pick(DETECTABLE(SURNAMES))}`
const phone = () => pick([`(${pick([809, 829, 849])}) ${int(200, 999)}-${int(1000, 9999)}`, `${pick([809, 829, 849])}-${int(200, 999)}-${int(1000, 9999)}`, `+1 ${pick([809, 829, 849])} ${int(200, 999)} ${int(1000, 9999)}`, `${pick([809, 829, 849])}${int(200, 999)}${int(1000, 9999)}`])
const STREETS = ['Calle Duarte', 'Calle Las Mercedes', 'Avenida 27 de Febrero', 'Avenida Winston Churchill', 'Calle Restauración', 'Avenida Independencia']
const address = () => pick([`${pick(STREETS)} No. ${int(1, 250)}, ${pick(SECTORES)}`, `${pick(STREETS)} #${int(1, 999)}, ${pick(SECTORES)}, Santo Domingo`, `C/ ${int(1, 40)} No. ${int(1, 99)}, Ensanche ${pick(['Luperón', 'Ozama', 'La Fe'])}`, `Residencial Las Palmas, Edificio ${int(1, 20)}, Apto. ${int(1, 4)}B`])
const letters = (n, set = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') => many(() => pick(set), n).join('')
const plate = () => `${pick(['A', 'G', 'L', 'K', 'EX'])}${int(100000, 999999)}`

// ── Classifiers ─────────────────────────────────────────────────────────────

const SQL = { varchar: 12, char: 1, number: 2, integer: 4, date: 91, timestamp: 93, clob: 2005 }
const col = (name, type, length, values, expect) => ({ name, sqlType: SQL[type], length, values, expect })

const COLUMNS = [
  // L1 — well named
  col('NUMERO_DOCUMENTO', 'varchar', 13, many(cedula), 'DO_L1_CEDULA'),
  col('CEDULA', 'varchar', 13, many(cedula), 'DO_L1_CEDULA'),
  col('CEDULA_CLIENTE', 'varchar', 11, many(cedulaOf), 'DO_L1_CEDULA'),
  col('RNC', 'varchar', 12, many(() => rncWritten(rncOf(pick([1, 4, 5])))), 'DO_L1_RNC'),
  col('RNC_PROVEEDOR', 'varchar', 11, many(() => rncOf(1)), 'DO_L1_RNC'),
  col('PASAPORTE', 'varchar', 10, many(() => `${letters(2)}${int(1000000, 9999999)}`), 'DO_L1_PASAPORTE'),
  col('CARNET_RESIDENCIA', 'varchar', 12, many(() => `RP${int(100000, 999999)}`), 'DO_L1_DOCUMENTO_EXTRANJERO'),
  col('ACTA_NACIMIENTO', 'varchar', 14, many(() => `${int(1, 400)}/${int(1980, 2020)}`), 'DO_L1_ACTA'),
  col('NSS', 'varchar', 13, many(cedula), 'DO_L1_SEGURIDAD_SOCIAL'),
  col('LICENCIA_CONDUCIR', 'varchar', 13, many(cedula), 'DO_L1_LICENCIA'),
  col('EXEQUATUR', 'varchar', 8, many(() => String(int(1000, 30000))), 'DO_L1_EXEQUATUR'),
  col('MATRICULA_UNIVERSITARIA', 'varchar', 10, many(() => `${int(2010, 2025)}-${int(1000, 9999)}`), 'DO_L1_CODIGO_ESTUDIANTE'),
  col('PRIMER_NOMBRE', 'varchar', 30, many(() => pick(DETECTABLE(GIVEN))), 'DO_L1_NOMBRE'),
  col('PRIMER_APELLIDO', 'varchar', 30, many(() => pick(SURNAMES)), 'DO_L1_APELLIDO'),
  col('APELLIDOS', 'varchar', 60, many(() => `${pick(SURNAMES)} ${pick(SURNAMES)}`), 'DO_L1_APELLIDO'),
  col('NOMBRE_COMPLETO', 'varchar', 120, many(fullName), 'DO_L1_NOMBRE_COMPLETO'),
  col('NOMBRE_CLIENTE', 'varchar', 120, many(fullName), 'DO_L1_NOMBRE_COMPLETO'),
  col('NOMBRE', 'varchar', 120, many(fullName), 'DO_L1_NOMBRE_COMPLETO'),
  col('CORREO_ELECTRONICO', 'varchar', 100, many(() => `${fold(pick(GIVEN)).toLowerCase()}.${int(1, 999)}@gmail.com`), 'DO_L1_EMAIL'),
  col('EMAIL', 'varchar', 100, many(() => `contacto${int(1, 999)}@empresa.com.do`), 'DO_L1_EMAIL'),
  col('TELEFONO', 'varchar', 16, many(phone), 'DO_L1_TELEFONO'),
  col('CELULAR', 'varchar', 14, many(() => `${pick([809, 829, 849])}-${int(200, 999)}-${int(1000, 9999)}`), 'DO_L1_TELEFONO'),
  col('DIRECCION', 'varchar', 150, many(address), 'DO_L1_DIRECCION'),
  col('DOMICILIO', 'varchar', 150, many(address), 'DO_L1_DIRECCION'),
  col('APARTAMENTO', 'varchar', 8, many(() => `Apto. ${int(1, 6)}${pick(['A', 'B', 'C'])}`), 'DO_L1_DIRECCION_COMPLEMENTO'),
  col('NUMERO_CUENTA', 'varchar', 16, many(() => digits(10)), 'DO_L1_CUENTA_BANCARIA'),
  col('NUMERO_TARJETA', 'varchar', 19, many(() => luhn('4', 16)), 'DO_L1_TARJETA'),
  col('IP_ORIGEN', 'varchar', 15, many(() => `${int(1, 223)}.${int(0, 255)}.${int(0, 255)}.${int(1, 254)}`), 'DO_L1_IP'),
  col('MAC_ADDRESS', 'varchar', 17, many(() => many(() => int(0, 255).toString(16).padStart(2, '0'), 6).join(':')), 'DO_L1_DISPOSITIVO'),
  col('IMEI', 'varchar', 15, many(() => luhn('35', 15)), 'DO_L1_DISPOSITIVO'),
  col('COOKIE_ID', 'varchar', 40, many(() => `GA1.2.${int(100000000, 999999999)}.${int(1600000000, 1799999999)}`), 'DO_L1_COOKIE'),
  col('PLACA', 'varchar', 10, many(plate), 'DO_L1_PLACA'),
  col('NUMERO_CHASIS', 'varchar', 17, many(() => many(() => pick('ABCDEFGHJKLMNPRSTUVWXYZ0123456789'), 17).join('')), 'DO_L1_VEHICULO'),
  col('DESIGNACION_CATASTRAL', 'varchar', 16, many(() => `${int(100, 999)}-${int(1000, 9999)}`), 'DO_L1_INMUEBLE'),
  col('NUMERO_CONTRATO', 'varchar', 12, many(() => `CT-${int(100000, 999999)}`), 'DO_L1_CONTRATO'),
  col('USUARIO', 'varchar', 30, many(() => `${fold(pick(GIVEN)).toLowerCase()}${int(1, 99)}`), 'DO_L1_USUARIO'),
  col('CONTRASENA', 'varchar', 60, many(() => `$2a$10$${many(() => pick('abcdefghijklmnopqrstuvwxyz0123456789'), 53).join('')}`), 'DO_L1_CREDENCIAL'),
  col('LATITUD', 'varchar', 12, many(() => `18.${int(100000, 999999)}`), 'DO_L1_GEOLOCALIZACION'),
  col('OBSERVACIONES', 'clob', 4000, many(() => `Cliente solicita actualizar datos. Cédula ${cedula()}, correo ${fold(pick(GIVEN)).toLowerCase()}@gmail.com.`), 'DO_L1_TEXTO_LIBRE'),

  // L1 — badly named: only the values can tell
  col('CAMPO1', 'varchar', 13, many(cedula), 'DO_L1_CEDULA'),
  col('CAMPO2', 'varchar', 30, many(() => pick(DETECTABLE(GIVEN))), 'DO_L1_NOMBRE'),
  col('CAMPO3', 'varchar', 30, many(() => pick(DETECTABLE(SURNAMES))), 'DO_L1_APELLIDO'),
  col('CAMPO4', 'varchar', 120, many(fullName), 'DO_L1_NOMBRE_COMPLETO'),
  col('CAMPO5', 'varchar', 100, many(() => `${fold(pick(GIVEN)).toLowerCase()}@hotmail.com`), 'DO_L1_EMAIL'),
  col('CAMPO6', 'varchar', 14, many(() => `829-${int(200, 999)}-${int(1000, 9999)}`), 'DO_L1_TELEFONO'),
  col('CAMPO7', 'varchar', 150, many(address), 'DO_L1_DIRECCION'),
  col('CAMPO8', 'varchar', 19, many(() => luhn('5', 16)), 'DO_L1_TARJETA'),
  col('CAMPO9', 'varchar', 15, many(() => `192.168.${int(0, 255)}.${int(1, 254)}`), 'DO_L1_IP'),
  col('CAMPO11', 'varchar', 12, many(() => rncWritten(rncOf(pick([1, 5])))), 'DO_L1_RNC'),
  col('CAMPO14', 'varchar', 34, many(() => `DO${int(10, 99)}BAGR${digits(20)}`), 'DO_L1_CUENTA_BANCARIA'),
  col('CAMPO15', 'varchar', 11, many(cedulaOf), 'DO_L1_CEDULA'),
  col('TXT', 'clob', 4000, many(() => `Paciente ${pick(DETECTABLE(GIVEN))} ${pick(DETECTABLE(SURNAMES))}, cédula ${cedula()}, tel 809-${int(200, 999)}-${int(1000, 9999)}.`), 'DO_L1_TEXTO_LIBRE'),

  // L2
  col('FECHA_NACIMIENTO', 'date', 0, many(() => iso(1940, 2010)), 'DO_L2_FECHA_NACIMIENTO'),
  col('FEC_NAC', 'varchar', 10, many(() => iso(1940, 2010)), 'DO_L2_FECHA_NACIMIENTO'),
  col('fechaNacimiento', 'timestamp', 0, many(() => iso(1940, 2010)), 'DO_L2_FECHA_NACIMIENTO'),
  col('ANIO_NACIMIENTO', 'number', 4, many(() => String(int(1940, 2010))), 'DO_L2_ANIO_NACIMIENTO'),
  col('EDAD', 'number', 3, many(() => String(int(0, 99))), 'DO_L2_EDAD'),
  col('FECHA_DEFUNCION', 'date', 0, many(() => iso(2000, 2025)), 'DO_L2_FECHA_EVENTO'),
  col('FECHA_INGRESO', 'date', 0, many(() => iso(1990, 2025)), 'DO_L2_FECHA_EVENTO'),
  col('SEXO', 'char', 1, many(() => pick(['F', 'M'])), 'DO_L2_SEXO'),
  col('GENERO', 'varchar', 10, many(() => pick(['Femenino', 'Masculino'])), 'DO_L2_SEXO'),
  col('MUNICIPIO', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'DO_L2_MUNICIPIO'),
  col('LUGAR_NACIMIENTO', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'DO_L2_MUNICIPIO'),
  col('CAMPO12', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'DO_L2_MUNICIPIO'),
  col('COD_MUNICIPIO', 'varchar', 4, many(() => pick(MUNICIPIOS).code), 'DO_L2_CODIGO_MUNICIPIO'),
  col('DISTRITO_MUNICIPAL', 'varchar', 40, many(() => pick(['Las Lagunas', 'La Ciénaga', 'El Rosario', 'Palmar Arriba'])), 'DO_L2_DISTRITO_MUNICIPAL'),
  col('PARAJE', 'varchar', 40, many(() => `Paraje ${pick(['El Higüero', 'Los Botados', 'La Jagua', 'El Pino'])}`), 'DO_L2_LUGAR_POBLADO'),
  col('SECTOR', 'varchar', 60, many(() => pick(SECTORES)), 'DO_L2_SECTOR'),
  col('CODIGO_POSTAL', 'varchar', 5, many(() => `${pad(int(10, 94), 2)}${pad(int(0, 999), 3)}`), 'DO_L2_CODIGO_POSTAL'),
  col('ESTADO_CIVIL', 'varchar', 30, many(() => pick(['Soltero', 'Casado', 'Unión libre', 'Viudo'])), 'DO_L2_ESTADO_CIVIL'),
  col('NACIONALIDAD', 'varchar', 20, many(() => pick(['Dominicana', 'Haitiana', 'Venezolana'])), 'DO_L2_NACIONALIDAD'),
  col('PROFESION', 'varchar', 60, many(() => pick(['Maestro', 'Chofer', 'Enfermera'])), 'DO_L2_OCUPACION'),
  col('NOMBRE_EMPLEADOR', 'varchar', 80, many(() => `Distribuidora ${int(1, 99)}, S.R.L.`), 'DO_L2_EMPLEADOR'),
  col('NIVEL_EDUCATIVO', 'varchar', 40, many(() => pick(['Secundaria', 'Primaria', 'Universitario'])), 'DO_L2_ESCOLARIDAD'),
  col('CENTRO_EDUCATIVO', 'varchar', 80, many(() => `Liceo ${pick(['Salomé Ureña', 'Juan Pablo Duarte'])}`), 'DO_L2_CENTRO_EDUCATIVO'),
  col('PERSONAS_A_CARGO', 'number', 2, many(() => String(int(0, 8))), 'DO_L2_PERSONAS_A_CARGO'),

  // L3
  col('ORIGEN_ETNICO', 'varchar', 30, many(() => pick(['Mestizo', 'Indio', 'Negro', 'Blanco', 'Mulato'])), 'DO_L3_ORIGEN_ETNICO'),
  col('CAMPO13', 'varchar', 30, many(() => pick(['Mestizo', 'Indio', 'Negro', 'Blanco', 'Mulato'])), 'DO_L3_ORIGEN_ETNICO'),
  col('RELIGION', 'varchar', 40, many(() => pick(['Católica', 'Evangélica', 'Ninguna'])), 'DO_L3_RELIGION'),
  col('OBJECION_CONCIENCIA', 'varchar', 60, many(() => pick(['Transfusiones', 'Ninguna'])), 'DO_L3_CONVICCION_MORAL'),
  col('INTENCION_VOTO', 'varchar', 40, many(() => pick(['Izquierda', 'Derecha', 'Centro'])), 'DO_L3_IDEOLOGIA_POLITICA'),
  col('PARTIDO_POLITICO', 'varchar', 60, many(() => pick(['PRM', 'PLD', 'Fuerza del Pueblo', 'PRD', 'PRSC'])), 'DO_L3_AFILIACION_PARTIDARIA'),
  col('CUOTA_SINDICAL', 'char', 1, many(() => pick(['S', 'N'])), 'DO_L3_AFILIACION_SINDICAL'),
  col('PERFIL_EMOCIONAL', 'varchar', 60, many(() => pick(['Estable', 'Impulsivo', 'Ansioso'])), 'DO_L3_PERFIL_EMOCIONAL'),
  col('ESTATURA', 'number', 3, many(() => String(int(140, 195))), 'DO_L3_MEDIDA_CORPORAL'),
  col('COLOR_OJOS', 'varchar', 20, many(() => pick(['Marrón', 'Negro', 'Verde'])), 'DO_L3_RASGOS_FISICOS'),
  col('HUELLA_DACTILAR', 'varchar', 200, many(() => many(() => pick('ABCDEF0123456789'), 64).join('')), 'DO_L3_BIOMETRICO'),
  col('PRUEBA_ADN', 'varchar', 200, many(() => 'AGTC'.repeat(10)), 'DO_L3_GENETICO'),
  col('ORIENTACION_SEXUAL', 'varchar', 30, many(() => pick(['Heterosexual', 'Gay', 'Bisexual'])), 'DO_L3_ORIENTACION_SEXUAL'),
  col('VIDA_SEXUAL_ACTIVA', 'char', 1, many(() => pick(['S', 'N'])), 'DO_L3_VIDA_SEXUAL'),
  col('IDENTIDAD_GENERO', 'varchar', 30, many(() => pick(['Mujer trans', 'Hombre cisgénero'])), 'DO_L3_IDENTIDAD_GENERO'),
  col('CONDICION_MIGRATORIA', 'varchar', 30, many(() => pick(['Residente permanente', 'Regularizado (PNRE)', 'No residente'])), 'DO_L3_CONDICION_MIGRATORIA'),
  col('VICTIMA_VIOLENCIA', 'char', 1, many(() => pick(['S', 'N'])), 'DO_L3_VICTIMA'),

  // SALUD
  col('NUMERO_EXPEDIENTE_CLINICO', 'varchar', 12, many(() => String(int(100000, 9999999))), 'DO_SALUD_IDENTIFICADOR'),
  col('ARS', 'varchar', 30, many(() => pick(['SeNaSa', 'ARS Humano', 'ARS Universal', 'Mapfre Salud'])), 'DO_SALUD_COBERTURA'),
  col('DIAGNOSTICO', 'varchar', 6, many(() => pick(['E11.9', 'I10', 'J45.9', 'F32.1'])), 'DO_SALUD_DIAGNOSTICO'),
  col('CAUSA_DEFUNCION', 'varchar', 6, many(() => pick(['I219', 'C509', 'X954', 'J189'])), 'DO_SALUD_DIAGNOSTICO'),
  col('CODIGO_PROCEDIMIENTO', 'varchar', 6, many(() => String(int(10000, 999999))), 'DO_SALUD_PROCEDIMIENTO'),
  col('MEDICAMENTO', 'varchar', 40, many(() => pick(['Sertralina', 'Acetaminofén', 'Metformina'])), 'DO_SALUD_MEDICAMENTO'),
  col('EVOLUCION', 'clob', 4000, many(() => `Paciente refiere dolor abdominal de ${int(1, 9)} días de evolución.`), 'DO_SALUD_TEXTO_CLINICO'),
  col('RESULTADO_EXAMEN', 'varchar', 12, many(() => pick(['Normal', 'Alterado'])), 'DO_SALUD_RESULTADO_EXAMEN'),
  col('PRUEBA_VIH', 'varchar', 12, many(() => pick(['Reactivo', 'No reactivo'])), 'DO_SALUD_VIH'),
  col('GRUPO_SANGUINEO', 'varchar', 4, many(() => pick(['A+', 'O-', 'AB+', 'O+'])), 'DO_SALUD_GRUPO_SANGUINEO'),
  col('TIPO_DISCAPACIDAD', 'varchar', 40, many(() => pick(['Física o motora', 'Visual', 'Auditiva', 'Ninguna'])), 'DO_SALUD_DISCAPACIDAD'),
  col('APTITUD_LABORAL', 'varchar', 30, many(() => pick(['Apto', 'No apto'])), 'DO_SALUD_OCUPACIONAL'),
  col('EMBARAZADA', 'char', 1, many(() => pick(['S', 'N'])), 'DO_SALUD_REPRODUCTIVA'),
  col('TRASTORNO_MENTAL', 'varchar', 60, many(() => pick(['Depresión', 'Ansiedad'])), 'DO_SALUD_MENTAL'),

  // FIN
  col('HISTORIAL_CREDITICIO', 'varchar', 40, many(() => pick(['Al día', 'Atraso de 30 días'])), 'DO_FIN_HISTORIAL_CREDITICIO'),
  col('SALDO_DEUDA', 'number', 10, many(() => String(int(100, 200000))), 'DO_FIN_DEUDA'),
  col('SALDO_CUENTA', 'number', 12, many(() => String(int(100, 2000000))), 'DO_FIN_SALDOS_MOVIMIENTOS'),
  col('SALARIO', 'number', 8, many(() => String(int(15000, 300000))), 'DO_FIN_INGRESOS'),
  col('VALOR_TASACION', 'number', 10, many(() => String(int(500000, 40000000))), 'DO_FIN_PATRIMONIO'),
  col('MONTO_PENSION', 'number', 8, many(() => String(int(5000, 90000))), 'DO_FIN_PENSION'),
  col('MONTO_REMESA', 'number', 8, many(() => String(int(100, 9000))), 'DO_FIN_REMESAS'),
  col('ISR_ANUAL', 'number', 10, many(() => String(int(500, 900000))), 'DO_FIN_TRIBUTARIO'),
  col('BENEFICIARIO_SUPERATE', 'char', 1, many(() => pick(['S', 'N'])), 'DO_FIN_PROGRAMA_SOCIAL'),
  col('TENENCIA_VIVIENDA', 'varchar', 40, many(() => pick(['Propia', 'Alquilada', 'Cedida'])), 'DO_FIN_VIVIENDA'),

  // PENAL
  col('ANTECEDENTES_PENALES', 'varchar', 60, many(() => pick(['No registra antecedentes', 'Registra antecedentes'])), 'DO_PENAL_ANTECEDENTES'),
  col('NUMERO_EXPEDIENTE_JUDICIAL', 'varchar', 20, many(() => `${pad(int(100, 99999), 5)}-${int(2015, 2026)}-${pad(int(1, 9999), 5)}`), 'DO_PENAL_EXPEDIENTE'),

  // Not personal data: nothing should be assigned
  col('ID', 'integer', 10, many((i) => String(i + 1)), ''),
  col('RUTA_ARCHIVO', 'varchar', 200, many(() => `/datos/archivo${int(1, 99)}.txt`), ''),
  col('NOMBRE_PRODUCTO', 'varchar', 80, many(() => pick(['Arroz selecto 5 lb', 'Habichuelas rojas 1 lb', 'Café molido 1 lb'])), ''),
  col('RAZON_SOCIAL', 'varchar', 80, many(() => `Distribuidora ${int(1, 99)}, S.R.L.`), ''),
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
  col('PROVINCIA', 'varchar', 30, many(() => pick(['Santiago', 'La Vega', 'Duarte', 'Distrito Nacional'])), ''),
  col('COD_BANCO', 'varchar', 4, many(() => pick(['0001', '0012', '0023'])), ''),
  col('URL_PAGINA', 'varchar', 200, many(() => `https://www.ejemplo.com.do/p/${int(1, 999)}`), ''),
  col('TIPO_DOCUMENTO', 'varchar', 4, many(() => pick(['CED', 'RNC', 'PAS'])), ''),
  col('MONEDA', 'varchar', 3, many(() => pick(['DOP', 'USD'])), ''),
  col('CATEGORIA', 'varchar', 30, many(() => pick(['Víveres', 'Panadería'])), ''),
  col('NCF', 'varchar', 13, many(() => `B01${pad(int(1, 99999999), 8)}`), ''),
  col('IDIOMA', 'varchar', 5, many(() => pick(['es-DO', 'en', 'es'])), ''),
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
  col('PFNOM', 'char', 60, many(fullName), 'DO_L1_NOMBRE_COMPLETO'),
  col('PFMAIL', 'char', 80, many(() => `${fold(pick(SURNAMES)).toLowerCase().replace(/\s/g, '')}.${int(1, 99)}@correo.com`), 'DO_L1_EMAIL'),
  col('PFSX', 'char', 1, many(() => pick(['F', 'M'])), 'DO_L2_SEXO'),
  col('DSPIMEI', 'char', 15, many(() => luhn('35', 15)), 'DO_L1_DISPOSITIVO'),
  col('USPWD', 'char', 60, many(() => `$2b$12$${many(() => pick('./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'), 53).join('')}`), 'DO_L1_CREDENCIAL'),
  col('LBSEQ', 'clob', 4000, many(() => many(() => pick('ACGT'), 60).join('')), 'DO_L3_GENETICO'),
  col('PFDOC', 'char', 20, many(cedula), 'DO_L1_CEDULA'),
  col('PFTEL', 'char', 20, many(() => `(809) ${int(200, 999)}-${int(1000, 9999)}`), 'DO_L1_TELEFONO'),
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
  const ALSO = { LICENCIA_CONDUCIR: 'DO_L1_CEDULA', NSS: 'DO_L1_CEDULA' }
  const packPassed = profile(pack, (c) => (essential.has(c.expect) ? c.expect : (ALSO[c.name] ?? '')), 'essential pack, ')
  console.log(`profiled ${COLUMNS.length} columns with the essential pack (${pack.length} classifiers): ${packPassed} as expected`)
}

// ── Municipios, offline ─────────────────────────────────────────────────────
//
// Every small municipio must become a large one of the same provincia — written with its provincia
// and by its code; by its name alone, unless the name is shared with a large one.

const readTable = (name) => new Map(fs.readFileSync(nodePath.join(HERE, 'files', name), 'utf8').split('\n').filter(Boolean).map((l) => l.split('|')))

function verifyGeneralization() {
  const table = readTable('do-municipios-generalizados.txt')
  const codes = readTable('do-codigos-municipio-generalizados.txt')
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

// ── Algorithms ──────────────────────────────────────────────────────────────

const words = (s) => s.trim().split(/\s+/).length
const sameShape = (i, o) => i.length === o.length && i.replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '9') === o.replace(/[A-Z]/g, 'A').replace(/[a-z]/g, 'a').replace(/\d/g, '9')
const digitShape = (i, o) => i.length === o.length && i.replace(/\d/g, '9') === o.replace(/\d/g, '9')
const CEDULA = /^\d{3}-?\d{7}-?\d$/
const CEDULA_AWARE = new Set(['DO_L1_CEDULA', 'DO_L1_RNC', 'DO_L1_PASAPORTE', 'DO_L1_DOCUMENTO_EXTRANJERO', 'DO_L1_SEGURIDAD_SOCIAL', 'DO_L1_LICENCIA'])
/** A masked cédula: valid when the input was, same separators. */
const cedulaCheck = (i, o) => digitShape(i, o) && luhnOk(o) === luhnOk(i)
/** A masked RNC: 1 and 4 stay, 5 stays a valid RNC of the 5 series. */
const rncCheck = (i, o) => (CEDULA.test(i) ? cedulaCheck(i, o) : /^[1-4]/.test(i) ? o === i : validRnc(o) && digitShape(i, o) && o[0] === '5')
const docCheck = (i, o) => (CEDULA.test(i) ? cedulaCheck(i, o) : /^\d[\s\-]?\d{2}[\s\-]?\d{5}[\s\-]?\d$/.test(i) ? rncCheck(i, o) : sameShape(i, o))
const MASKING = {
  DO_L1_CEDULA: { inputs: ['001-1391820-5', '00113918205', '402-2345678-7', 'SC1234567', '5-01-85004-3', ...many(cedula, 10)], check: docCheck },
  DO_L1_RNC: {
    inputs: ['1-01-85004-3', '101850043', '5-01-85004-8', '001-1391820-5', ...many(() => rncWritten(rncOf()), 10), ...many(() => rncOf(), 10)],
    check: (i, o) => rncCheck(i, o),
    same: true,
  },
  DO_L1_PASAPORTE: { inputs: ['SC1234567', '001-1391820-5'], check: docCheck },
  DO_L1_DOCUMENTO_EXTRANJERO: { inputs: ['RP123456', '5-01-85004-8'], check: docCheck },
  DO_L1_ACTA: { inputs: ['Libro 12, Folio 34, Acta 567'] },
  DO_L1_SEGURIDAD_SOCIAL: { inputs: ['001-1391820-5', '123456789'], check: (i, o) => (CEDULA.test(i) ? cedulaCheck(i, o) : digitShape(i, o)) },
  DO_L1_LICENCIA: { inputs: ['001-1391820-5'], check: cedulaCheck },
  DO_L1_EXEQUATUR: { inputs: ['12345'], check: digitShape },
  DO_L1_CODIGO_ESTUDIANTE: { inputs: ['2019-1234', 'A123BCD'], check: sameShape },
  DO_L1_NOMBRE: { inputs: ['Yokasta', 'JUAN CARLOS', 'María de los Ángeles'], check: (i, o) => words(i) === words(o) && (!/ de /.test(i) || / de /.test(o)) },
  DO_L1_APELLIDO: { inputs: ['Almonte', 'TAVÁREZ ALMONTE', 'De la Cruz Almonte'], check: (i, o) => words(i) === words(o) && (!/^De la /.test(i) || /^De la /.test(o)) },
  DO_L1_NOMBRE_COMPLETO: {
    inputs: ['Yokasta Almonte', 'JUAN CARLOS TAVÁREZ', 'Juan Carlos Tavárez Almonte', 'Ana Lucía Peña de los Santos', 'TAVÁREZ ALMONTE, JUAN CARLOS'],
    check: (i, o) => words(i) === words(o) && [' de ', ' de los '].every((w) => i.includes(w) === o.includes(w)),
  },
  DO_L1_EMAIL: { inputs: ['yokasta.almonte@gmail.com', 'josé.núñez@empresa.com.do'], check: (i, o) => /@[^@]+\.test$/.test(o) },
  DO_L1_TELEFONO: {
    inputs: ['(809) 555-1234', '809-555-1234', '+1 829 555 1234', '8495551234', '555-1234'],
    // The country and area codes and the first digit of the number stay, and the length does too.
    check: (i, o) => digitShape(i, o) && o.replace(/\D/g, '').slice(-7)[0] === i.replace(/\D/g, '').slice(-7)[0] && o.replace(/\D/g, '').slice(0, -7) === i.replace(/\D/g, '').slice(0, -7) && o !== i,
  },
  DO_L1_DIRECCION: { inputs: ['Calle El Conde No. 45, Ciudad Colonial', 'Av. Winston Churchill #1099, Piantini'] },
  DO_L1_DIRECCION_COMPLEMENTO: { inputs: ['Apto. 3B', 'Edificio 12'] },
  DO_L1_CUENTA_BANCARIA: {
    inputs: ['9600123456', 'DO28BAGR00000001212453611324', 'DO28 BAGR 0000 0001 2124 5361 1324'],
    check: (i, o) => (i.startsWith('DO') ? validIban(o) && o.slice(0, i.includes(' ') ? 9 : 8).slice(4) === i.slice(0, i.includes(' ') ? 9 : 8).slice(4) && o.length === i.length && o !== i : digitShape(i, o)),
  },
  DO_L1_TARJETA: { inputs: ['4162 0935 0038 1234'] },
  DO_L1_IP: { inputs: ['152.167.45.12', '2803:d100::1'], check: (i, o) => (i.includes('.') ? o.split('.').every((p) => Number(p) >= 1 && Number(p) <= 254) : /^[0-9a-f:]+$/i.test(o)) },
  DO_L1_DISPOSITIVO: { inputs: ['3c:22:fb:9a:10:e4', '356938035643809'], check: (i, o) => (i.includes(':') ? /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(o) : /^\d{15}$/.test(o)) },
  DO_L1_COOKIE: { inputs: ['GA1.2.123456789.1700000000'], check: sameShape },
  DO_L1_PLACA: { inputs: ['A554189', 'G 123456', 'EX-123456', 'L123456'], check: (i, o) => sameShape(i, o) && o.replace(/\d/g, '') === i.replace(/\d/g, '') },
  DO_L1_VEHICULO: { inputs: ['1HGCM82633A004352'], check: sameShape },
  DO_L1_INMUEBLE: { inputs: ['3091-2345'], check: digitShape },
  DO_L1_CONTRATO: { inputs: ['CT-123456'] },
  DO_L1_USUARIO: { inputs: ['@yokasta_almonte'] },
  DO_L1_CREDENCIAL: { inputs: ['Clave#2024'], check: (i, o) => /^X+$/.test(o) },
  DO_L1_GEOLOCALIZACION: { inputs: ['18.486058', '18.486058,-69.931212'], check: (i, o) => o.slice(0, 4) === i.slice(0, 4) },
  DO_L1_TEXTO_LIBRE: {
    inputs: [
      'Cliente Almonte, cédula 001-1391820-5, RNC 5-01-85004-8, correo y.almonte@gmail.com, cel 809-555-1234.',
      'Placa A 554189, tel (809) 555-1234, cuenta DO28 BAGR 0000 0001 2124 5361 1324, cédula 001 1391820 5.',
    ],
    check: (i, o) => !/\d{4}|y\.almonte@gmail\.com|Almonte|554189/.test(o),
  },
  DO_L2_FECHA_NACIMIENTO: { inputs: ['1985-07-20', '2012-01-15'], check: (i, o) => Math.abs(new Date(o.slice(0, 10)) - new Date(i)) <= 60 * 864e5 },
  DO_L2_ANIO_NACIMIENTO: { inputs: ['1985'], check: (i, o) => o.startsWith('198'), same: true },
  DO_L2_EDAD: { inputs: ['37', '7', '104'], check: (i, o) => (i === '104' ? o === '90' : i.length === 1 || o[0] === i[0]), same: true },
  DO_L2_FECHA_EVENTO: { inputs: ['2021-03-15'] },
  DO_L2_SEXO: { inputs: ['F', 'M', 'Femenino', 'masculino', 'Hombre', '1'], same: true },
  DO_L2_MUNICIPIO: { inputs: ['Juan Santiago', 'Santiago', 'LAS SALINAS', 'Mella - Independencia', 'Jimaní', 'Higüey', 'Duvergé'], same: true },
  DO_L2_CODIGO_MUNICIPIO: { inputs: ['0706', '0101', '706', '2501'], same: true },
  DO_L2_DISTRITO_MUNICIPAL: { inputs: ['Las Lagunas'] },
  DO_L2_LUGAR_POBLADO: { inputs: ['Paraje El Higüero'] },
  DO_L2_SECTOR: { inputs: ['Villa Consuelo'], same: true },
  DO_L2_CODIGO_POSTAL: { inputs: ['10101'], check: (i, o) => o === '10001' },
  DO_L2_ESTADO_CIVIL: { inputs: ['Concubinato', '2'], same: true },
  DO_L2_NACIONALIDAD: { inputs: ['Panameña'], same: true },
  DO_L2_OCUPACION: { inputs: ['Gerente de operaciones', '2221'] },
  DO_L2_EMPLEADOR: { inputs: ['Banco Agrícola de la República Dominicana'] },
  DO_L2_ESCOLARIDAD: { inputs: ['Bachiller incompleto', '7'], same: true },
  DO_L2_CENTRO_EDUCATIVO: { inputs: ['Universidad Autónoma de Santo Domingo'] },
  DO_L2_PERSONAS_A_CARGO: { inputs: ['9', '2'], check: (i, o) => Number(o) <= 5, same: true },
  DO_L3_ORIGEN_ETNICO: { inputs: ['Trigueño', '3', 'N'], same: true },
  DO_L3_IDEOLOGIA_POLITICA: { inputs: ['Oficialista'], same: true },
  DO_L3_AFILIACION_PARTIDARIA: { inputs: ['Frente Amplio', 'S'], same: true },
  DO_L3_RELIGION: { inputs: ['Ortodoxa', 'N'], same: true },
  DO_L3_CONVICCION_MORAL: { inputs: ['Se niega a transfusiones'] },
  DO_L3_AFILIACION_SINDICAL: { inputs: ['ADP', 'S'], same: true },
  DO_L3_PERFIL_EMOCIONAL: { inputs: ['Inestable, impulsivo'] },
  DO_L3_MEDIDA_CORPORAL: { inputs: ['165', '1.65 m', '68 kg'], check: (i, o) => o.length === i.length && o[0] === i[0], same: true },
  DO_L3_RASGOS_FISICOS: { inputs: ['Cicatriz en la mejilla izquierda'] },
  DO_L3_BIOMETRICO: { inputs: ['A1B2C3D4E5F6'] },
  DO_L3_GENETICO: { inputs: ['BRCA1 positivo'] },
  DO_L3_ORIENTACION_SEXUAL: { inputs: ['Homosexual'], same: true },
  DO_L3_VIDA_SEXUAL: { inputs: ['Activa'] },
  DO_L3_IDENTIDAD_GENERO: { inputs: ['Transgénero'], same: true },
  DO_L3_CONDICION_MIGRATORIA: { inputs: ['Indocumentado', 'S'], same: true },
  DO_L3_VICTIMA: { inputs: ['Violencia intrafamiliar', 'S'], same: true },
  DO_SALUD_IDENTIFICADOR: { inputs: ['EXP-2024-00123'] },
  DO_SALUD_COBERTURA: { inputs: ['ARS Humano', '12345'], same: true },
  DO_SALUD_DIAGNOSTICO: { inputs: ['F33.1', 'B24X', 'E119', 'Depresión mayor'], same: true },
  DO_SALUD_PROCEDIMIENTO: { inputs: ['901234', 'Prueba de carga viral para VIH'], same: true },
  DO_SALUD_MEDICAMENTO: { inputs: ['Sertralina 50 mg'] },
  DO_SALUD_TEXTO_CLINICO: { inputs: ['Paciente Almonte, cédula 001-1391820-5, consulta por cefalea.'], check: (i, o) => !o.includes('1391820') },
  DO_SALUD_RESULTADO_EXAMEN: { inputs: ['Reactivo'] },
  DO_SALUD_VIH: { inputs: ['Reactivo', 'S'], same: true },
  DO_SALUD_GRUPO_SANGUINEO: { inputs: ['O+'], same: true },
  DO_SALUD_DISCAPACIDAD: { inputs: ['Trastorno del espectro autista', 'N'], same: true },
  DO_SALUD_OCUPACIONAL: { inputs: ['No apto temporalmente', 'S'], same: true },
  DO_SALUD_REPRODUCTIVA: { inputs: ['12 semanas de gestación', 'S'], same: true },
  DO_SALUD_MENTAL: { inputs: ['Trastorno bipolar'] },
  DO_FIN_HISTORIAL_CREDITICIO: { inputs: ['Reportado en el buró de crédito', '745', 'N'], same: true },
  DO_FIN_DEUDA: { inputs: ['54000'] },
  DO_FIN_SALDOS_MOVIMIENTOS: { inputs: ['125400'] },
  DO_FIN_INGRESOS: { inputs: ['46120'] },
  DO_FIN_PATRIMONIO: { inputs: ['4800000'] },
  DO_FIN_PENSION: { inputs: ['24250'] },
  DO_FIN_REMESAS: { inputs: ['2500'] },
  DO_FIN_TRIBUTARIO: { inputs: ['18450'] },
  DO_FIN_PROGRAMA_SOCIAL: { inputs: ['Supérate', 'S'], same: true },
  DO_FIN_VIVIENDA: { inputs: ['Ocupada sin título'], same: true },
  DO_PENAL_ANTECEDENTES: { inputs: ['Condenado por robo en 2019', 'S'], same: true },
  DO_PENAL_EXPEDIENTE: {
    inputs: ['NCI-2024-12345', '01079-2019-00123', '1234/2023'],
    check: (i, o) => digitShape(i, o) && o.replace(/\d+$/, '') === i.replace(/\d+$/, '').replace(/^\d+(?=\/)/, o.split('/')[0]),
  },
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
  DO_L1_NOMBRE: (i, o) => o.split(/\s+/).every((w) => PARTICLE.test(w) || has('do-nombres.txt', w)),
  DO_L1_APELLIDO: (i, o) => o.split(/\s+/).every((w) => PARTICLE.test(w) || has('do-apellidos.txt', w)),
  DO_L1_NOMBRE_COMPLETO: (i, o) => i.includes(',') || (has('do-nombres.txt', o.split(/\s+/)[0]) && has('do-apellidos.txt', o.split(/\s+/).at(-1))),
  DO_L1_DIRECCION: (i, o) => has('do-direcciones.txt', o),
  DO_L2_SEXO: (i, o) => ({ f: ['f', 'm'], m: ['f', 'm'], femenino: ['femenino', 'masculino'], masculino: ['femenino', 'masculino'], hombre: ['mujer', 'hombre'], 1: ['1', '2'] })[i.toLowerCase()].includes(o.toLowerCase()),
  // Juan Santiago, Las Salinas and Duvergé become large municipios; Santiago, Higüey and Jimaní stay;
  // Mella of Independencia becomes Jimaní of Independencia.
  DO_L2_MUNICIPIO: (i, o) => ({ Santiago: o === 'Santiago', Higüey: o === 'Higüey', Jimaní: o === 'Jimaní', 'Mella - Independencia': o === 'Jimaní - Independencia' })[i] ?? LARGE.has(o.toLowerCase()),
  DO_L2_CODIGO_MUNICIPIO: (i, o) => (['0101', '2501'].includes(i) ? o === i : o.length === i.length && o.padStart(4, '0').slice(0, 2) === i.padStart(4, '0').slice(0, 2) && o !== i),
  DO_L2_SECTOR: (i, o) => has('do-sectores.txt', o),
  DO_L2_DISTRITO_MUNICIPAL: (i, o) => o === 'Distrito municipal',
  DO_L2_LUGAR_POBLADO: (i, o) => o === 'Zona rural',
  DO_L2_NACIONALIDAD: (i, o) => has('do-nacionalidades.txt', o),
  DO_L2_ESTADO_CIVIL: (i, o) => (/^\d$/.test(i) ? /^[1-6]$/.test(o) : has('do-estado-civil.txt', o)),
  DO_L2_OCUPACION: (i, o) => (/^\d+$/.test(i) ? /^\d{4}$/.test(o) : has('do-ocupaciones.txt', o)),
  DO_L2_EMPLEADOR: (i, o) => has('do-empleadores.txt', o),
  DO_L2_ESCOLARIDAD: (i, o) => (/^\d+$/.test(i) ? has('do-escolaridad-codigos.txt', o) : has('do-escolaridad.txt', o)),
  DO_L2_CENTRO_EDUCATIVO: (i, o) => has('do-centros-educativos.txt', o),
  DO_L3_ORIGEN_ETNICO: (i, o) => flag(i, o) ?? (/^\d$/.test(i) ? has('do-origenes-etnicos-codigos.txt', o) : has('do-origenes-etnicos.txt', o)),
  DO_L3_RELIGION: (i, o) => flag(i, o) ?? has('do-religiones.txt', o),
  DO_L3_CONVICCION_MORAL: (i, o) => o === SUPPRESSED,
  DO_L3_IDEOLOGIA_POLITICA: (i, o) => has('do-ideologias-politicas.txt', o),
  DO_L3_AFILIACION_PARTIDARIA: (i, o) => flag(i, o) ?? has('do-partidos.txt', o),
  DO_L3_AFILIACION_SINDICAL: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  DO_L3_PERFIL_EMOCIONAL: (i, o) => o === SUPPRESSED,
  DO_L3_RASGOS_FISICOS: (i, o) => o === SUPPRESSED,
  DO_L3_ORIENTACION_SEXUAL: (i, o) => has('do-orientaciones-sexuales.txt', o),
  DO_L3_VIDA_SEXUAL: (i, o) => o === SUPPRESSED,
  DO_L3_IDENTIDAD_GENERO: (i, o) => has('do-identidades-genero.txt', o),
  DO_L3_CONDICION_MIGRATORIA: (i, o) => flag(i, o) ?? has('do-condiciones-migratorias.txt', o),
  DO_L3_VICTIMA: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  DO_SALUD_COBERTURA: (i, o) => (/^\d+$/.test(i) ? digitShape(i, o) : has('do-cobertura-salud.txt', o)),
  DO_SALUD_DIAGNOSTICO: (i, o) => (/\.\d/.test(i) ? has('do-cie10-decimal.txt', o) : /^[A-Z]\d{2,3}X?$/i.test(i) ? has('do-cie10.txt', o) : has('do-diagnosticos.txt', o)),
  DO_SALUD_PROCEDIMIENTO: (i, o) => (/^\d+$/.test(i) ? digitShape(i, o) : has('do-procedimientos.txt', o)),
  DO_SALUD_MEDICAMENTO: (i, o) => has('do-medicamentos.txt', o),
  DO_SALUD_VIH: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  DO_SALUD_GRUPO_SANGUINEO: (i, o) => BLOOD_GROUPS.has(o),
  DO_SALUD_DISCAPACIDAD: (i, o) => flag(i, o) ?? has('do-discapacidades.txt', o),
  DO_SALUD_OCUPACIONAL: (i, o) => flag(i, o) ?? has('do-aptitud-laboral.txt', o),
  DO_SALUD_REPRODUCTIVA: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  DO_SALUD_MENTAL: (i, o) => o === SUPPRESSED,
  DO_FIN_HISTORIAL_CREDITICIO: (i, o) => flag(i, o) ?? (/^\d+$/.test(i) ? digitShape(i, o) : has('do-estados-credito.txt', o)),
  DO_FIN_PROGRAMA_SOCIAL: (i, o) => flag(i, o) ?? has('do-programas-sociales.txt', o),
  DO_FIN_VIVIENDA: (i, o) => has('do-tenencia-vivienda.txt', o),
  DO_PENAL_ANTECEDENTES: (i, o) => flag(i, o) ?? has('do-antecedentes.txt', o),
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
  const TYPED = new Set(['DO_L2_FECHA_NACIMIENTO', 'DO_L2_FECHA_EVENTO', 'DO_FIN_DEUDA', 'DO_FIN_SALDOS_MOVIMIENTOS', 'DO_FIN_INGRESOS', 'DO_FIN_PATRIMONIO', 'DO_FIN_PENSION', 'DO_FIN_REMESAS', 'DO_FIN_TRIBUTARIO'])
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
    // Nine digits filled to eleven with zeros are the shape of a cédula, and 001 is a real oficialía:
    // a padded RNC in a column of cédulas and RNCs is read, and masked, as a cédula.
    ...(/^\d{2,}$/.test(input) && !(input.length === 9 && CEDULA_AWARE.has(domain.name)) ? [{ domain, input, value: `00${input}`, fits: sameNumber }] : []),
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
  // same whether written with hyphens or without.
  const cedulas = [...new Set(many(cedulaOf, 5000))]
  const [compact, written] = await Promise.all([runMany('DO_CEDULA', cedulas), runMany('DO_CEDULA', cedulas.map(hyphens))])
  const invalid = compact.filter((o, k) => !o || !validCedula(o) || !digitShape(cedulas[k], o)).length
  const inconsistent = compact.filter((o, k) => o !== written[k]?.replace(/-/g, '')).length
  if (invalid || new Set(compact).size !== cedulas.length || inconsistent) { failures++; console.log(`  ✗ cédula: ${cedulas.length} inputs, ${invalid} invalid, ${new Set(compact).size} distinct, ${inconsistent} differ with hyphens`) }
  else console.log(`cédula: ${cedulas.length} distinct inputs, all valid, ${new Set(compact).size} distinct outputs, the same with hyphens`)

  // RNCs of the 5 series stay valid and distinct, both remainders that Check Digit writes as zero
  // included; companies (1) and other bodies (4) stay as they are.
  const rncs = [...new Set(many(() => rncOf(5), 5000))]
  const [rncCompact, rncWrittenOut] = await Promise.all([runMany('DO_RNC', rncs), runMany('DO_RNC', rncs.map(rncWritten))])
  const rncBad = rncCompact.filter((o, k) => !o || !rncCheck(rncs[k], o)).length
  const rncDiffer = rncCompact.filter((o, k) => o !== rncWrittenOut[k]?.replace(/-/g, '')).length
  const ends = [rncs.filter((x) => x.endsWith('1') || x.endsWith('2')).length, rncCompact.filter((x) => x?.endsWith('1') || x?.endsWith('2')).length]
  if (rncBad || new Set(rncCompact).size !== rncs.length || rncDiffer || !ends[1]) { failures++; console.log(`  ✗ RNC: ${rncs.length} inputs gave ${new Set(rncCompact).size} distinct outputs, ${rncBad} invalid, ${rncDiffer} differ with hyphens`) }
  else console.log(`RNC: ${rncs.length} distinct inputs of the 5 series, ${new Set(rncCompact).size} distinct valid outputs, the same with hyphens (check digit 1 or 2: ${ends[0]} in, ${ends[1]} out)`)
  const companies = many(() => rncOf(pick([1, 4])), 200)
  const companyOut = await runMany('DO_RNC', companies)
  const changed = companyOut.filter((o, k) => o !== companies[k]).length
  if (changed) { failures++; console.log(`  ✗ RNC of a legal person changed ${changed} times of 200`) }
  else console.log('RNC: legal persons (1 and 4) stay as they are')
}

if (only !== 'algorithms') { verifyClassifiers(); verifyGeneralization() }
if (only !== 'classifiers') await verifyAlgorithms()
console.log(failures ? `\n${failures} problem(s)` : '\nall good')
process.exit(failures ? 1 : 0)
