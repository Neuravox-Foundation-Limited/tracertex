import { describe, expect, it } from "vitest";
import { loadActiveProfile, type ProfileDatabase } from "./profileApi";

/** Two users, each with an active profile. The fake answers only for the id the query was bound to. */
function database() {
  const active: Record<string, string> = { "user-a": JSON.stringify({ id: "profile-a", userId: "user-a", version: 2 }), "user-b": JSON.stringify({ id: "profile-b", userId: "user-b", version: 5 }) };
  const queries: Array<{ query: string; values: unknown[] }> = [];
  const db: ProfileDatabase = { prepare: (query) => ({ bind: (...values) => ({ first: async <T>() => { queries.push({ query, values }); const row = active[String(values[0])]; return (row ? { profile_json: row } : null) as T | null; } }) }) };
  return { db, queries };
}

// Defect 1: the server holds the profile; the signed-in user must be able to read their own.
describe("active profile endpoint query", () => {
  it("returns the signed-in user's active profile and nobody else's", async () => {
    const { db, queries } = database();
    expect(await loadActiveProfile(db, "user-a")).toMatchObject({ id: "profile-a", version: 2 });
    expect(await loadActiveProfile(db, "user-b")).toMatchObject({ id: "profile-b", version: 5 });
    for (const { query, values } of queries) {
      expect(values).toHaveLength(1);
      expect(query).toMatch(/u\.active_profile_id = p\.id/);
      expect(query).toMatch(/u\.id = \? AND p\.user_id = u\.id/);
    }
  });

  it("returns nothing for a user without an active profile", async () => {
    expect(await loadActiveProfile(database().db, "user-c")).toBeUndefined();
  });
});
