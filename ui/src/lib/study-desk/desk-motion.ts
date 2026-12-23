import type { StudyDeskMotionApi, StudyDeskMotionTween } from "./types.ts";

type Tween = StudyDeskMotionTween & { eventCallback(name: string, callback: () => void): void };
type Vendors = {
  gsap?: NonNullable<StudyDeskMotionApi["gsap"]> & {
    from(nodes: Element[], vars: Record<string, unknown>): Tween;
  };
  SplitText?: new (
    node: HTMLElement,
    options: Record<string, unknown>,
  ) => { chars: Element[]; revert(): void };
  confetti?: {
    create(
      canvas: HTMLCanvasElement,
      options: Record<string, unknown>,
    ): (params: Record<string, unknown>) => unknown;
  };
};
export function deskMotion(win: Window, doc: Document) {
  const vendors = () => Reflect.get(win, "__pinkieDeskVendors") as Vendors | undefined;
  const parties = new WeakMap<
    HTMLCanvasElement,
    ReturnType<NonNullable<Vendors["confetti"]>["create"]>
  >();
  const motion = {
    get reduced() {
      return Boolean(win.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    },
    get gsap() {
      return vendors()?.gsap ?? null;
    },
    splitIn(node: HTMLElement) {
      const { gsap, SplitText } = vendors() ?? {};
      if (!gsap || !SplitText || motion.reduced || !node?.closest("#pinkie-study-desk"))
        return null;
      const split = new SplitText(node, { type: "chars", aria: "auto" });
      const tween = gsap.from(split.chars, {
        opacity: 0,
        y: 14,
        duration: 0.55,
        stagger: 0.014,
        ease: "power3.out",
      });
      let active = true;
      const finish = () => {
        if (active) {
          active = false;
          split.revert();
        }
      };
      tween.eventCallback("onComplete", finish);
      tween.eventCallback("onInterrupt", finish);
      return tween;
    },
    confettiAt(target: HTMLElement | { x: number; y: number }, size = "small") {
      const canvas = doc.querySelector<HTMLCanvasElement>("#pinkie-study-desk canvas.party");
      const confetti = vendors()?.confetti;
      if (motion.reduced || !canvas || !confetti) return null;
      const bounds = canvas.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return null;
      let party = parties.get(canvas);
      if (!party) {
        party = confetti.create(canvas, { resize: true, useWorker: false });
        parties.set(canvas, party);
      }
      let origin;
      if ("getBoundingClientRect" in target) {
        const r = target.getBoundingClientRect();
        origin = {
          x: (r.left + r.width / 2 - bounds.left) / bounds.width,
          y: (r.top - bounds.top) / bounds.height,
        };
      } else origin = target;
      return party({
        particleCount: size === "large" ? 80 : 26,
        spread: 64,
        startVelocity: 34,
        gravity: 1.05,
        decay: 0.91,
        ticks: 190,
        origin,
        shapes: ["star", "circle", "square"],
        disableForReducedMotion: true,
      });
    },
  };
  return motion;
}
