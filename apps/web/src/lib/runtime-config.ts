// Resolve the absolute base URL for HTTP requests to the dring Fastify API.
// Three sources, in priority order:
//
//   1. RUNTIME — `window.__DRING_CONFIG__.apiUrl` injected by `/config.js`.
//      The web Docker image's entrypoint generates that file from the
//      `DRING_API_URL` container env var so one image can target any
//      environment without rebuilding.
//
//   2. BUILD-TIME — `import.meta.env.VITE_API_BASE_URL` baked into the bundle
//      at `vite build` (or supplied by `.env` during `pnpm dev`).
//
//   3. RUNTIME-DERIVED — `<window.location.protocol>//<window.location.hostname>:4000`,
//      which keeps localhost, LAN, and kubectl port-forward sessions working
//      out of the box with zero configuration.

const DEFAULT_API_PORT = 4000;

declare global {
  interface Window {
    __DRING_CONFIG__?: {
      apiUrl?: string;
    };
  }
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export function apiBaseUrl(): string {
  const runtimeUrl =
    typeof window !== 'undefined' ? window.__DRING_CONFIG__?.apiUrl?.trim() : undefined;
  if (runtimeUrl) return trimTrailingSlash(runtimeUrl);

  const buildTimeUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (buildTimeUrl) return trimTrailingSlash(buildTimeUrl);

  if (typeof window === 'undefined') return `http://localhost:${DEFAULT_API_PORT}`;
  const { protocol, hostname } = window.location;
  return `${protocol}//${hostname}:${DEFAULT_API_PORT}`;
}
