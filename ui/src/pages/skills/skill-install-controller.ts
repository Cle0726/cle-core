/**
 * K6-15 skill-install card runtime controller.
 *
 * Drives the display card's preview / install / cancel state machine from the
 * K7 gateway methods. Pure logic only: no DOM, no CSS, no window globals, no
 * injected stylesheets. The Lit component owns rendering and calls these
 * methods; gateway requests are injected by the host.
 *
 * Migrated from super-pinkie `ui/injections/laolao-skill-install.js`. The K7
 * backend (`pinkie.skills.installPreview/Confirm/Cancel`) lives in super-pinkie
 * rich-runtime; this card is only the UI half, as required by K6-15.
 */

import {
  SKILL_INSTALL_MESSAGES,
  errorMessage,
  installedMessage,
  normalizePreview,
  pickedSkillNames,
  statusText,
  type SkillInstallFile,
  type SkillInstallPreview,
  type SkillInstallSkill,
  type SkillInstallStatusState,
} from "./skill-install-helpers.ts";

export type SkillInstallRequest = (
  method: string,
  params: Record<string, unknown>,
) => Promise<unknown>;

export type SkillInstallSnapshot = {
  url: string;
  token: string;
  files: SkillInstallFile[];
  skills: SkillInstallSkill[];
  checked: Record<string, boolean>;
  busy: boolean;
  canConfirm: boolean;
  canCancel: boolean;
  status: { text: string; state: SkillInstallStatusState };
};

export type SkillInstallSnapshotListener = (snapshot: SkillInstallSnapshot) => void;

export type SkillInstallControllerOptions = {
  request: SkillInstallRequest;
  onChange?: SkillInstallSnapshotListener;
  disconnected?: () => boolean;
};

export type SkillInstallControllerApi = {
  setUrl: (url: string) => void;
  setChecked: (name: string, checked: boolean) => void;
  preview: () => Promise<void>;
  confirm: () => Promise<void>;
  cancel: () => Promise<void>;
  getSnapshot: () => SkillInstallSnapshot;
  dispose: () => void;
};

export function createSkillInstallController(
  options: SkillInstallControllerOptions,
): SkillInstallControllerApi {
  const request = options.request;
  const onChange = options.onChange;
  const disconnected = options.disconnected ?? (() => false);
  let snapshot: SkillInstallSnapshot = {
    url: "",
    token: "",
    files: [],
    skills: [],
    checked: {},
    busy: false,
    canConfirm: false,
    canCancel: false,
    status: statusText("", "idle"),
  };
  let disposed = false;
  let ownedPreviewToken = "";

  const emit = (): void => {
    if (!disposed) {
      onChange?.({ ...snapshot });
    }
  };

  const patch = (next: Partial<SkillInstallSnapshot>): void => {
    snapshot = { ...snapshot, ...next };
    emit();
  };

  const busy = (on: boolean): void => patch({ busy: on });

  const reset = (): void => {
    ownedPreviewToken = "";
    patch({ token: "", files: [], skills: [], checked: {}, canConfirm: false, canCancel: false });
  };

  const guardedRequest = async (
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> => {
    if (disconnected()) {
      throw new Error(SKILL_INSTALL_MESSAGES.disconnected);
    }
    return request(method, params);
  };

  const releasePreview = async (token: string): Promise<void> => {
    try {
      await guardedRequest("pinkie.skills.installCancel", { token });
    } catch {
      // Cancellation is best-effort: any temporary token expires server-side.
    }
  };

  async function preview(): Promise<void> {
    if (snapshot.busy) {
      return;
    }
    const replacedToken = ownedPreviewToken;
    reset();
    patch({ status: statusText(SKILL_INSTALL_MESSAGES.previewing, "busy") });
    busy(true);
    try {
      const result = (await guardedRequest("pinkie.skills.installPreview", {
        url: snapshot.url.trim(),
      })) as SkillInstallPreview;
      const normalized = normalizePreview(result);
      ownedPreviewToken = normalized.token;
      const checked = Object.fromEntries(normalized.skills.map((skill) => [skill.name, true]));
      patch({
        token: normalized.token,
        files: normalized.files,
        skills: normalized.skills,
        checked,
        canConfirm: normalized.skills.length > 0,
        canCancel: true,
        status: statusText(
          normalized.skills.length ? "" : SKILL_INSTALL_MESSAGES.empty,
          normalized.skills.length ? "idle" : "error",
        ),
      });
    } catch (error) {
      patch({
        status: statusText(errorMessage(error, SKILL_INSTALL_MESSAGES.previewFailed), "error"),
      });
    } finally {
      if (replacedToken && replacedToken !== ownedPreviewToken) {
        // Cleanup must not block a newer preview or change its status when it settles.
        void releasePreview(replacedToken);
      }
      busy(false);
    }
  }

  async function confirm(): Promise<void> {
    if (snapshot.busy || !snapshot.token) {
      return;
    }
    const skills = pickedSkillNames(snapshot.skills, snapshot.checked);
    if (!skills.length) {
      patch({ status: statusText(SKILL_INSTALL_MESSAGES.pick, "error") });
      return;
    }
    patch({ status: statusText(SKILL_INSTALL_MESSAGES.installing, "busy") });
    busy(true);
    try {
      const result = (await guardedRequest("pinkie.skills.installConfirm", {
        token: snapshot.token,
        skills,
      })) as { installed?: unknown };
      const installed = Array.isArray(result?.installed)
        ? result.installed.filter((name): name is string => typeof name === "string")
        : skills;
      reset();
      patch({ status: statusText(installedMessage(installed), "ok") });
    } catch (error) {
      patch({
        status: statusText(errorMessage(error, SKILL_INSTALL_MESSAGES.installFailed), "error"),
      });
    } finally {
      busy(false);
    }
  }

  async function cancel(): Promise<void> {
    if (snapshot.busy) {
      return;
    }
    const token = ownedPreviewToken;
    reset();
    patch({ status: statusText("", "idle") });
    if (!token) {
      return;
    }
    busy(true);
    await releasePreview(token);
    busy(false);
  }

  return {
    setUrl: (url) => patch({ url }),
    setChecked: (name, checked) => patch({ checked: { ...snapshot.checked, [name]: checked } }),
    preview,
    confirm,
    cancel,
    getSnapshot: () => snapshot,
    dispose: () => {
      disposed = true;
    },
  };
}
