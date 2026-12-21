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
    memory: 192Mi
  limits:
    memory: 512Mi
volumeMounts:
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
  - name: trust
    configMap:
      name: careflow-rds-ca
{{- end }}
