const rawBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL?.trim() || '';

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '');
}

function resolveRuntimeBackendBaseUrl() {
  if (rawBackendUrl) {
    return trimTrailingSlash(rawBackendUrl);
  }

  if (typeof window === 'undefined') {
    return '';
  }

  const { protocol, hostname, port } = window.location;
  const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';

  if (isLocalhost && port !== '3001') {
    return `${protocol}//${hostname}:3001`;
  }

  return '';
}

export function buildBackendUrl(path: string) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const backendBaseUrl = resolveRuntimeBackendBaseUrl();
  return backendBaseUrl ? `${backendBaseUrl}${normalizedPath}` : normalizedPath;
}

export function getSocketServerUrl() {
  const backendBaseUrl = resolveRuntimeBackendBaseUrl();
  return backendBaseUrl || undefined;
}
