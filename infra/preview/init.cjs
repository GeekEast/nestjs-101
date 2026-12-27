const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { randomBytes, createHmac } = require('node:crypto');
const { isIPv4 } = require('node:net');

const path = '/keys/password';
if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o640 });
const { POD_IP: ip, PREVIEW_HOST: host } = process.env;
if (host) {
  if (!isIPv4(ip) || !/^pr-[1-9][0-9]{0,8}\.preview\.tronai\.com\.au$/.test(host))
    throw Error('Invalid preview media destination');
  const key = createHmac('sha256', readFileSync(path)).update('preview-media').digest('hex');
  const config = {
    port: 7880,
    keys: { preview: key },
    logging: { level: 'error', pion_level: 'error' },
    room: { auto_create: false, max_participants: 3 },
    rtc: { node_ip: ip, use_external_ip: false, udp_port: 7882, tcp_port: 7881 },
    turn: {
      enabled: true,
      external_tls: true,
      tls_port: 5349,
      domain: 'turn-' + host,
      allow_restricted_peer_cidrs: [ip + '/32'],
      relay_range_start: 30000,
      relay_range_end: 30063,
    },
  };
  writeFileSync('/keys/livekit.yaml', JSON.stringify(config), { mode: 0o640 });
}
