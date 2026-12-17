import { describe, expect, it, vi } from "vitest";
import { installRichMathController } from "./rich-math-controller-boot.ts";

describe("K6-19d rich-math-controller boot", () => {
  it("stays inert when Pinkie.richMathController is already owned", () => {
    const legacy = Object.freeze({ legacy: true });
    const target: Record<string, unknown> = {
      Pinkie: { richMathController: legacy },
    };

    expect(installRichMathController(target)).toBeNull();
    expect((target.Pinkie as Record<string, unknown>).richMathController).toBe(legacy);
  });

  it("publishes frozen Pinkie.richMathController and lazily resolves global mermaid/katex renderers", async () => {
    const target: Record<string, unknown> = {};
    const api = installRichMathController(target);
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);
    expect((target.Pinkie as Record<string, unknown>).richMathController).toBe(api);

    // Second install is idempotent
    expect(installRichMathController(target)).toBeNull();

    const onMermaidSvg = vi.fn();
    Reflect.set(target, "mermaid", {
      initialize: vi.fn(),
      parse: vi.fn().mockResolvedValue(true),
      render: vi.fn().mockResolvedValue({ svg: "<svg />" }),
    });

    const controller = api!.createGlobalController({ onMermaidSvg });
    controller.setTheme("night");
    await controller.renderMermaid("graph TD; A-->B;");
    expect(onMermaidSvg).toHaveBeenCalledWith("<svg />", "pk-mermaid-1");
    controller.dispose();
  });
});
