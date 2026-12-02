import { afterEach, describe, expect, it, vi } from "vitest";
import type { WritingEvent } from "../editor/eventTypes";
import { deriveRevisionPairs, isTypoFix, postEditPairs, sentenceSpan, uploadRevisionPairs } from "./revisionPairs";

/** Builds a recorded session one action at a time, the way the editor records it. */
function recorder(start = "") {
  const events: WritingEvent[] = []; let document = start; let time = 0; let sequence = 0;
  const base = () => ({ id: `e${sequence}`, sessionId: "s", sequence: (sequence += 1), timestamp: time });
  const api = {
    /** Types text one key at a time at the given position. */
    type(text: string, position = document.length, gap = 120) { for (const char of text) { time += gap; events.push({ ...base(), type: "insert", position, text: char, source: "keyboard" }); document = document.slice(0, position) + char + document.slice(position); position += 1; } return api; },
    /** Presses backspace repeatedly, deleting the text that ends at the given position. */
    backspace(count: number, end: number, gap = 90) { for (let index = 0; index < count; index += 1) { time += gap; const position = end - index - 1; events.push({ ...base(), type: "delete", position, text: document[position]!, source: "keyboard" }); document = document.slice(0, position) + document.slice(position + 1); } return api; },
    /** Replaces a selection in one action. */
    replace(removedText: string, insertedText: string) { time += 300; const position = document.indexOf(removedText); events.push({ ...base(), type: "replace", position, removedText, insertedText, source: "keyboard" }); document = document.slice(0, position) + insertedText + document.slice(position + removedText.length); return api; },
    paste(text: string, position: number) { time += 100; events.push({ ...base(), type: "paste", position, text, source: "paste" }); document = document.slice(0, position) + text + document.slice(position); return api; },
    pause(ms = 5_000) { time += ms; return api; },
    session: () => ({ startingDocument: start, events }),
    text: () => document,
  };
  return api;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("revision pairs from recorded editing", () => {
  it("collapses a run of backspaces and retyping into one pair, with its sentence as context", () => {
    const r = recorder().type("The harbour opened in April. The board met on Monday. Nobody objected.");
    const end = r.text().indexOf("Monday") + "Monday".length;
    r.pause().backspace(6, end).type("Thursday", end - 6);
    expect(r.text()).toBe("The harbour opened in April. The board met on Thursday. Nobody objected.");
    expect(deriveRevisionPairs(r.session())).toEqual([{ before: "The board met on Monday.", after: "The board met on Thursday.", removed: "Mon", inserted: "Thurs", at: expect.any(Number) }]);
  });

  it("keeps a replaced selection as one pair", () => {
    const r = recorder().type("We should utilise the existing channel for this.").pause().replace("utilise the existing", "use the old");
    expect(deriveRevisionPairs(r.session())).toEqual([{ before: "We should utilise the existing channel for this.", after: "We should use the old channel for this.", removed: "tilise the existing", inserted: "se the old", at: expect.any(Number) }]);
  });

  it("gives separate pairs to revisions made at different times or in different places", () => {
    const r = recorder().type("The first plan was good. The second plan was poor.");
    r.pause().replace("good", "sound enough").pause().replace("poor", "badly costed");
    const pairs = deriveRevisionPairs(r.session());
    expect(pairs.map((pair) => pair.after)).toEqual(["The first plan was sound enough.", "The second plan was badly costed."]);
    expect(pairs[0]!.before).toBe("The first plan was good.");
    // The second pair starts from the document as the first revision left it.
    expect(pairs[1]!.before).toBe("The second plan was poor.");
  });

  it("drops a typo fix: one or two characters changed inside one word", () => {
    const r = recorder().type("We met teh board on Monday.");
    const end = r.text().indexOf("teh") + 3;
    r.pause().backspace(2, end).type("he", end - 2);
    expect(r.text()).toBe("We met the board on Monday.");
    expect(deriveRevisionPairs(r.session())).toEqual([]);
    expect(isTypoFix("We met teh board.", "We met the board.")).toBe(true);
    expect(isTypoFix("The costs is high.", "The cost is high.")).toBe(true);
    expect(isTypoFix("The costs are high.", "The costs are too high.")).toBe(false);
    expect(isTypoFix("We should utilise it.", "We should use it.")).toBe(false);
  });

  it("is not fooled by ordinary drafting, a deletion with nothing put in its place, or a paste", () => {
    expect(deriveRevisionPairs(recorder().type("A sentence typed straight through with no changes at all.").session())).toEqual([]);
    const cut = recorder().type("The plan was very good indeed."); const at = cut.text().indexOf(" indeed") + " indeed".length;
    cut.pause().backspace(" indeed".length, at);
    expect(deriveRevisionPairs(cut.session())).toEqual([]);
    const pasted = recorder().type("The plan was good."); const where = pasted.text().indexOf("good") + 4;
    pasted.pause().backspace(4, where).paste("an unqualified success by any measure", where - 4);
    expect(deriveRevisionPairs(pasted.session())).toEqual([]);
  });

  it("finds the sentence around a change and stops at a paragraph break", () => {
    const document = "First point here. Second point follows it.\nA new paragraph starts. It has two sentences.";
    expect(sentenceSpan(document, document.indexOf("Second"), document.indexOf("Second") + 6)).toBe("Second point follows it.");
    expect(sentenceSpan(document, document.indexOf("new"), document.indexOf("new") + 3)).toBe("A new paragraph starts.");
    expect(sentenceSpan(document, 0, 5)).toBe("First point here.");
    expect(sentenceSpan(document, document.indexOf("two"), document.indexOf("two") + 3)).toBe("It has two sentences.");
  });

  it("does not repeat a pair and respects the limit", () => {
    const r = recorder().type("The plan was good.");
    for (let index = 0; index < 4; index += 1) r.pause().replace(index % 2 ? "sound" : "good", index % 2 ? "good" : "sound");
    expect(deriveRevisionPairs(r.session())).toHaveLength(2);
    expect(deriveRevisionPairs(r.session(), 1)).toHaveLength(1);
  });
});

describe("revision pairs from edits to TracerText's output", () => {
  const engine = "The council reviewed the plan in May. It was decided by the board that costs would be capped. Staff were informed at once.\n\nThe second phase begins in June. It will run for six weeks.";

  it("pairs each sentence the writer changed with the engine's version of it", () => {
    const final = engine.replace("It was decided by the board that costs would be capped.", "The board capped the costs.").replace("It will run for six weeks.", "It runs for six weeks, no longer.");
    expect(postEditPairs(engine, final)).toEqual([
      { before: "It was decided by the board that costs would be capped.", after: "The board capped the costs.", removed: expect.any(String), inserted: expect.any(String), at: 0 },
      { before: "It will run for six weeks.", after: "It runs for six weeks, no longer.", removed: expect.any(String), inserted: expect.any(String), at: 0 },
    ]);
  });

  it("leaves out sentences only added or only removed, typo fixes and untouched text", () => {
    expect(postEditPairs(engine, engine)).toEqual([]);
    expect(postEditPairs(engine, engine.replace(" Staff were informed at once.", ""))).toEqual([]);
    expect(postEditPairs(engine, `${engine} A closing line the writer added.`)).toEqual([]);
    expect(postEditPairs(engine, engine.replace("reviewed", "revewed"))).toEqual([]);
  });

  it("treats two engine sentences merged into one as a single pair", () => {
    const merged = engine.replace("The second phase begins in June. It will run for six weeks.", "The second phase begins in June and runs for six weeks.");
    expect(postEditPairs(engine, merged)).toEqual([{ before: "The second phase begins in June. It will run for six weeks.", after: "The second phase begins in June and runs for six weeks.", removed: expect.any(String), inserted: expect.any(String), at: 0 }]);
  });
});

describe("uploading pairs", () => {
  const upload = { sessionId: "s1", kind: "calibration" as const, register: "formal" as const, pairs: [{ before: "The plan was good.", after: "The plan was sound.", removed: "good", inserted: "sound", at: 10 }] };
  const respond = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

  it("posts the pairs and reports what happened", async () => {
    const stored = respond(201, { stored: 1 }); vi.stubGlobal("fetch", stored);
    expect(await uploadRevisionPairs(upload)).toBe("stored");
    expect(stored).toHaveBeenCalledWith("/api/revision-pairs", expect.objectContaining({ method: "POST" }));
    vi.stubGlobal("fetch", respond(503, { code: "MIGRATION_PENDING" }));
    expect(await uploadRevisionPairs(upload)).toBe("pending");
    vi.stubGlobal("fetch", respond(500, { error: "Unexpected server error." }));
    expect(await uploadRevisionPairs(upload)).toBe("failed");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await uploadRevisionPairs(upload)).toBe("failed");
  });

  it("sends nothing when there is nothing to send", async () => {
    const idle = respond(201, {}); vi.stubGlobal("fetch", idle);
    expect(await uploadRevisionPairs({ ...upload, pairs: [] })).toBe("nothing");
    expect(idle).not.toHaveBeenCalled();
  });
});
