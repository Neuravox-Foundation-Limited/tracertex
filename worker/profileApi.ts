import type { WriterProfile } from "../src/editor/eventTypes";

/** Just enough of D1 for these queries, so they can be tested without a database. */
export interface ProfileDatabase { prepare(query: string): { bind(...values: unknown[]): { first<T>(): Promise<T | null> } } }

/**
 * The signed-in user's active Writer Profile. The query is scoped twice by the
 * user's own id, so one user can never read another user's profile.
 */
export async function loadActiveProfile(db: ProfileDatabase, userId: string): Promise<WriterProfile | undefined> {
  const row = await db.prepare(`SELECT p.profile_json FROM writer_profiles p
    JOIN users u ON u.active_profile_id = p.id
    WHERE u.id = ? AND p.user_id = u.id`).bind(userId).first<{ profile_json: string }>();
  return row ? JSON.parse(row.profile_json) as WriterProfile : undefined;
}
