import type { AppUser, CalibrationTaskType } from "../src/editor/eventTypes";
import { progressForCompletedTasks } from "../src/auth/onboarding";
import { D1UserRepository, ensureApplicationUser, getVerifiedIdentity } from "./auth";
import { AI_FAILURE_MESSAGES, type AiFailureCode, dominantFailure } from "./aiErrors";
import { CONDITIONS, DEFAULT_HELD_OUT_SEED, heldOutByCondition, heldOutEvaluation } from "./heldOut";
import { inferPreferences } from "./preferences";
import { loadActiveProfile } from "./profileApi";
import { loadPreferences, loadRevisionPairs, revisionStatus, revisionTablesReady, savePreferences, saveRevisionPairs, validateRevisionUpload } from "./revisionStore";
import { addSample, deleteSample, listSamples, loadEligibleSessions, loadSamples, rebuildFingerprint, sessionIdsWithText, withCurrentEvidence } from "./styleEvidence";
import { STYLE_MODEL, transformWithProfile } from "./styleTransformer";
import { currentCorpusKey, loadPairs, pairStatus, pairTablesReady, rebuildPairs, saveHeldOut } from "./transferPairStore";
import type { StyleFingerprint, WriterProfile } from "../src/editor/eventTypes";

const REQUIRED_TASKS: CalibrationTaskType[] = ["personal", "explanation", "argument", "revision"];
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store" } });

async function parseBody(request: Request): Promise<Record<string, unknown>> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 1_000_000) throw new Error("Request body is too large");
  const body: unknown = await request.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Expected a JSON object");
  return body as Record<string, unknown>;
}

async function authenticatedUser(request: Request, env: Env, ctx: ExecutionContext): Promise<AppUser | undefined> {
  const identity = await getVerifiedIdentity(ctx.access, request, { audience: env.ACCESS_AUD, teamDomain: env.ACCESS_TEAM_DOMAIN });
  if (!identity) return undefined;
  return ensureApplicationUser(new D1UserRepository(env.DB), identity, new Date().toISOString());
}

async function updateOnboardingProgress(env: Env, user: AppUser): Promise<void> {
  if (user.onboardingStatus !== "CALIBRATION_IN_PROGRESS") return;
  const rows = await env.DB.prepare("SELECT DISTINCT task_type FROM sessions WHERE user_id = ?").bind(user.id).all<{ task_type: CalibrationTaskType }>();
  const completed = rows.results.map((row) => row.task_type).filter((task): task is CalibrationTaskType => REQUIRED_TASKS.includes(task));
  const progress = progressForCompletedTasks(completed);
  await env.DB.prepare("UPDATE users SET onboarding_status = ?, onboarding_step = ? WHERE id = ?").bind(progress.status, progress.step, user.id).run();
}

