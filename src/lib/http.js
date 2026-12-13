export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

export function parse(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new HttpError(
      422,
      'validation_error',
      'Datos inválidos',
      result.error.issues.map((issue) => ({ field: issue.path.join('.') || '(root)', message: issue.message })),
    );
  }
  return result.data;
}

export const ok = (res, data, status = 200) => res.status(status).json({ data });

export function paginated(rows, total, page, limit) {
  return {
    data: rows,
    meta: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)), hasNext: page * limit < total },
  };
}

export function pagination(query, defaultLimit = 20, maxLimit = 50) {
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit ?? String(defaultLimit), 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

export function errorHandler(logger = console) {
  // eslint-disable-next-line no-unused-vars
  return (error, req, res, next) => {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'JSON no válido' } });
    }
    logger.error({ err: error, path: req.path }, 'unhandled_error');
    return res.status(500).json({ error: { code: 'internal_error', message: 'Error interno' } });
  };
}

export function notFound(req, res) {
  res.status(404).json({ error: { code: 'not_found', message: `No existe ${req.method} ${req.path}` } });
}
