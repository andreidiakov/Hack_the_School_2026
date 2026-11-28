const TOKEN_KEY = 'hh_token';

export const token = {
  get() {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  set(value) {
    try {
      if (value) localStorage.setItem(TOKEN_KEY, value);
      else localStorage.removeItem(TOKEN_KEY);
    } catch { /* приватный режим */ }
  },
};

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const t = token.get();
  if (t) headers.Authorization = 'Bearer ' + t;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch('/api' + path, { method, headers, body: payload });
  } catch {
    throw new Error('Сервер недоступен. Проверьте, что бэкенд запущен.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* пустой ответ */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Ошибка ${res.status}`);
    err.status = res.status;
    if (res.status === 401 && t && !path.startsWith('/auth')) {
      token.set(null);
      window.dispatchEvent(new Event('hh-logout'));
    }
    throw err;
  }
  return data;
}

export const fileUrl = (id, download = false) =>
  `/api/files/${id}?token=${encodeURIComponent(token.get() || '')}${download ? '&download=1' : ''}`;

export const publicFileUrl = (formToken, id) => `/api/public/forms/${formToken}/files/${id}`;

export const authedUrl = (path) => `/api${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token.get() || '')}`;
