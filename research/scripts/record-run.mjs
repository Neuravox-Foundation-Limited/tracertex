#!/usr/bin/env node
/**
 * Writes a metadata-only run record from a /api/transform response.
 *
 *   node research/scripts/record-run.mjs --label real-note-single --response response.json \
 *     [--environment production] [--document "private benchmark, single line breaks"] \
 *     [--writer "owner profile"] [--commit <hash>] [--worker-version <id>] [--date YYYY-MM-DD]
 *
 * Only the fields listed below are copied, and only numbers, booleans and
 * known labels. The rewritten text and the review warnings (which quote the
 * draft) are never written. The repository is public.
 */
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs, []));
if (!args.label || !args.response) { console.error("Usage: record-run.mjs --label <name> --response <file> [--environment] [--document] [--writer] [--commit] [--worker-version] [--date]"); process.exit(1); }

const response = JSON.parse(readFileSync(args.response, "utf8"));
const number = (value) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const numbers = (object, keys) => Object.fromEntries(keys.map((key) => [key, number(object?.[key])]).filter(([, value]) => value !== undefined));
const OUTCOMES = ["transformed", "kept_as_source", "below_movement_floor", "preserved"];
const KEPT_REASONS = ["NO_MODEL_OUTPUT", "NO_SAFE_CANDIDATE", "GLOBAL_VALIDATION"];
const REASONS = ["LOW_MOVEMENT", "LOW_STRUCTURAL_MOVEMENT", "SOURCE_SENTENCES_RETAINED"];
const label = (value, allowed) => allowed.includes(value) ? value : undefined;
const short = (value) => typeof value === "string" ? value.slice(0, 120) : undefined;
const git = () => { try { return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim(); } catch { return undefined; } };

const record = {
  label: args.label.replace(/[^a-z0-9-]/gi, "-"),
  date: args.date ?? new Date().toISOString().slice(0, 10),
  commit: args.commit ?? git(),
  workerVersion: args["worker-version"],
  environment: short(args.environment),
  document: short(args.document),
  writer: short(args.writer),
  status: response.error ? "failed" : "completed",
  errorCode: /^[A-Z_]+$/.test(response.code ?? "") ? response.code : undefined,
  model: /^@cf\/[\w./-]+$/.test(response.model ?? "") ? response.model : undefined,
  profileVersion: number(response.profileVersion),
  profileConfidence: number(response.profileConfidence),
  fingerprintVersion: number(response.fingerprintVersion),
  wallTimeMs: number(response.wallTimeMs),
  modelCalls: number(response.modelCalls),
  wordCounts: numbers(response.wordCounts, ["source", "output"]),
  belowMovementFloor: typeof response.belowMovementFloor === "boolean" ? response.belowMovementFloor : undefined,
  retried: typeof response.retried === "boolean" ? response.retried : undefined,
  movement: response.movement ? { ...numbers(response.movement, ["sentenceRetention", "exactSentenceRetention", "lexicalChange", "clauseOrderChange", "boundaryChange", "openingChange", "paragraphRestructure", "structuralScore", "movementScore"]), tooLightReasons: (response.movement.tooLightReasons ?? []).map((reason) => label(reason, REASONS)).filter(Boolean) } : undefined,
  sections: Array.isArray(response.sections) ? response.sections.map((section) => ({ ...numbers(section, ["index", "wordCount", "modelCalls"]), hasHeading: Boolean(section.hasHeading), outcome: label(section.outcome, OUTCOMES), keptReason: label(section.keptReason, KEPT_REASONS), scores: section.scores ? numbers(section.scores, ["meaning", "style", "fluency", "movement", "total"]) : undefined })) : undefined,
};

const directory = join(dirname(fileURLToPath(import.meta.url)), "..", "runs");
mkdirSync(directory, { recursive: true });
const file = join(directory, `${record.date}-${record.label}.json`);
writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
console.log(file);