async function saveSession(request: Request, env: Env, user: AppUser): Promise<Response> {
  const body = await parseBody(request);
  const id = String(body.id ?? "");
  const taskType = String(body.taskType ?? "") as CalibrationTaskType;
  if (!id) return json({ error: "Session id is required" }, 400);
  if (!REQUIRED_TASKS.includes(taskType)) return json({ error: "Unsupported calibration task type" }, 400);
  const metrics = body.metrics && typeof body.metrics === "object" ? body.metrics as Record<string, unknown> : {};
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO sessions (id, user_id, prompt_id, prompt, task_type, started_at, completed_at, final_word_count, final_character_count, event_count, final_document, style_eligible, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET completed_at=excluded.completed_at, final_word_count=excluded.final_word_count, final_character_count=excluded.final_character_count, event_count=excluded.event_count, final_document=excluded.final_document, style_eligible=excluded.style_eligible
      WHERE sessions.user_id=excluded.user_id`)
      .bind(id, user.id, String(body.promptId ?? ""), String(body.prompt ?? ""), taskType, String(body.startedAt ?? ""), String(body.completedAt ?? ""), Number(metrics.finalWordCount ?? 0), Number(metrics.finalCharacterCount ?? 0), Number(body.eventCount ?? 0), String(body.finalDocument ?? ""), body.styleEligible === false ? 0 : 1),
    env.DB.prepare(`INSERT INTO session_metrics (session_id, user_id, metrics_json, updated_at) VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(session_id) DO UPDATE SET metrics_json=excluded.metrics_json, updated_at=excluded.updated_at WHERE session_metrics.user_id=excluded.user_id`)
      .bind(id, user.id, JSON.stringify(metrics)),
  ]);
  await updateOnboardingProgress(env, user);
  return json({ ok: true, id }, 201);
}

async function saveProfile(request: Request, env: Env, user: AppUser): Promise<Response> {
  const body = await parseBody(request);
  const version = Number(body.version ?? 0);
  if (!version) return json({ error: "Profile version is required" }, 400);
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO writer_profiles (id, user_id, version, profile_json, sample_sessions, sample_words, sample_events, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, version) DO UPDATE SET profile_json=excluded.profile_json, sample_sessions=excluded.sample_sessions, sample_words=excluded.sample_words, sample_events=excluded.sample_events, updated_at=excluded.updated_at`)
    .bind(id, user.id, version, JSON.stringify({ ...body, id, userId: user.id }), Number(body.sampleSessions ?? 0), Number(body.sampleWords ?? 0), Number(body.sampleEvents ?? 0), String(body.createdAt ?? ""), String(body.updatedAt ?? "")).run();
  const profile = await env.DB.prepare("SELECT id FROM writer_profiles WHERE user_id = ? AND version = ?").bind(user.id, version).first<{ id: string }>();
  if (profile) await env.DB.prepare("UPDATE users SET active_profile_id = ? WHERE id = ?").bind(profile.id, user.id).run();
  // Samples and sessions both feed the fingerprint. The profile itself comes only from recorded sessions.
  if (profile) await rebuildFingerprint(env.DB, env.AI, user, { ...(body as unknown as WriterProfile), id: profile.id, userId: user.id });
  return json({ ok: true, version }, 201);
}

/** A missing thinking profile is rebuilt in the background at most this often per user, so a model that keeps failing is not called on every request. */
const THINKING_RETRY_MS = 60 * 60 * 1000;
const lastThinkingRetry = new Map<string, number>();

/** The user's latest fingerprint, with its text-derived statistics brought up to the current rules. */
async function currentFingerprint(env: Env, user: AppUser): Promise<StyleFingerprint | undefined> {
  const row = await env.DB.prepare("SELECT fingerprint_json FROM style_fingerprints WHERE user_id = ? ORDER BY version DESC LIMIT 1").bind(user.id).first<{ fingerprint_json: string }>();
  const stored = row ? JSON.parse(row.fingerprint_json) as StyleFingerprint : undefined;
  return stored ? withCurrentEvidence(env.DB, user.id, stored) : undefined;
}

/** What to tell the user when the AI service, and nothing in their writing, stopped a build or a check. */
function aiFailureResponse(failures: Partial<Record<AiFailureCode, number>>, unchanged: string): Response {
  const code = dominantFailure(failures);
  return json({ error: AI_FAILURE_MESSAGES[code].replace("Your draft is unchanged.", unchanged), code }, code === "AI_QUOTA_EXHAUSTED" ? 429 : 503);
}

/** Numbers only. Pair text never leaves the server. */
async function rebuildStylePairs(request: Request, env: Env, user: AppUser): Promise<Response> {
  const body = await parseBody(request).catch(() => ({} as Record<string, unknown>));
  // No model call is made until there is somewhere to store what it builds.
  if (!await pairTablesReady(env.DB)) return json({ error: "Style pairs cannot be built yet. The database needs an update first. Nothing was changed and no AI allowance was used.", code: "MIGRATION_PENDING" }, 503);
  const result = await rebuildPairs(env.DB, env.AI, user.id, { force: body.force === true });
  return result.failed ? aiFailureResponse(result.aiFailures, "Your style pairs are unchanged.") : json(result);
}

/**
 * Stores one session's revision pairs, then reads them once for preferences.
 * Counts only in the response and in the log. Pair text never leaves the server.
 */
