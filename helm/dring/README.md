# dring Helm chart

Deploy `dring` (`dring-api` + `dring-web`) onto Kubernetes. PostgreSQL
and S3-compatible object storage (AWS S3, Cloudflare R2, MinIO, RustFS)
are intentionally **out of scope** — point at managed services or
in-cluster instances via `externalDatabase` and `objectStore`.

| Field         | Value              |
| ------------- | ------------------ |
| Chart version | `0.1.1`            |
| App version   | `0.1.0`            |
| API image     | `kr4t0n/dring-api` |
| Web image     | `kr4t0n/dring-web` |

---

## What this chart deploys

- `Deployment` + `Service` for `dring-api` (Fastify + Drizzle ORM + S3 presigning)
- `Deployment` + `Service` for `dring-web` (React SPA on nginx with `/config.js` runtime config)
- `Secret` containing inline credentials when not using `existingSecret`
- Optional per-service `Ingress` objects (`<release>-web` and `<release>-api`)

## Quick install

The chart is published to GitHub Pages at
**https://kr4t0n.github.io/dring/helm** by
[`.github/workflows/helm-publish.yml`](../../.github/workflows/helm-publish.yml)
whenever `helm/**` changes on `main`.

```bash
helm repo add dring https://kr4t0n.github.io/dring/helm
helm repo update

helm install dring dring/dring \
  --namespace dring --create-namespace \
  --set externalDatabase.url='postgresql://dring:pw@my-pg:5432/dring' \
  --set auth.jwtSecret="$(openssl rand -hex 32)" \
  --set auth.adminPassword='change-me-now' \
  --set objectStore.endpoint='https://s3.us-east-1.amazonaws.com' \
  --set objectStore.bucket='dring-artifacts' \
  --set objectStore.accessKey='<access-key>' \
  --set objectStore.secretKey='<secret-key>'
```

To test from a local checkout:

```bash
helm upgrade --install dring ./helm/dring \
  --namespace dring --create-namespace \
  -f my-values.yaml
```

## Externally managed Secrets

You can manage credentials out-of-band (External Secrets, Sealed Secrets,
Vault, or a manual `kubectl create secret`) and reference them independently:

| Block | Field | Default Key(s) |
| --- | --- | --- |
| `externalDatabase` | `existingSecret` | `DATABASE_URL` |
| `auth` | `existingSecret` | `JWT_SECRET`, `ADMIN_PASSWORD` (optional), `ADMIN_API_TOKEN` (optional) |
| `objectStore` | `existingSecret` | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |

All three blocks can point at the same Secret (see
[`examples/values.tailscale.yaml`](./examples/values.tailscale.yaml)) or
separate Secrets.

## Dual S3 endpoints & presigned URLs

`dring-api` signs slide image GET URLs for browsers using AWS Signature V4:

- `objectStore.endpoint` is used internally by the API pod (`HeadBucket`, `HeadObject`, `PutObject`).
- `objectStore.publicEndpoint` is used when signing presigned GET URLs for browsers. Leave it empty when `endpoint` is already browser-reachable (e.g., AWS S3 or public R2); set it when the API talks to an internal cluster service (e.g., `http://rustfs.storage.svc:9000`) while browsers load previews via an external URL (`https://s3.example.com`).

## Runtime SPA configuration (`/config.js`)

The published `kr4t0n/dring-web` image writes `window.__DRING_CONFIG__` into
`/config.js` at container startup from `DRING_API_URL` (wired from
`web.config.apiUrl`), so one image works across staging, production, and
Tailscale clusters without rebuilding.

Resolution order in `apps/web/src/lib/runtime-config.ts`:

1. `window.__DRING_CONFIG__.apiUrl` (`web.config.apiUrl`)
2. `import.meta.env.VITE_API_BASE_URL` (build-time fallback)
3. `<window.location.protocol>//<window.location.hostname>:4000` (same-host / port-forward fallback)

## Cross-site cookies (Tailscale / multi-domain)

When `web` and `api` live on different eTLD+1 sites (such as two `*.ts.net`
Tailscale hosts, since `ts.net` is on the Public Suffix List), set:

```yaml
auth:
  cookieSecure: true
  cookieSameSite: "none"
  corsOrigin: "https://dring.your-tailnet.ts.net"
```

## Releasing a new chart version

1. Bump `version:` (and `appVersion:` when targeting a new image release) in `helm/dring/Chart.yaml`.
2. Merge to `main`. `.github/workflows/helm-publish.yml` lints the chart, packages `dring-<version>.tgz`, merges it into `index.yaml` on the `gh-pages` branch, and preserves all older chart versions.

## Uninstall

```bash
helm uninstall dring --namespace dring
```

External PostgreSQL databases and S3 buckets are untouched.
