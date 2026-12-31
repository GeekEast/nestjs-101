// Call from a migration-owner transaction after validating the full configuration
// with devE2e. These insert-only steps never rebind an existing person or role.
async function addStaff(tx, issuer, config, key, insert) {
  const { client } = config;
  const raw = config[key];
  const id = config[key + '_north'];
  if (!raw || !id || !client || !issuer) throw Error('Incomplete staff fixture');
  const subject = 'dev-e2e:' + client + ':' + raw;
  const { rows } = await tx.query(
    `SELECT 1 FROM oidc_members WHERE issuer=$1 AND subject IN ($2,$3)
       UNION ALL SELECT 1 FROM patient_accounts WHERE issuer=$1 AND subject IN ($2,$3)`,
    [issuer, subject, raw],
  );
  if (rows.length) throw Error('Identity already linked');
  await tx.query(insert, [id]);
  await tx.query(
    "INSERT INTO oidc_members(issuer,subject,clinic,member_id) VALUES ($1,$2,'north',$3)",
    [issuer, subject, id],
  );
}

export async function createDevManager(tx, issuer, config) {
  await addStaff(
    tx,
    issuer,
    config,
    'manager',
    `INSERT INTO members (id,clinic,role,handle,name,password)
      VALUES ($1,'north','admin','e2e_manager','Sample Manager','')`,
  );
}

export async function createDevPeer(tx, issuer, config) {
  await addStaff(
    tx,
    issuer,
    config,
    'peer',
    `INSERT INTO members (id,clinic,role,handle,name,password,specialty,qualification)
      VALUES ($1,'north','practitioner','e2e_peer','Dr Sample Peer','','general','Demo GP')`,
  );
}

export async function createDevFixtures(tx, issuer, config) {
  const entries = [
    ['patient', 'north', 'patient', 'Sample Patient'],
    ['patient', 'south', 'patient', 'Sample Patient'],
    ['clinician', 'north', 'practitioner', 'Dr Sample Clinician'],
    ['support', 'north', 'receptionist', 'Sample Reception'],
  ];
  for (const [portal, clinic, role, name] of entries) {
    const id = config[portal + '_' + clinic];
    await tx.query(
      `INSERT INTO members (id,clinic,role,handle,name,password,specialty,qualification,profile)
    VALUES ($1,$2,$3,$4,$5,'',$6,$7,$8)`,
      [
        id,
        clinic,
        role,
        'e2e_' + portal,
        name,
        portal === 'clinician' ? 'general' : '',
        portal === 'clinician' ? 'Demo GP' : '',
        portal === 'patient' ? { allergies: '', history: '' } : {},
      ],
    );
    await tx.query(
      'INSERT INTO oidc_members(issuer,subject,clinic,member_id) VALUES ($1,$2,$3,$4)',
      [issuer, 'dev-e2e:' + config.client + ':' + config[portal], clinic, id],
    );
    if (portal === 'patient')
      await tx.query(
        'INSERT INTO medical_records(clinic,patient_id,account_id,sharing) VALUES($1,$2,$3,false)',
        [clinic, id, config.patient_north],
      );
  }
}
