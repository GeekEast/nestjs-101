import http from 'k6/http';
import { fail, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import exec from 'k6/execution';

const mode = __ENV.MODE;
const spike = mode === 'spike';
const winners = new Counter('successful_bookings');
const requests = new Counter('booking_attempts');
const errors = new Counter('unexpected_status');
const plans = {
  smoke: { vus: 2, iterations: 12 },
  load: { vus: 5, duration: '1m' },
  stress: {
    stages: [
      { duration: '30s', target: 10 },
      { duration: '1m', target: 50 },
      { duration: '30s', target: 0 },
    ],
  },
  spike: { vus: 50, iterations: 1000 },
  soak: { vus: 2, duration: '30m' },
};
export const options = {
  ...plans[mode],
  thresholds: {
    unexpected_status: ['count==0'],
    successful_bookings: spike ? ['count==1'] : ['count>0'],
    booking_attempts: spike ? ['count==1000'] : ['count>0'],
  },
  systemTags: ['method', 'name', 'status', 'scenario'],
};
function post(path, body, token, conflicts = false) {
  const result = http.post('http://careflow-api:3100/' + path, JSON.stringify(body), {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    responseCallback: conflicts
      ? http.expectedStatuses(201, 409)
      : http.expectedStatuses(200, 201),
    timeout: '10s',
  });
  const valid =
    result.status === 201 ||
    (path === 'auth/token' && result.status === 200) ||
    (conflicts && result.status === 409);
  errors.add(valid ? 0 : 1);
  if (!valid) fail(path + ' returned ' + result.status);
  return result;
}
function slot(data, index) {
  const startsAt = new Date(data.start + index * 1800000).toISOString().replace('.000Z', 'Z');
  return post('slots', { doctorId: data.doctor.actor.id, startsAt }, data.doctor.token).json(
    'id',
  );
}
export function setup() {
  const credentials = { handle: 'p_load_' + Date.now(), password: crypto.randomUUID() };
  post('patients', { ...credentials, name: 'Load fixture' });
  const patient = post('auth/token', credentials).json();
  const doctor = post('auth/token', {
    handle: 'doctor',
    password: __ENV.DOCTOR_PASSWORD,
  }).json();
  const year = 2200 + Object.keys(plans).indexOf(mode) * 5;
  const data = { patient, doctor, start: Date.UTC(year, 0, 1), credentials };
  if (spike) data.slotId = slot(data, 0);
  return data;
}
// Each virtual user renews its own synthetic tokens ahead of the 15-minute expiry.
let renewed;
export default function (data) {
  if (mode === 'soak' || mode === 'smoke') {
    if (!renewed || Date.now() >= renewed.until) {
      renewed = {
        patient: post('auth/token', data.credentials).json(),
        doctor: post('auth/token', {
          handle: 'doctor',
          password: __ENV.DOCTOR_PASSWORD,
        }).json(),
        until: Date.now() + 600000,
      };
    }
    data = { ...data, ...renewed };
  }
  const slotId = spike ? data.slotId : slot(data, exec.scenario.iterationInTest);
  const result = post(
    'appointments',
    { slotId, patientId: data.patient.actor.id },
    data.patient.token,
    spike,
  );
  requests.add(1);
  winners.add(result.status === 201 ? 1 : 0);
  if (!spike) sleep(mode === 'soak' ? 1 : 0.25);
}
