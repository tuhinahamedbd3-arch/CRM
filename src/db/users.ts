import { count, eq, ilike } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

const BOOTSTRAP_ADMIN_EMAIL = 'tuhinahamedbd3@gmail.com';

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string
) {
  const existing = await db
    .select()
    .from(users)
    .where(eq(users.uid, uid))
    .limit(1);

  if (existing.length > 0) {
    const current = existing[0];
    if (
      email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL &&
      current.role !== 'admin'
    ) {
      const [promoted] = await db
        .update(users)
        .set({ role: 'admin', email, displayName: displayName || current.displayName })
        .where(eq(users.uid, uid))
        .returning();
      return promoted;
    }
    return current;
  }

  // Link pre-added/invited staff rows created via Control Panel before first Google sign-in
  if (email) {
    const invitedRows = await db
      .select()
      .from(users)
      .where(ilike(users.email, email.trim()))
      .limit(1);
    const invited = invitedRows[0];
    if (invited && invited.uid.startsWith('invited:')) {
      const promotedRole =
        email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL ? 'admin' : invited.role;
      const [linked] = await db
        .update(users)
        .set({
          uid,
          email,
          displayName: displayName || invited.displayName,
          role: promotedRole,
        })
        .where(eq(users.id, invited.id))
        .returning();
      return linked;
    }
  }

  const [{ value: adminCount }] = await db
    .select({ value: count() })
    .from(users)
    .where(eq(users.role, 'admin'));

  const assignedRole =
    email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL || Number(adminCount) === 0
      ? 'admin'
      : 'staff';

  const [created] = await db
    .insert(users)
    .values({
      uid,
      email,
      displayName: displayName || email.split('@')[0] || 'CRM Staff',
      role: assignedRole,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email,
        displayName: displayName || email.split('@')[0] || 'CRM Staff',
      },
    })
    .returning();

  return created;
}