async function saveRevisions(request: Request, env: Env, user: AppUser): Promise<Response> {
  const valid = validateRevisionUpload(await parseBody(request));
  if (!valid.ok) return json({ error: valid.error }, valid.status);
  const pending = () => json({ error: "Revision pairs cannot be saved yet. The database needs an update first.", code: "MIGRATION_PENDING" }, 503);
  // No model call is made until there is somewhere to store what it infers.
  if (!await revisionTablesReady(env.DB)) return pending();
  const saved = await saveRevisionPairs(env.DB, user.id, valid.upload);
  if (saved.pending) return pending();
  let updated = false; let count = (await loadPreferences(env.DB, user.id)).length; let neurons = 0;
  if (saved.stored > 0) {
    // A failed inference never fails the save. The pairs are stored either way.
    try {
      const inference = await inferPreferences(env.AI, valid.upload.pairs, await loadPreferences(env.DB, user.id), valid.upload.kind === "post_edit");
      neurons = inference.neurons;
      if (inference.updated && await savePreferences(env.DB, user.id, inference.preferences)) { updated = true; count = inference.preferences.length; }
    } catch { /* The stored preferences stay as they were. */ }
  }
  console.log(JSON.stringify({ message: "revision pairs saved", userId: user.id, kind: valid.upload.kind, register: valid.upload.register, stored: saved.stored, dropped: valid.dropped, preferencesUpdated: updated, preferences: count, neurons }));
  return json({ stored: saved.stored, preferences: { updated, count } }, 201);
}

/** The held-out check: numbers only, stored beside the build they describe. */
/**
 * The controlled test: whole sessions held out, three conditions, numbers
 * only. The seed makes a run repeatable.
 */
async function runConditionsCheck(request: Request, env: Env, user: AppUser): Promise<Response> {
  const body = await parseBody(request).catch(() => ({} as Record<string, unknown>));
  const seed = typeof body.seed === "number" && Number.isFinite(body.seed) ? Math.floor(body.seed) : DEFAULT_HELD_OUT_SEED;
  const [pairs, sessions, samples, revisionPairs] = await Promise.all([loadPairs(env.DB, user.id), loadEligibleSessions(env.DB, user.id), loadSamples(env.DB, user.id), loadRevisionPairs(env.DB, user.id)]);
  const report = await heldOutByCondition(env.AI, { pairs, sessions, samples, revisionPairs }, seed);
  console.log(JSON.stringify({ message: "held-out conditions check", userId: user.id, ...report }));
  if (report.status === "no_conversions" && Object.keys(report.aiFailures).length) return aiFailureResponse(report.aiFailures, "Nothing was changed.");
  return json(report);
}

async function runHeldOutCheck(env: Env, user: AppUser): Promise<Response> {
  const [pairs, fingerprint] = await Promise.all([loadPairs(env.DB, user.id), currentFingerprint(env, user)]);
  const report = await heldOutEvaluation(env.AI, pairs, fingerprint);
  console.log(JSON.stringify({ message: "held-out check", userId: user.id, ...report }));
  if (report.status === "no_conversions" && Object.keys(report.aiFailures).length) return aiFailureResponse(report.aiFailures, "Nothing was changed.");
  if (report.status === "completed") await saveHeldOut(env.DB, user.id, report);
  return json(report);
}

