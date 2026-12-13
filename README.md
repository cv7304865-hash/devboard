# DevBoard — agregador de ofertas tech con búsqueda full-text

Aplicación full-stack que ingesta ofertas desde varias fuentes, las normaliza y
deduplica, las indexa en SQLite FTS5 y las expone con búsqueda ponderada, filtros,
facetas y alertas guardadas con digest incremental. Node.js + Express + SQLite, con
un frontend en JavaScript nativo servido por la misma API.

> Proyecto de portafolio. Todo el código es propio y ejecutable con `npm start`.

## Demo rápida

```bash
npm install
npm run seed     # 2 fuentes + 26 ofertas (una duplicada entre portales)
npm start        # http://localhost:3003
```

Credenciales: `demo@devboard.dev` / `demo1234`.

La primera vez que se arranca sin datos, el servidor sincroniza las fuentes
automáticamente y repite la ingesta cada 30 minutos (`SYNC_INTERVAL_MS`).

## Funcionalidades

- **Ingesta multi-fuente**: adaptadores intercambiables (`fixtures` y `http`) tras una
  interfaz común. Añadir un portal es escribir un adaptador y una fila en `sources`.
- **Normalización y validación** con Zod: cada oferta se valida de forma individual; un
  registro corrupto se descarta y se contabiliza sin abortar la sincronización completa.
- **Deduplicación entre portales** por huella SHA-256 de `título + empresa + ubicación`
  normalizados (sin acentos, minúsculas, solo alfanumérico). La misma vacante publicada
  en dos portales se inserta una sola vez.
- **Búsqueda full-text con FTS5**: `bm25` ponderado (título ×5, tags ×3, empresa ×2,
  descripción ×1), prefijos (`kubern*`), tolerancia a acentos y saneamiento de la
  sintaxis que escribe el usuario.
- **Filtros combinables**: remoto, nivel, tecnología y salario mínimo, con orden por
  relevancia, fecha o salario. Facetas calculadas con `json_each` sobre los tags.
- **Alertas guardadas** con contador de coincidencias nuevas y **digest incremental**
  mediante un cursor `rowid` monótono: cada ejecución devuelve solo lo ingerido desde
  la anterior, sin depender del reloj ni duplicar resultados.
- **Caché TTL** de búsquedas con invalidación al ingerir (`X-Cache: HIT/MISS`),
  visible en `/api/v1/health`.
- **Frontend SPA** sin build: login, listado con facetas, panel de filtros, detalle en
  modal, creación/ejecución/borrado de alertas y botón de sincronización manual.
- **API REST versionada** (`/api/v1`), errores homogéneos, autenticación JWT y
  cabeceras de seguridad con Helmet (CSP estricta).

## Stack

| Capa | Tecnología |
| --- | --- |
| Runtime | Node.js 24+ (módulos ESM) |
| API | Express 4, Zod, Helmet (CSP estricta) |
| Persistencia | SQLite nativo (`node:sqlite`) + FTS5, migraciones versionadas |
| Auth | JWT (HS256), scrypt para contraseñas |
| Frontend | JavaScript ESM, DOM nativo, CSS propio (0 dependencias) |
| Tests | `node:test` + `fetch` (19 tests de integración) |
| Infra | Dockerfile multi-stage no-root + healthcheck |

## Arquitectura

```
src/
  app.js              composición de Express: seguridad, rutas, estáticos, errores
  server.js           arranque, sincronización periódica y apagado limpio
  config.js           configuración + carga de .env nativa
  db.js               conexión, esquema, migraciones y huella de deduplicación
  auth.js             scrypt, JWT y middleware de autenticación
  adapters.js         adaptadores de ingesta (fixtures, http)
  ingest.js           validación, normalización, dedupe y escritura transaccional
  search.js           consulta FTS5 + bm25, filtros, facetas y cursor
  lib/fts.js          saneamiento de la query y construcción del MATCH
  lib/cache.js        caché TTL con métricas de aciertos
  lib/http.js         HttpError, validación Zod, paginación, error handler
  routes/             auth · jobs · searches · admin
fixtures/             feeds JSON de ejemplo (Portal Alpha y Portal Beta)
public/
  js/api.js           cliente HTTP con manejo de token y errores
  js/app.js           SPA: filtros, resultados, detalle y alertas
tests/                19 tests de integración contra un servidor real
```

