// Loaded only inside the review pod. Every rollout starts with fresh local data.
const { readFileSync } = require('node:fs');
const { createHmac } = require('node:crypto');
const secret = readFileSync('/keys/password', 'utf8').trim();
const env = process.env;
env.DATABASE_URL = 'postgres://postgres:' + secret + '@127.0.0.1:5432/postgres';
if (env.PREVIEW_ROLE === 'api') {
  if (env.PREVIEW_HOST) {
    env.PREVIEW_MEDIA_KEY = createHmac('sha256', secret).update('preview-media').digest('hex');
  }
  for (const key of ['JWT_SECRET', 'DOCTOR_PASSWORD', 'SECOND_PASSWORD', 'DESK_PASSWORD', 'ADMIN_PASSWORD'])
    env[key] = createHmac('sha256', secret).update(key).digest('hex');
  if (env.PREVIEW_DOCTOR_PASSWORD !== undefined) {
    if (!/^[!-~]{12,128}$/.test(env.PREVIEW_DOCTOR_PASSWORD))
      throw Error('Invalid preview doctor password');
    env.DOCTOR_PASSWORD = env.PREVIEW_DOCTOR_PASSWORD;
  }
} else {
  const dir = '/emulator/.aws/emulator/9297/';
  const credentials = readFileSync(dir + 'emulator_credentials', 'utf8');
  env.AWS_ACCESS_KEY_ID = credentials.match(/aws_access_key_id\s*=\s*(\S+)/)[1];
  env.AWS_SECRET_ACCESS_KEY = credentials.match(/aws_secret_access_key\s*=\s*(\S+)/)[1];
  env.CAREFLOW_EMULATOR_CA = readFileSync(dir + 'ca.pem', 'utf8');
  env.AWS_REGION = 'us-west-2';
  env.AWS_ENDPOINT_URL_SQS = 'https://127.0.0.1:9297';
  env.QUEUE_URL = env.AWS_ENDPOINT_URL_SQS + '/000000000000/activity';
}
