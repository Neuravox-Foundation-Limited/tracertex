/**
 * Splits a pasted draft into the units the engine works on, and puts the
 * rewritten units back together with the writer's own line-break convention.
 *
 * Real documents arrive in two shapes: paragraphs separated by blank lines, and
 * paragraphs separated by a single line break. Both must give the same
 * sections. Memo header lines and everything from a reference heading onwards
 * are never rewritten and never sent to the model.
 */

import { isLabelledItem } from "./styleForm";

export type SectionKind = "prose" | "header" | "references";

export interface DraftSection {
  heading?: string;
  /** Prose: paragraphs joined by a blank line, whatever the source used. Preserved kinds: the source text as written. */
  body: string;
  preserve: boolean;
  kind: SectionKind;
  /** The section exactly as it stands in the source, heading included. */
  source: string;
  /** The whitespace between the previous section and this one. */
  leading: string;
  /** The whitespace between the heading and the first paragraph. */
  headingBreak: string;
  /** The whitespace between each pair of consecutive paragraphs. */
  breaks: string[];
}

interface Block { text: string; start: number; end: number }

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const ENDS_SENTENCE = /[.!?;:]["'”’)\]]*$/;

/**
 * Lines of one paragraph that an editor wrapped at a fixed width, as opposed
 * to separate short paragraphs, headings or list items that happen to sit on
 * consecutive lines.
 */
function isHardWrapped(lines: string[]): boolean {
  if (lines.length < 2 || lines.some((line) => line.length > 120)) return false;
  const head = lines.slice(0, -1);
  if (lines.length === 2) return head[0]!.length >= 60 && !ENDS_SENTENCE.test(head[0]!) && /^\p{Ll}/u.test(lines[1]!);
  const longest = Math.max(...head.map((line) => line.length)); const shortest = Math.min(...head.map((line) => line.length));
  const open = head.filter((line) => !ENDS_SENTENCE.test(line)).length;
  return shortest >= 40 && shortest >= .75 * longest && open >= .6 * head.length && lines.at(-1)!.length <= longest + 10;
}

/** Paragraph-level blocks with their position in the text. */
function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let group: Block[] = [];
  const close = () => {
    if (!group.length) return;
    if (isHardWrapped(group.map((line) => line.text))) blocks.push({ text: group.map((line) => line.text).join(" "), start: group[0]!.start, end: group.at(-1)!.end });
    else blocks.push(...group);
    group = [];
  };
  let offset = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) close();
    else { const start = offset + line.indexOf(trimmed); group.push({ text: trimmed, start, end: start + trimmed.length }); }
    offset += line.length + 1;
  }
  close();
  return blocks;
}

const isNumberedHeading = (text: string) => /^#{1,6}\s+/.test(text) || (/^\d+[.)]\s+/.test(text) && wordCount(text) <= 12 && !/[.!?]$/.test(text));

export const isHeading = (paragraph: string) => {
  const text = paragraph.trim();
  return isNumberedHeading(text) || isReferenceHeading(text) || (wordCount(text) <= 14 && !/[.!?:;,]$/.test(text) && !/^[-*•]\s/.test(text));
};

const REFERENCE_HEADING = /^(?:(?:selected|key|main|principal|primary|secondary|additional|further|other|cited|full|list of)\s+)*(?:references|reference list|bibliography|works cited|sources|sources cited|references cited|literature cited|citations|endnotes|further reading)(?:\s+(?:cited|consulted|and (?:further reading|notes|sources|bibliography)))?$/;

/**
 * "References", "Selected references", "Works cited", "Sources",
 * "Bibliography" or "Reference list", numbered or not. The reference word has
 * to be what the heading is about: "Sources of funding" is an ordinary heading.
 */
