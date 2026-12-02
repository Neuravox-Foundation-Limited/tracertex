export type EventSource = "keyboard" | "paste" | "composition" | "history" | "unknown";

export interface BaseWritingEvent {
  id: string;
  sessionId: string;
  timestamp: number;
  sequence: number;
}

interface TextMutation extends BaseWritingEvent {
  position: number;
  source: EventSource;
}

export interface InsertEvent extends TextMutation { type: "insert"; text: string }
export interface DeleteEvent extends TextMutation { type: "delete"; text: string }
export interface ReplaceEvent extends TextMutation { type: "replace"; removedText: string; insertedText: string }
export interface PasteEvent extends TextMutation { type: "paste"; text: string }
export interface SelectionEvent extends BaseWritingEvent { type: "selection"; anchor: number; focus: number }
export interface CursorEvent extends BaseWritingEvent { type: "cursor"; position: number }
export interface UndoEvent extends BaseWritingEvent { type: "undo" }
export interface RedoEvent extends BaseWritingEvent { type: "redo" }
export interface CompositionEvent extends TextMutation { type: "composition"; text: string; phase: "start" | "update" | "end" }
export interface FocusEvent extends BaseWritingEvent { type: "focus" | "blur" }
export interface CheckpointEvent extends BaseWritingEvent { type: "checkpoint"; document: string }

export type WritingEvent = InsertEvent | DeleteEvent | ReplaceEvent | PasteEvent | SelectionEvent | CursorEvent | UndoEvent | RedoEvent | CompositionEvent | FocusEvent | CheckpointEvent;

export type CalibrationTaskType = "personal" | "explanation" | "argument" | "revision";

export type OnboardingStatus = "NEW" | "CALIBRATION_IN_PROGRESS" | "INITIAL_PROFILE_READY" | "COMPLETE";

export interface AppUser {
  id: string;
  email: string;
  displayName?: string;
  createdAt: string;
  lastSeenAt?: string;
  onboardingStatus: OnboardingStatus;
  onboardingStep: number;
  onboardingCompletedAt?: string;
  activeProfileId?: string;
}

export interface PauseBucket {
  label: "< 500 ms" | "500 ms–1 s" | "1–2 s" | "2–5 s" | "5–10 s" | "> 10 s";
  count: number;
}

export interface PauseContextCounts {
  insideWord: number;
  betweenWords: number;
  afterComma: number;
  afterPunctuation: number;
  sentenceBoundary: number;
  paragraphBoundary: number;
}

export interface SessionMetrics {
  durationMs: number;
  totalCharactersInserted: number;
  totalCharactersDeleted: number;
  finalCharacterCount: number;
  finalWordCount: number;
  meanInterInputIntervalMs: number;
  medianInterInputIntervalMs: number;
  meanBurstLength: number;
  medianBurstLength: number;
  meanPauseMs: number;
  medianPauseMs: number;
  pauseDistribution: PauseBucket[];
  pauseContexts: PauseContextCounts;
  deletionRate: number;
  replacementRate: number;
  cursorReturnCount: number;
  selectionCount: number;
  undoCount: number;
  redoCount: number;
  sentenceCount: number;
  paragraphCount: number;
  meanSentenceWords: number;
  meanParagraphWords: number;
  revisionCount: number;
}

export interface WritingSession {
  id: string;
  userId?: string;
  promptId: string;
  prompt: string;
  taskType: CalibrationTaskType;
  startedAt: string;
  completedAt: string;
  startingDocument: string;
  finalDocument: string;
  events: WritingEvent[];
  metrics: SessionMetrics;
  /** Only genuine user-authored calibration is eligible to teach personal style. */
  styleEligible?: boolean;
}

/** How a piece of style evidence is written. Calibration tasks are mapped onto it; pasted samples state it. */
export type EvidenceRegister = "formal" | "informal";

/**
 * Writing the user wrote themselves, without AI, and pasted in as extra style
 * evidence. Language only: it has no keystrokes, so it never informs the
 * interaction or composition profile.
 */
export interface WritingSample { id: string; register: EvidenceRegister; /** Absent on samples stored before kinds existed, which are all written. */ kind?: EvidenceKind; text: string; createdAt: string }

