# Delphix Masking Helper

[English](README.md) · [Português (BR)](README.pt-BR.md) · **Español**

📘 **[Manual de usuario](https://adelbs.github.io/delphix-masking-helper/manual.es.html)** · 📖 **[Referencia de los frameworks](https://adelbs.github.io/delphix-masking-helper/frameworks.es.html)**

Una utilidad para ayudar a configurar proyectos de enmascaramiento con Delphix. Te ayuda a:

- entender cómo funciona cada uno de los 31 frameworks de enmascaramiento;
- probar algoritmos con valores reales, sin ejecutar un job de enmascaramiento;
- probar classifiers antes de implementarlos en Delphix;
- configurar algoritmos complejos con apoyo de IA, en lenguaje natural;
- desarrollar y probar hooks.

Además, trae una colección de políticas de enmascaramiento de varios países, listas para usar
(consulta la [lista más abajo](#colección-de-políticas-de-enmascaramiento)). Cómo usar cada
pantalla está en el [manual de usuario](https://adelbs.github.io/delphix-masking-helper/manual.es.html).

![Un algoritmo Regex Decompose enmascarando un correo escrito, y un classifier probado con una columna descrita en pantalla](docs/demo.gif)

> ### Proyecto independiente, y requiere licencia Delphix activa
>
> **Sin ninguna relación con Delphix.** Este es un proyecto open source independiente. No está
> hecho, respaldado, revisado ni soportado por Delphix ni por sus titulares, y nada aquí es un
> producto oficial. Delphix y los nombres de producto usados aquí son marcas de sus respectivos
> dueños.
>
> **Se requiere una licencia Delphix activa.** Los frameworks de enmascaramiento viven en jars
> licenciados del producto Delphix, que **no** se distribuyen aquí — este proyecto ni los entrega
> ni los sustituye. Ya debes tener derecho a ellos y poder obtener el Masking Devkit (SDK) de
> Delphix, normalmente mediante una licencia activa y tu equipo de cuenta. Coloca quince jars en
> `lib/` — consulta [Cómo funciona](#cómo-funciona) más abajo. Referencia: [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).

## Guía de los frameworks

📖 **[Leer la referencia de los frameworks en línea](https://adelbs.github.io/delphix-masking-helper/frameworks.es.html)** — el mismo contenido de los PDF, en tres idiomas.

O consulta la documentación en PDF, en tres idiomas:

| Idioma | Archivo |
|---|---|
| Español | [`docs/delphix-frameworks-guide.es.pdf`](docs/delphix-frameworks-guide.es.pdf) |
| English | [`docs/delphix-frameworks-guide.en.pdf`](docs/delphix-frameworks-guide.en.pdf) |
| Português (BR) | [`docs/delphix-frameworks-guide.pt-BR.pdf`](docs/delphix-frameworks-guide.pt-BR.pdf) |

## Cómo funciona

La herramienta ejecuta los frameworks reales del plugin de enmascaramiento de Delphix, así que
necesita algunos jars del producto. **No se distribuyen en este repositorio** — son archivos
licenciados de Delphix. Los aportas tú, una sola vez.

1. Solicita a Delphix el **Masking Devkit (SDK)** correspondiente a tu versión del Continuous
   Compliance Engine, a través de tu equipo de cuenta o del portal de soporte. Delphix documenta el
   SDK aquí: [Compliance Algorithm SDK](https://portal.perforce.com/s/article/Compliance-Algorithm-SDK-for-Guidewire-1728062704114).
2. Descomprímelo y copia estos quince jars de `sdkTools/lib/` a [`lib/`](lib/):

| Jar | Jar |
|---|---|
| `delphix-algorithm-plugin-*.jar` | `masking-extensibility-api-*.jar` |
| `jackson-annotations-*.jar` | `jackson-core-*.jar` |
| `jackson-databind-*.jar` | `jackson-datatype-jdk8-*.jar` |
| `jackson-datatype-jsr310-*.jar` | `jackson-module-jsonSchema-*.jar` |
| `guava-*.jar` | `failureaccess-*.jar` |
| `ant-*.jar` | `commons-codec-*.jar` |
| `commons-compiler-*.jar` | `commons-lang-*.jar` |
| `janino-*.jar` | |

Consulta [`lib/README.md`](lib/README.md) para saber para qué sirve cada jar.

## Instalación o actualización

> **Requisitos previos:** Node.js 22+ y Java 11+ instalados, y los jars de Delphix (consulta
> [Cómo funciona](#cómo-funciona)). El script comprueba los dos primeros, pero no los instala; los
> jars van en `lib/` después de instalar — la app muestra cuáles faltan y dónde van.

**macOS / Linux**

```bash
curl -fsSL https://adelbs.github.io/delphix-masking-helper/install.sh | bash
```

**Windows** — en PowerShell, no en el Símbolo del sistema: `irm` es un comando de PowerShell, y
`cmd.exe` responde `'irm' is not recognized`.

```powershell
irm https://adelbs.github.io/delphix-masking-helper/install.ps1 | iex
```

Si falla con `Could not create SSL/TLS secure channel`, PowerShell está negociando TLS 1.0, que
GitHub ya no acepta — Windows antiguos, Server 2016 entre ellos. Ejecuta esto primero, en la
misma ventana, y luego la línea de arriba:

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
```

¿Prefieres leerlo antes de ejecutarlo? Es lo mismo en dos pasos:

```bash
curl -fsSL https://adelbs.github.io/delphix-masking-helper/install.sh -o install.sh
less install.sh && bash install.sh
```

| Comando | Qué hace |
|---|---|
| `dlpx-helper` | arranca y abre el navegador |
| `dlpx-helper stop` | lo detiene |
| `dlpx-helper status` | dice si está funcionando |
| `dlpx-helper version` | muestra la versión instalada |
| `dlpx-helper logs` | sigue el log |
| `dlpx-helper update` | pasa a la release más nueva |
| `dlpx-helper uninstall` | lo quita (pregunta antes) |

> La instalación queda fijada a una release, no a la punta de `main`. Así que, siempre que
> necesites actualizar, ejecuta `dlpx-helper update`.

## Colección de políticas de enmascaramiento

| Política de descubrimiento | Ley | Clases de datos | Classifiers | Algoritmos | Documentación |
|---|---|---|---|---|---|
| [Argentina](presets/argentina-ley-25326/) | Ley 25.326 | 84 | 150 | 130 | [es](presets/argentina-ley-25326/doc.es.pdf) · [en](presets/argentina-ley-25326/doc.en.pdf) · [pt-BR](presets/argentina-ley-25326/doc.pt-BR.pdf) |
| [Belice](presets/belize-dpa-2021/) | Data Protection Act, 2021 | 72 | 126 | 84 | [es](presets/belize-dpa-2021/doc.es.pdf) · [en](presets/belize-dpa-2021/doc.en.pdf) · [pt-BR](presets/belize-dpa-2021/doc.pt-BR.pdf) |
| [Brasil](presets/brazil-lgpd/) | LGPD (Lei 13.709/2018) | 84 | 150 | 156 | [es](presets/brazil-lgpd/doc.es.pdf) · [en](presets/brazil-lgpd/doc.en.pdf) · [pt-BR](presets/brazil-lgpd/doc.pt-BR.pdf) |
| [Chile](presets/chile-ley-21719/) | Ley 21.719 | 73 | 134 | 97 | [es](presets/chile-ley-21719/doc.es.pdf) · [en](presets/chile-ley-21719/doc.en.pdf) · [pt-BR](presets/chile-ley-21719/doc.pt-BR.pdf) |
| [Colombia](presets/colombia-ley-1581/) | Ley 1581 de 2012 | 82 | 145 | 140 | [es](presets/colombia-ley-1581/doc.es.pdf) · [en](presets/colombia-ley-1581/doc.en.pdf) · [pt-BR](presets/colombia-ley-1581/doc.pt-BR.pdf) |
| [Costa Rica](presets/costarica-ley-8968/) | Ley 8968 | 81 | 143 | 168 | [es](presets/costarica-ley-8968/doc.es.pdf) · [en](presets/costarica-ley-8968/doc.en.pdf) · [pt-BR](presets/costarica-ley-8968/doc.pt-BR.pdf) |
| [Ecuador](presets/ecuador-lopdp/) | LOPDP (2021) | 82 | 143 | 107 | [es](presets/ecuador-lopdp/doc.es.pdf) · [en](presets/ecuador-lopdp/doc.en.pdf) · [pt-BR](presets/ecuador-lopdp/doc.pt-BR.pdf) |
| [El Salvador](presets/elsalvador-ley-144/) | Decreto 144 (2024) | 85 | 145 | 105 | [es](presets/elsalvador-ley-144/doc.es.pdf) · [en](presets/elsalvador-ley-144/doc.en.pdf) · [pt-BR](presets/elsalvador-ley-144/doc.pt-BR.pdf) |
| [España](presets/spain-lopdgdd/) | RGPD + LOPDGDD | 83 | 149 | 341 | [es](presets/spain-lopdgdd/doc.es.pdf) · [en](presets/spain-lopdgdd/doc.en.pdf) · [pt-BR](presets/spain-lopdgdd/doc.pt-BR.pdf) |
| [Guatemala](presets/guatemala-decreto-57-2008/) | LAIP (Decreto 57-2008) | 88 | 149 | 150 | [es](presets/guatemala-decreto-57-2008/doc.es.pdf) · [en](presets/guatemala-decreto-57-2008/doc.en.pdf) · [pt-BR](presets/guatemala-decreto-57-2008/doc.pt-BR.pdf) |
| [Jamaica](presets/jamaica-dpa-2020/) | Data Protection Act, 2020 | 74 | 129 | 83 | [es](presets/jamaica-dpa-2020/doc.es.pdf) · [en](presets/jamaica-dpa-2020/doc.en.pdf) · [pt-BR](presets/jamaica-dpa-2020/doc.pt-BR.pdf) |
| [México](presets/mexico-lfpdppp/) | LFPDPPP (2025) | 83 | 155 | 148 | [es](presets/mexico-lfpdppp/doc.es.pdf) · [en](presets/mexico-lfpdppp/doc.en.pdf) · [pt-BR](presets/mexico-lfpdppp/doc.pt-BR.pdf) |
| [Nicaragua](presets/nicaragua-ley-787/) | Ley 787 | 89 | 152 | 157 | [es](presets/nicaragua-ley-787/doc.es.pdf) · [en](presets/nicaragua-ley-787/doc.en.pdf) · [pt-BR](presets/nicaragua-ley-787/doc.pt-BR.pdf) |
| [Panamá](presets/panama-ley-81/) | Ley 81 de 2019 | 76 | 137 | 138 | [es](presets/panama-ley-81/doc.es.pdf) · [en](presets/panama-ley-81/doc.en.pdf) · [pt-BR](presets/panama-ley-81/doc.pt-BR.pdf) |
| [Perú](presets/peru-ley-29733/) | Ley 29733 | 85 | 146 | 119 | [es](presets/peru-ley-29733/doc.es.pdf) · [en](presets/peru-ley-29733/doc.en.pdf) · [pt-BR](presets/peru-ley-29733/doc.pt-BR.pdf) |
| [Portugal](presets/portugal-lei-58-2019/) | RGPD + Lei 58/2019 | 87 | 155 | 299 | [es](presets/portugal-lei-58-2019/doc.es.pdf) · [en](presets/portugal-lei-58-2019/doc.en.pdf) · [pt-BR](presets/portugal-lei-58-2019/doc.pt-BR.pdf) |
| [Reino Unido](presets/uk-gdpr-dpa-2018/) | UK GDPR + DPA 2018 | 73 | 130 | 105 | [es](presets/uk-gdpr-dpa-2018/doc.es.pdf) · [en](presets/uk-gdpr-dpa-2018/doc.en.pdf) · [pt-BR](presets/uk-gdpr-dpa-2018/doc.pt-BR.pdf) |
| [República Dominicana](presets/dominicana-ley-172-13/) | Ley 172-13 | 88 | 149 | 116 | [es](presets/dominicana-ley-172-13/doc.es.pdf) · [en](presets/dominicana-ley-172-13/doc.en.pdf) · [pt-BR](presets/dominicana-ley-172-13/doc.pt-BR.pdf) |
| [Uruguay](presets/uruguay-ley-18331/) | Ley 18.331 | 83 | 143 | 111 | [es](presets/uruguay-ley-18331/doc.es.pdf) · [en](presets/uruguay-ley-18331/doc.en.pdf) · [pt-BR](presets/uruguay-ley-18331/doc.pt-BR.pdf) |

## Compilar localmente

### Clonar y ejecutar

Requisitos previos: Node.js 22+ (el servidor usa el `node:sqlite` nativo), Java 11+ y los jars de
Delphix en `lib/`.

```bash
git clone https://github.com/adelbs/delphix-masking-helper.git
cd delphix-masking-helper
npm install
npm install --prefix frontend
```

```bash
# Desarrollo: Express (puerto 3000) + Vite (puerto 5173) con hot-reload
npm run dev        # http://localhost:5173

# Producción: compila el frontend y arranca Express
npm start          # http://localhost:3000

# Solo compilar el frontend
npm run build

# Tipos, lint, catálogo de las políticas y build — ejecútalo antes de abrir un PR
npm run check
```

El servidor Node expone una API REST y delega toda operación de enmascaramiento en
`AlgorithmRunner.jar`. El frontend React lo sirve Vite en desarrollo y Express en producción.

### AlgorithmRunner

`java-runner/AlgorithmRunner.java` es un proceso Java de vida corta (uno por petición) que:

1. recibe JSON por stdin con `command`, `framework`, `config`, `input` y `key`;
2. instancia la clase del framework mediante reflection;
3. aplica la configuración con `ComponentConfigurator.applyConfiguration`;
4. construye un `ComponentService` mínimo, con un `CryptoService` derivado de la clave;
5. llama a `setup()` de forma recursiva, luego `validate()` y luego `mask(input)`;
6. devuelve el resultado como JSON por stdout.

Para recompilarlo después de cambiar `AlgorithmRunner.java`:

```bash
cd java-runner
javac --release 11 -cp "$(ls ../lib/*.jar | tr '\n' ':')" AlgorithmRunner.java
jar cfe AlgorithmRunner.jar AlgorithmRunner *.class
```

El `--release 11` importa: el jar se versiona y nada lo recompila en la máquina que instala la
herramienta, así que este bytecode es el que ejecuta todo usuario. Sin la bandera, quien esté en un
Java más antiguo que el tuyo choca con `UnsupportedClassVersionError` en su primera operación de
enmascaramiento.

### Documentación

| Qué | Fuente | Cómo generarla |
|---|---|---|
| Guía de los frameworks (PDF) | `docs/src/guide.<idioma>.html` | `./docs/build.sh` (todos) o `./docs/build.sh pt-BR es` |
| Sitio web, con el manual de usuario | `docs/site-content.mjs`, `docs/src/manual.<idioma>.html` | `node docs/build-site.mjs` (`build.sh` también lo ejecuta) |
| Capturas del manual | la app en marcha, con una base sin datos tuyos | `MANUAL_URL=http://localhost:3100 node docs/capture-manual.mjs` |
| `demo.gif` | la app en marcha | `node docs/record-demo.mjs` |

Los PDF se generan con Chrome headless y fuentes de macOS (Iowan Old Style, Seravek, Menlo) —
genéralos en un Mac para mantener la tipografía. El HTML del sitio se genera: edita las fuentes,
nunca las páginas. Los comentarios al comienzo de `capture-manual.mjs` y `record-demo.mjs` dicen
qué espera encontrar cada uno en la app.

### Políticas de enmascaramiento

Cada política vive en `presets/<id>/`, generada por un `build.mjs` y comprobada por un `verify.mjs`.
`presets/verify-all.sh` comprueba todas, o las que elijas, y `npm run presets:catalog` regenera el
catálogo después de cualquier cambio. [`presets/README.md`](presets/README.md) explica el formato y
cómo escribir una política nueva.

## Cómo contribuir

Las contribuciones son bienvenidas — correcciones, mejoras en la interfaz, documentación y
políticas para otros países.

1. **Abre un [issue](https://github.com/adelbs/delphix-masking-helper/issues)** para informar de un
   error o para discutir una idea antes de un trabajo grande. En un error, indica la versión
   (`dlpx-helper version`), el sistema operativo y lo que esperabas ver.
2. **Haz un fork, crea un branch y abre un pull request** contra `main`, explicando qué cambia y
   por qué. Ejecuta `npm run check` antes.
3. **Mantén los tres idiomas.** La interfaz, los README, la guía de los frameworks y el manual
   existen en inglés, portugués y español, con el mismo contenido. Un mensaje nuevo de la interfaz
   va a los tres catálogos de `frontend/src/lib/i18n/messages/`.
4. **Nada de Delphix en el repositorio.** Los jars del producto tienen licencia y quedan fuera de
   git; no incluyas archivos sacados de ellos ni del producto.
5. **Las políticas nuevas** siguen la lista de [`presets/README.md`](presets/README.md) y traen su
   documentación en los tres idiomas.

Al contribuir, aceptas licenciar tu contribución bajo la misma licencia del proyecto.

## Licencia

[Mozilla Public License 2.0](LICENSE). Las modificaciones a los archivos de este proyecto siguen
abiertas; puedes combinarlo con código bajo otras licencias. Los jars de Delphix que carga en
tiempo de ejecución no están cubiertos por esta licencia y no se distribuyen aquí.

**Marcas y vinculación.** Delphix, Delphix Continuous Compliance y los demás nombres de producto
citados aquí son marcas de sus respectivos dueños. Este proyecto es independiente: no tiene
vinculación con ellos, no está respaldado ni soportado por ellos, y usarlo no concede ningún
derecho sobre el software de Delphix que carga.
