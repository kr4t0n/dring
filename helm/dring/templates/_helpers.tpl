{{/*
Expand the name of the chart.
*/}}
{{- define "dring.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Fullname prefix used by every resource, honoring fullnameOverride and
avoiding duplicate chart-name segments.
*/}}
{{- define "dring.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "dring.api.fullname" -}}
{{- printf "%s-api" (include "dring.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "dring.web.fullname" -}}
{{- printf "%s-web" (include "dring.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "dring.generatedSecret.name" -}}
{{- printf "%s-api" (include "dring.fullname" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Returns "true" when at least one inline secret value is supplied and
needs to be stored in the chart-managed Opaque Secret.
*/}}
{{- define "dring.needsGeneratedSecret" -}}
{{- $needsAuth := not .Values.auth.existingSecret -}}
{{- $needsDb := and (not .Values.externalDatabase.existingSecret) (not (empty .Values.externalDatabase.url)) -}}
{{- $needsS3 := and (not .Values.objectStore.existingSecret) (or (not (empty .Values.objectStore.accessKey)) (not (empty .Values.objectStore.secretKey))) -}}
{{- if or $needsAuth $needsDb $needsS3 -}}true{{- end -}}
{{- end -}}

{{/*
Common labels shared by every object rendered by this chart.
*/}}
{{- define "dring.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "dring.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- with .Values.commonLabels }}
{{ toYaml . }}
{{- end }}
{{- end -}}

{{/*
Per-component selector labels (version-free so selectors survive upgrades).
*/}}
{{- define "dring.api.selectorLabels" -}}
app.kubernetes.io/name: {{ include "dring.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: api
{{- end -}}

{{- define "dring.web.selectorLabels" -}}
app.kubernetes.io/name: {{ include "dring.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: web
{{- end -}}

{{/*
Image reference helpers: per-component tag > image.tag > Chart.AppVersion.
*/}}
{{- define "dring.api.image" -}}
{{- $reg := .Values.image.registry | default "docker.io" -}}
{{- $repo := .Values.api.image.repository -}}
{{- $tag := default (default .Chart.AppVersion .Values.image.tag) .Values.api.image.tag -}}
{{- printf "%s/%s:%s" $reg $repo $tag -}}
{{- end -}}

{{- define "dring.web.image" -}}
{{- $reg := .Values.image.registry | default "docker.io" -}}
{{- $repo := .Values.web.image.repository -}}
{{- $tag := default (default .Chart.AppVersion .Values.image.tag) .Values.web.image.tag -}}
{{- printf "%s/%s:%s" $reg $repo $tag -}}
{{- end -}}

{{/*
Resolve CORS_ORIGIN: explicit auth.corsOrigin wins, otherwise derive from
ingress.web.host when ingress is enabled, falling back to localhost:5173.
*/}}
{{- define "dring.corsOrigin" -}}
{{- if .Values.auth.corsOrigin -}}
{{- .Values.auth.corsOrigin -}}
{{- else if and .Values.ingress.enabled .Values.ingress.web.host -}}
{{- $scheme := ternary "https" "http" .Values.ingress.web.tls.enabled -}}
{{- printf "%s://%s" $scheme .Values.ingress.web.host -}}
{{- else -}}
http://localhost:5173
{{- end -}}
{{- end -}}

{{/*
Fail-fast validation for required configuration when api.enabled is true.
*/}}
{{- define "dring.validate" -}}
{{- if .Values.api.enabled -}}
{{- if and (not .Values.auth.existingSecret) (not .Values.auth.jwtSecret) -}}
{{- fail "auth.jwtSecret is required (or set auth.existingSecret pointing at a Secret with key JWT_SECRET)" -}}
{{- end -}}
{{- if and (not .Values.externalDatabase.existingSecret) (not .Values.externalDatabase.url) -}}
{{- fail "externalDatabase.url is required (or set externalDatabase.existingSecret pointing at a Secret with key DATABASE_URL)" -}}
{{- end -}}
{{- if not .Values.objectStore.endpoint -}}
{{- fail "objectStore.endpoint is required (dring stores slide previews and source files in an S3-compatible bucket)" -}}
{{- end -}}
{{- if not .Values.objectStore.existingSecret -}}
{{- if or (not .Values.objectStore.accessKey) (not .Values.objectStore.secretKey) -}}
{{- fail "objectStore.accessKey and objectStore.secretKey are required (or set objectStore.existingSecret pointing at a Secret with keys S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY)" -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
