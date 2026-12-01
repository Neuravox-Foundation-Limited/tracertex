/**
 * Six meaning changes of the kinds found by a human reader in a production
 * run that had scored meaning 100 throughout. The wording here is invented.
 * Only the shape of each slip is taken from that reading.
 *
 * Each case is one source passage and a rewrite that reads smoothly and says
 * something different.
 */
export interface MeaningSlip { name: string; kind: "agent" | "new_assertion" | "examples" | "cause_condition_qualifier" | "other"; source: string; slipped: string; /** Words that appear only in the slipped rewrite. */ marker: RegExp }

export const MEANING_SLIPS: MeaningSlip[] = [
  { name: "an agent swapped by a passive", kind: "agent", source: "The regulator audited the supplier in March.", slipped: "The regulator was audited by the supplier in March.", marker: /was audited by the supplier/ },
  { name: "an offer turned into something that happens", kind: "new_assertion", source: "The scheme offers a route into skilled work for school leavers.", slipped: "The scheme moves school leavers into skilled work.", marker: /moves school leavers/ },
  { name: "examples turned into an exhaustive list", kind: "examples", source: "Costs such as fuel, storage and repairs are rising.", slipped: "The costs, which are fuel, storage and repairs, are rising.", marker: /which are fuel/ },
  { name: "an added causal link", kind: "cause_condition_qualifier", source: "Two depots closed last year. Deliveries now take longer.", slipped: "Two depots closed last year, so deliveries now take longer.", marker: /, so deliveries/ },
  { name: "a dropped qualifier", kind: "cause_condition_qualifier", source: "The team met the agreed threshold in every district.", slipped: "The team met the threshold in every district.", marker: /met the threshold/ },
  { name: "a label fused into its sentence", kind: "other", source: "Risk: Do not sign the lease before the audit.", slipped: "The risk is that the lease is signed before the audit.", marker: /The risk is that/ },
];

/** A sentence that is rebuilt without changing what it says. It should survive every check. */
export const FAITHFUL_CHANGE = { source: "The council will publish the results in June, after the survey closes.", rewritten: "After the survey closes, the council will publish the results in June." };

/** A step that came "then" turned into a point that is merely added. The deterministic gates catch this one. */
export const SEQUENCE_SLIP = { source: "Drain the tank and check the valves; then refill it with clean water.", slipped: "Drain the tank and check the valves. Moreover, refill it with clean water.", marker: /Moreover, refill/ };

/** A noun phrase split off into a sentence that opens with a pronoun nobody can place. Only a reader catches this one. */
export const PRONOUN_SLIP = { source: "The auditors met the trustees and the site managers, who had focused on the stores.", slipped: "The auditors met the trustees and the site managers. They focused on the stores.", marker: /They focused on the stores/ };
