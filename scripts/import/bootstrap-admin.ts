import { z } from 'zod';
import { emailSchema, entityIdSchema } from '@busync/contracts';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { createMongo } from '../../apps/api/src/infrastructure/mongo/index.js';
import { createAudit } from '../../apps/api/src/modules/audit/index.js';
import { createUsers } from '../../apps/api/src/modules/users/index.js';
import { createStorage } from '../../apps/api/src/modules/users/storage.js';

const input = z
  .object({
    institutionId: entityIdSchema,
    email: emailSchema,
    name: z.string().trim().min(1).max(100),
  })
  .parse({ institutionId: process.argv[2], email: process.argv[3], name: process.argv[4] });
const mongo = createMongo(loadConfig());
const storage = createStorage(mongo.connect);
const audit = createAudit(storage);
const users = createUsers(storage, audit);

try {
  await Promise.all([users.users(), users.institutions(), audit.initialize()]);
  const result = await storage.transaction(async (session) => {
    const institutions = await users.institutions();
    const bootstrap = await institutions.updateOne(
      { _id: input.institutionId, bootstrapDone: { $ne: true } },
      {
        $setOnInsert: {
          institutionId: input.institutionId,
          name: 'Busync',
          leaveCutoffMinutes: 30,
          supportEmail: '',
        },
        $set: { bootstrapDone: true },
      },
      { upsert: true, session },
    );
    if (!bootstrap.modifiedCount && !bootstrap.upsertedCount)
      throw new Error('The institution already has an administrator.');
    const accounts = await users.users();
    if (
      await accounts.findOne({ institutionId: input.institutionId, roles: 'admin' }, { session })
    ) {
      throw new Error('The institution already has an administrator.');
    }
    const created = await users.provision(
      input.institutionId,
      {
        name: input.name,
        email: input.email,
        roles: ['admin'],
        serviceIds: [],
        capabilities: [],
      },
      session,
    );
    await audit.append(
      {
        userId: created.profile.id,
        roles: ['admin'],
        scope: { institutionId: input.institutionId, serviceIds: [], capabilities: [] },
      },
      'institution.admin_bootstrapped',
      created.profile.id,
      ['roles'],
      'bootstrap-admin',
      session,
    );
    return created;
  });
  console.info('One-time activation code. Share it securely with the administrator.');
  console.info(result.code);
} finally {
  await mongo.close();
}
