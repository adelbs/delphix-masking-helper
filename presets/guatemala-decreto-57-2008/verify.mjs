#!/usr/bin/env node
/**
 * Checks the Guatemala (Decreto 57-2008) preset.
 *
 *   node presets/guatemala-decreto-57-2008/verify.mjs               # classifiers, then algorithms
 *   node presets/guatemala-decreto-57-2008/verify.mjs classifiers   # only the local profiling check
 *   node presets/guatemala-decreto-57-2008/verify.mjs algorithms    # only masking, against the app
 *
 * Classifiers run through classifiers/, the same evaluator the classifier test uses: every
 * configuration is reviewed, then a battery of columns — well named, badly named and unrelated —
 * is profiled with the whole set at its threshold. The table that generalizes municipios is audited
 * offline. Algorithms run in the app (DLPX_URL, default http://localhost:3000), which needs the
 * Delphix jars in lib/; every CUI and NIT they write is checked against its check-digit rule.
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

/** CUI: the first eight digits weighted 2 to 9 from the left, modulus 11; 10 is never issued. */
const cuiRemainder = (body) => [...body].reduce((a, d, i) => a + Number(d) * (i + 2), 0) % 11
const validCui = (v) => {
  const d = v.replace(/\D/g, '')
  return /^\d{13}$/.test(d) && cuiRemainder(d.slice(0, 8)) !== 10 && cuiRemainder(d.slice(0, 8)) === Number(d[8])
}
/** NIT: weights 2, 3, 4… from the right, modulus 11, eleven minus the remainder; ten is K. */
const nitDigit = (body) => {
  const sum = [...body].reverse().reduce((a, c, i) => a + Number(c) * (i + 2), 0)
  const c = (11 - (sum % 11)) % 11
  return c === 10 ? 'K' : String(c)
}
const validNit = (v) => { const m = /^(\d+)[\s\-]?([\dK])$/.exec(v); return !!m && nitDigit(m[1]) === m[2] }

// ── Test data ───────────────────────────────────────────────────────────────

let seed = 57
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
const DETECTABLE = (list) => list.filter((w) => w.normalize('NFD').replace(/\p{M}/gu, '').length > 3 && !['Lima', 'Simón'].includes(w))
const MUNICIPIOS = source('municipios.tsv').map((l) => {
  const [code, name, departmentCode, department, , , population, aliases = ''] = l.split('\t')
  return { code, name, departmentCode, department, population: Number(population), aliases: aliases ? aliases.split(',') : [] }
})
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '')
const PERSONAL = new Set([...GIVEN, ...SURNAMES].map((w) => fold(w).toLowerCase()))
const DEPARTMENTS = new Set([...MUNICIPIOS.map((m) => m.department), 'El Quiché'].map((n) => fold(n).toLowerCase()))
const SMALL = MUNICIPIOS.filter((m) => m.population < 20000)
const SMALL_NAMES = SMALL.filter((m) => !PERSONAL.has(fold(m.name).toLowerCase()) && !DEPARTMENTS.has(fold(m.name).toLowerCase())).map((m) => m.name)
const LARGE_NAMES = MUNICIPIOS.filter((m) => m.population >= 20000).map((m) => m.name)

