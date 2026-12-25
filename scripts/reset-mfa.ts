// For an owner who lost their phone and has no other owner to ask: npm run staff:reset-mfa -- person@example.com
import { db } from '../src/config/database.ts';
import { identity } from '../src/modules/auth/identity.ts';

const email = process.argv[2]?.toLowerCase();
if (!email) throw new Error('Usage: npm run staff:reset-mfa -- <staff email>');
const user = await db.userProfile.findFirst({ where: { email, roles: { some: {} } } });
if (!user) throw new Error('No staff account with that email.');
await identity.resetMfa(user.id);
await db.$transaction([
  db.session.deleteMany({ where: { userId: user.id } }),
  db.auditLog.create({ data: { action: 'MFA_RESET', entity: 'UserProfile', entityId: user.id } }),
]);
console.log(`Two-step sign-in was reset for ${email}. They must set it up again after signing in.`);
await db.$disconnect();
