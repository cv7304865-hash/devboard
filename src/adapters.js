import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

/**
 * Adaptadores de ingesta. Cada fuente implementa la misma interfaz:
 * recibe la fila de `sources` y devuelve un array de ofertas sin normalizar.
 *
 * Añadir un portal nuevo consiste en escribir un adaptador y una fila en `sources`.
 */
export const adapters = {
  /** Lee un JSON local. `source.url` es el nombre del archivo dentro de /fixtures. */
  async fixtures(source) {
    const raw = await readFile(join(fixturesDir, source.url), 'utf8');
    return JSON.parse(raw);
  },

  /** Descarga un feed JSON remoto con timeout para no bloquear el worker. */
  async http(source) {
    const response = await fetch(source.url, {
      signal: AbortSignal.timeout(10_000),
      headers: { accept: 'application/json', 'user-agent': 'DevBoard-Ingest/1.0' },
    });
    if (!response.ok) throw new Error(`La fuente respondió ${response.status}`);
    return response.json();
  },
};
