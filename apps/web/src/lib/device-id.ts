const DEVICE_ID_STORAGE_KEY = 'dring.device_id';

function generateRandomId(): string | undefined {
  if (typeof crypto === 'undefined') return undefined;
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return undefined;
}

/**
 * Persists a lightweight random per-browser identifier in localStorage so the
 * backend can flag potential multi-account signups from the same browser in
 * the admin approval queue without intrusive fingerprinting.
 */
export function getOrCreateBrowserDeviceId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY)?.trim();
    if (existing && existing.length >= 8) {
      return existing;
    }
    const created = generateRandomId();
    if (!created) return undefined;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return undefined;
  }
}
