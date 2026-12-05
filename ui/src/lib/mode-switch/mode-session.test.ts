import { describe, expect, it } from "vitest";
import { agentIdForMode, isMetreRoleChildSessionKey, modeIdForSessionKey } from "./mode-session.ts";

describe("modeIdForSessionKey", () => {
  it("resolves each fixed-prefix mode", () => {
    expect(modeIdForSessionKey("agent:project:main")).toBe("project");
    expect(modeIdForSessionKey("agent:thinking:main")).toBe("thinking");
    expect(modeIdForSessionKey("agent:learning:main")).toBe("learning");
    expect(modeIdForSessionKey("agent:unrestricted:main")).toBe("unrestricted");
    expect(modeIdForSessionKey("agent:metre:main")).toBe("metre");
    expect(modeIdForSessionKey("agent:main:main")).toBe("chat");
  });

  it("resolves Metre role-child subagent keys to metre", () => {
    expect(modeIdForSessionKey("agent:roles:pinkie-child:abc123")).toBe("metre");
    expect(modeIdForSessionKey("agent:roles:pinkie-child:0")).toBe("metre");
  });

  it("returns null for keys outside the known modes", () => {
    expect(modeIdForSessionKey("agent:other:main")).toBeNull();
    expect(modeIdForSessionKey("")).toBeNull();
    expect(modeIdForSessionKey(null)).toBeNull();
    expect(modeIdForSessionKey(undefined)).toBeNull();
    expect(modeIdForSessionKey("project:main")).toBeNull();
  });

  it("rejects a role-child key with whitespace or an empty id", () => {
    expect(modeIdForSessionKey("agent:roles:pinkie-child:")).toBeNull();
    expect(modeIdForSessionKey("agent:roles:pinkie-child: abc")).toBeNull();
  });
});

describe("isMetreRoleChildSessionKey", () => {
  it("matches only the pinkie-child role-key shape", () => {
    expect(isMetreRoleChildSessionKey("agent:roles:pinkie-child:42")).toBe(true);
    expect(isMetreRoleChildSessionKey("agent:roles:other-child:42")).toBe(false);
    expect(isMetreRoleChildSessionKey("agent:metre:main")).toBe(false);
    expect(isMetreRoleChildSessionKey(null)).toBe(false);
  });
});

describe("agentIdForMode", () => {
  it("maps chat to the main agent and leaves other modes unchanged", () => {
    expect(agentIdForMode("chat")).toBe("main");
    expect(agentIdForMode("project")).toBe("project");
    expect(agentIdForMode("thinking")).toBe("thinking");
    expect(agentIdForMode("learning")).toBe("learning");
    expect(agentIdForMode("unrestricted")).toBe("unrestricted");
    expect(agentIdForMode("metre")).toBe("metre");
  });
});
