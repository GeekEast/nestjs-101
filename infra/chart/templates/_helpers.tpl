{{- define "careflow.container" -}}
image: {{ required "Supply an image" .Values.image | quote }}
imagePullPolicy: IfNotPresent
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  readOnlyRootFilesystem: true
  allowPrivilegeEscalation: false
  capabilities:
    drop: ["ALL"]
  seccompProfile:
    type: RuntimeDefault
resources:
  requests:
    cpu: 100m
    memory: {{ if .workflows }}384Mi{{ else }}192Mi{{ end }}
  limits:
    memory: {{ if .workflows }}896Mi{{ else }}512Mi{{ end }}
volumeMounts:
  {{- if or .reader .writer }}
  - {name: graph, mountPath: /graph-tls, readOnly: true}
  {{- end }}
  {{- if .workflows }}
  - {name: workflows, mountPath: /workflow-tls, readOnly: true}
  {{- end }}
  - name: trust
    mountPath: /trust
    readOnly: true
{{- end }}

{{- define "careflow.pod" -}}
automountServiceAccountToken: false
terminationGracePeriodSeconds: 40
nodeSelector:
  kubernetes.io/arch: amd64
volumes:
  {{- if .files }}
  - {name: clamav-work, emptyDir: {sizeLimit: 768Mi}}
  {{- end }}
  {{- if or .reader .writer }}
  - {name: graph, secret: {secretName: careflow-graph-{{ if .reader }}reader{{ else }}writer{{ end }}}}
  {{- end }}
  {{- if .workflows }}
  - {name: workflows, secret: {secretName: careflow-temporal-client}}
  {{- end }}
  - name: trust
    {{- if .mediaTrust }}
    projected:
      sources:
        - configMap: {name: careflow-rds-ca}
        - secret:
            name: careflow-api-synced
            optional: true
            items: [{key: LIVEKIT_CERT, path: livekit.pem}]
    {{- else }}
    configMap:
      name: careflow-rds-ca
    {{- end }}
{{- end }}