const pad = (n, w) => String(n).padStart(w, '0')
const digits = (n) => many(() => int(0, 9), n).join('')
/** A valid CUI, born in `place` (a municipio code). */
const cuiOf = (place = pick(MUNICIPIOS).code) => {
  for (;;) {
    const body = digits(8)
    const r = cuiRemainder(body)
    if (r !== 10) return `${body}${r}${place}`
  }
}
const spaced = (c) => `${c.slice(0, 4)} ${c.slice(4, 9)} ${c.slice(9)}`
const cui = () => spaced(cuiOf())
const nit = (length = int(4, 9), separator = '-') => { const body = `${int(1, 9)}${digits(length - 1)}`; return `${body}${separator}${nitDigit(body)}` }
const luhn = (prefix, length) => {
  const ds = [...prefix].map(Number)
  while (ds.length < length - 1) ds.push(int(0, 9))
  const sum = ds.slice().reverse().reduce((s, d, i) => s + (i % 2 === 0 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d), 0)
  return ds.join('') + String((10 - (sum % 10)) % 10)
}
const iso = (y0, y1) => `${int(y0, y1)}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`
const fullName = () => `${pick(DETECTABLE(GIVEN))}${random() < 0.4 ? ` ${pick(DETECTABLE(GIVEN))}` : ''} ${pick(DETECTABLE(SURNAMES))} ${pick(DETECTABLE(SURNAMES))}`
const phone = () => pick([`${pick([2, 3, 4, 5, 6, 7])}${int(100, 999)}-${int(1000, 9999)}`, `+502 ${pick([3, 4, 5])}${int(100, 999)}${int(1000, 9999)}`, `${pick([2, 5])}${digits(7)}`])
const COLONIAS = source('colonias.txt')
const address = () => pick([`${int(1, 20)}a. Avenida ${int(1, 30)}-${pad(int(1, 99), 2)}, Zona ${int(1, 21)}`, `${int(1, 35)} Calle ${int(1, 20)}-${pad(int(1, 99), 2)} zona ${int(1, 18)}`, `Lote ${int(1, 40)}, Manzana ${pick(['A', 'B', 'C'])}, ${pick(COLONIAS.filter((c) => !c.startsWith('Zona')))}`, `Km ${int(10, 60)}.5 Carretera a El Salvador`, `Calzada Roosevelt ${int(1, 30)}-${pad(int(1, 99), 2)}, Zona 11`])
const letters = (n, set = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') => many(() => pick(set), n).join('')
const plate = () => pick([`P${int(100, 999)}${letters(3, 'BCDFGHJKLMNPQRSTVWXYZ')}`, `P-${int(100, 999)}${letters(3, 'BCDFGHJKLMNPQRSTVWXYZ')}`, `M ${int(100, 999)}${letters(3, 'BCDFGHJKLMNPQRSTVWXYZ')}`, `C${int(100, 999)}${letters(3, 'BCDFGHJKLMNPQRSTVWXYZ')}`])

// ── Classifiers ─────────────────────────────────────────────────────────────

const SQL = { varchar: 12, char: 1, number: 2, integer: 4, date: 91, timestamp: 93, clob: 2005 }
const col = (name, type, length, values, expect) => ({ name, sqlType: SQL[type], length, values, expect })

const COLUMNS = [
  // L1 — well named
  col('NUMERO_DOCUMENTO', 'varchar', 15, many(cui), 'GT_L1_CUI'),
  col('DPI', 'varchar', 15, many(cui), 'GT_L1_CUI'),
  col('CUI', 'varchar', 13, many(() => cuiOf()), 'GT_L1_CUI'),
  col('CUI_CLIENTE', 'varchar', 15, many(cui), 'GT_L1_CUI'),
  col('NIT', 'varchar', 12, many(() => nit()), 'GT_L1_NIT'),
  col('NIT_PROVEEDOR', 'varchar', 12, many(() => nit(int(6, 8))), 'GT_L1_NIT'),
  col('CEDULA_VECINDAD', 'varchar', 16, many(() => `${pick('ABCDEFGHIJ')}-${int(1, 22)} ${int(1000, 999999)}`), 'GT_L1_CEDULA_VECINDAD'),
  col('CARNE_RESIDENTE', 'varchar', 12, many(() => `R${int(100000, 999999)}`), 'GT_L1_DOCUMENTO_EXTRANJERO'),
  col('PASAPORTE', 'varchar', 10, many(() => `${letters(1)}${int(10000000, 99999999)}`), 'GT_L1_PASAPORTE'),
  col('PARTIDA_NACIMIENTO', 'varchar', 14, many(() => `${int(1, 400)}/${int(1980, 2020)}`), 'GT_L1_PARTIDA'),
  col('NUMERO_AFILIACION_IGSS', 'varchar', 15, many(() => String(int(100000000, 999999999))), 'GT_L1_AFILIACION_IGSS'),
  col('LICENCIA_CONDUCIR', 'varchar', 15, many(cui), 'GT_L1_LICENCIA'),
  col('NUMERO_COLEGIADO', 'varchar', 8, many(() => String(int(1000, 30000))), 'GT_L1_COLEGIADO'),
  col('CARNE_UNIVERSITARIO', 'varchar', 10, many(() => `${int(2010, 2025)}${int(10000, 99999)}`), 'GT_L1_CODIGO_ESTUDIANTE'),
  col('PRIMER_NOMBRE', 'varchar', 30, many(() => pick(DETECTABLE(GIVEN))), 'GT_L1_NOMBRE'),
  col('PRIMER_APELLIDO', 'varchar', 30, many(() => pick(SURNAMES)), 'GT_L1_APELLIDO'),
  col('APELLIDOS', 'varchar', 60, many(() => `${pick(SURNAMES)} ${pick(SURNAMES)}`), 'GT_L1_APELLIDO'),
  col('NOMBRE_COMPLETO', 'varchar', 120, many(fullName), 'GT_L1_NOMBRE_COMPLETO'),
  col('NOMBRE_CLIENTE', 'varchar', 120, many(fullName), 'GT_L1_NOMBRE_COMPLETO'),
  col('NOMBRE', 'varchar', 120, many(fullName), 'GT_L1_NOMBRE_COMPLETO'),
  col('CORREO_ELECTRONICO', 'varchar', 100, many(() => `${fold(pick(GIVEN)).toLowerCase()}.${int(1, 999)}@gmail.com`), 'GT_L1_EMAIL'),
  col('EMAIL', 'varchar', 100, many(() => `contacto${int(1, 999)}@empresa.com.gt`), 'GT_L1_EMAIL'),
  col('TELEFONO', 'varchar', 16, many(phone), 'GT_L1_TELEFONO'),
  col('CELULAR', 'varchar', 16, many(() => `${pick([3, 4, 5])}${int(100, 999)}-${int(1000, 9999)}`), 'GT_L1_TELEFONO'),
  col('DIRECCION', 'varchar', 150, many(address), 'GT_L1_DIRECCION'),
  col('DOMICILIO', 'varchar', 150, many(address), 'GT_L1_DIRECCION'),
  col('MANZANA', 'varchar', 8, many(() => `Mz. ${pick(['A', 'B', 'C'])}`), 'GT_L1_DIRECCION_COMPLEMENTO'),
  col('NUMERO_CUENTA', 'varchar', 16, many(() => digits(10)), 'GT_L1_CUENTA_BANCARIA'),
  col('NUMERO_TARJETA', 'varchar', 19, many(() => luhn('4', 16)), 'GT_L1_TARJETA'),
  col('IP_ORIGEN', 'varchar', 15, many(() => `${int(1, 223)}.${int(0, 255)}.${int(0, 255)}.${int(1, 254)}`), 'GT_L1_IP'),
  col('MAC_ADDRESS', 'varchar', 17, many(() => many(() => int(0, 255).toString(16).padStart(2, '0'), 6).join(':')), 'GT_L1_DISPOSITIVO'),
  col('IMEI', 'varchar', 15, many(() => luhn('35', 15)), 'GT_L1_DISPOSITIVO'),
  col('COOKIE_ID', 'varchar', 40, many(() => `GA1.2.${int(100000000, 999999999)}.${int(1600000000, 1799999999)}`), 'GT_L1_COOKIE'),
  col('PLACA', 'varchar', 10, many(plate), 'GT_L1_PLACA'),
  col('NUMERO_CHASIS', 'varchar', 17, many(() => many(() => pick('ABCDEFGHJKLMNPRSTUVWXYZ0123456789'), 17).join('')), 'GT_L1_VEHICULO'),
  col('NUMERO_FINCA', 'varchar', 16, many(() => String(int(1000, 999999))), 'GT_L1_INMUEBLE'),
  col('NUMERO_CONTRATO', 'varchar', 12, many(() => `CT-${int(100000, 999999)}`), 'GT_L1_CONTRATO'),
  col('USUARIO', 'varchar', 30, many(() => `${fold(pick(GIVEN)).toLowerCase()}${int(1, 99)}`), 'GT_L1_USUARIO'),
  col('CONTRASENA', 'varchar', 60, many(() => `$2a$10$${many(() => pick('abcdefghijklmnopqrstuvwxyz0123456789'), 53).join('')}`), 'GT_L1_CREDENCIAL'),
  col('LATITUD', 'varchar', 12, many(() => `14.${int(100000, 999999)}`), 'GT_L1_GEOLOCALIZACION'),
  col('OBSERVACIONES', 'clob', 4000, many(() => `Cliente solicita actualizar datos. DPI ${cui()}, correo ${fold(pick(GIVEN)).toLowerCase()}@gmail.com.`), 'GT_L1_TEXTO_LIBRE'),

  // L1 — badly named: only the values can tell
  col('CAMPO1', 'varchar', 15, many(cui), 'GT_L1_CUI'),
  col('CAMPO2', 'varchar', 30, many(() => pick(DETECTABLE(GIVEN))), 'GT_L1_NOMBRE'),
  col('CAMPO3', 'varchar', 30, many(() => pick(DETECTABLE(SURNAMES))), 'GT_L1_APELLIDO'),
  col('CAMPO4', 'varchar', 120, many(fullName), 'GT_L1_NOMBRE_COMPLETO'),
  col('CAMPO5', 'varchar', 100, many(() => `${fold(pick(GIVEN)).toLowerCase()}@hotmail.com`), 'GT_L1_EMAIL'),
  col('CAMPO6', 'varchar', 16, many(() => `5${int(100, 999)}-${int(1000, 9999)}`), 'GT_L1_TELEFONO'),
  col('CAMPO7', 'varchar', 150, many(address), 'GT_L1_DIRECCION'),
  col('CAMPO8', 'varchar', 19, many(() => luhn('5', 16)), 'GT_L1_TARJETA'),
  col('CAMPO9', 'varchar', 15, many(() => `192.168.${int(0, 255)}.${int(1, 254)}`), 'GT_L1_IP'),
  col('CAMPO10', 'varchar', 10, many(plate), 'GT_L1_PLACA'),
  col('CAMPO11', 'varchar', 12, many(() => nit(int(5, 8))), 'GT_L1_NIT'),
  col('CAMPO14', 'varchar', 34, many(() => `GT${int(10, 99)}TRAJ${digits(20)}`), 'GT_L1_CUENTA_BANCARIA'),
  col('TXT', 'clob', 4000, many(() => `Paciente ${pick(DETECTABLE(GIVEN))} ${pick(DETECTABLE(SURNAMES))}, DPI ${cui()}, tel 5${int(100, 999)}-${int(1000, 9999)}.`), 'GT_L1_TEXTO_LIBRE'),

  // L2
  col('FECHA_NACIMIENTO', 'date', 0, many(() => iso(1940, 2010)), 'GT_L2_FECHA_NACIMIENTO'),
  col('FEC_NAC', 'varchar', 10, many(() => iso(1940, 2010)), 'GT_L2_FECHA_NACIMIENTO'),
  col('fechaNacimiento', 'timestamp', 0, many(() => iso(1940, 2010)), 'GT_L2_FECHA_NACIMIENTO'),
  col('ANIO_NACIMIENTO', 'number', 4, many(() => String(int(1940, 2010))), 'GT_L2_ANIO_NACIMIENTO'),
  col('EDAD', 'number', 3, many(() => String(int(0, 99))), 'GT_L2_EDAD'),
  col('FECHA_DEFUNCION', 'date', 0, many(() => iso(2000, 2025)), 'GT_L2_FECHA_EVENTO'),
  col('FECHA_INGRESO', 'date', 0, many(() => iso(1990, 2025)), 'GT_L2_FECHA_EVENTO'),
  col('SEXO', 'char', 1, many(() => pick(['F', 'M'])), 'GT_L2_SEXO'),
  col('GENERO', 'varchar', 10, many(() => pick(['Femenino', 'Masculino'])), 'GT_L2_SEXO'),
  col('MUNICIPIO', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'GT_L2_MUNICIPIO'),
  col('LUGAR_NACIMIENTO', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'GT_L2_MUNICIPIO'),
  col('CAMPO12', 'varchar', 60, many(() => pick(SMALL_NAMES)), 'GT_L2_MUNICIPIO'),
  col('COD_MUNICIPIO', 'varchar', 4, many(() => pick(MUNICIPIOS).code), 'GT_L2_CODIGO_MUNICIPIO'),
  col('ALDEA', 'varchar', 40, many(() => `Aldea ${pick(['Chuicutama', 'Pachitur', 'Xequemeyá', 'El Rosario'])}`), 'GT_L2_LUGAR_POBLADO'),
  col('COLONIA', 'varchar', 60, many(() => pick(COLONIAS.filter((c) => !c.startsWith('Zona')))), 'GT_L2_COLONIA'),
  col('CODIGO_POSTAL', 'varchar', 5, many(() => `${pad(int(1, 22), 2)}${pad(int(1, 30), 3)}`), 'GT_L2_CODIGO_POSTAL'),
  col('ESTADO_CIVIL', 'varchar', 30, many(() => pick(['Soltero', 'Casado', 'Unido', 'Viudo'])), 'GT_L2_ESTADO_CIVIL'),
  col('NACIONALIDAD', 'varchar', 20, many(() => pick(['Guatemalteca', 'Salvadoreña', 'Hondureña'])), 'GT_L2_NACIONALIDAD'),
  col('PROFESION', 'varchar', 60, many(() => pick(['Maestro', 'Piloto', 'Enfermera'])), 'GT_L2_OCUPACION'),
  col('NOMBRE_PATRONO', 'varchar', 80, many(() => `Distribuidora ${int(1, 99)}, S.A.`), 'GT_L2_EMPLEADOR'),
  col('NIVEL_EDUCATIVO', 'varchar', 40, many(() => pick(['Diversificado', 'Primaria', 'Básico'])), 'GT_L2_ESCOLARIDAD'),
  col('ESTABLECIMIENTO_EDUCATIVO', 'varchar', 80, many(() => `Escuela Oficial Rural Mixta Aldea ${pick(['El Rosario', 'Pachitur'])}`), 'GT_L2_CENTRO_EDUCATIVO'),
  col('PERSONAS_A_CARGO', 'number', 2, many(() => String(int(0, 8))), 'GT_L2_PERSONAS_A_CARGO'),

  // L3
  col('PUEBLO_PERTENENCIA', 'varchar', 60, many(() => pick(['Maya', 'Ladino', 'Garífuna', 'Xinka'])), 'GT_L3_PUEBLO'),
  col('CAMPO13', 'varchar', 60, many(() => pick(['Maya', 'Ladino', 'Garífuna', 'Xinka'])), 'GT_L3_PUEBLO'),
  col('COMUNIDAD_LINGUISTICA', 'varchar', 30, many(() => pick(["K'iche'", "Q'eqchi'", 'Kaqchikel', 'Mam'])), 'GT_L3_COMUNIDAD_LINGUISTICA'),
  col('IDIOMA_MATERNO', 'varchar', 30, many(() => pick(["K'iche'", 'Español', 'Mam'])), 'GT_L3_COMUNIDAD_LINGUISTICA'),
  col('RELIGION', 'varchar', 40, many(() => pick(['Católica', 'Evangélica', 'Ninguna'])), 'GT_L3_RELIGION'),
  col('OBJECION_CONCIENCIA', 'varchar', 60, many(() => pick(['Transfusiones', 'Ninguna'])), 'GT_L3_CONVICCION_MORAL'),
  col('INTENCION_VOTO', 'varchar', 40, many(() => pick(['Izquierda', 'Derecha', 'Centro'])), 'GT_L3_IDEOLOGIA_POLITICA'),
  col('PARTIDO_POLITICO', 'varchar', 60, many(() => pick(['Vamos', 'UNE', 'Semilla', 'Cabal', 'Valor'])), 'GT_L3_AFILIACION_PARTIDARIA'),
  col('CUOTA_SINDICAL', 'char', 1, many(() => pick(['S', 'N'])), 'GT_L3_AFILIACION_SINDICAL'),
  col('ESTATURA', 'number', 3, many(() => String(int(140, 195))), 'GT_L3_MEDIDA_CORPORAL'),
  col('COLOR_OJOS', 'varchar', 20, many(() => pick(['Café', 'Negro', 'Verde'])), 'GT_L3_RASGOS_FISICOS'),
  col('HUELLA_DACTILAR', 'varchar', 200, many(() => many(() => pick('ABCDEF0123456789'), 64).join('')), 'GT_L3_BIOMETRICO'),
  col('PRUEBA_ADN', 'varchar', 200, many(() => 'AGTC'.repeat(10)), 'GT_L3_GENETICO'),
  col('ORIENTACION_SEXUAL', 'varchar', 30, many(() => pick(['Heterosexual', 'Gay', 'Bisexual'])), 'GT_L3_ORIENTACION_SEXUAL'),
  col('VIDA_SEXUAL_ACTIVA', 'char', 1, many(() => pick(['S', 'N'])), 'GT_L3_VIDA_SEXUAL'),
  col('IDENTIDAD_GENERO', 'varchar', 30, many(() => pick(['Mujer trans', 'Hombre cisgénero'])), 'GT_L3_IDENTIDAD_GENERO'),
  col('SITUACION_FAMILIAR', 'varchar', 60, many(() => pick(['Vive con madre', 'Vive solo'])), 'GT_L3_SITUACION_FAMILIAR'),
  col('HABITOS_CONSUMO', 'varchar', 60, many(() => pick(['Compra en línea semanal', 'Consumo de tabaco'])), 'GT_L3_HABITOS'),
  col('VICTIMA_VIOLENCIA', 'char', 1, many(() => pick(['S', 'N'])), 'GT_L3_VICTIMA'),

  // SALUD
  col('NUMERO_EXPEDIENTE_CLINICO', 'varchar', 12, many(() => String(int(100000, 9999999))), 'GT_SALUD_IDENTIFICADOR'),
  col('COBERTURA_MEDICA', 'varchar', 30, many(() => pick(['IGSS', 'MSPAS', 'Sanidad Militar', 'Privado'])), 'GT_SALUD_COBERTURA'),
  col('DIAGNOSTICO', 'varchar', 6, many(() => pick(['E11.9', 'I10', 'J45.9', 'F32.1'])), 'GT_SALUD_DIAGNOSTICO'),
  col('CAUSA_DEFUNCION', 'varchar', 6, many(() => pick(['I219', 'C509', 'X954', 'J189'])), 'GT_SALUD_DIAGNOSTICO'),
  col('CODIGO_PROCEDIMIENTO', 'varchar', 6, many(() => String(int(10000, 999999))), 'GT_SALUD_PROCEDIMIENTO'),
  col('MEDICAMENTO', 'varchar', 40, many(() => pick(['Sertralina', 'Acetaminofén', 'Metformina'])), 'GT_SALUD_MEDICAMENTO'),
  col('EVOLUCION', 'clob', 4000, many(() => `Paciente refiere dolor abdominal de ${int(1, 9)} días de evolución.`), 'GT_SALUD_TEXTO_CLINICO'),
  col('RESULTADO_EXAMEN', 'varchar', 12, many(() => pick(['Normal', 'Alterado'])), 'GT_SALUD_RESULTADO_EXAMEN'),
  col('PRUEBA_VIH', 'varchar', 12, many(() => pick(['Reactivo', 'No reactivo'])), 'GT_SALUD_VIH'),
  col('GRUPO_SANGUINEO', 'varchar', 4, many(() => pick(['A+', 'O-', 'AB+', 'O+'])), 'GT_SALUD_GRUPO_SANGUINEO'),
  col('TIPO_DISCAPACIDAD', 'varchar', 40, many(() => pick(['Física o motora', 'Visual', 'Auditiva', 'Ninguna'])), 'GT_SALUD_DISCAPACIDAD'),
  col('APTITUD_LABORAL', 'varchar', 30, many(() => pick(['Apto', 'No apto'])), 'GT_SALUD_OCUPACIONAL'),
  col('EMBARAZADA', 'char', 1, many(() => pick(['S', 'N'])), 'GT_SALUD_REPRODUCTIVA'),
  col('TRASTORNO_MENTAL', 'varchar', 60, many(() => pick(['Depresión', 'Ansiedad'])), 'GT_SALUD_MENTAL'),

  // FIN
  col('HISTORIAL_CREDITICIO', 'varchar', 40, many(() => pick(['Al día', 'Mora de 30 días'])), 'GT_FIN_HISTORIAL_CREDITICIO'),
  col('SALDO_DEUDA', 'number', 10, many(() => String(int(100, 200000))), 'GT_FIN_DEUDA'),
  col('SALARIO', 'number', 8, many(() => String(int(3000, 30000))), 'GT_FIN_INGRESOS'),
  col('VALOR_AVALUO', 'number', 10, many(() => String(int(50000, 4000000))), 'GT_FIN_PATRIMONIO'),
  col('MONTO_PENSION', 'number', 8, many(() => String(int(800, 9000))), 'GT_FIN_PENSION'),
  col('MONTO_REMESA', 'number', 8, many(() => String(int(100, 9000))), 'GT_FIN_REMESAS'),
  col('ISR_ANUAL', 'number', 10, many(() => String(int(500, 90000))), 'GT_FIN_TRIBUTARIO'),
  col('BENEFICIARIO_BONO_SOCIAL', 'char', 1, many(() => pick(['S', 'N'])), 'GT_FIN_PROGRAMA_SOCIAL'),
  col('TENENCIA_VIVIENDA', 'varchar', 40, many(() => pick(['Propia', 'Alquilada', 'Cedida'])), 'GT_FIN_VIVIENDA'),

  // PENAL
  col('ANTECEDENTES_PENALES', 'varchar', 60, many(() => pick(['No registra antecedentes', 'Registra antecedentes'])), 'GT_PENAL_ANTECEDENTES'),
  col('NUMERO_EXPEDIENTE_JUDICIAL', 'varchar', 20, many(() => `${pad(int(1000, 99999), 5)}-${int(2015, 2026)}-${pad(int(1, 9999), 5)}`), 'GT_PENAL_EXPEDIENTE'),

  // Not personal data: nothing should be assigned
  col('ID', 'integer', 10, many((i) => String(i + 1)), ''),
  col('RUTA_ARCHIVO', 'varchar', 200, many(() => `/datos/archivo${int(1, 99)}.txt`), ''),
  col('NOMBRE_PRODUCTO', 'varchar', 80, many(() => pick(['Frijol negro 1 lb', 'Maíz blanco 5 lb', 'Café molido 500 g'])), ''),
  col('RAZON_SOCIAL', 'varchar', 80, many(() => `Distribuidora ${int(1, 99)}, S.A.`), ''),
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
  col('DEPARTAMENTO', 'varchar', 30, many(() => pick(['Guatemala', 'Quetzaltenango', 'Escuintla', 'Petén'])), ''),
  col('COD_BANCO', 'varchar', 4, many(() => pick(['0001', '0012', '0023'])), ''),
  col('URL_PAGINA', 'varchar', 200, many(() => `https://www.ejemplo.com.gt/p/${int(1, 999)}`), ''),
  col('TIPO_DOCUMENTO', 'varchar', 4, many(() => pick(['DPI', 'NIT', 'PAS', 'CR'])), ''),
  col('MONEDA', 'varchar', 3, many(() => pick(['GTQ', 'USD'])), ''),
  col('CATEGORIA', 'varchar', 30, many(() => pick(['Granos básicos', 'Panadería'])), ''),
  col('CODIGO_CIIU', 'varchar', 4, many(() => pick(['4711', '6201', '8621'])), ''),
  col('IDIOMA', 'varchar', 5, many(() => pick(['es-GT', 'en', 'es'])), ''),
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
  col('PFNOM', 'char', 60, many(fullName), 'GT_L1_NOMBRE_COMPLETO'),
  col('PFMAIL', 'char', 80, many(() => `${fold(pick(SURNAMES)).toLowerCase().replace(/\s/g, '')}.${int(1, 99)}@correo.com`), 'GT_L1_EMAIL'),
  col('PFSX', 'char', 1, many(() => pick(['F', 'M'])), 'GT_L2_SEXO'),
  col('DSPIMEI', 'char', 15, many(() => luhn('35', 15)), 'GT_L1_DISPOSITIVO'),
  col('USPWD', 'char', 60, many(() => `$2b$12$${many(() => pick('./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'), 53).join('')}`), 'GT_L1_CREDENCIAL'),
  col('LBSEQ', 'clob', 4000, many(() => many(() => pick('ACGT'), 60).join('')), 'GT_L3_GENETICO'),
  col('PFDOC', 'char', 20, many(() => cuiOf()), 'GT_L1_CUI'),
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
  const ALSO = { LICENCIA_CONDUCIR: 'GT_L1_CUI' }
  const packPassed = profile(pack, (c) => (essential.has(c.expect) ? c.expect : (ALSO[c.name] ?? '')), 'essential pack, ')
  console.log(`profiled ${COLUMNS.length} columns with the essential pack (${pack.length} classifiers): ${packPassed} as expected`)
}

// ── Municipios, offline ─────────────────────────────────────────────────────
//
// Every municipio of under 20,000 inhabitants must become one of at least 20,000 of the same
// departamento — written with its departamento and by its code; by its name alone, unless the name
// is shared with a large one.

const readTable = (name) => new Map(fs.readFileSync(nodePath.join(HERE, 'files', name), 'utf8').split('\n').filter(Boolean).map((l) => l.split('|')))

function verifyGeneralization() {
  const table = readTable('gt-municipios-generalizados.txt')
  const codes = readTable('gt-codigos-municipio-generalizados.txt')
  const byCode = new Map(MUNICIPIOS.map((m) => [m.code, m]))
  const key = (n) => fold(n).toLowerCase()
  const byName = new Map()
  for (const m of MUNICIPIOS) for (const n of [m.name, ...m.aliases]) byName.set(key(n), [...(byName.get(key(n)) ?? []), m])
  const largeNames = new Set(MUNICIPIOS.filter((m) => m.population >= 20000).map((m) => m.name))
  let ok = 0
  let shared = 0
  let shown = 0
  for (const m of MUNICIPIOS) {
    const problems = []
    const withDepartment = table.get(`${m.name} - ${m.department}`)
    const alone = table.get(m.name)
    const code = codes.get(m.code)
    const homonyms = byName.get(key(m.name))
    if (m.population >= 20000) {
      if (withDepartment || alone || code) problems.push('a large municipio is generalized')
    } else {
      if (homonyms.length > 1) shared++
      if (homonyms.some((x) => x.population >= 20000 && x.departmentCode === m.departmentCode)) { if (withDepartment) problems.push('a name shared with a large municipio of its departamento is generalized') }
      else if (!withDepartment || !withDepartment.endsWith(` - ${m.department}`) || !largeNames.has(withDepartment.slice(0, -` - ${m.department}`.length))) problems.push(`with its departamento: ${withDepartment ?? 'not in the table'}`)
      if (homonyms.some((x) => x.population >= 20000)) { if (alone) problems.push('a name shared with a large municipio is generalized') }
      else if (!alone || !largeNames.has(alone)) problems.push(`by name: ${alone ?? 'not in the table'}`)
      const target = code && byCode.get(code)
      if (!target || target.population < 20000 || target.departmentCode !== m.departmentCode) problems.push(`code ${m.code} → ${code}`)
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
const SMALL_CODES = new Set(SMALL.map((m) => m.code))
/** A masked CUI: valid, same separators, born in the same departamento and in a large municipio. */
const cuiCheck = (i, o) => {
  const [a, b] = [i.replace(/\D/g, ''), o.replace(/\D/g, '')]
  return validCui(o) && digitShape(i, o) && b.slice(9, 11) === a.slice(9, 11) && (SMALL_CODES.has(a.slice(9)) ? !SMALL_CODES.has(b.slice(9)) : b.slice(9) === a.slice(9))
}
const nitCheck = (i, o) => (/^\d{4}[\s\-]?\d{5}[\s\-]?\d{4}$/.test(i) ? cuiCheck(i, o) : validNit(o) && o.length === i.length && !/^0/.test(o))
const MASKING = {
  GT_L1_CUI: { inputs: ['1234 56789 0101', '1234567890101', '1234-56789-0703', 'A1234567', '576937-K', ...many(cui, 10)], check: (i, o) => (/^\d{4}[\s\-]?\d{5}[\s\-]?\d{4}$/.test(i) ? cuiCheck(i, o) : /K$/.test(i) ? validNit(o) : sameShape(i, o)) },
  GT_L1_NIT: {
    inputs: ['576937-K', '115203-3', '39525503', '1245535-0', '7108-0', '32173-7', '672681K', '1234 56789 0101', ...many(() => nit(), 10), ...many(() => nit(int(2, 11), ''), 10)],
    check: nitCheck,
  },
  GT_L1_CEDULA_VECINDAD: { inputs: ['A-1 123456'], check: sameShape },
  GT_L1_DOCUMENTO_EXTRANJERO: { inputs: ['R123456', '1234 56789 0101'], check: (i, o) => (/^\d{4} /.test(i) ? cuiCheck(i, o) : sameShape(i, o)) },
  GT_L1_PASAPORTE: { inputs: ['A12345678', '1234 56789 0101'], check: (i, o) => (/^\d{4} /.test(i) ? cuiCheck(i, o) : sameShape(i, o)) },
  GT_L1_PARTIDA: { inputs: ['123/1985'], check: sameShape },
  GT_L1_AFILIACION_IGSS: { inputs: ['123456789', '1234567890101'], check: (i, o) => (i.length === 13 ? cuiCheck(i, o) : digitShape(i, o)) },
  GT_L1_LICENCIA: { inputs: ['1234 56789 0101'], check: cuiCheck },
  GT_L1_COLEGIADO: { inputs: ['12345'], check: digitShape },
  GT_L1_CODIGO_ESTUDIANTE: { inputs: ['201912345', 'A123BCD'], check: sameShape },
  GT_L1_NOMBRE: { inputs: ['Petrona', 'JUAN CARLOS', 'María de los Ángeles'], check: (i, o) => words(i) === words(o) && (!/ de /.test(i) || / de /.test(o)) },
  GT_L1_APELLIDO: { inputs: ['Ixcoy', 'TZUL BATZ', 'Tzul Batz de López'], check: (i, o) => words(i) === words(o) && (!/ de /.test(i) || / de /.test(o)) },
  GT_L1_NOMBRE_COMPLETO: {
    inputs: ['Petrona Tzul', 'JUAN CARLOS TZUL', 'Juan Carlos Tzul Batz', 'Ana Lucía Tzul Batz de López', 'TZUL BATZ, JUAN CARLOS'],
    check: (i, o) => words(i) === words(o) && [' de ', ' de los '].every((w) => i.includes(w) === o.includes(w)),
  },
  GT_L1_EMAIL: { inputs: ['petrona.tzul@gmail.com', 'josé.muñoz@empresa.com.gt'], check: (i, o) => /@[^@]+\.test$/.test(o) },
  GT_L1_TELEFONO: {
    inputs: ['+502 5555-1234', '55551234', '2222-3333', '7765 4321'],
    // The country code and the first digit — landline or mobile — stay, and the length does too.
    check: (i, o) => digitShape(i, o) && o.replace(/\D/g, '').slice(-8)[0] === i.replace(/\D/g, '').slice(-8)[0] && o !== i,
  },
  GT_L1_DIRECCION: { inputs: ['5a. Avenida 12-34, Zona 10', 'Km 17.5 Carretera a El Salvador'] },
  GT_L1_DIRECCION_COMPLEMENTO: { inputs: ['Lote 12', 'Manzana B'] },
  GT_L1_CUENTA_BANCARIA: {
    inputs: ['3001234567', 'GT82TRAJ01020000001210029690', 'GT82 TRAJ 0102 0000 0012 1002 9690'],
    check: (i, o) => (i.startsWith('GT') ? validIban(o) && o.slice(0, i.startsWith('GT82 ') ? 14 : 12).slice(4) === i.slice(0, i.startsWith('GT82 ') ? 14 : 12).slice(4) && o.length === i.length : digitShape(i, o)),
  },
  GT_L1_TARJETA: { inputs: ['4162 0935 0038 1234'] },
  GT_L1_IP: { inputs: ['190.56.45.12', '2803:d100::1'], check: (i, o) => (i.includes('.') ? o.split('.').every((p) => Number(p) >= 1 && Number(p) <= 254) : /^[0-9a-f:]+$/i.test(o)) },
  GT_L1_DISPOSITIVO: { inputs: ['3c:22:fb:9a:10:e4', '356938035643809'], check: (i, o) => (i.includes(':') ? /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(o) : /^\d{15}$/.test(o)) },
  GT_L1_COOKIE: { inputs: ['GA1.2.123456789.1700000000'], check: sameShape },
  GT_L1_PLACA: { inputs: ['P 123BCD', 'P-123BCD', 'M123BCD', 'C 456XYZ'], check: (i, o) => sameShape(i, o) && o[0] === i[0] },
  GT_L1_VEHICULO: { inputs: ['1HGCM82633A004352'], check: sameShape },
  GT_L1_INMUEBLE: { inputs: ['12345'], check: digitShape },
  GT_L1_CONTRATO: { inputs: ['CT-123456'] },
  GT_L1_USUARIO: { inputs: ['@petrona_tzul'] },
  GT_L1_CREDENCIAL: { inputs: ['Clave#2024'], check: (i, o) => /^X+$/.test(o) },
  GT_L1_GEOLOCALIZACION: { inputs: ['14.613820', '14.613820,-90.540900'], check: (i, o) => o.slice(0, 4) === i.slice(0, 4) },
  GT_L1_TEXTO_LIBRE: {
    inputs: [
      'Cliente Tzul, DPI 1234 56789 0101, NIT 576937-K, correo p.tzul@gmail.com, cel 5555-1234.',
      'Placa P 123 BCD, tel +502 5555 1234, cuenta GT82 TRAJ 0102 0000 0012 1002 9690, DPI 1234 56789 0101.',
    ],
    check: (i, o) => !/\d{4}|576937-K|p\.tzul@gmail\.com|Tzul|123 BCD/.test(o),
  },
  GT_L2_FECHA_NACIMIENTO: { inputs: ['1985-07-20', '2012-01-15'], check: (i, o) => Math.abs(new Date(o.slice(0, 10)) - new Date(i)) <= 60 * 864e5 },
  GT_L2_ANIO_NACIMIENTO: { inputs: ['1985'], check: (i, o) => o.startsWith('198'), same: true },
  GT_L2_EDAD: { inputs: ['37', '7', '104'], check: (i, o) => (i === '104' ? o === '90' : i.length === 1 || o[0] === i[0]), same: true },
  GT_L2_FECHA_EVENTO: { inputs: ['2021-03-15'] },
  GT_L2_SEXO: { inputs: ['F', 'M', 'Femenino', 'masculino', 'Hombre', '1'], same: true },
  GT_L2_MUNICIPIO: { inputs: ['Santa María Visitación', 'Mixco', 'SAN JOSÉ CHACAYÁ', 'San José - Petén', 'San José', 'Quetzaltenango', 'Petatán'], same: true },
  GT_L2_CODIGO_MUNICIPIO: { inputs: ['0703', '0101', '703', '1333'], same: true },
  GT_L2_LUGAR_POBLADO: { inputs: ['Aldea Chuicutama'] },
  GT_L2_COLONIA: { inputs: ['Colonia Kaminal Juyú'], same: true },
  GT_L2_CODIGO_POSTAL: { inputs: ['01010'], check: (i, o) => o === '01001' },
  GT_L2_ESTADO_CIVIL: { inputs: ['Unión de hecho', '2'], same: true },
  GT_L2_NACIONALIDAD: { inputs: ['Panameña'], same: true },
  GT_L2_OCUPACION: { inputs: ['Gerente de operaciones', '2221'] },
  GT_L2_EMPLEADOR: { inputs: ['Cervecería Centro Americana, S.A.'] },
  GT_L2_ESCOLARIDAD: { inputs: ['Diversificado incompleto', '7'], same: true },
  GT_L2_CENTRO_EDUCATIVO: { inputs: ['Universidad de San Carlos de Guatemala'] },
  GT_L2_PERSONAS_A_CARGO: { inputs: ['9', '2'], check: (i, o) => Number(o) <= 5, same: true },
  GT_L3_PUEBLO: { inputs: ['Mestizo', '3', 'N'], same: true },
  GT_L3_COMUNIDAD_LINGUISTICA: { inputs: ['Q’anjob’al', "Kaqchikel"], same: true },
  GT_L3_IDEOLOGIA_POLITICA: { inputs: ['Oficialista'], same: true },
  GT_L3_AFILIACION_PARTIDARIA: { inputs: ['Compromiso, Renovación y Orden (CREO)', 'S'], same: true },
  GT_L3_RELIGION: { inputs: ['Ortodoxa', 'N'], same: true },
  GT_L3_CONVICCION_MORAL: { inputs: ['Se niega a transfusiones'] },
  GT_L3_AFILIACION_SINDICAL: { inputs: ['STEG', 'S'], same: true },
  GT_L3_MEDIDA_CORPORAL: { inputs: ['165', '1.65 m', '68 kg'], check: (i, o) => o.length === i.length && o[0] === i[0], same: true },
  GT_L3_RASGOS_FISICOS: { inputs: ['Cicatriz en la mejilla izquierda'] },
  GT_L3_BIOMETRICO: { inputs: ['A1B2C3D4E5F6'] },
  GT_L3_GENETICO: { inputs: ['BRCA1 positivo'] },
  GT_L3_ORIENTACION_SEXUAL: { inputs: ['Homosexual'], same: true },
  GT_L3_VIDA_SEXUAL: { inputs: ['Activa'] },
  GT_L3_IDENTIDAD_GENERO: { inputs: ['Transgénero'], same: true },
  GT_L3_SITUACION_FAMILIAR: { inputs: ['Vive con su madre y dos hermanos'] },
  GT_L3_HABITOS: { inputs: ['Compra en línea cada semana'] },
  GT_L3_VICTIMA: { inputs: ['Violencia contra la mujer', 'S'], same: true },
  GT_SALUD_IDENTIFICADOR: { inputs: ['EXP-2024-00123'] },
  GT_SALUD_COBERTURA: { inputs: ['IGSS', '12345'], same: true },
  GT_SALUD_DIAGNOSTICO: { inputs: ['F33.1', 'B24X', 'E119', 'Depresión mayor'], same: true },
  GT_SALUD_PROCEDIMIENTO: { inputs: ['901234', 'Prueba de carga viral para VIH'], same: true },
  GT_SALUD_MEDICAMENTO: { inputs: ['Sertralina 50 mg'] },
  GT_SALUD_TEXTO_CLINICO: { inputs: ['Paciente Tzul, DPI 1234 56789 0101, consulta por cefalea.'], check: (i, o) => !o.includes('1234 56789 0101') },
  GT_SALUD_RESULTADO_EXAMEN: { inputs: ['Reactivo'] },
  GT_SALUD_VIH: { inputs: ['Reactivo', 'S'], same: true },
  GT_SALUD_GRUPO_SANGUINEO: { inputs: ['O+'], same: true },
  GT_SALUD_DISCAPACIDAD: { inputs: ['Trastorno del espectro autista', 'N'], same: true },
  GT_SALUD_OCUPACIONAL: { inputs: ['No apto temporalmente', 'S'], same: true },
  GT_SALUD_REPRODUCTIVA: { inputs: ['12 semanas de gestación', 'S'], same: true },
  GT_SALUD_MENTAL: { inputs: ['Trastorno bipolar'] },
  GT_FIN_HISTORIAL_CREDITICIO: { inputs: ['Reportado en el buró de crédito', '745', 'N'], same: true },
  GT_FIN_DEUDA: { inputs: ['5400'] },
  GT_FIN_INGRESOS: { inputs: ['4612'] },
  GT_FIN_PATRIMONIO: { inputs: ['480000'] },
  GT_FIN_PENSION: { inputs: ['2425'] },
  GT_FIN_REMESAS: { inputs: ['2500'] },
  GT_FIN_TRIBUTARIO: { inputs: ['18450'] },
  GT_FIN_PROGRAMA_SOCIAL: { inputs: ['Bono Familia', 'S'], same: true },
  GT_FIN_VIVIENDA: { inputs: ['Ocupada de hecho'], same: true },
  GT_PENAL_ANTECEDENTES: { inputs: ['Condenado por hurto en 2019', 'S'], same: true },
  GT_PENAL_EXPEDIENTE: {
    inputs: ['MP001-2024-12345', '01079-2019-00123', '1234/2023'],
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
  GT_L1_NOMBRE: (i, o) => o.split(/\s+/).every((w) => PARTICLE.test(w) || has('gt-nombres.txt', w)),
  GT_L1_APELLIDO: (i, o) => o.split(/\s+/).every((w) => PARTICLE.test(w) || has('gt-apellidos.txt', w)),
  GT_L1_NOMBRE_COMPLETO: (i, o) => i.includes(',') || (has('gt-nombres.txt', o.split(/\s+/)[0]) && has('gt-apellidos.txt', o.split(/\s+/).at(-1))),
  GT_L1_DIRECCION: (i, o) => has('gt-direcciones.txt', o),
  GT_L2_SEXO: (i, o) => ({ f: ['f', 'm'], m: ['f', 'm'], femenino: ['femenino', 'masculino'], masculino: ['femenino', 'masculino'], hombre: ['mujer', 'hombre'], 1: ['1', '2'] })[i.toLowerCase()].includes(o.toLowerCase()),
  // Santa María Visitación, San José Chacayá and Petatán become large municipios; Mixco and
  // Quetzaltenango stay; San José is a large municipio of Escuintla and stays alone, but San José of
  // Petén, small, becomes a large municipio of Petén.
  GT_L2_MUNICIPIO: (i, o) => ({ Mixco: o === 'Mixco', Quetzaltenango: o === 'Quetzaltenango', 'San José': o === 'San José', 'San José - Petén': / - Petén$/.test(o) && LARGE.has(o.replace(/ - Petén$/, '').toLowerCase()) })[i] ?? LARGE.has(o.toLowerCase()),
  GT_L2_CODIGO_MUNICIPIO: (i, o) => (i === '0101' ? o === i : o.length === i.length && o.padStart(4, '0').slice(0, 2) === i.padStart(4, '0').slice(0, 2) && o !== i),
  GT_L2_COLONIA: (i, o) => has('gt-colonias.txt', o),
  GT_L2_LUGAR_POBLADO: (i, o) => o === 'Área rural',
  GT_L2_NACIONALIDAD: (i, o) => has('gt-nacionalidades.txt', o),
  GT_L2_ESTADO_CIVIL: (i, o) => (/^\d$/.test(i) ? /^[1-6]$/.test(o) : has('gt-estado-civil.txt', o)),
  GT_L2_OCUPACION: (i, o) => (/^\d+$/.test(i) ? /^\d{4}$/.test(o) : has('gt-ocupaciones.txt', o)),
  GT_L2_EMPLEADOR: (i, o) => has('gt-empleadores.txt', o),
  GT_L2_ESCOLARIDAD: (i, o) => (/^\d+$/.test(i) ? has('gt-escolaridad-codigos.txt', o) : has('gt-escolaridad.txt', o)),
  GT_L2_CENTRO_EDUCATIVO: (i, o) => has('gt-centros-educativos.txt', o),
  GT_L3_PUEBLO: (i, o) => flag(i, o) ?? (/^\d$/.test(i) ? has('gt-pueblos-codigos.txt', o) : has('gt-pueblos.txt', o)),
  GT_L3_COMUNIDAD_LINGUISTICA: (i, o) => has('gt-comunidades-linguisticas.txt', o),
  GT_L3_RELIGION: (i, o) => flag(i, o) ?? has('gt-religiones.txt', o),
  GT_L3_CONVICCION_MORAL: (i, o) => o === SUPPRESSED,
  GT_L3_IDEOLOGIA_POLITICA: (i, o) => has('gt-ideologias-politicas.txt', o),
  GT_L3_AFILIACION_PARTIDARIA: (i, o) => flag(i, o) ?? has('gt-partidos.txt', o),
  GT_L3_AFILIACION_SINDICAL: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  GT_L3_RASGOS_FISICOS: (i, o) => o === SUPPRESSED,
  GT_L3_ORIENTACION_SEXUAL: (i, o) => has('gt-orientaciones-sexuales.txt', o),
  GT_L3_VIDA_SEXUAL: (i, o) => o === SUPPRESSED,
  GT_L3_IDENTIDAD_GENERO: (i, o) => has('gt-identidades-genero.txt', o),
  GT_L3_SITUACION_FAMILIAR: (i, o) => o === SUPPRESSED,
  GT_L3_HABITOS: (i, o) => o === SUPPRESSED,
  GT_L3_VICTIMA: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  GT_SALUD_COBERTURA: (i, o) => (/^\d+$/.test(i) ? digitShape(i, o) : has('gt-cobertura-salud.txt', o)),
  GT_SALUD_DIAGNOSTICO: (i, o) => (/\.\d/.test(i) ? has('gt-cie10-decimal.txt', o) : /^[A-Z]\d{2,3}X?$/i.test(i) ? has('gt-cie10.txt', o) : has('gt-diagnosticos.txt', o)),
  GT_SALUD_PROCEDIMIENTO: (i, o) => (/^\d+$/.test(i) ? digitShape(i, o) : has('gt-procedimientos.txt', o)),
  GT_SALUD_MEDICAMENTO: (i, o) => has('gt-medicamentos.txt', o),
  GT_SALUD_VIH: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  GT_SALUD_GRUPO_SANGUINEO: (i, o) => BLOOD_GROUPS.has(o),
  GT_SALUD_DISCAPACIDAD: (i, o) => flag(i, o) ?? has('gt-discapacidades.txt', o),
  GT_SALUD_OCUPACIONAL: (i, o) => flag(i, o) ?? has('gt-aptitud-laboral.txt', o),
  GT_SALUD_REPRODUCTIVA: (i, o) => flag(i, o) ?? o === SUPPRESSED,
  GT_SALUD_MENTAL: (i, o) => o === SUPPRESSED,
  GT_FIN_HISTORIAL_CREDITICIO: (i, o) => flag(i, o) ?? (/^\d+$/.test(i) ? digitShape(i, o) : has('gt-estados-credito.txt', o)),
  GT_FIN_PROGRAMA_SOCIAL: (i, o) => flag(i, o) ?? has('gt-programas-sociales.txt', o),
  GT_FIN_VIVIENDA: (i, o) => has('gt-tenencia-vivienda.txt', o),
  GT_PENAL_ANTECEDENTES: (i, o) => flag(i, o) ?? has('gt-antecedentes.txt', o),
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
  const TYPED = new Set(['GT_L2_FECHA_NACIMIENTO', 'GT_L2_FECHA_EVENTO', 'GT_FIN_DEUDA', 'GT_FIN_INGRESOS', 'GT_FIN_PATRIMONIO', 'GT_FIN_PENSION', 'GT_FIN_REMESAS', 'GT_FIN_TRIBUTARIO'])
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

  // CUIs stay CUIs: thousands of distinct valid inputs give as many distinct valid outputs, the same
  // whether written with spaces or without, born in the same departamento and in a large municipio.
  // The municipio is generalized, so distinctness is checked on the eight assigned digits.
  const cuis = [...new Map(many(() => cuiOf(), 5000).map((c) => [c.slice(0, 8), c])).values()]
  const [compact, withSpaces] = await Promise.all([runMany('GT_CUI', cuis), runMany('GT_CUI', cuis.map(spaced))])
  const invalid = compact.filter((o, k) => !o || !cuiCheck(cuis[k], o)).length
  const bodies = new Set(compact.map((o) => o?.slice(0, 8)))
  const inconsistent = compact.filter((o, k) => o !== withSpaces[k]?.replace(/ /g, '')).length
  if (invalid || bodies.size !== cuis.length || inconsistent) { failures++; console.log(`  ✗ CUI: ${cuis.length} inputs, ${invalid} invalid, ${bodies.size} distinct bodies, ${inconsistent} differ with spaces`) }
  else console.log(`CUI: ${cuis.length} distinct inputs, all valid, ${bodies.size} distinct bodies, the same with spaces`)

  // NITs of every length, K included, through the NIT domain; a CUI in a NIT column masks as a CUI.
  const nits = [...new Set(many(() => nit(int(2, 11), pick(['-', ''])), 5000))]
  const nitOut = await runMany('GT_NIT', nits)
  const nitBad = nitOut.filter((o, k) => !o || !nitCheck(nits[k], o)).length
  const ks = [nits.filter((x) => x.endsWith('K')).length, nitOut.filter((x) => x?.endsWith('K')).length]
  if (nitBad || new Set(nitOut).size !== nits.length || !ks[0] || !ks[1]) { failures++; console.log(`  ✗ NIT: ${nits.length} inputs gave ${new Set(nitOut).size} distinct outputs, ${nitBad} invalid, K ${ks[0]} in and ${ks[1]} out`) }
  else console.log(`NIT: ${nits.length} distinct inputs of 2 to 11 digits, ${new Set(nitOut).size} distinct valid outputs (K: ${ks[0]} in, ${ks[1]} out)`)
  const sample = cuis.slice(0, 200)
  const [asCui, asNit] = await Promise.all([runMany('GT_CUI', sample), runMany('GT_NIT', sample)])
  const differs = asCui.filter((o, k) => o !== asNit[k]).length
  if (differs) { failures++; console.log(`  ✗ a CUI in a NIT column masked differently ${differs} times of 200`) }
  else console.log('NIT: a CUI in a NIT column masks as the CUI does')
}

if (only !== 'algorithms') { verifyClassifiers(); verifyGeneralization() }
if (only !== 'classifiers') await verifyAlgorithms()
console.log(failures ? `\n${failures} problem(s)` : '\nall good')
process.exit(failures ? 1 : 0)
