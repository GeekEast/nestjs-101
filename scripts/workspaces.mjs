// The allowed directions are architectural policy. Actual edges come from manifests.
export const dependencies = {
  '@careflow/contracts': [],
  '@careflow/api': ['@careflow/contracts'],
  '@careflow/integration': ['@careflow/api', '@careflow/contracts'],
};
