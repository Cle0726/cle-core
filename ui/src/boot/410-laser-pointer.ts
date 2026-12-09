// Boot step 410: K6: 演示工具箱 first half (overlay canvas, laser / pen / highlighter, left toolbar, keys).
// Raises window.__pinkieLaserNative now for the legacy laolao-laser-pointer.js guard, attaches
// at DOMContentLoaded and stays inert when the injection already published window.__laolaoLaser.
import { installLaserPointer } from "../lib/laser-pointer/laser-pointer-boot.ts";

export function install(): void {
  installLaserPointer();
}