/**
 * What a pasted sample is evidence of.
 * - "written": prose the user wrote. It shows sentence construction.
 * - "spoken": a transcript of the user talking. Its punctuation and sentence
 *   boundaries belong to the transcriber, so it shows vocabulary and how a
 *   point is argued, and never sentence construction.
 * - "edited": speech the user then edited into prose. It counts as written.
 */
export type EvidenceKind = "written" | "spoken" | "edited";

/**
 * Where a revision pair came from.
 * - "calibration": the writer changed their own text while writing a calibration task.
 * - "speak_edit": the writer edited a transcript of their own speech into prose.
 * - "post_edit": the writer corrected TracerText's output. These say most directly what the engine got wrong for this writer.
 */
export type RevisionKind = "calibration" | "speak_edit" | "post_edit";

/**
 * One revision: a sentence as it stood, and the same sentence after the writer
 * changed it, with the words taken out and put in. Private to the user. Never logged.
 */
export interface RevisionPair { id: string; sessionId: string; kind: RevisionKind; register: EvidenceRegister; before: string; after: string; removed: string; inserted: string; /** Milliseconds into the session, or since the output was shown. */ at: number; createdAt?: string }

/** A preference inferred from revision pairs: what the writer chose over what the text had, and how many revisions show it. */
export interface StylePreference { statement: string; count: number; /** How many of those revisions were corrections of TracerText's own output. */ postEdits: number }

/** The fixed set of things a style checklist records about a writer. */
export type ChecklistField = "openings" | "linking" | "qualification" | "connectives_used" | "connectives_avoided" | "progression" | "words" | "punctuation" | "avoid";
/** One filled entry: what the writer does, and at least two instances quoted from their own writing. */
export interface ChecklistEntry { field: ChecklistField; statement: string; evidence: string[]; /** True when the instances come from speech, which is allowed for word-level preferences and connectives only. */ fromSpeech?: boolean }
/**
 * An evidence-bound description of how one writer writes. Every entry cites
 * the writer's own words. A field with no evidence has no entry. Built by one
 * model call when the written corpus changes, and cached.
 */
export interface StyleChecklist { corpusKey: string; rules: number; createdAt: string; entries: ChecklistEntry[] }

/** What a passage is doing, so that examples can be matched to the passage being rewritten. */
export type SentenceFunction = "claim" | "evidence" | "recommendation" | "condition" | "list_item";

/**
 * A before-and-after of the task itself: a flat, generic rendering of a short
 * passage, and the same passage as this writer wrote it. "generated" pairs have
 * a model-written generic side. "natural" pairs come from speech the writer
 * then edited, where the transcript is the before and the edited text the after.
 */
export interface TransferPair { id: string; sourceId: string; kind: EvidenceKind; register: EvidenceRegister; origin: "generated" | "natural"; sentenceFunction: SentenceFunction; neutral: string; original: string; neutralWords: number; originalWords: number }

export type ThinkingAspect = "opening" | "ordering" | "examples" | "emphasis" | "commitment" | "words" | "connectives";
/** One evidence-bound observation about how the speaker makes a point, with the number of times it was seen. */
export interface ThinkingObservation { aspect: ThinkingAspect; observation: string; count: number }
/** Built from spoken evidence by one model call and cached until that evidence changes. */
export interface ThinkingProfile { sampleIds: string[]; sourceWordCount: number; createdAt: string; observations: ThinkingObservation[]; /** Which rules the observations were built under. Absent on the first profiles, which were often generic. A lower number means the profile is rebuilt. */ rules?: number }

/** Words of evidence by kind and register. Written and edited counts are of running prose after filtering. Spoken counts are of the cleaned transcript. */
export interface EvidenceWords { writtenFormal: number; writtenInformal: number; editedFormal: number; editedInformal: number; spoken: number }

/** Grammatical voice measured from prose: the share of sentences with a passive construction. */
export interface VoiceProfile { sentenceCount: number; passiveSentences: number; passiveShare: number }

export type OpeningType = "subject" | "firstPerson" | "connective" | "subordinate" | "prepositional" | "participial";

