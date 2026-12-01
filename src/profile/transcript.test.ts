import { describe, expect, it } from "vitest";
import { cleanTranscript, transcriptWordCount, transcriptWords } from "./transcript";

describe("transcript cleaning", () => {
  it("removes fillers", () => {
    expect(cleanTranscript("Um, so the pump, uh, failed twice. Erm, I mean, we fixed it, you know, on Monday. Hmm.")).toBe("so the pump failed twice we fixed it on monday");
    expect(cleanTranscript("It was sort of late and kind of cold.")).toBe("it was late and cold");
  });

  it("treats like as a filler only between commas or doubled", () => {
    expect(cleanTranscript("We were, like, ready to go.")).toBe("we were ready to go");
    expect(cleanTranscript("I like the second plan.")).toBe("i like the second plan");
    expect(cleanTranscript("It looks like rain.")).toBe("it looks like rain");
  });

  it("removes immediate repeats of a word or a short phrase", () => {
    expect(cleanTranscript("The the valve was was open.")).toBe("the valve was open");
    expect(cleanTranscript("I think I think we should wait.")).toBe("i think we should wait");
    expect(cleanTranscript("At the end at the end of the day it worked.")).toBe("at the end of the day it worked");
  });

  it("removes false starts: a word cut off with a dash and a restarted clause", () => {
    expect(cleanTranscript("That was impor- important for the crew.")).toBe("that was important for the crew");
    expect(cleanTranscript("We went to, we went to the market early.")).toBe("we went to the market early");
    expect(cleanTranscript("A well-known supplier came.")).toBe("a well-known supplier came");
  });

  it("removes tag questions", () => {
    expect(cleanTranscript("The cost matters most, right? It always does, you know? That is the point, isn't it?")).toBe("the cost matters most it always does that is the point");
    expect(cleanTranscript("Cheaper parts help, don't you think? Turn right at the gate.")).toBe("cheaper parts help turn right at the gate");
  });

  it("removes speaker labels and timestamps", () => {
    const transcript = "Speaker 1: Tell me about the trial.\n[00:01:12] Speaker 2: It ran for six weeks.\n00:02:05 --> 00:02:09\nAmina Bello: Then we stopped.\nInterviewer (03:10): Why?\nAmina Bello: The money ran out.";
    expect(cleanTranscript(transcript)).toBe("tell me about the trial it ran for six weeks then we stopped why the money ran out");
    // A word before a colon that labels only one line is part of what was said.
    expect(cleanTranscript("Result: the pump held.")).toBe("result the pump held");
  });

  it("discards all punctuation and sentence boundaries and returns lower case", () => {
    const cleaned = cleanTranscript("First: the cost! Second, the time; third (and last) the people. Don't forget that.");
    expect(cleaned).toBe("first the cost second the time third and last the people don't forget that");
    expect(cleaned).not.toMatch(/[.,;:!?()"]/);
    expect(cleaned).toBe(cleaned.toLowerCase());
  });

  it("breaks the stream into lines of 30 words that carry no meaning", () => {
    const transcript = Array.from({ length: 70 }, (_, index) => `word${index}.`).join(" ");
    const lines = cleanTranscript(transcript).split("\n");
    expect(lines.map((line) => line.split(" ").length)).toEqual([30, 30, 10]);
    expect(transcriptWordCount(transcript)).toBe(70);
    expect(transcriptWords("")).toEqual([]);
    expect(cleanTranscript("Um. Uh.")).toBe("");
  });
});
