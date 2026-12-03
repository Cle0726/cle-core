// C.le. brand text for the Control UI (Super Pinkie patch apply-brand-text).
// Only user-visible copy uses it: custom element names, config keys,
// localStorage keys, commands, file names and model-facing prompts keep the
// upstream OpenClaw names because the backend matches them literally.

export const BRAND_NAME = "C.le.";

// A standalone "OpenClaw" word; a trailing hyphen is allowed for compounds
// such as "OpenClaw-Apps" (de / nl), identifiers like OpenClawKit are not.
// Also absorb a single trailing sentence period so replacing "OpenClaw." with
// "C.le." does not produce a doubled period ("C.le..").
const BRAND_WORD = /(?<![A-Za-z0-9_$])OpenClaw(?:\.(?=$|[\s"'”’)\]}]))?(?![A-Za-z0-9_$])/gu;

/** Replace standalone "OpenClaw" words in user-visible copy with the brand name. */
export function brandText(text: string): string {
  return text.includes("OpenClaw") ? text.replace(BRAND_WORD, BRAND_NAME) : text;
}
