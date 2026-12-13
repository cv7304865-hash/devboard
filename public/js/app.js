import { api, ApiError, getToken, setToken } from './api.js';

/* ------------------------------------------------------------------ */
/* DOM helpers                                                         */
/* ------------------------------------------------------------------ */

const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
};

const clear = (el) => {
  el.replaceChildren();
  return el;
};

function toast(message, type = 'info') {
  const node = h('div', { class: `toast toast--${type}`, role: 'status' }, message);
  document.getElementById('toasts').append(node);
  setTimeout(() => {
    node.classList.add('toast--out');
    setTimeout(() => node.remove(), 250);
  }, 3200);
}

const root = document.getElementById('app');

const state = {
  user: null,
  filters: { q: '', remote: false, seniority: '', tech: '', minSalary: '', sort: 'recent' },
  page: 1,
  jobs: [],
  meta: { page: 1, pages: 1, total: 0, hasNext: false },
  facets: null,
  searches: [],
  sources: [],
};

const refs = { list: null, sidebar: null };

/* ------------------------------------------------------------------ */
/* Formato                                                             */
/* ------------------------------------------------------------------ */

const money = (value) => (value ? `${Math.round(value / 1000)}k` : '—');

function salaryLabel(job) {
  const { min, max, currency } = job.salary;
  if (!min && !max) return 'Salario no publicado';
  const symbol = currency === 'EUR' ? '€' : currency;
  if (min && max) return `${money(min)} – ${money(max)} ${symbol}`;
  return `${money(min ?? max)} ${symbol}`;
}

function relativeDate(value) {
  const diff = Date.now() - new Date(value).getTime();
  const days = Math.floor(diff / 86_400_000);
  if (days <= 0) return 'hoy';
  if (days === 1) return 'ayer';
  if (days < 30) return `hace ${days} d`;
  return new Date(value).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
}

const SENIORITY = ['junior', 'mid', 'senior', 'lead'];

/* ------------------------------------------------------------------ */
/* Autenticación                                                       */
/* ------------------------------------------------------------------ */

function renderAuth() {
  let mode = 'login';
  const panel = h('div', { class: 'auth__panel' });

  const pitch = h(
    'section',
    { class: 'auth__pitch' },
    h('div', { class: 'brand' }, h('span', { class: 'brand__logo' }, '◆'), 'DevBoard'),
    h(
      'div',
      {},
      h('h1', {}, 'Todas las ofertas tech. Un solo sitio.'),
      h('p', {}, 'Ingesta de varias fuentes, deduplicación automática y búsqueda full-text con ranking: el título pesa más que la descripción.'),
      h(
        'ul',
        { class: 'auth__features' },
        h('li', {}, 'Búsqueda FTS5 con prefijos y bm25 ponderado'),
        h('li', {}, 'Deduplicación por huella entre portales distintos'),
        h('li', {}, 'Alertas con cursor: solo lo nuevo desde tu última visita'),
        h('li', {}, 'Worker de sincronización y API para dispararla a mano'),
      ),
    ),
    h('p', { class: 'small muted' }, 'Proyecto de portafolio · Node.js + Express + SQLite FTS5'),
  );

  function form() {
    const isLogin = mode === 'login';
    const error = h('p', { class: 'form-error hidden' });
    const name = h('input', { class: 'input', placeholder: 'Tu nombre', autocomplete: 'name' });
    const email = h('input', { class: 'input', type: 'email', placeholder: 'tu@email.com', autocomplete: 'email', required: true });
    const password = h('input', {
      class: 'input',
      type: 'password',
      placeholder: 'Mínimo 8 caracteres',
      autocomplete: isLogin ? 'current-password' : 'new-password',
      required: true,
    });
    const submit = h('button', { class: 'btn btn--primary', type: 'submit' }, isLogin ? 'Entrar' : 'Crear cuenta');

    panel.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('h2', {}, isLogin ? 'Bienvenido de nuevo' : 'Crea tu cuenta'),
        h('p', { class: 'card__subtitle' }, isLogin ? 'Tus búsquedas y alertas.' : 'Empieza a filtrar ofertas en segundos.'),
        h(
          'form',
          {
            class: 'form',
            onsubmit: async (event) => {
              event.preventDefault();
              error.classList.add('hidden');
              submit.disabled = true;
              try {
                const { data } = await api.post(isLogin ? '/api/v1/auth/login' : '/api/v1/auth/register', {
                  email: email.value.trim(),
                  password: password.value,
                  ...(isLogin ? {} : { name: name.value.trim() }),
                });
                setToken(data.token);
                state.user = data.user;
                await boot();
              } catch (err) {
                error.textContent = err.message;
                error.classList.remove('hidden');
                submit.disabled = false;
              }
            },
          },
          !isLogin && h('div', { class: 'field' }, h('label', {}, 'Nombre'), name),
          h('div', { class: 'field' }, h('label', {}, 'Email'), email),
          h('div', { class: 'field' }, h('label', {}, 'Contraseña'), password),
          error,
          submit,
        ),
        h(
          'p',
          { class: 'switch' },
          isLogin ? '¿No tienes cuenta? ' : '¿Ya tienes cuenta? ',
          h(
            'button',
            {
              class: 'link-btn',
              type: 'button',
              onclick: () => {
                mode = isLogin ? 'register' : 'login';
                form();
              },
            },
            isLogin ? 'Regístrate' : 'Inicia sesión',
          ),
        ),
        isLogin && h('p', { class: 'demo-hint' }, 'Demo: ', h('code', {}, 'demo@devboard.dev'), ' · ', h('code', {}, 'demo1234')),
      ),
    );
    (isLogin ? email : name).focus();
  }

  root.replaceChildren(h('div', { class: 'auth' }, pitch, panel));
  form();
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

