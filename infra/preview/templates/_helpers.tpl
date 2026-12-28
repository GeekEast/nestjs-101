{{- define "preview.container" -}}
securityContext:
  runAsNonRoot: true
  readOnlyRootFilesystem: true
  allowPrivilegeEscalation: false
  capabilities: {drop: [ALL]}
{{- end }}

{{- define "preview.node" -}}
{{ include "preview.container" . }}
image: {{ .image | quote }}
imagePullPolicy: IfNotPresent
resources:
  requests: {cpu: 50m, memory: 128Mi}
  limits: {cpu: 500m, memory: {{ if eq .role "worker" }}768Mi{{ else }}384Mi{{ end }}}
volumeMounts:
  - {name: runtime, mountPath: /preview, readOnly: true}
  - {name: keys, mountPath: /keys, readOnly: true}
  {{- if ne .role "api" }}
  - {name: emulator, mountPath: /emulator, readOnly: true}
  {{- end }}
  - {name: tmp-{{ .role }}, mountPath: /tmp}
env:
  - {name: AWS_EC2_METADATA_DISABLED, value: "true"}
  {{- if or (eq .role "api") (eq .role "worker") }}
  - {name: CAREFLOW_NOTIFICATIONS, value: "local"}
  {{- end }}
  - {name: PREVIEW_ROLE, value: {{ .role | quote }}}
  {{- if and (eq .role "api") (not .local) }}
  - {name: PREVIEW_HOST, value: "pr-{{ .number }}.preview.tronai.com.au"}
  - name: PREVIEW_DOCTOR_PASSWORD
    valueFrom:
      secretKeyRef: {name: careflow-preview-doctor, key: DOCTOR_PASSWORD, optional: true}
  {{- end }}
{{- end }}