### Decisiones de diseño

- **Una sola consulta para listar y para el digest**: `searchJobs` recibe filtros y un
  cursor opcional; así la semántica de "coincidencias nuevas" es idéntica a la del
  listado y no hay dos implementaciones que se desincronicen.
- **Cursor `rowid` en vez de timestamps**: dos ingestas en el mismo milisegundo no se
  pierden ni se repiten. `last_rowid` se avanza a `MAX(rowid)` tras cada ejecución.
- **Dedupe por huella normalizada**, no por `external_id`: el mismo `external_id` en dos
  portales distintos representa la misma oferta y debe descartarse.
- **Transacción única por fuente**: ofertas e índice FTS se escriben juntos; si algo
  falla, no queda índice huérfano ni ofertas sin buscar.
- **bm25 con pesos**: el título y los tags describen mejor la vacante que la descripción;
  ponderarlos evita que un "react" mencionado de pasada gane a un puesto de frontend.
- **Sin ORM ni framework de frontend**: SQL explícito, arranque instantáneo y cero
  dependencias nativas.

## API

| Método | Ruta | Descripción |
| --- | --- | --- |
| POST | `/api/v1/auth/register` | Crea usuario y devuelve token |
| POST | `/api/v1/auth/login` | Login (JWT, 12 h) |
| GET | `/api/v1/auth/me` | Perfil autenticado |
| GET | `/api/v1/jobs` | Búsqueda con `q`, `remote`, `seniority`, `tech`, `minSalary`, `sort`, `page`, `limit` |
| GET | `/api/v1/jobs/:id` | Detalle + ofertas relacionadas de la empresa |
| GET | `/api/v1/searches` | Alertas del usuario con coincidencias nuevas |
| POST | `/api/v1/searches` | Crea alerta con filtros guardados |
| POST | `/api/v1/searches/:id/run` | Digest incremental y avance del cursor |
| DELETE | `/api/v1/searches/:id` | Borra la alerta |
| GET | `/api/v1/admin/sources` | Estado y recuento por fuente |
| POST | `/api/v1/admin/sync` | Ingesta manual (todas o `{ sourceId }`) |
| GET | `/api/v1/health` | Métricas: ofertas, última sync, caché |

Ejemplo:

```bash
TOKEN=$(curl -s localhost:3003/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"demo@devboard.dev","password":"demo1234"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).data.token')

curl -s "localhost:3003/api/v1/jobs?q=react&remote=true&sort=relevance" \
  -H "authorization: Bearer $TOKEN"
```

## Tests

```bash
npm test
```

Cubren registro/login, ingesta de dos fuentes con deduplicación entre portales,
idempotencia de la sincronización, búsqueda full-text, ranking bm25, prefijos,
consultas FTS malformadas, filtros combinados, facetas y paginación, detalle y
relacionadas, alertas con digest incremental, aislamiento entre usuarios, validación
y healthcheck.

## Docker

```bash
docker build -t devboard .
docker run -p 3003:3003 -e JWT_SECRET=... -e NODE_ENV=production devboard
```

## Qué mejoraría en producción

- Worker separado (cola) para la ingesta y límites por dominio; hoy comparte proceso.
- Roles reales de administrador para `/admin/*` (ahora basta con estar autenticado).
- Búsqueda híbrida (FTS + embeddings) y sinónimos por stack.
- Envío real de digests por email con plantillas y unsubscribe.
- Tests E2E de UI (Playwright) y métricas/trazas del worker de ingesta.
