/**
 * K6-24 port of ui/injections/laolao-composer-bang.js — chat's `!`-prefixed
 * command bar: judging, approving and running the command all stay on the
 * gateway (`pinkie.shell.*`, services/mode-architecture/shell-run.mjs); this
 * module does not second-guess that. It owns only: parsing `!command` out of
 * a composer message, driving the gateway's judge/confirm/run round-trip,
 * and the chat-send queue's intercept contract.
 *
 * Ported to a typed, dependency-injected module: the host supplies the
 * gateway RPC, toasts, and the composer's hint/tag paint, text restore and
 * confirm dialog. The settings-panel toggle card and its own
 * repaint-on-visible polling are UI chrome outside this port's scope — the
 * host owns that surface and drives it with `readConfig`/`setEnabled`/
 * `isEnabled`. Nothing here watches the DOM on its own or runs anything at
 * import time.
 */

/** Per-intercept ownership handle for the originating composer draft. */
export interface BangDraftOwner {
  /** True only while the originating composer input is still connected and bound to the same session. */
  stillOwns(): boolean;
  /** Shows or clears the inline hint on the originating composer. */
  setHint(message: string): void;
  /** Puts `text` back into the originating composer if its draft is still empty / unchanged. */
  restoreComposerText(text: string): void;
  /** Repaints the command tag on the originating composer after a command completes. */
  paintTag?(): void;
}

