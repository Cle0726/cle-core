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
  mcpChoiceKey,
  normalizePreview,
  pickedSkillNames,
  skillChoices,
  statusText,
  type SkillInstallFile,
  type SkillInstallMcp,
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
  mcp: SkillInstallMcp[];
  mcpWarnings: string[];
  installing: boolean;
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
    mcp: [],
    mcpWarnings: [],
    installing: false,
    checked: {},
    busy: false,
    canConfirm: false,
    canCancel: false,
    status: statusText("", "idle"),
  };
  let disposed = false;
  let urlRevision = 0;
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
    patch({
      token: "",
      files: [],
      skills: [],
      mcp: [],
      mcpWarnings: [],
      checked: {},
      canConfirm: false,
      canCancel: false,
    });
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

  function setUrl(url: string): void {
    if (disposed || snapshot.installing) {
      return;
    }
    if (url.trim() !== snapshot.url.trim()) {
      urlRevision++;
      const token = ownedPreviewToken;
      reset();
      patch({ url, status: statusText("", "idle") });
      if (token) {
        void releasePreview(token);
      }
    } else {
      patch({ url });
    }
  }

  async function preview(): Promise<void> {
    if (disposed || snapshot.busy) {
      return;
    }
    const replacedToken = ownedPreviewToken;
    const requestedUrl = snapshot.url.trim();
    const revision = urlRevision;
    const isCurrent = () => !disposed && revision === urlRevision;
    let retiredToken = "";
    reset();
    patch({ status: statusText(SKILL_INSTALL_MESSAGES.previewing, "busy") });
    busy(true);
    try {
      const result = (await guardedRequest("pinkie.skills.installPreview", {
        url: requestedUrl,
      })) as SkillInstallPreview;
      const normalized = normalizePreview(result);
      if (!isCurrent()) {
        retiredToken = normalized.token;
        if (retiredToken) {
          void releasePreview(retiredToken);
        }
        return;
      }
      ownedPreviewToken = normalized.token;
      const checked = Object.fromEntries(
        skillChoices(normalized.skills).map(({ key }) => [key, true]),
      );
      const hasOptions = normalized.skills.length > 0 || normalized.mcp.length > 0;
      patch({
        ...normalized,
        checked,
        canConfirm: hasOptions && Boolean(normalized.token),
        canCancel: Boolean(normalized.token),
        status: statusText(
          hasOptions ? "" : SKILL_INSTALL_MESSAGES.empty,
          hasOptions ? "idle" : "error",
        ),
      });
    } catch (error) {
      if (isCurrent()) {
        patch({
          status: statusText(errorMessage(error, SKILL_INSTALL_MESSAGES.previewFailed), "error"),
        });
      }
    } finally {
      if (replacedToken && replacedToken !== ownedPreviewToken && replacedToken !== retiredToken) {
        void releasePreview(replacedToken);
      }
      busy(false);
    }
  }

  async function confirm(): Promise<void> {
    if (disposed || snapshot.busy || !snapshot.token) {
      return;
    }
    const skills = pickedSkillNames(snapshot.skills, snapshot.checked);
    const mcp = snapshot.mcp
      .filter(({ name }) => snapshot.checked[mcpChoiceKey(name)] === true)
      .map(({ name }) => name);
    if (!skills.length && !mcp.length) {
      patch({
        status: statusText(
          snapshot.mcp.length ? "请选择要安装的技能或 MCP 服务。" : SKILL_INSTALL_MESSAGES.pick,
          "error",
        ),
      });
      return;
    }
    const token = snapshot.token;
    ownedPreviewToken = "";
    patch({
      busy: true,
      installing: true,
      status: statusText(SKILL_INSTALL_MESSAGES.installing, "busy"),
    });
    try {
      const result = (await guardedRequest("pinkie.skills.installConfirm", {
        token,
        skills,
        ...(mcp.length ? { mcp } : {}),
      })) as { installed?: unknown; mcpInstalled?: unknown };
      const installed = Array.isArray(result?.installed)
        ? result.installed.filter((name): name is string => typeof name === "string")
        : skills.map((item) => (typeof item === "string" ? item : item.name));
      const mcpInstalled = Array.isArray(result?.mcpInstalled)
        ? result.mcpInstalled.filter((name): name is string => typeof name === "string")
        : [];
      reset();
      patch({ status: statusText(installedMessage(installed, mcpInstalled), "ok") });
    } catch (error) {
      reset();
      void releasePreview(token);
      patch({
        status: statusText(errorMessage(error, SKILL_INSTALL_MESSAGES.installFailed), "error"),
      });
    } finally {
      patch({ busy: false, installing: false });
    }
  }

  async function cancel(): Promise<void> {
    if (disposed || snapshot.busy) {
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
    setUrl,
    setChecked: (key, checked) => {
      if (!disposed && !snapshot.busy) {
        patch({ checked: { ...snapshot.checked, [key]: checked } });
      }
    },
    preview,
    confirm,
    cancel,
    getSnapshot: () => snapshot,
    dispose: () => {
      if (!disposed) {
        disposed = true;
        const token = ownedPreviewToken;
        reset();
        if (token) {
          void releasePreview(token);
        }
      }
    },
  };
}
