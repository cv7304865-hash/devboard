/**
 * Convierte texto libre del usuario en una consulta FTS5 segura.
 * Evita errores de sintaxis (comillas, operadores, paréntesis) y limita
 * el número de términos para que una búsqueda no se vuelva un escaneo masivo.
 */
const MAX_TERMS = 8;
const MIN_TERM_LENGTH = 2;

export function toMatchQuery(raw) {
  const terms = String(raw ?? '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}+#.]+/u)
    .map((term) => term.replace(/^[.+#]+|[.+#]+$/g, ''))
    .filter((term) => term.length >= MIN_TERM_LENGTH)
    .slice(0, MAX_TERMS);

  if (terms.length === 0) return null;

  return terms.map((term) => `"${term.replaceAll('"', '""')}"*`).join(' AND ');
}

/** Escapa comodines de LIKE para búsquedas por etiqueta. */
export const escapeLike = (value) => String(value).replace(/[%_\\]/g, (char) => `\\${char}`);
