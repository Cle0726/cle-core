// W11: "switch back to the classic UI" navigation. Pure URL builder plus the event the topbar and
// the settings panel dispatch; main.ts turns it into a whole-page navigation (K8-3 design §2.2).
// Contract with super-pinkie#858: the classic Control UI lives at "/" and reads `?mode=` and
// `?session=`; `pinkie.metreWeb.set` is not involved (that is the legacy->new direction).

export const CLASSIC_UI_PATH = "/";

export const CLASSIC_TARGET_MODES = ["metre", "chat", "project", "thinking", "learning", "unlimited"] as const;
export type ClassicTargetMode = (typeof CLASSIC_TARGET_MODES)[number];

export function isClassicTargetMode(value: unknown): value is ClassicTargetMode {
  return typeof value === "string" && (CLASSIC_TARGET_MODES as readonly string[]).includes(value);
}

/** Builds `/?mode=<target>&session=<key>`; the session param is omitted when there is no key. */
export function buildClassicUrl(options: {
  readonly mode?: ClassicTargetMode;
  readonly sessionKey?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set("mode", options.mode ?? "metre");
  const key = options.sessionKey;
  if (typeof key === "string" && key.length > 0) {
    params.set("session", key);
  }
  return `${CLASSIC_UI_PATH}?${params.toString()}`;
}

/** Bubbling, composed request to leave the new front end for the classic one. */
export class ClassicSwitchEvent extends CustomEvent<{ mode: ClassicTargetMode }> {
  static readonly eventType = "metre-classic-switch";

  constructor(mode: ClassicTargetMode = "metre") {
    super(ClassicSwitchEvent.eventType, { detail: { mode }, bubbles: true, composed: true });
  }
}
