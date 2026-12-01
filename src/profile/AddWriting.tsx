import { useCallback, useEffect, useState } from "react";
import { FileText, Trash2 } from "lucide-react";
import type { EvidenceKind, EvidenceRegister } from "../editor/eventTypes";

interface SampleSummary { id: string; register: EvidenceRegister; kind?: EvidenceKind; wordCount: number; createdAt: string }
/** What the form offers. "Spoken" is a transcript of the user talking. */
type SampleTag = EvidenceRegister | "spoken";

export const MIN_SAMPLE_WORDS = 100;
export const MIN_SPOKEN_WORDS = 300;
const tagLabel = (sample: SampleSummary) => sample.kind === "spoken" ? "Spoken" : sample.register === "formal" ? "Formal" : "Informal";
const countWords = (value: string) => value.trim() ? value.trim().split(/\s+/).length : 0;
const dateLabel = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); };

async function errorFrom(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => undefined) as { error?: unknown } | undefined;
  return typeof body?.error === "string" ? body.error : fallback;
}

/**
 * Lets the writer add finished writing of their own as extra style evidence.
 * It teaches language only. Keystroke and revision measurements still come
 * from calibration sessions alone.
 */
export function AddWriting() {
  const [samples, setSamples] = useState<SampleSummary[]>([]);
  const [text, setText] = useState("");
  const [register, setRegister] = useState<SampleTag>("formal");
  const [attested, setAttested] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const words = countWords(text);
  const spoken = register === "spoken";
  const minimum = spoken ? MIN_SPOKEN_WORDS : MIN_SAMPLE_WORDS;

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/writing-samples");
      if (!response.ok) return;
      const body = await response.json() as { samples?: SampleSummary[] };
      setSamples(Array.isArray(body.samples) ? body.samples : []);
    } catch { /* The list stays as it is when the server cannot be reached. */ }
  }, []);
  useEffect(() => { void load() }, [load]);

  async function save() {
    setSaving(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/writing-samples", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, register, attestedOwn: attested }) });
      if (!response.ok) throw new Error(await errorFrom(response, "This sample could not be saved."));
      setText(""); setAttested(false); setMessage("Profile updated");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "This sample could not be saved."); }
    finally { setSaving(false) }
  }

  async function remove(id: string) {
    setError(""); setMessage("");
    try {
      const response = await fetch(`/api/writing-samples/${id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await errorFrom(response, "This sample could not be deleted."));
      setMessage("Profile updated");
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "This sample could not be deleted."); }
  }

  return <section className="profile-section add-writing">
    <div className="profile-section-title"><FileText size={20} /><div><h2>Add my writing</h2><p>Paste reports, emails or essays you wrote yourself, without AI.</p></div></div>
    <p className="add-writing-note">{spoken ? "Paste a transcript of you talking. TracerText learns your vocabulary and how you make a point from it, never your sentence structure." : "Samples teach TracerText your language style only. Your interaction and composition measurements still come from calibration sessions."}</p>
    <textarea className="add-writing-text" value={text} onChange={(event) => setText(event.target.value)} aria-label={spoken ? "A transcript of your own speech" : "Your own writing"} placeholder={spoken ? "Paste a transcript of you talking here." : "Paste a piece of your own writing here."} />
    <div className="add-writing-controls">
      <span className={words >= minimum ? "add-writing-count ready" : "add-writing-count"}>{words} {words === 1 ? "word" : "words"} · minimum {minimum}</span>
      <label className="field-label">Register<select value={register} onChange={(event) => { setRegister(event.target.value === "informal" ? "informal" : event.target.value === "spoken" ? "spoken" : "formal"); setAttested(false); }}><option value="formal">Formal</option><option value="informal">Informal</option><option value="spoken">Spoken</option></select></label>
    </div>
    <label className="add-writing-attest"><input type="checkbox" checked={attested} onChange={(event) => setAttested(event.target.checked)} /><span>{spoken ? "This is a transcript of my own speech." : "I wrote this myself, without AI assistance."}</span></label>
    <div className="button-row"><button type="button" className="primary-button" disabled={saving || !attested || words < minimum} onClick={() => void save()}>{saving ? "Saving…" : "Add sample"}</button>{message && <span className="add-writing-status" role="status">{message}</span>}</div>
    {error && <p className="error-text">{error}</p>}
    {samples.length > 0 && <ul className="add-writing-list" aria-label="Your writing samples">{samples.map((sample) => <li key={sample.id}><span>{dateLabel(sample.createdAt)}</span><span>{tagLabel(sample)}</span><span>{sample.wordCount.toLocaleString()} words</span><button type="button" className="quiet-button" onClick={() => void remove(sample.id)} aria-label={`Delete the sample added on ${dateLabel(sample.createdAt)}`}><Trash2 size={14} />Delete</button></li>)}</ul>}
  </section>;
}
