import type { components } from '@careflow/api-client';
import { createApiClient } from '@careflow/api-client';
import { ChoiceGroup, Choice, SelectField } from '@careflow/ui';
import { Video, Phone, MapPin } from 'lucide-react';
import type { Clinic } from './patient/identity';
import './booking.css';

export class SessionChanged extends Error {}

export type Service = components['schemas']['HealthcareService'];
export type Option = Service['options'][number];
type Terms = components['schemas']['TermsView'];
export const titles = { video: 'Video', phone: 'Phone', in_person: 'In person' };
const icons = { video: Video, phone: Phone, in_person: MapPin };
export const fee = (cents: number) => '$' + (cents / 100).toFixed(2) + ' AUD';

export async function catalogue(
  portal: 'patient' | 'clinician',
  clinic: Clinic,
  signal: AbortSignal,
) {
  const { response, data } = await createApiClient(portal).GET('/care-catalogue', {
    params: { header: { 'x-clinic': clinic } },
    signal,
  });
  if (response.status === 401 || response.status === 403) throw new SessionChanged();
  if (response.status === 404) return undefined; // Early labs only offer unspecified slots.
  if (!response.ok || !data || data.organization.id !== clinic)
    throw Error('Invalid catalogue');
  if (data.services.some((s) => s.feeCents === undefined)) return undefined; // Previous API during rollout.
  return data.services;
}

export function VisitTerms({ terms }: { terms?: Terms }) {
  if (!terms) return null;
  return (
    <div className="visit-terms">
      <strong>{terms.serviceName}</strong> · {titles[terms.mode]} · {fee(terms.cents)}
      {terms.location && (
        <div>
          {terms.location.name} · {terms.location.address}
        </div>
      )}
    </div>
  );
}

export function ServicePicker({
  services,
  service,
  select,
  disabled,
}: {
  services: Service[];
  service: Service;
  select: (service: Service) => void;
  disabled?: boolean;
}) {
  return (
    <div className="service-line">
      {services.length > 1 ? (
        <SelectField
          label="Service"
          disabled={disabled}
          value={service.id}
          onChange={(e) => select(services.find((s) => s.id === e.target.value)!)}
        >
          {services.map((s) => (
            <option value={s.id} key={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
      ) : (
        <strong>{service.name}</strong>
      )}
      <span>
        {service.durationMinutes} min · {fee(service.feeCents)}
      </span>
    </div>
  );
}

export function BookingOptions({
  services,
  selected,
  select,
  disabled,
}: {
  services: Service[];
  selected: Option;
  select: (id: string) => void;
  disabled: boolean;
}) {
  const service = services.find((s) => s.options.some((o) => o.id === selected.id))!;
  const modes = [...new Set(service.options.map((o) => o.mode))];
  const sites = service.options.filter((o) => o.mode === 'in_person');
  return (
    <div className="booking-options">
      <ServicePicker
        services={services}
        service={service}
        disabled={disabled}
        select={(s) => select(s.options[0].id)}
      />
      <ChoiceGroup
        aria-label="Consultation type"
        disabled={disabled}
        value={selected.mode}
        onValueChange={(mode) => select(service.options.find((o) => o.mode === mode)!.id)}
      >
        {modes.map((mode) => {
          const Icon = icons[mode];
          return (
            <Choice key={mode} value={mode}>
              <Icon size={19} aria-hidden />
              {titles[mode]}
            </Choice>
          );
        })}
      </ChoiceGroup>
      {selected.mode === 'in_person' && (
        <SelectField
          label="Practice location"
          hint={selected.location.address}
          disabled={disabled}
          value={selected.id}
          onChange={(e) => select(e.target.value)}
        >
          {sites.map((o) => (
            <option value={o.id} key={o.id}>
              {o.location.name}
            </option>
          ))}
        </SelectField>
      )}
    </div>
  );
}
