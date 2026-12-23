// The allowed directions are architectural policy. Actual edges come from manifests.
export const dependencies = {
  '@careflow/web': ['@careflow/api-client', '@careflow/ui'],
  '@careflow/ui': [],
  '@careflow/api-client': [],
  '@careflow/contracts': [],
  '@careflow/api': ['@careflow/contracts'],
  '@careflow/integration': ['@careflow/api', '@careflow/contracts'],
};
