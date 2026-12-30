// Called by the deployment operator through a migration-owner transaction.
// Never rebind a pre-existing person or role, including fixture name collisions.
// Add a manager separately, even on a fresh install. The operator must validate
// the complete configuration with devE2e before opening this transaction.
export async function createDevManager(tx, issuer, config) {
  const { manager, manager_north: id, client } = config;
  if (!manager || !id || !client || !issuer) throw Error('Incomplete manager fixture');
  const subject = 'dev-e2e:' + client + ':' + manager;
  const { rows } = await tx.query(
    `SELECT 1 FROM oidc_members WHERE issuer=$1 AND subject IN ($2,$3)
       UNION ALL SELECT 1 FROM patient_accounts WHERE issuer=$1 AND subject IN ($2,$3)`,
    [issuer, subject, manager],
  );
  if (rows.length) throw Error('Identity already linked');
  await tx.query(
    `INSERT INTO members (id,clinic,role,handle,name,password)
      VALUES ($1,'north','admin','e2e_manager','Sample Manager','')`,
    [id],
  );
  await tx.query(
    "INSERT INTO oidc_members(issuer,subject,clinic,member_id) VALUES ($1,$2,'north',$3)",
    [issuer, subject, id],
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
