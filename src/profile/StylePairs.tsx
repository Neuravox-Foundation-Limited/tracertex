import { useCallback, useEffect, useState } from "react";
import { Layers } from "lucide-react";
import { PROTOCOL_SEEDS } from "./protocol";
import { conditionsLine, verdictLine, heldOutLine, pairStatusLine, type ConditionsReport, type HeldOut, type PairStatus } from "./stylePairsText";

async function errorFrom(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => undefined) as { error?: unknown } | undefined;
  return typeof body?.error === "string" ? body.error : fallback;
}

/**
 * Builds and checks the writer's style pairs. A pair is a short passage of
 * their writing beside a generic version of it. Only counts are shown here.
 * The passages themselves stay on the server.
 */
export function StylePairs() {
  const [status, setStatus] = useState<PairStatus>();
  const [busy, setBusy] = useState<"build" | "check" | "compare" | "">("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [conditions, setConditions] = useState<ConditionsReport[]>([]);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/transfer-pairs");
      if (!response.ok) return;
      setStatus(await response.json() as PairStatus);
    } catch { /* The status stays as it is when the server cannot be reached. */ }
  }, []);
  useEffect(() => { void load() }, [load]);

  async function build() {
    setBusy("build"); setError(""); setMessage("");
    try {
      const response = await fetch("/api/transfer-pairs/rebuild", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ force: Boolean(status?.counts.total) && !status?.stale }) });
      if (!response.ok) throw new Error(await errorFrom(response, "The style pairs could not be built."));
      setStatus(await response.json() as PairStatus); setMessage("Profile updated");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The style pairs could not be built."); }
    finally { setBusy("") }
  }

  async function check() {
    setBusy("check"); setError(""); setMessage("");
    try {
      const response = await fetch("/api/evaluation/held-out", { method: "POST" });
      if (!response.ok) throw new Error(await errorFrom(response, "The held-out check could not be run."));
      const report = await response.json() as HeldOut;
      setStatus((current) => current ? { ...current, heldOut: report } : current);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The held-out check could not be run."); }
    finally { setBusy("") }
  }

  /** The controlled test: exemplars, checklist and traces, on passages from a session held back whole. */
  async function compare() {
    setBusy("compare"); setError(""); setMessage("");
    try {
      // The protocol's two seeds, one after the other, so the verdict is read from both.
      const reports: ConditionsReport[] = []; setConditions([]);
      for (const seed of PROTOCOL_SEEDS) {
        const response = await fetch("/api/evaluation/conditions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seed }) });
        if (!response.ok) throw new Error(await errorFrom(response, "The three-condition check could not be run."));
        reports.push(await response.json() as ConditionsReport); setConditions([...reports]);
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The three-condition check could not be run."); }
    finally { setBusy("") }
  }

  const hasPairs = Boolean(status?.counts.total);
  return <section className="profile-section style-pairs">
    <div className="profile-section-title"><Layers size={20} /><div><h2>Style pairs</h2><p>Short passages of your writing, each paired with a generic version, so TracerText can see what you do differently.</p></div></div>
    <p className="add-writing-note" role="status">{pairStatusLine(status)}</p>
    <div className="button-row"><button type="button" className="primary-button" disabled={busy !== ""} onClick={() => void build()}>{busy === "build" ? "Building…" : hasPairs ? "Rebuild style pairs" : "Build style pairs"}</button><button type="button" className="secondary-button" disabled={busy !== "" || !hasPairs} onClick={() => void check()}>{busy === "check" ? "Checking…" : "Run held-out check"}</button><button type="button" className="secondary-button" disabled={busy !== "" || !hasPairs} onClick={() => void compare()}>{busy === "compare" ? "Checking…" : "Run three-condition check"}</button>{message && <span className="add-writing-status" role="status">{message}</span>}</div>
    {status?.heldOut && <p className="add-writing-note style-pairs-result">{heldOutLine(status.heldOut)}</p>}
    {conditions.map((report) => <p key={report.seed} className="add-writing-note style-pairs-result">{conditionsLine(report)}</p>)}
    {conditions.length > 0 && <p className="add-writing-note style-pairs-result">{verdictLine(conditions)}</p>}
    {error && <p className="error-text">{error}</p>}
  </section>;
}