/** Host-supplied integration points for the `!`-command flow. */
export interface BangHost {
  /** Calls a gateway RPC method; rejects if the gateway isn't connected. */
  request(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  /** Surfaces a toast outside the composer (e.g. a failed enable/disable). */
  toast(message: string): void;
  /** Shows the inline hint above the composer input; an empty string clears it. */
  setHint(message: string): void;
  /** Toggles the composer's "command" visual state (tag + monospace input). */
  setCommandTag(active: boolean): void;
  /** Puts `text` back into the composer input (used when a command is refused or cancelled). */
  restoreComposerText(text: string): void;
  /** Prompts the user to confirm running `command` in `cwd`; resolves true to run it. */
  confirmRun(command: string, cwd: string): Promise<boolean>;
  /**
   * Captures the originating composer draft for `sessionKey` at intercept time so a late
   * refusal/completion never touches another session or overwrites a newer draft.
   */
  captureDraftOwner?(sessionKey: string): BangDraftOwner | null;
}

/** The chat-send queue's request shape, as far as this module needs it. */
export interface BangSendRequest {
  params: {
    message?: unknown;
    idempotencyKey?: unknown;
    [key: string]: unknown;
  };
}

/** Result of a successful `pinkie.shell.run` call, or the mid-flight confirm step. */
interface ShellRunResult {
  status?: string;
  command?: string;
  cwd?: string;
  [key: string]: unknown;
}

export type BangParse = { kind: "message"; text: string } | { kind: "command"; command: string };

/**
 * Mirrors the gateway's own parseBang rule exactly, so the tag/hint painted
 * here never disagrees with what the gateway is about to judge: a bare `!`
 * followed by non-whitespace is a command; `!!` drops one `!` and is sent as
 * an ordinary message.
 */
export function parseBang(text: string): BangParse {
  const value = String(text ?? "");
  if (value.startsWith("!!")) {
    return { kind: "message", text: value.slice(1) };
  }
  if (value[0] === "!" && value.length > 1 && !/\s/.test(value[1])) {
    return { kind: "command", command: value.slice(1).trim() };
  }
  return { kind: "message", text: value };
}

/** A gateway error whose message indicates the `!`-command feature itself is off. */
function isFeatureDisabledError(message: string): boolean {
  return /还没打开/.test(message);
}

export interface ComposerBangController {
  /**
   * Chat-send queue interceptor. Returns `false` to let the message send
   * normally, `'rewrite'` when `req.params.message` was rewritten in place
   * (still sent normally after that), or `true` when this call already
   * replied via `reply` and the normal send must not happen.
   */
  intercept(
    sessionKey: string,
    req: BangSendRequest,
    reply: (ok: boolean, result: unknown) => void,
  ): Promise<boolean | "rewrite">;
  /**
   * Call on every composer input event to keep the command tag live.
   * `isTrustedInput` should be true only for real user typing, so a
   * programmatic `restoreComposerText` doesn't clear a hint it just set.
   */
  onComposerInput(text: string, isTrustedInput: boolean): void;
  /** Current enabled state, meaningful once `readConfig` has resolved at least once. */
  isEnabled(): boolean;
  /** Re-reads the `!`-command feature flag from the gateway. */
  readConfig(): Promise<boolean>;
  /** Flips the feature flag via the gateway; resolves to the resulting state, throws on failure. */
  setEnabled(next: boolean): Promise<boolean>;
}

/**
 * Builds a controller bound to one composer's worth of state. Nothing runs
 * until the host calls a method on the returned object.
 */
export function createComposerBangController(host: BangHost): ComposerBangController {
  let enabled = false;
  let known = false;

  const readConfig = (): Promise<boolean> =>
    host.request("pinkie.shell.config.get", {}).then(
      (value) => {
        enabled = (value as { enabled?: unknown } | undefined)?.enabled === true;
        known = true;
        return enabled;
      },
      () => enabled,
    );

  const setEnabled = async (next: boolean): Promise<boolean> => {
    const out = (await host.request("pinkie.shell.config.set", { enabled: next })) as
      | { enabled?: unknown }
      | undefined;
    enabled = out?.enabled === true;
    known = true;
    return enabled;
  };

  const intercept = async (
    sessionKey: string,
    req: BangSendRequest,
    reply: (ok: boolean, result: unknown) => void,
  ): Promise<boolean | "rewrite"> => {
    const raw = req.params.message;
    if (typeof raw !== "string" || !sessionKey || raw[0] !== "!") {
      return false;
    }
    const owner: BangDraftOwner | null = host.captureDraftOwner
      ? host.captureDraftOwner(sessionKey)
      : {
          stillOwns: () => true,
          setHint: host.setHint,
          restoreComposerText: host.restoreComposerText,
        };
    const stillOwns = (): boolean => owner?.stillOwns() === true;
    const refuse = (message: string, quiet = false): true => {
      reply(false, message);
      if (stillOwns()) {
        if (!quiet) {
          owner!.setHint(message);
        }
        setTimeout(() => {
          if (stillOwns()) {
            owner!.restoreComposerText(raw);
          }
        }, 0);
      }
      return true;
    };
    if (!known) {
      await readConfig();
    }
    if (!enabled) {
      return false;
    }

    const bang = parseBang(raw);
    if (bang.kind !== "command") {
      if (bang.text === raw) {
        return false;
      }
      req.params.message = bang.text;
      return "rewrite";
    }

    if (stillOwns()) {
      owner!.setHint("");
    }
    const run = (confirmed?: true): Promise<ShellRunResult> =>
      host.request(
        "pinkie.shell.run",
        { sessionKey, command: bang.command, ...(confirmed ? { confirmed } : {}) },
        30_000,
      ) as Promise<ShellRunResult>;

    let out: ShellRunResult;
    try {
      out = await run();
      if (out?.status === "confirm") {
        const approved = await host.confirmRun(out.command ?? "", out.cwd ?? "");
        if (!approved) {
          return refuse("没有跑", true);
        }
        out = await run(true);
      }
    } catch (error) {
      const message = String((error as { message?: unknown } | undefined)?.message ?? "命令没跑成");
      if (isFeatureDisabledError(message)) {
        enabled = false;
        return false;
      }
      return refuse(message);
    }

    reply(true, {
      status: "ok",
      runId: typeof req.params.idempotencyKey === "string" ? req.params.idempotencyKey : null,
    });
    if (stillOwns()) {
      owner!.paintTag?.();
    }
    return true;
  };

  const onComposerInput = (text: string, isTrustedInput: boolean): void => {
    if (isTrustedInput) {
      host.setHint("");
    }
    host.setCommandTag(enabled && parseBang(text).kind === "command");
  };

  return {
    intercept,
    onComposerInput,
    isEnabled: () => enabled,
    readConfig,
    setEnabled,
  };
}
