import type { VoiceProfile } from "../editor/eventTypes";
import { rhythmSentences } from "./rhythm";

/**
 * Grammatical voice, measured the same way on the writer's genuine prose, on a
 * source passage and on a candidate rewrite. The detector is a deterministic
 * pattern (a form of "be" or "get" followed by a past participle). It is not a
 * parser, and it does not need to be: the same small bias applies to all three
 * texts, and only the difference between them is used.
 */

const IRREGULAR = "found made done given taken shown known seen built held set put paid sold told kept led left met run sent spent won written drawn driven chosen brought bought thought taught caught begun borne born cut fed felt heard hit laid lost meant read said sought shot shut struck sworn understood withdrawn worn grown thrown broken spoken stolen forgotten hidden beaten eaten overseen undertaken overtaken mistaken proven sewn sown bound wound ground hung dealt bent lent".split(" ");
const NOT_PARTICIPLES = new Set(["indeed", "hundred", "sacred", "naked", "wicked", "need", "speed", "proceed", "exceed", "succeed", "feed", "seed", "shed", "embed"]);
const ADVERB = "(?:\\s+(?:not|yet|also|then|only|still|already|now|often|never|always|just|both|first|\\w+ly))*";
const PASSIVE = new RegExp(`\\b(?:is|are|was|were|be|been|being|am|gets?|got)${ADVERB}\\s+(\\w{4,}ed|(?:re|over|under|out|mis|un)?(?:${IRREGULAR.join("|")}))\\b`, "gi");

/** Passive constructions in a text, one entry per match. */
export function passiveConstructions(text: string): string[] {
  return [...text.matchAll(PASSIVE)].filter((match) => !NOT_PARTICIPLES.has(match[1]!.toLowerCase())).map((match) => match[0]);
}

export const isPassiveSentence = (sentence: string): boolean => passiveConstructions(sentence).length > 0;

/** Share of sentences that contain a passive construction. */
export function measureVoice(texts: string[]): VoiceProfile {
  const sentences = texts.flatMap((text) => rhythmSentences(text));
  const passive = sentences.filter(isPassiveSentence).length;
  return { sentenceCount: sentences.length, passiveSentences: passive, passiveShare: sentences.length ? Number((passive / sentences.length).toFixed(3)) : 0 };
}
