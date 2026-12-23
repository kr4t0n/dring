// Runtime configuration stub.
//
// In production this file is overwritten at container start by
// `deploy/web.entrypoint.sh` with values from the DRING_API_URL env var.
// In local dev (`pnpm dev`) it ships as-is — an empty string keeps
// `runtime-config.ts` on its VITE_API_BASE_URL / hostname-derivation fallback.
//
// Do not import this file; it sets a window global before the React bundle loads.
window.__DRING_CONFIG__ = { apiUrl: '' };
