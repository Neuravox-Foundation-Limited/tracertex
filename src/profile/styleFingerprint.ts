import type { CalibrationTaskType, EvidenceRegister, StyleFingerprint, WriterProfile, WritingSample, WritingSession } from "../editor/eventTypes";
import { extractTextFeatures, paragraphs, sentences } from "./extractFeatures";
import { buildRhythmProfile } from "./rhythm";
import { measureVoice } from "./voice";

const WORD = /[\p{L}\p{N}'’-]+/gu;
const words = (text: string) => text.match(WORD) ?? [];
const countTerms = (text: string, terms: string[]) => Object.fromEntries(terms.map((term) => [term, (text.match(new RegExp(`\\b${term}\\b`, "giu")) ?? []).length]).filter(([, count]) => count));
const top = (items: Array<[string, number]>, limit: number) => items.sort((a, b) => b[1] - a[1]).slice(0, limit).map(([value]) => value);
const transitions = ["however", "therefore", "moreover", "instead", "for example", "for instance", "meanwhile", "although", "because", "while", "first", "finally"];
const hedges = ["may", "might", "could", "likely", "possibly", "perhaps", "generally", "often", "typically", "suggests"];
const functionWords = ["and", "but", "or", "so", "because", "although", "while", "however", "that", "which", "with", "for", "from", "into", "this", "these"];

export interface ExemplarRetriever {
  retrieve(draft: string, fingerprint: StyleFingerprint, limit: number): StyleFingerprint["representativeExcerpts"];
}

const isFormalDraft = (lower: string) => /\b(should|recommend|policy|therefore|must)\b/.test(lower);

const registerFor = (draft: string): string[] => {
  const lower = draft.toLowerCase();
  if (isFormalDraft(lower)) return ["argument", "explanation", "revision", "personal"];
  if (/\b(i |my |me |yesterday|felt)\b/.test(lower)) return ["personal", "explanation", "argument", "revision"];
  if (/\b(how|why|process|system|explain)\b/.test(lower)) return ["explanation", "argument", "revision", "personal"];
  return ["argument", "explanation", "personal", "revision"];
};

type Excerpt = StyleFingerprint["representativeExcerpts"][number];

/** Calibration tasks carry no stated register, so it follows from the task: personal writing is informal, the rest formal. */
export const registerOfTask = (taskType: CalibrationTaskType | "sample"): EvidenceRegister => taskType === "personal" ? "informal" : "formal";
const registerOf = (excerpt: Excerpt): EvidenceRegister => excerpt.register ?? registerOfTask(excerpt.taskType);

/** Words of exemplar text placed in front of the model for one request. */
export const EXEMPLAR_WORD_BUDGET = 600;

/**
 * Excerpts for one draft, within a word budget. Register match comes first: a
 * formal draft is shown the writer's formal writing before anything else.
 * Variety comes second: one excerpt from each source before a second from any.
 * Pasted samples and authored calibration tasks outrank the revision task,
 * which starts from supplied prose.
 */
export function selectExemplars(draft: string, fingerprint: StyleFingerprint, maximumWords = EXEMPLAR_WORD_BUDGET): Excerpt[] {
  const preferred = registerFor(draft);
  const formal = isFormalDraft(draft.toLowerCase()); const informal = preferred[0] === "personal";
  const wanted: EvidenceRegister | undefined = formal ? "formal" : informal ? "informal" : undefined;
  const taskRank = (excerpt: Excerpt) => excerpt.taskType === "sample" ? (registerOf(excerpt) === wanted ? -1 : 1.5) : preferred.indexOf(excerpt.taskType);
  const bySource = new Map<string, Excerpt[]>();
  for (const excerpt of fingerprint.representativeExcerpts) bySource.set(excerpt.sessionId, [...(bySource.get(excerpt.sessionId) ?? []), excerpt]);
  const sources = [...bySource.values()].sort((a, b) => taskRank(a[0]!) - taskRank(b[0]!));
  // A personal, conversational sample is the weakest evidence for a formal
  // source. It is used only when there is too little other genuine writing.
  const matching = sources.filter((source) => !wanted || registerOf(source[0]!) === wanted);
  const usable = formal && sources.filter((source) => registerOf(source[0]!) === "formal").length >= 2 ? matching : [...matching, ...sources.filter((source) => !matching.includes(source))];
  const selected: Excerpt[] = []; let total = 0;
  for (let round = 0; round < 6; round += 1) {
    for (const source of usable) {
      const excerpt = source[round]; if (!excerpt) continue;
      const length = words(excerpt.text).length;
      if (selected.length && total + length > maximumWords) continue;
      selected.push(excerpt); total += length;
    }
  }
  return selected;
}

/** One excerpt per source, in register order. An embedding retriever can later implement this interface. */
export const heuristicExemplarRetriever: ExemplarRetriever = {
  retrieve(draft, fingerprint, limit) {
    const seen = new Set<string>();
    return selectExemplars(draft, fingerprint, Number.MAX_SAFE_INTEGER).filter((excerpt) => !seen.has(excerpt.sessionId) && Boolean(seen.add(excerpt.sessionId))).slice(0, Math.min(6, Math.max(3, limit)));
  },
};

/** Whole sentences with their punctuation intact: rhythm is unreadable in a bare word stream. */
export function excerptFrom(text: string, maximumWords = 120): string {
  const source = paragraphs(text).find((part) => words(part).length >= 50) ?? text;
  const kept: string[] = []; let total = 0;
  for (const sentence of sentences(source)) {
    const length = words(sentence).length;
    if (kept.length && total + length > maximumWords) break;
    kept.push(sentence); total += length;
  }
  return kept.join(" ").trim();
}

/** Revision tasks start from supplied prose, so they describe rhythm only when nothing else does. */
export function rhythmSourceTexts(sessions: WritingSession[]): string[] {
  const authored = sessions.filter((session) => session.taskType !== "revision");
  return (authored.length >= 2 ? authored : sessions).map((session) => session.finalDocument);
}

/** Up to `limit` excerpts of whole sentences from one text, spread across it so they do not all come from its opening. */
export function excerptsFrom(text: string, limit = 3, maximumWords = 110, minimumWords = 35): string[] {
  const chunks: string[] = [];
  for (const paragraph of paragraphs(text)) {
    let kept: string[] = []; let total = 0;
    const close = () => { if (total >= minimumWords) chunks.push(kept.join(" ").trim()); kept = []; total = 0; };
    for (const sentence of sentences(paragraph)) {
      const length = words(sentence).length;
      if (kept.length && total + length > maximumWords) close();
      kept.push(sentence); total += length;
    }
    close();
  }
  if (!chunks.length) { const whole = excerptFrom(text, maximumWords); return words(whole).length >= 30 ? [whole] : []; }
  if (chunks.length <= limit) return chunks;
  return Array.from({ length: limit }, (_, index) => chunks[Math.round(index * (chunks.length - 1) / Math.max(1, limit - 1))]!);
}

/** Total words kept in the stored pool. Each request draws at most EXEMPLAR_WORD_BUDGET from it. */
export const EXCERPT_POOL_WORDS = 3_000;

/**
 * The excerpt pool: several excerpts from every style-eligible session and
 * every pasted sample, newest first, one from each source before a second from
 * any, so a long sample cannot crowd out the rest.
 */
export function selectRepresentativeExcerpts(sessions: WritingSession[], samples: WritingSample[] = []): StyleFingerprint["representativeExcerpts"] {
  const sources: Excerpt[][] = [
    ...[...samples].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((sample) => excerptsFrom(sample.text.trim(), 5).map((text) => ({ sessionId: sample.id, taskType: "sample" as const, register: sample.register, text }))),
    ...[...sessions].sort((a, b) => b.completedAt.localeCompare(a.completedAt)).map((session) => excerptsFrom(session.finalDocument.trim(), 3).map((text) => ({ sessionId: session.id, taskType: session.taskType, register: registerOfTask(session.taskType), text }))),
  ];
  const selected: Excerpt[] = []; let total = 0;
  for (let round = 0; round < 5; round += 1) {
    for (const source of sources) {
      const excerpt = source[round]; if (!excerpt) continue;
      const length = words(excerpt.text).length;
      if (total + length > EXCERPT_POOL_WORDS) continue;
      selected.push(excerpt); total += length;
    }
  }
  return selected;
}

/**
 * Pasted samples are language-only evidence. They join the corpus for
 * exemplars, rhythm, voice and vocabulary counts. The interaction and
 * composition profile comes from recorded sessions and is not touched here.
 */
export function buildStyleFingerprint(sessions: WritingSession[], profile: WriterProfile, previous?: StyleFingerprint, samples: WritingSample[] = []): StyleFingerprint {
  const eligible = sessions.filter((session) => session.styleEligible !== false && session.finalDocument.trim().length > 0);
  const pasted = samples.filter((sample) => sample.text.trim().length > 0);
  const authoredTexts = [...rhythmSourceTexts(eligible), ...pasted.map((sample) => sample.text)];
  const corpus = [...eligible.map((session) => session.finalDocument), ...pasted.map((sample) => sample.text)].join("\n\n");
  const features = extractTextFeatures(corpus);
  const opens = sentences(corpus).map((sentence) => words(sentence).slice(0, 3).join(" ").toLowerCase()).filter(Boolean);
  const phrases = top(features.phrases, 18);
  const excerpts = selectRepresentativeExcerpts(eligible, pasted);
  const sourceWordCount = words(corpus).length;
  const evidence = Math.min(100, Math.round(sourceWordCount / 8));
  const exemplarConfidence = Math.min(100, new Set(excerpts.map((excerpt) => excerpt.sessionId)).size * 20);
  return {
    writerProfileId: profile.id,
    version: (previous?.version ?? 0) + 1,
    createdAt: previous?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
    sourceSessionIds: eligible.map((session) => session.id), sourceSampleIds: pasted.map((sample) => sample.id), sourceWordCount,
    statistics: {
      meanSentenceWords: profile.linguistic.meanSentenceWords, sentenceLengthDistribution: profile.linguistic.sentenceLengthDistribution,
      meanParagraphWords: profile.linguistic.meanParagraphWords, paragraphLengthDistribution: profile.linguistic.paragraphLengthDistribution,
      punctuationFrequency: features.punctuationFrequency, transitionFrequency: countTerms(corpus, transitions), hedgeFrequency: countTerms(corpus, hedges), functionWordFrequency: countTerms(corpus, functionWords),
      sentenceOpeningPatterns: top([...new Map(opens.map((item) => [item, opens.filter((candidate) => candidate === item).length])).entries()], 8), commonPhrases: phrases,
      rhythm: buildRhythmProfile(authoredTexts),
      voice: measureVoice(authoredTexts),
    },
    rhetoricalPatterns: { sentenceConstruction: [], paragraphMovement: [], qualificationPatterns: [], argumentPatterns: [], transitionPatterns: [], lexicalPreferences: [], avoidedPatterns: [] },
    representativeExcerpts: excerpts,
    confidence: { statistics: evidence, rhetoricalPatterns: 0, exemplars: exemplarConfidence, overall: Math.round((evidence + exemplarConfidence) / 2) },
  };
}
