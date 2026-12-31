import type { OrganizationMembership } from './accounts';

// The verified issuer stays unchanged. This reserved binding key cannot collide
// with an ordinary Auth0 subject, even if a connection is accidentally shared.
const prefix = 'dev-e2e:';
export const e2eBinding = (subject: string) => subject.startsWith(prefix);
export const e2eConnection = 'CareFlow-Dev-E2E';

export function devE2e(value: string | undefined, allowed: boolean, primary: string) {
  if (value === undefined) return;
  const invalid = () => new Error('Invalid Dev E2E configuration');
  if (!allowed) throw invalid();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(value);
  } catch {
    throw invalid();
  }
  if (!data || typeof data !== 'object') throw invalid();
  const field = (key: string, pattern: RegExp) => {
    const item = data[key];
    if (typeof item !== 'string' || !pattern.test(item)) throw invalid();
    return item;
  };
  const client = field('client', /^[\w-]{8,100}$/);
  const secret = field('secret', /^[\w-]{24,256}$/);
  if (client === primary) throw invalid();
  const subjects = new Set<string>();
  const ids = new Set<string>();
  const fixture = (key: string, role: OrganizationMembership['role'], portal = key) => {
    const subject = field(key, /^auth0\|[a-zA-Z0-9_-]{6,100}$/);
    if (subjects.has(subject)) throw invalid();
    subjects.add(subject);
    const members = new Map<string, string>();
    for (const clinic of role === 'patient' ? ['north', 'south'] : ['north']) {
      const id = field(key + '_' + clinic, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
      if (ids.has(id)) throw invalid();
      members.set(clinic, id);
      ids.add(id);
    }
    return { portal, role, subject, members, binding: prefix + client + ':' + subject };
  };
  const grants = [
    fixture('patient', 'patient'),
    fixture('clinician', 'practitioner'),
    fixture('support', 'receptionist'),
  ];
  // Existing Dev installations opt in separately. Never infer a role from a
  // request, email address or the presence of a Support login.
  if (Object.hasOwn(data, 'manager') || Object.hasOwn(data, 'manager_north'))
    grants.push(fixture('manager', 'admin', 'support'));
  // Cover is a separate North practitioner on the same portal, never a role switch.
  if (Object.hasOwn(data, 'peer_south')) throw invalid();
  if (Object.hasOwn(data, 'peer') || Object.hasOwn(data, 'peer_north'))
    grants.push(fixture('peer', 'practitioner', 'clinician'));
  return {
    client,
    secret,
    resolve: (key: string, subject: string) =>
      grants.find((g) => g.portal === key && g.subject === subject)?.binding,
    permits: (binding: string, member: OrganizationMembership) =>
      grants.some(
        (g) =>
          g.binding === binding &&
          g.role === member.role &&
          g.members.get(member.clinic) === member.id,
      ),
  };
}