export interface RhythmProfile {
  sentenceCount: number;
  lengthQuantiles: { p10: number; p25: number; p50: number; p75: number; p90: number };
  lengthStdDev: number;
  /** Share of sentences of 8 words or fewer. */
  shortSentenceShare: number;
  /** Share of sentences of 28 words or more. */
  longSentenceShare: number;
  /** Mean absolute difference in length between neighbouring sentences. */
  adjacentLengthDelta: number;
  openingTypes: Record<OpeningType, number>;
  commasPerSentence: number;
  marksPer100Words: { semicolon: number; colon: number; dash: number; parenthesis: number };
  coordinatedSentenceShare: number;
  subordinatedSentenceShare: number;
}

export interface StyleFingerprint {
  id?: string;
  writerProfileId?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  sourceSessionIds: string[];
  sourceWordCount: number;
  statistics: {
    meanSentenceWords: number;
    sentenceLengthDistribution: number[];
    meanParagraphWords: number;
    paragraphLengthDistribution: number[];
    punctuationFrequency: Record<string, number>;
    transitionFrequency: Record<string, number>;
    hedgeFrequency: Record<string, number>;
    functionWordFrequency: Record<string, number>;
    sentenceOpeningPatterns: string[];
    commonPhrases: string[];
    /** Sentence architecture measured from genuine prose; absent on fingerprints stored before it existed. */
    rhythm?: RhythmProfile;
    /** Active and passive habit measured from genuine prose; absent on fingerprints stored before it existed. */
    voice?: VoiceProfile;
    /** Rhythm measured separately on formal and on informal running prose. */
    rhythmByRegister?: Partial<Record<EvidenceRegister, RhythmProfile>>;
    evidenceWords?: EvidenceWords;
    /** Which rules built the text-derived statistics. A lower number means they are rebuilt before use. */
    evidenceVersion?: number;
  };
  rhetoricalPatterns: {
    sentenceConstruction: string[];
    paragraphMovement: string[];
    qualificationPatterns: string[];
    argumentPatterns: string[];
    transitionPatterns: string[];
    lexicalPreferences: string[];
    avoidedPatterns: string[];
  };
  /** A pool of whole-sentence excerpts, several per session or sample. Each request draws from it by register. */
  representativeExcerpts: Array<{ sessionId: string; taskType: CalibrationTaskType | "sample"; register?: EvidenceRegister; text: string }>;
  /** Pasted writing samples that contributed, by id. */
  sourceSampleIds?: string[];
  thinkingProfile?: ThinkingProfile;
  styleChecklist?: StyleChecklist;
  confidence: { statistics: number; rhetoricalPatterns: number; exemplars: number; overall: number };
}

export interface FrequencyItem { value: string; frequency: number }

export interface WriterProfile {
  id?: string;
  userId?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  sampleSessions: number;
  sampleWords: number;
  sampleEvents: number;
  interaction: {
    medianInputIntervalMs: number;
    inputIntervalDistribution: number[];
    medianBurstLength: number;
    burstLengthDistribution: number[];
    medianPauseMs: number;
    pauseDistribution: number[];
    deletionRate: number;
    replacementRate: number;
    cursorReturnRate: number;
    selectionRate: number;
    undoRate: number;
  };
  linguistic: {
    meanSentenceWords: number;
    sentenceLengthDistribution: number[];
    meanParagraphWords: number;
    paragraphLengthDistribution: number[];
    punctuationFrequency: Record<string, number>;
    commonWords: FrequencyItem[];
    commonPhrases: FrequencyItem[];
  };
  composition: {
    sentenceRevisionRate: number;
    paragraphRevisionRate: number;
    expansionRate: number;
    compressionRate: number;
    phraseReplacementRate: number;
  };
  confidence: {
    overall: number;
    interaction: number;
    linguistic: number;
    composition: number;
    explanation: string;
  };
}

export interface TracerTextSettings {
  burstThresholdMs: number;
  checkpointInterval: number;
  syncSummaries: boolean;
}

export interface TracerTextExport {
  format: "tracertext-export";
  schemaVersion: 1;
  exportedAt: string;
  sessions: WritingSession[];
  profiles: WriterProfile[];
  settings: TracerTextSettings;
}