async function transformDraft(request: Request, env: Env, user: AppUser, ctx: ExecutionContext): Promise<Response> {
  const body = await parseBody(request);
  const draft = typeof body.draft === "string" ? body.draft.trim() : "";
  if (!draft) return json({ error: "A completed draft is required." }, 400);
  if (draft.length > 60_000) return json({ error: "Drafts must be 60,000 characters or fewer." }, 413);
  const profile = await loadActiveProfile(env.DB, user.id);
  if (!profile) return json({ error: "Complete calibration to create an active Writer Profile." }, 409);
  const fingerprint = await currentFingerprint(env, user);
  // Empty until the pairs are built, and empty before migration 0006 is applied. The transform then runs on exemplars alone.
  const pairs = await loadPairs(env.DB, user.id);
  let result; const startedAt = Date.now();
  // The condition is for the controlled test. Left out, the engine uses the richest one it has evidence for.
  const condition = CONDITIONS.find((name) => name === body.condition);
  if (body.condition !== undefined && !condition) return json({ error: "Condition must be exemplars, checklist or traces." }, 400);
  const seed = typeof body.seed === "number" && Number.isFinite(body.seed) ? Math.floor(body.seed) : undefined;
  const preferences = await loadPreferences(env.DB, user.id);
  try { result = await transformWithProfile(env.AI, draft, profile, fingerprint, { pairs, preferences, ...(condition ? { condition } : {}), ...(seed === undefined ? {} : { seed }) }); }
  catch (error) {
    const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "GENERATION_FAILED";
    console.error(JSON.stringify({ message: "transformation failed", code, userId: user.id, wallTimeMs: Date.now() - startedAt }));
    // A failure of the AI service is reported as what it is, with its own status. Anything else is a failed transformation.
    const aiMessage = code in AI_FAILURE_MESSAGES ? AI_FAILURE_MESSAGES[code as AiFailureCode] : undefined;
    return aiMessage ? json({ error: aiMessage, code }, code === "AI_QUOTA_EXHAUSTED" ? 429 : 503) : json({ error: "We couldn’t complete this transformation. Your original draft is unchanged. Please try again.", code }, 422);
  }
  // Metadata only: scores, counts and reasons. Never draft, exemplar or output text.
  const wallTimeMs = Date.now() - startedAt;
  // Spoken evidence with no thinking profile means the call that builds it failed earlier. The transform has gone ahead
  // without it. One background attempt an hour puts it right once the model answers again.
  if (result.diagnostics.evidence.checklist.state === "missing" && Date.now() - (lastThinkingRetry.get(user.id) ?? 0) > THINKING_RETRY_MS) {
    lastThinkingRetry.set(user.id, Date.now());
    ctx.waitUntil(rebuildFingerprint(env.DB, env.AI, user).catch(() => undefined));
  }
  console.log(JSON.stringify({ message: "transformation diagnostics", userId: user.id, wallTimeMs, ...result.diagnostics }));
  return json({ transformed: result.transformed, provider: "Cloudflare Workers AI", model: STYLE_MODEL, profileVersion: profile.version, profileConfidence: profile.confidence.overall, candidateScores: result.scores.map((score) => ({ meaning: score.meaning, style: score.style, fluency: score.fluency, movement: score.movement, total: score.total, valid: score.valid, warnings: score.warnings })), movement: result.diagnostics.movement, register: result.diagnostics.register, condition: result.diagnostics.condition, passive: result.diagnostics.passive, evidence: result.diagnostics.evidence, oneVoice: result.diagnostics.oneVoice, sections: result.sections, closeToSource: result.closeToSource, modelCalls: result.diagnostics.modelCalls, neurons: result.diagnostics.neurons, aiFailures: result.diagnostics.aiFailures, wallTimeMs, fingerprintVersion: fingerprint?.version, wordCounts: { source: words(draft), output: words(result.transformed) } });
}

async function activeProfile(env: Env, user: AppUser): Promise<Response> {
  const profile = await loadActiveProfile(env.DB, user.id);
  return profile ? json({ profile }) : json({ error: "No active Writer Profile." }, 404);
}

/** Metadata only. Sample text is stored and used for style, and is never returned in a list or logged. */
async function createWritingSample(request: Request, env: Env, user: AppUser): Promise<Response> {
  const result = await addSample(env.DB, user.id, await parseBody(request));
  if (!result.ok) return json({ error: result.error }, result.status);
  const fingerprint = await rebuildFingerprint(env.DB, env.AI, user);
  console.log(JSON.stringify({ message: "writing sample added", userId: user.id, wordCount: result.sample.wordCount, register: result.sample.register, kind: result.sample.kind, fingerprintVersion: fingerprint.version, thinkingProfileRefreshed: fingerprint.thinkingProfileRefreshed }));
  return json({ sample: result.sample, fingerprint }, 201);
}