function renderShell() {
  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Busca por puesto, tecnología o empresa… (p. ej. react remote)',
    value: state.filters.q,
    oninput: debounce((event) => {
      state.filters.q = event.target.value.trim();
      state.page = 1;
      loadJobs();
    }, 280),
  });

  refs.sidebar = h('aside', { class: 'sidebar' });
  refs.list = h('section', { class: 'results' });

  root.replaceChildren(
    h(
      'div',
      {},
      h(
        'header',
        { class: 'header' },
        h('div', { class: 'brand' }, h('span', { class: 'brand__logo' }, '◆'), 'DevBoard'),
        h('div', { class: 'header__search' }, searchInput),
        h('div', { class: 'spacer' }),
        h(
          'div',
          { class: 'header__user' },
          h('span', { class: 'small muted' }, state.user?.name ?? ''),
          h('button', { class: 'btn btn--ghost btn--sm', onclick: logout }, 'Salir'),
        ),
      ),
      h('div', { class: 'layout' }, refs.sidebar, refs.list),
    ),
  );

  renderSidebar();
}

async function logout() {
  setToken(null);
  state.user = null;
  renderAuth();
}

/* ------------------------------------------------------------------ */
/* Sidebar: filtros, alertas y fuentes                                 */
/* ------------------------------------------------------------------ */

