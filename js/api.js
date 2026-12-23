const TOKEN_STORAGE_KEY = "ma_gestion_token";
const API_URL_STORAGE_KEY = "ma_gestion_api_url";

export function getDefaultApiUrl() {
  return (window.GESTION_CONFIG?.apiBaseUrl || "https://api3.mueblesavenida.com").replace(/\/+$/, "");
}

export function getApiBaseUrl() {
  const saved = window.localStorage.getItem(API_URL_STORAGE_KEY);
  return (saved && saved.trim() ? saved.trim() : getDefaultApiUrl()).replace(/\/+$/, "");
}

export function setApiBaseUrl(url) {
  const clean = String(url ?? "").trim().replace(/\/+$/, "");
  if (clean) {
    window.localStorage.setItem(API_URL_STORAGE_KEY, clean);
  } else {
    window.localStorage.removeItem(API_URL_STORAGE_KEY);
  }
}

export function getStoredToken() {
  return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || "";
}

export function setStoredToken(token) {
  if (token) {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest(path, { method = "GET", body = undefined, token = getStoredToken(), baseUrl = getApiBaseUrl() } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const init = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, init);
  } catch {
    throw new ApiError(0, `No se pudo conectar con la API (${baseUrl}). Comprueba la red o la configuración CORS.`);
  }

  if (response.status === 204) {
    return null;
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message = payload?.errors?.[0]?.message || `Error HTTP ${response.status}`;
    throw new ApiError(response.status, message);
  }

  return payload;
}

export async function loginWithPassword(nombre, password, baseUrl) {
  return apiRequest("/auth/login", {
    method: "POST",
    body: { nombre, password },
    token: "",
    baseUrl,
  });
}

export async function fetchMe(token, baseUrl) {
  return apiRequest("/auth/me", { method: "GET", token, baseUrl });
}

export async function logoutSession(token) {
  if (!token || !token.startsWith("st_")) return;
  try {
    await apiRequest("/auth/logout", { method: "POST", token });
  } catch {
    // Ignore logout errors when clearing local session
  }
}

export async function fetchAllRows(table, sort = "") {
  const limit = 1000;
  let offset = 0;
  let rows = [];
  let total = Infinity;

  while (offset < total) {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      meta: "total_count",
    });
    if (sort) params.set("sort", sort);

    const res = await apiRequest(`/items/${encodeURIComponent(table)}?${params.toString()}`);
    const pageRows = Array.isArray(res?.data) ? res.data : [];
    rows = rows.concat(pageRows);

    const reportedTotal = Number(res?.meta?.total_count);
    total = Number.isFinite(reportedTotal) ? reportedTotal : rows.length;
    if (pageRows.length < limit) break;
    offset += limit;
  }

  return rows;
}

export async function createRow(table, payload) {
  const res = await apiRequest(`/items/${encodeURIComponent(table)}`, {
    method: "POST",
    body: payload,
  });
  return res?.data ?? null;
}

export async function updateRow(table, id, payload) {
  const res = await apiRequest(`/items/${encodeURIComponent(table)}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: payload,
  });
  return res?.data ?? null;
}

export async function deleteRow(table, id) {
  await apiRequest(`/items/${encodeURIComponent(table)}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
