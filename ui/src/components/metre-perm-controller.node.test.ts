import { describe, expect, it } from "vitest";
import {
  isMetreMode,
  isMetreZhLocale,
  localizeExpirySubtitle,
  localizeMetaLabel,
  localizeMetaValue,
} from "./metre-perm-controller.ts";

const metre = { getAttribute: (n: string) => (n === "data-laolao-mode" ? "metre" : null) };
const classic = { getAttribute: (n: string) => (n === "data-laolao-mode" ? "project" : null) };
const bare = { getAttribute: () => null };

describe("metre-perm-controller", () => {
  it("detects Metre from data-laolao-mode only", () => {
    expect(isMetreMode(metre)).toBe(true);
    expect(isMetreMode(classic)).toBe(false);
    expect(isMetreMode(bare)).toBe(false);
    expect(isMetreMode(null)).toBe(false);
  });

  it("re-skins only zh-CN + Metre", () => {
    expect(isMetreZhLocale("zh-CN", metre)).toBe(true);
    expect(isMetreZhLocale("en", metre)).toBe(false);
    expect(isMetreZhLocale("zh-CN", classic)).toBe(false);
    expect(isMetreZhLocale("zh-CN", bare)).toBe(false);
  });

  it("localizes expiry subtitle under zh-CN + Metre", () => {
    expect(localizeExpirySubtitle("5m 后过期", "zh-CN", metre)).toBe("5 分钟后过期");
    expect(localizeExpirySubtitle("30s 后过期", "zh-CN", metre)).toBe("30 秒后过期");
    expect(localizeExpirySubtitle("2h 后过期", "zh-CN", metre)).toBe("2 小时后过期");
    expect(localizeExpirySubtitle("已过期", "zh-CN", metre)).toBe("已过期");
    expect(localizeExpirySubtitle("soon", "zh-CN", metre)).toBe("soon");
    expect(localizeExpirySubtitle("expires in 5m", "en", metre)).toBe("expires in 5m");
  });

  it("localizes meta label/value under zh-CN + Metre", () => {
    expect(localizeMetaLabel("CWD", "zh-CN", metre)).toBe("工作目录");
    expect(localizeMetaLabel("文件夹", "zh-CN", metre)).toBe("工作目录");
    expect(localizeMetaLabel("文件夹", "en", metre)).toBe("文件夹");
    expect(localizeMetaLabel("已解析", "zh-CN", metre)).toBe("实际程序");
    expect(localizeMetaLabel("主机", "zh-CN", metre)).toBe("主机");
    expect(localizeMetaLabel("CWD", "en", metre)).toBe("CWD");
    expect(localizeMetaValue("安全", "allowlist", "zh-CN", metre)).toBe("只跑允许清单里的");
    expect(localizeMetaValue("询问策略", "on-miss", "zh-CN", metre)).toBe("不在清单里就问");
    expect(localizeMetaValue("安全", "other", "zh-CN", metre)).toBe("other");
    expect(localizeMetaValue("安全", "allowlist", "en", metre)).toBe("allowlist");
  });

  it("returns native text unchanged for zh-CN outside Metre", () => {
    for (const root of [classic, bare, null]) {
      expect(localizeExpirySubtitle("5m 后过期", "zh-CN", root)).toBe("5m 后过期");
      expect(localizeMetaLabel("CWD", "zh-CN", root)).toBe("CWD");
      expect(localizeMetaLabel("文件夹", "zh-CN", root)).toBe("文件夹");
      expect(localizeMetaValue("安全", "allowlist", "zh-CN", root)).toBe("allowlist");
    }
  });
});
