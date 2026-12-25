// Grants the OWNER role to an account that has already registered: npm run staff:owner -- person@example.com
import { db } from '../src/config/database.ts';

const email = process.argv[2]?.toLowerCase();
if (!email) throw new Error('Usage: npm run staff:owner -- <registered email>');
const user = await db.userProfile.findUnique({ where: { email } });
if (!user) throw new Error('No account with that email. Register on the storefront first.');
await db.$transaction([
  db.userRole.upsert({ where: { userId_role: { userId: user.id, role: 'OWNER' } }, create: { userId: user.id, role: 'OWNER' }, update: {} }),
  db.session.deleteMany({ where: { userId: user.id } }),
  db.auditLog.create({ data: { action: 'OWNER_BOOTSTRAP', entity: 'UserProfile', entityId: user.id } }),
]);
console.log(`${email} is now an owner and must sign in again.`);
await db.$disconnect();
