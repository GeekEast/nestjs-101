// The allowed directions are architectural policy. Actual edges come from manifests.
export const dependencies = {
  '@careflow/contracts': [],
  '@careflow/activity': ['@careflow/contracts'],
  '@careflow/api': ['@careflow/activity', '@careflow/contracts'],
  '@careflow/worker': ['@careflow/activity', '@careflow/contracts'],
  '@careflow/integration': [
    '@careflow/api',
    '@careflow/worker',
    '@careflow/contracts',
    '@careflow/activity',
  ],
};