async function removeWritingSample(id: string, env: Env, user: AppUser): Promise<Response> {
  if (!await deleteSample(env.DB, user.id, id)) return json({ error: "Sample not found." }, 404);
  const fingerprint = await rebuildFingerprint(env.DB, env.AI, user);
  return json({ ok: true, fingerprint });
}

async function startOnboarding(env: Env, user: AppUser): Promise<AppUser> {
  if (user.onboardingStatus !== "NEW") return user;
  await env.DB.prepare("UPDATE users SET onboarding_status = 'CALIBRATION_IN_PROGRESS', onboarding_step = 0 WHERE id = ?").bind(user.id).run();
  return { ...user, onboardingStatus: "CALIBRATION_IN_PROGRESS", onboardingStep: 0 };
}

async function completeOnboarding(env: Env, user: AppUser): Promise<AppUser | undefined> {
  if (user.onboardingStatus !== "INITIAL_PROFILE_READY") return undefined;
  const completedAt = new Date().toISOString();
  await env.DB.prepare("UPDATE users SET onboarding_status = 'COMPLETE', onboarding_step = 4, onboarding_completed_at = ? WHERE id = ?").bind(completedAt, user.id).run();
  return { ...user, onboardingStatus: "COMPLETE", onboardingStep: 4, onboardingCompletedAt: completedAt };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health" && request.method === "GET") return json({ ok: true, phase: 2 });
      if (url.pathname.startsWith("/api/")) {
        const user = await authenticatedUser(request, env, ctx);
        if (!user) return json({ error: "Cloudflare Access authentication is required." }, 401);
        if (url.pathname === "/api/me" && request.method === "GET") return json(user);
        if (url.pathname === "/api/onboarding/start" && request.method === "POST") return json(await startOnboarding(env, user));
        if (url.pathname === "/api/onboarding/complete" && request.method === "POST") {
          const completed = await completeOnboarding(env, user);
          return completed ? json(completed) : json({ error: "Complete all four calibration tasks first." }, 409);
        }
        if (url.pathname === "/api/sessions" && request.method === "POST") return await saveSession(request, env, user);
        if (url.pathname === "/api/profile" && request.method === "GET") return await activeProfile(env, user);
        if (url.pathname === "/api/profiles" && request.method === "POST") return await saveProfile(request, env, user);
        if (url.pathname === "/api/sessions/ids" && request.method === "GET") return json({ ids: await sessionIdsWithText(env.DB, user.id) });
        if (url.pathname === "/api/fingerprint/rebuild" && request.method === "POST") return json(await rebuildFingerprint(env.DB, env.AI, user));
        if (url.pathname === "/api/writing-samples" && request.method === "GET") return json({ samples: await listSamples(env.DB, user.id) });
        if (url.pathname === "/api/writing-samples" && request.method === "POST") return await createWritingSample(request, env, user);
        const sampleId = url.pathname.match(/^\/api\/writing-samples\/([\w-]{1,64})$/)?.[1];
        if (sampleId && request.method === "DELETE") return await removeWritingSample(sampleId, env, user);
        if (url.pathname === "/api/revision-pairs" && request.method === "POST") return await saveRevisions(request, env, user);
        if (url.pathname === "/api/revision-pairs" && request.method === "GET") return json(await revisionStatus(env.DB, user.id));
        if (url.pathname === "/api/transfer-pairs" && request.method === "GET") return json(await pairStatus(env.DB, user.id, await currentCorpusKey(env.DB, user.id)));
        if (url.pathname === "/api/transfer-pairs/rebuild" && request.method === "POST") return await rebuildStylePairs(request, env, user);
        if (url.pathname === "/api/evaluation/held-out" && request.method === "POST") return await runHeldOutCheck(env, user);
        if (url.pathname === "/api/evaluation/conditions" && request.method === "POST") return await runConditionsCheck(request, env, user);
        if (url.pathname === "/api/transform" && request.method === "POST") return await transformDraft(request, env, user, ctx);
        return json({ error: "Not found" }, 404);
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected error";
      console.error(JSON.stringify({ message: "request failed", error: message, method: request.method, path: url.pathname }));
      return json({ error: "Unexpected server error." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
