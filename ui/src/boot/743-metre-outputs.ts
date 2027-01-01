import { installMetreFileRows } from "../lib/metre-files/file-rows.ts";
import { installMetreOutputs } from "../lib/metre-outputs/metre-outputs-boot.ts";
import {
  isLegacyMetreFilesPresent,
  installSidebarMetreFiles,
  whenDeferredScriptsRan,
} from "../pages/chat/metre-files-controller.ts";

type Registry = {
  domWatch?: {
    watch?(selector: string, callback: () => void, options: { immediate: boolean }): unknown;
  };
};

export function install(): void {
  installMetreOutputs();
  const rows = installMetreFileRows();
  if (!rows || typeof window === "undefined") {
    return;
  }
  whenDeferredScriptsRan(document, window, () => {
    if (isLegacyMetreFilesPresent(window)) {
      return;
    }
    installSidebarMetreFiles();
    const active = () => document.documentElement.getAttribute("data-laolao-mode") === "metre";
    let frame: number | undefined;
    let mounted = false;
    const schedule = () => {
      if (!active() && !mounted) {
        return;
      }
      if (frame !== undefined) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        if (isLegacyMetreFilesPresent(window)) {
          return;
        }
        if (active()) {
          mounted = true;
          rows.paint();
        } else if (mounted) {
          mounted = false;
          for (const row of Array.from(document.getElementsByClassName("pk-mfile-row"))) {
            row.remove();
          }
        }
      });
    };
    const registry = (window as unknown as { Pinkie?: Registry }).Pinkie;
    registry?.domWatch?.watch?.(".chat-group.assistant", schedule, { immediate: true });
    window.addEventListener("laolao:modechange", schedule);
    window.addEventListener("pinkie:session-selected", schedule);
    document.addEventListener("click", (event) => {
      if (
        event.button !== 0 ||
        !(event.target instanceof Element) ||
        !active() ||
        isLegacyMetreFilesPresent(window)
      ) {
        return;
      }
      const chip = event.target.closest<HTMLElement>(".pk-mfile-chip");
      if (!chip) {
        return;
      }
      event.preventDefault();
      void rows.openChip(chip);
    });
    schedule();
  });
}
