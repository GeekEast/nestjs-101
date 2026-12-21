const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
if (fs.existsSync('.env')) console.log('Keeping existing .env');
else {
  const template = fs.readFileSync('.env.example', 'utf8');
  fs.writeFileSync(
    '.env',
    template.replace(/^([A-Z_]+)=$/gm, (_, key) => key + '=' + randomBytes(32).toString('hex')),
    { flag: 'wx', mode: 0o600 },
  );
  console.log('Local credentials generated in .env');
}