function renderSidebar() {
  if (!refs.sidebar) return;

  const remote = h('input', {
    type: 'checkbox',
    checked: state.filters.remote,
    onchange: (event) => {
      state.filters.remote = event.target.checked;
      state.page = 1;
      loadJobs();
    },
  });

  const seniority = h(
    'select',
    {
      class: 'select',
      onchange: (event) => {
        state.filters.seniority = event.target.value;
        state.page = 1;
        loadJobs();
      },
    },
    h('option', { value: '' }, 'Cualquier nivel'),
    SENIORITY.map((level) => h('option', { value: level, selected: state.filters.seniority === level }, level)),
  );

  const tech = h('input', {
    class: 'input',
    placeholder: 'react, go, kubernetes…',
    value: state.filters.tech,
    onchange: (event) => {
      state.filters.tech = event.target.value.trim().toLowerCase();
      state.page = 1;
      loadJobs();
    },
  });

  const salary = h('input', {
    class: 'input',
    type: 'number',
    min: '0',
    step: '5000',
    placeholder: 'Salario mínimo (€)',
    value: state.filters.minSalary,
    onchange: (event) => {
      state.filters.minSalary = event.target.value;
      state.page = 1;
      loadJobs();
    },
  });

  const filterPanel = h(
    'div',
    { class: 'panel' },
    h('div', { class: 'panel__head' }, h('h2', {}, 'Filtros'), h('span', { class: 'spacer' }), h(
      'button',
      {
        class: 'icon-btn',
        title: 'Limpiar filtros',
        onclick: () => {
          state.filters = { q: '', remote: false, seniority: '', tech: '', minSalary: '', sort: 'recent' };
          state.page = 1;
          renderShell();
          loadJobs();
        },
      },
      '↺',
    )),
    h('label', { class: 'check' }, remote, 'Solo remoto'),
    h('div', { class: 'field' }, h('label', {}, 'Nivel'), seniority),
    h('div', { class: 'field' }, h('label', {}, 'Tecnología'), tech),
    h('div', { class: 'field' }, h('label', {}, 'Salario'), salary),
    state.facets &&
      h(
        'div',
        { class: 'tags' },
        state.facets.tags.slice(0, 8).map((tag) =>
          h(
            'button',
            {
              class: 'tag',
              style: { cursor: 'pointer' },
              onclick: () => {
                state.filters.tech = tag.name;
                state.page = 1;
                renderSidebar();
                loadJobs();
              },
            },
            `${tag.name} · ${tag.count}`,
          ),
        ),
      ),
  );

  const nameInput = h('input', { class: 'input', placeholder: 'Nombre de la alerta' });
  const searchesPanel = h(
    'div',
    { class: 'panel' },
    h('div', { class: 'panel__head' }, h('h2', {}, 'Alertas'), h('span', { class: 'spacer' }), h('span', { class: 'small muted' }, `${state.searches.length}`)),
    h(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          if (!nameInput.value.trim()) return;
          try {
            await api.post('/api/v1/searches', { name: nameInput.value.trim(), filters: currentFilters() });
            nameInput.value = '';
            toast('Alerta guardada', 'success');
            await loadSearches();
            renderSidebar();
          } catch (error) {
            toast(error.message, 'error');
          }
        },
      },
      h('div', { class: 'row' }, nameInput, h('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Guardar')),
    ),
    ...(state.searches.length
      ? state.searches.map((search) =>
          h(
            'div',
            { class: 'search-item', onclick: () => runSearch(search) },
            h(
              'div',
              { class: 'search-item__name' },
              search.name,
              search.newMatches > 0 ? h('span', { class: 'pill pill--count' }, `${search.newMatches} nuevas`) : null,
              h('span', { class: 'spacer' }),
              h(
                'button',
                {
                  class: 'icon-btn',
                  title: 'Eliminar alerta',
                  onclick: async (event) => {
                    event.stopPropagation();
                    try {
                      await api.delete(`/api/v1/searches/${search.id}`);
                      await loadSearches();
                      renderSidebar();
                    } catch (error) {
                      toast(error.message, 'error');
                    }
                  },
                },
                '×',
              ),
            ),
            h('div', { class: 'search-item__filters' }, describeFilters(search.filters)),
          ),
        )
      : [h('p', { class: 'small muted' }, 'Guarda la búsqueda actual para recibir solo lo nuevo.')]),
  );

  const syncButton = h('button', { class: 'btn btn--sm btn--block' }, '↻ Sincronizar fuentes');
  syncButton.addEventListener('click', async () => {
    syncButton.disabled = true;
    syncButton.textContent = 'Sincronizando…';
    try {
      const { data } = await api.post('/api/v1/admin/sync');
      toast(`Ingesta: ${data.inserted} nuevas · ${data.skipped} duplicadas`, data.errors ? 'error' : 'success');
      await Promise.all([loadJobs(), loadSearches(), loadSources()]);
      renderSidebar();
    } catch (error) {
      toast(error.message, 'error');
      syncButton.disabled = false;
      syncButton.textContent = '↻ Sincronizar fuentes';
    }
  });

  const sourcesPanel = h(
    'div',
    { class: 'panel' },
    h('h2', {}, 'Fuentes'),
    ...state.sources.map((source) =>
      h(
        'div',
        { class: 'row', title: source.last_status ?? '' },
        h('span', { class: 'small truncate', style: { flex: 1 } }, source.name),
        h('span', { class: 'tag' }, `${source.jobs}`),
      ),
    ),
    syncButton,
  );

  clear(refs.sidebar).append(filterPanel, searchesPanel, sourcesPanel);
}

