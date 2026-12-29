import createClient, { type Client } from 'openapi-fetch';
import type { paths } from './schema.js';
export type { paths, components, operations as CloudOperations } from './schema.js';

// Never infer a tenant or store a login token. The caller owns request headers.
export function createApiClient(portal?: 'patient' | 'clinician' | 'support'): Client<paths> {
  return createClient<paths>({
    baseUrl: '/api',
    headers: portal ? { 'x-careflow-portal': portal } : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  });
}

export interface Operation {
  path: string;
  method: string;
  group: string;
  id: string;
}

// Resolve against the serving origin. No hostname or credentials in the bundle.
export async function operations(signal: AbortSignal): Promise<Operation[]> {
  const res = await fetch('/api/docs-json', { signal, cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw Error('API contract unavailable');
  const { paths } = await res.json();
  const result: Operation[] = [];
  for (const [path, verbs] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(
      verbs as Record<string, { tags?: string[]; operationId?: string }>,
    )) {
      if (!/^(get|post|put|delete|patch)$/.test(method)) continue;
      result.push({
        path,
        method: method.toUpperCase(),
        group: op.tags?.[0] || 'Other',
        id: op.operationId || '',
      });
    }
  }
  if (!result.length) throw Error('Empty API contract');
  return result;
}
