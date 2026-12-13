// Shared helpers for the Harrow dialogue library (Phase 2.3c-5).
//
// A line is what the Captain may say; each line has one or more variants, and each variant is one
// recording (`k`, the clip key) with its subtitle text (`t`). `{cs}` in the text is the player's
// callsign, which is its own recording (cs.<ship>) and is played where it stands in the sentence:
//   "{cs}, …"            → [cs, line]
//   "Command to {cs}. …" → ['cmd.to', cs, line]   ("Command to" is one shared recording)
//   "… {cs}."            → [line, cs]
// so a line recording never contains a ship name and one recording serves all seven ships.
//
// Line fields:
//   p        priority, 1 = most urgent: 1 failure / imminent loss, 2 completion, 3 critical damage,
//            4 detection / new wave, 5 objective progress, 6 deployment, 7 acknowledgement
//   ttl      seconds of mission time a line may wait for the channel before it is out of date
//   once     at most once per mission;  cooldown / group: seconds before the line (or group) again
//   end      the mission is over after this line (nothing else is said)
//   essential  fetched during the briefing (the rest loads in the background after LAUNCH)
//   pick     'context' when the trigger chooses the variant from the mission state; otherwise
//            variants are drawn without an immediate repeat (controller shuffle bag)

export const MAX_WORDS = 20;     // subtitles stay short: a line longer than this is rewritten, not paged

export function partsOf(k, t) {
  if (!t.includes('{cs}')) return [k];
  if (t.startsWith('{cs}')) return ['@cs', k];
  if (t.startsWith('Command to {cs}.')) return ['cmd.to', '@cs', k];
  if (t.endsWith('{cs}.')) return [k, '@cs'];
  throw new Error(`callsign position not supported in ${k}: ${t}`);
}

/** Define a line: L('id', { p, ttl, … }, [[clipKey, text], …]). */
export const L = (id, opts, variants) => ({
  id, speaker: 'captain', ttl: 5, ...opts,
  variants: variants.map(([k, t]) => ({ k, t, parts: partsOf(k, t) })),
});

/** Subtitle and clip list of one variant for a ship. */
export const render = (variant, vars) => ({
  text: variant.t.split('{cs}').join(vars.name),
  parts: variant.parts.map(p => (p === '@cs' ? vars.cs : p)),
});