function currentFilters() {
  return {
    q: state.filters.q,
    remote: state.filters.remote,
    ...(state.filters.seniority ? { seniority: state.filters.seniority } : {}),
    ...(state.filters.tech ? { tech: state.filters.tech } : {}),
    ...(state.filters.minSalary ? { minSalary: Number(state.filters.minSalary) } : {}),
  };
}

function describeFilters(filters) {
  return (
    [
      filters.q ? `“${filters.q}”` : null,
      filters.remote ? 'remoto' : null,
      filters.seniority ?? null,
      filters.tech ?? null,
      filters.minSalary ? `≥ ${money(filters.minSalary)}€` : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'Sin filtros'
  );
}

/* ------------------------------------------------------------------ */
/* Resultados                                                          */
/* ------------------------------------------------------------------ */

function renderResults() {
  if (!refs.list) return;

  const sort = h(
    'select',
    {
      class: 'select',
      style: { width: 'auto' },
      onchange: (event) => {
        state.filters.sort = event.target.value;
        state.page = 1;
        loadJobs();
      },
    },
    [
      ['recent', 'Más recientes'],
      ['salary', 'Mejor salario'],
      ['relevance', 'Relevancia'],
    ].map(([value, label]) => h('option', { value, selected: state.filters.sort === value }, label)),
  );

  const cards = state.jobs.map((job) =>
    h(
      'article',
      { class: 'job-card', tabindex: 0, onclick: () => openJob(job), onkeydown: (event) => event.key === 'Enter' && openJob(job) },
      h(
        'div',
        { class: 'job-card__top' },
        h('span', { class: 'job-card__title' }, job.title),
        h('span', { class: 'job-card__company' }, `· ${job.company}`),
        h('span', { class: 'spacer' }),
        h('span', { class: 'small muted' }, relativeDate(job.posted_at)),
      ),
      h(
        'div',
        { class: 'job-card__meta' },
        h('span', {}, job.location),
        job.remote ? h('span', { class: 'pill pill--remote' }, 'Remoto') : null,
        h('span', { class: 'pill pill--seniority' }, job.seniority),
        h('span', { class: 'pill pill--salary' }, salaryLabel(job)),
      ),
      h('div', { class: 'tags' }, job.tags.slice(0, 6).map((tag) => h('span', { class: 'tag' }, tag))),
    ),
  );

  clear(refs.list).append(
    h(
      'div',
      { class: 'results__head' },
      h('strong', {}, `${state.meta.total} ofertas`),
      h('span', { class: 'small muted' }, state.filters.q ? `para “${state.filters.q}”` : ''),
      h('span', { class: 'spacer' }),
      sort,
    ),
    ...(cards.length ? cards : [h('div', { class: 'empty' }, 'No hay ofertas con estos filtros. Prueba a quitar alguno.')]),
    h(
      'div',
      { class: 'pager' },
      h(
        'button',
        {
          class: 'btn btn--sm',
          disabled: state.page <= 1,
          onclick: () => {
            state.page -= 1;
            loadJobs();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          },
        },
        '← Anterior',
      ),
      h('span', { class: 'small muted' }, `Página ${state.meta.page} de ${state.meta.pages}`),
      h(
        'button',
        {
          class: 'btn btn--sm',
          disabled: !state.meta.hasNext,
          onclick: () => {
            state.page += 1;
            loadJobs();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          },
        },
        'Siguiente →',
      ),
    ),
  );
}

/* ------------------------------------------------------------------ */
/* Detalle de oferta                                                   */
/* ------------------------------------------------------------------ */

function openModal(content) {
  const overlay = h('div', { class: 'overlay' }, h('div', { class: 'modal' }, content));
  const close = () => overlay.remove();
  overlay.addEventListener('click', (event) => event.target === overlay && close());
  document.addEventListener(
    'keydown',
    function onKey(event) {
      if (event.key === 'Escape') {
        close();
        document.removeEventListener('keydown', onKey);
      }
    },
  );
  document.body.append(overlay);
  return close;
}

async function openJob(job) {
  try {
    const { data } = await api.get(`/api/v1/jobs/${job.id}`);
    const detail = data.job;
    const close = openModal([
      h(
        'div',
        { class: 'modal__head' },
        h('div', {}, h('h2', {}, detail.title), h('p', { class: 'small muted' }, `${detail.company} · ${detail.location}`)),
        h('span', { class: 'spacer' }),
        h('button', { class: 'icon-btn', onclick: () => close?.() }, '×'),
      ),
      h(
        'div',
        { class: 'row' },
        detail.remote ? h('span', { class: 'pill pill--remote' }, 'Remoto') : null,
        h('span', { class: 'pill pill--seniority' }, detail.seniority),
        h('span', { class: 'pill pill--salary' }, salaryLabel(detail)),
        h('span', { class: 'small muted' }, `Publicada ${relativeDate(detail.posted_at)}`),
      ),
      h('div', { class: 'tags' }, detail.tags.map((tag) => h('span', { class: 'tag' }, tag))),
      h('div', { class: 'modal__section' }, h('h3', {}, 'Descripción'), h('p', {}, detail.description || 'Sin descripción.')),
      h(
        'div',
        { class: 'modal__section' },
        h('h3', {}, 'Fuente'),
        h('p', { class: 'small muted' }, `${data.source} · ${new URL(detail.url).hostname}`),
      ),
      h('a', { class: 'btn btn--primary', href: detail.url, target: '_blank', rel: 'noreferrer' }, 'Ver oferta original ↗'),
      data.related.length > 0 &&
        h('div', { class: 'modal__section' }, h('h3', {}, `Más de ${detail.company}`), ...data.related.map((item) => h('p', { class: 'small' }, `${item.title} · ${item.location}`))),
    ].filter(Boolean));
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Alertas: digest                                                     */
/* ------------------------------------------------------------------ */

async function runSearch(search) {
  try {
    const { data } = await api.post(`/api/v1/searches/${search.id}/run`);
    await loadSearches();
    renderSidebar();

    openModal([
      h(
        'div',
        { class: 'modal__head' },
        h('div', {}, h('h2', {}, search.name), h('p', { class: 'small muted' }, describeFilters(search.filters))),
      ),
      data.total === 0
        ? h('div', { class: 'empty' }, 'No hay ofertas nuevas desde tu última visita.')
        : h('p', { class: 'small muted' }, `${data.total} nuevas · mostrando ${data.shown}`),
      ...data.jobs.map((job) =>
        h(
          'article',
          { class: 'job-card', onclick: () => openJob(job) },
          h('div', { class: 'job-card__top' }, h('span', { class: 'job-card__title' }, job.title), h('span', { class: 'job-card__company' }, `· ${job.company}`)),
          h('div', { class: 'job-card__meta' }, h('span', {}, job.location), job.remote ? h('span', { class: 'pill pill--remote' }, 'Remoto') : null, h('span', { class: 'pill pill--salary' }, salaryLabel(job))),
        ),
      ),
      h('button', { class: 'btn', onclick: (event) => event.target.closest('.overlay').remove() }, 'Cerrar'),
    ].filter(Boolean));
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Carga de datos                                                      */
/* ------------------------------------------------------------------ */

async function loadJobs() {
  const params = new URLSearchParams({ page: String(state.page), limit: '12' });
  if (state.filters.q) params.set('q', state.filters.q);
  if (state.filters.remote) params.set('remote', 'true');
  if (state.filters.seniority) params.set('seniority', state.filters.seniority);
  if (state.filters.tech) params.set('tech', state.filters.tech);
  if (state.filters.minSalary) params.set('minSalary', state.filters.minSalary);
  if (state.filters.sort) params.set('sort', state.filters.sort);

  const response = await api.get(`/api/v1/jobs?${params}`);
  state.jobs = response.data;
  state.meta = response.meta;
  state.facets = response.facets;
  renderResults();
}

async function loadSearches() {
  const { data } = await api.get('/api/v1/searches');
  state.searches = data;
}

async function loadSources() {
  const { data } = await api.get('/api/v1/admin/sources');
  state.sources = data;
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

function handleError(error) {
  if (error instanceof ApiError && error.status === 401) {
    setToken(null);
    state.user = null;
    return renderAuth();
  }
  console.error(error);
  toast(error.message ?? 'Algo ha fallado', 'error');
}

async function boot() {
  if (!getToken()) return renderAuth();
  try {
    await Promise.all([loadSearches(), loadSources()]);
    const { data } = await api.get('/api/v1/auth/me');
    state.user = data.user;
    renderShell();
    await loadJobs();
  } catch (error) {
    handleError(error);
  }
}

function debounce(fn, wait) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

boot();