export function isReferenceHeading(text?: string): boolean {
  if (!text) return false;
  const bare = text.trim().replace(/^#{1,6}\s*/, "").replace(/^[*_]+|[*_]+$/g, "").replace(/^(?:\d+|[ivxlc]+|[a-z])[.)]\s+/i, "").replace(/[:.]$/, "").trim().toLowerCase();
  return wordCount(bare) <= 6 && REFERENCE_HEADING.test(bare);
}

const MEMO_FIELD = /^(?:to|from|date|subject|re|cc|bcc|attn|attention|ref|reference|author|prepared by|prepared for|status|classification|version)\s*:\s*\S/i;

/**
 * How many leading blocks form a memo header: an optional title line followed
 * by "To:", "From:", "Date:", "Subject:" and similar fields. Two fields are
 * required, so an ordinary title followed by prose is not a header.
 */
function memoHeaderLength(blocks: Block[]): number {
  let last = -1; let fields = 0;
  for (let index = 0; index < blocks.length && index < 12; index += 1) {
    const text = blocks[index]!.text.replace(/^[*_]+/, "").replace(/\*\*/g, "");
    if (MEMO_FIELD.test(text) && wordCount(text) <= 30) { fields += 1; last = index; continue; }
    const title = index === 0 && wordCount(text) <= 30 && !/[.!?]$/.test(text);
    if (!title && (isNumberedHeading(text) || !isHeading(text))) break;
  }
  return fields >= 2 ? last + 1 : 0;
}

export function splitDraftIntoSections(draft: string, maximumWords = 250): DraftSection[] {
  const text = normalizeDraft(draft);
  const blocks = blocksOf(text);
  const sections: DraftSection[] = [];
  let cursor = 0;
  const push = (kind: SectionKind, heading: Block | undefined, body: Block[]) => {
    const first = heading ?? body[0]!; const last = body.at(-1) ?? heading!;
    const prose = kind === "prose";
    sections.push({
      heading: heading?.text,
      body: !body.length ? "" : prose ? body.map((block) => block.text).join("\n\n") : text.slice(body[0]!.start, last.end),
      preserve: !prose, kind,
      source: text.slice(first.start, last.end),
      leading: text.slice(cursor, first.start),
      headingBreak: heading && body.length ? text.slice(heading.end, body[0]!.start) : "",
      breaks: body.slice(1).map((block, index) => text.slice(body[index]!.end, block.start)),
    });
    cursor = last.end;
  };

  let index = memoHeaderLength(blocks);
  if (index) push("header", undefined, blocks.slice(0, index));
  let heading: Block | undefined; let body: Block[] = []; let words = 0;
  const flush = () => { if (heading || body.length) push("prose", heading, body); heading = undefined; body = []; words = 0; };
  for (; index < blocks.length; index += 1) {
    const block = blocks[index]!;
    // A reference list runs to the end of the document and is never rewritten.
    if (isReferenceHeading(block.text)) { flush(); push("references", block, blocks.slice(index + 1)); break; }
    if (isHeading(block.text)) { flush(); heading = block; continue; }
    const blockWords = wordCount(block.text);
    // Consecutive labelled items ("Weeks 1-2: …", "Weeks 3-8: …") are one list and stay in one section, so they are styled together.
    const insideList = body.length > 0 && isLabelledItem(block.text) && isLabelledItem(body.at(-1)!.text) && words + blockWords <= maximumWords * 1.6;
    if (body.length && words + blockWords > maximumWords && !insideList) flush();
    body.push(block); words += blockWords;
  }
  flush();
  return sections.length ? sections : [{ body: text, preserve: false, kind: "prose", source: text, leading: "", headingBreak: "", breaks: [] }];
}

/** Line endings are unified and the outer whitespace dropped. Nothing else about the draft changes. */
export const normalizeDraft = (draft: string) => draft.replace(/\r\n?/g, "\n").trim();

/** The break this writer puts between paragraphs: a blank line, or a single line break. */
export const paragraphBreakOf = (text: string) => /\n[ \t]*\n/.test(text) || !text.includes("\n") ? "\n\n" : "\n";

/**
 * A section as it goes back into the document. Without a rewritten body the
 * source is returned untouched. With one, the heading is kept as written and
 * the paragraphs are separated the way the source separated them.
 */
export function renderSection(section: DraftSection, outputBody: string | undefined, paragraphBreak: string): string {
  if (section.preserve || outputBody === undefined) return section.source;
  const paragraphs = outputBody.trim().split(/\n[ \t]*\n\s*/).map((part) => part.trim()).filter(Boolean);
  const usual = [...section.breaks].sort((a, b) => section.breaks.filter((item) => item === b).length - section.breaks.filter((item) => item === a).length)[0] ?? paragraphBreak;
  const body = paragraphs.length === section.breaks.length + 1 ? paragraphs.map((part, index) => `${index ? section.breaks[index - 1] : ""}${part}`).join("") : paragraphs.join(usual);
  if (!section.heading) return body;
  return `${section.heading}${body ? section.headingBreak || paragraphBreak : ""}${body}`;
}
