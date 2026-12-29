import { createApiClient, type components } from '@careflow/api-client';

export type Session = components['schemas']['SessionView'];
export type Clinic = Session['clinic'];
export const clinics = { north: 'North clinic', south: 'South clinic' };
export const currentPortal = /^\/support\/?$/.test(location.pathname)
  ? 'support'
  : /^\/clinician\/?$/.test(location.pathname)
    ? 'clinician'
    : 'patient';
const api = createApiClient(currentPortal);

export function clinicFromUrl(): Clinic {
  return new URLSearchParams(location.search).get('clinic') === 'south' ? 'south' : 'north';
}

export function clinicPath(clinic: Clinic) {
  const views = {
    patient: ['waiting', 'history', 'book', 'visits', 'billing', 'health', 'notifications'],
    clinician: ['waiting', 'history', 'templates'],
    support: ['today', 'schedule', 'patients', 'billing', 'activity'],
  };
  const query = new URLSearchParams({ clinic });
  const source = new URLSearchParams(location.search);
  const view = source.get('view');
  if (view && views[currentPortal].includes(view)) query.set('view', view);
  if (clinic === clinicFromUrl()) {
    const fields =
      currentPortal === 'patient'
        ? ['doctorId', 'optionId']
        : currentPortal === 'clinician'
          ? ['week']
          : [];
    for (const field of fields) {
      const value = source.get(field);
      if (value) query.set(field, value);
    }
  }
  return location.pathname + '?' + query.toString();
}

function options(clinic: Clinic) {
  return { params: { header: { 'x-clinic': clinic } }, signal: AbortSignal.timeout(10000) };
}

export async function register(clinic: Clinic, body: components['schemas']['PatientInput']) {
  const { response } = await api.POST('/patients', { ...options(clinic), body });
  return response.status;
}

export async function enroll(clinic: Clinic, body: components['schemas']['PatientSetup']) {
  const { response } = await api.POST('/auth/oidc/enroll', { ...options(clinic), body });
  return response.status;
}

export async function startOidc(clinic: Clinic, google = false) {
  const request = options(clinic);
  const { data, response } = await api.POST('/auth/oidc/start', {
    ...request,
    params: { ...request.params, query: google ? { connection: 'google-oauth2' } : undefined },
  });
  if (!response.ok || !data?.url) throw Error('Sign-in unavailable');
  // eslint-disable-next-line careflow/portal-navigation -- Hosted sign-in leaves this portal.
  window.location.assign(data.url);
}

export async function login(clinic: Clinic, body: components['schemas']['Credentials']) {
  const { response } = await api.POST('/auth/session', { ...options(clinic), body });
  return response.status;
}

export async function logout(clinic: Clinic) {
  const { response } = await api.DELETE('/auth/session', options(clinic));
  return response.status === 204;
}

export type Access =
  | { state: 'checking' }
  | { state: 'guest'; notice?: string; oidc?: boolean; google?: boolean; signup?: boolean }
  | { state: 'unavailable' }
  | { state: 'mismatch' }
  | { state: 'staff' }
  | { state: 'patient' | 'practitioner' | 'support'; session: Session };

export async function restore(clinic: Clinic, signal: AbortSignal): Promise<Access> {
  const request = options(clinic);
  const { data, response } = await api.GET('/auth/session', {
    ...request,
    signal: AbortSignal.any([signal, request.signal]),
  });
  if (
    response.status === 401 ||
    (response.ok && data && Date.parse(data.expiresAt) <= Date.now())
  )
    return {
      state: 'guest',
      oidc: response.headers.get('X-CareFlow-Sign-In') === 'oidc',
      google:
        currentPortal === 'patient' && response.headers.get('X-CareFlow-Google') === 'enabled',
      signup:
        currentPortal === 'patient' && response.headers.get('X-CareFlow-Signup') === 'patient',
    };
  if (response.status === 403) return { state: 'mismatch' };
  if (
    !response.ok ||
    !data ||
    data.clinic !== clinic ||
    !data.id ||
    !Number.isFinite(Date.parse(data.expiresAt))
  )
    return { state: 'unavailable' };
  if (currentPortal === 'support')
    return data.role === 'admin' || data.role === 'receptionist'
      ? { state: 'support', session: data }
      : { state: 'mismatch' };
  if (data.role !== 'patient' && data.role !== 'practitioner') return { state: 'staff' };
  return { state: data.role, session: data };
}
