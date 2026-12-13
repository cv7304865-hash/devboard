let token = sessionStorage.getItem('db_token');

export class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.message ?? 'Error de red');
    this.status = status;
    this.code = payload?.code ?? 'unknown';
  }
}

export function setToken(value) {
  token = value;
  if (value) sessionStorage.setItem('db_token', value);
  else sessionStorage.removeItem('db_token');
}

export const getToken = () => token;

export async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) throw new ApiError(response.status, json?.error);
  return json;
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body }),
  delete: (path) => request(path, { method: 'DELETE' }),
};
