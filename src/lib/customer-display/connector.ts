export interface CustomerDisplayDevice {
  path: string;
  manufacturer: string | null;
  serialNumber: string | null;
  vendorId: string | null;
  productId: string | null;
  isCandidate: boolean;
}

const baseUrl = 'http://127.0.0.1:4320';

const request = async <T>(path: string, init: RequestInit = {}) => {
  const token = typeof window !== 'undefined'
    ? window.localStorage.getItem('tovapos.customerDisplay.token') || ''
    : '';
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-TOVAPOS-Display-Token': token,
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(2500),
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || `Customer display connector returned ${response.status}.`);
  return body;
};

export const getCustomerDisplayDevices = () =>
  request<{ ok: boolean; devices: CustomerDisplayDevice[] }>('/devices');

export const pairCustomerDisplay = (path?: string) =>
  request<{ ok: boolean; device: CustomerDisplayDevice; profile: string; baudRate: number }>('/pair', {
    method: 'POST',
    body: JSON.stringify({ path }),
  });

export const updateCustomerDisplay = (lines: string[], path?: string) =>
  request<{ ok: boolean; device: CustomerDisplayDevice; profile: string }>('/display', {
    method: 'POST',
    body: JSON.stringify({
      lines,
      path: path || (typeof window !== 'undefined' ? window.localStorage.getItem('tovapos.customerDisplay.path') || undefined : undefined),
    }),
  });

export const saveCustomerDisplayToken = (value: string) => {
  if (typeof window !== 'undefined') window.localStorage.setItem('tovapos.customerDisplay.token', value.trim());
};

export const saveCustomerDisplayPath = (value: string) => {
  if (typeof window !== 'undefined') window.localStorage.setItem('tovapos.customerDisplay.path', value.trim());
};
