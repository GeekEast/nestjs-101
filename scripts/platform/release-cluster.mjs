import { readFileSync } from 'node:fs';
import { request } from 'node:https';

const tokenDir = '/var/run/secrets/kubernetes.io/serviceaccount/';

export function cluster(path, replacement) {
  return new Promise((resolve, reject) => {
    const options = {
      method: replacement ? 'PUT' : 'GET',
      ca: readFileSync(tokenDir + 'ca.crt'),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + readFileSync(tokenDir + 'token', 'utf8').trim(),
      },
      signal: globalThis.AbortSignal.timeout(8000),
    };
    request('https://kubernetes.default.svc' + path, options, (response) => {
      response.setEncoding('utf8');
      let body = '';
      response.on('error', reject);
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        try {
          if (response.statusCode !== 200)
            throw Object.assign(Error('Cluster request failed'), {
              status: response.statusCode,
            });
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    })
      .on('error', reject)
      .end(replacement ? JSON.stringify(replacement) : undefined);
  });
}
