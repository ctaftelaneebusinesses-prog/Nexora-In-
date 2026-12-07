export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) {
    super(message);
  }
}

let refreshing: Promise<unknown> | null = null;
const refresh = () => {
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST', headers: { 'X-Requested-With': 'nexora' } }).finally(
    () => (refreshing = null),
  );
  return refreshing;
};

async function request<T>(method: string, url: string, body?: unknown, retried = false): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api${url}`, {
    method,
    headers: { 'X-Requested-With': 'nexora', ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !retried && !url.startsWith('/auth/login')) {
    await refresh();
    return request<T>(method, url, body, true);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Request failed.', data);
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T = { id: string }>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T = unknown>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
  patch: <T = unknown>(url: string, body?: unknown) => request<T>('PATCH', url, body ?? {}),
  del: <T = unknown>(url: string) => request<T>('DELETE', url),
};

/** Multipart upload with progress (fetch cannot report upload progress). */
export function uploadFiles<T>(url: string, form: FormData, onProgress?: (percent: number) => void, retried = false): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${url}`);
    xhr.setRequestHeader('X-Requested-With', 'nexora');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onerror = () => reject(new ApiError(0, 'Upload failed. Check your connection.'));
    xhr.onload = () => {
      if (xhr.status === 401 && !retried) {
        refresh().then(() => uploadFiles<T>(url, form, onProgress, true).then(resolve, reject), reject);
        return;
      }
      let data: { error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON error page */
      }
      if (xhr.status < 300) resolve(data as T);
      else reject(new ApiError(xhr.status, data.error ?? 'Upload failed.'));
    };
    xhr.send(form);
  });
}

/** Authenticated file download with a readable error instead of a blank tab. */
export async function download(url: string, retried = false): Promise<void> {
  const res = await fetch(`/api${url}`);
  if (res.status === 401 && !retried) {
    await refresh();
    return download(url, true);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? 'Export failed.');
  }
  const name = decodeURIComponent(
    res.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/)?.[1] ??
      res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ??
      'download',
  );
  const href = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
