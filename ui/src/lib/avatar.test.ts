// Control UI tests cover avatar URL and text-avatar resolution.
import { describe, expect, it } from "vitest";
import {
  isRenderableControlUiAvatarUrl,
  resolveAgentAvatarUrl,
  resolveAssistantTextAvatar,
  resolveChatAvatarRenderUrl,
} from "./avatar.ts";

describe("isRenderableControlUiAvatarUrl", () => {
  it("accepts data image URLs and root-relative paths", () => {
    expect(isRenderableControlUiAvatarUrl("data:image/png;base64,AAAA")).toBe(true);
    expect(isRenderableControlUiAvatarUrl("DATA:IMAGE/svg+xml,<svg/>")).toBe(true);
    expect(isRenderableControlUiAvatarUrl("/avatars/main.png")).toBe(true);
  });

  it("rejects protocol-relative, absolute http and non-image data URLs", () => {
    expect(isRenderableControlUiAvatarUrl("//evil.example/a.png")).toBe(false);
    expect(isRenderableControlUiAvatarUrl("https://example.com/a.png")).toBe(false);
    expect(isRenderableControlUiAvatarUrl("data:text/html,hi")).toBe(false);
    expect(isRenderableControlUiAvatarUrl("avatar.png")).toBe(false);
  });
});

describe("resolveAgentAvatarUrl", () => {
  it("prefers the agent identity result over the agent's own fields", () => {
    const url = resolveAgentAvatarUrl({ identity: { avatarUrl: "/b.png", avatar: "/c.png" } }, {
      avatar: "/a.png",
    } as never);
    expect(url).toBe("/a.png");
  });

  it("falls through unrenderable candidates to the next renderable one", () => {
    const url = resolveAgentAvatarUrl(
      { identity: { avatarUrl: "https://example.com/x.png", avatar: "/c.png" } },
      { avatar: "   " } as never,
    );
    expect(url).toBe("/c.png");
  });

  it("returns null when nothing is renderable", () => {
    expect(resolveAgentAvatarUrl({})).toBeNull();
    expect(resolveAgentAvatarUrl({ identity: { avatar: "https://x.test/a.png" } })).toBeNull();
  });
});

describe("resolveChatAvatarRenderUrl", () => {
  it("returns trimmed blob URLs directly", () => {
    expect(resolveChatAvatarRenderUrl("  blob:abc  ", {})).toBe("blob:abc");
  });

  it("falls back to agent avatar resolution for non-blob candidates", () => {
    expect(resolveChatAvatarRenderUrl(null, { identity: { avatar: "/c.png" } })).toBe("/c.png");
    expect(resolveChatAvatarRenderUrl("https://x.test/a.png", {})).toBeNull();
  });
});

describe("resolveAssistantTextAvatar", () => {
  it("returns null for empty, default and URL-like values", () => {
    expect(resolveAssistantTextAvatar(undefined)).toBeNull();
    expect(resolveAssistantTextAvatar("   ")).toBeNull();
    expect(resolveAssistantTextAvatar("A")).toBeNull();
    expect(resolveAssistantTextAvatar("blob:abc")).toBeNull();
    expect(resolveAssistantTextAvatar("/a.png")).toBeNull();
  });

  it("rejects long, spaced, path-like or invisible-character values", () => {
    expect(resolveAssistantTextAvatar("123456789")).toBeNull();
    expect(resolveAssistantTextAvatar("a b")).toBeNull();
    expect(resolveAssistantTextAvatar("a.b")).toBeNull();
    expect(resolveAssistantTextAvatar("x\u200Bx")).toBeNull();
  });

  it("accepts short plain text and trims it", () => {
    expect(resolveAssistantTextAvatar(" Q ")).toBe("Q");
    expect(resolveAssistantTextAvatar("🦊")).toBe("🦊");
  });
});
