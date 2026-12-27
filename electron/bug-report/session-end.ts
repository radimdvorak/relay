import { BaseWindow } from "electron";

/** Held for as long as Relay runs, or its window could be garbage collected. */
let listener: BaseWindow | undefined;

/**
 * Calls `ended` when Windows shuts down, restarts or signs the user out,
 * before it kills Relay. Windows tells only windows, and Relay has none open
 * while it sits in the tray, so a hidden one with no page listens. A shutdown
 * that gets cancelled doesn't count. Call once Electron is ready.
 */
export function onWindowsSessionEnd(ended: () => void) {
  if (process.platform !== "win32") return;
  listener = new BaseWindow({ show: false });
  listener.on("session-end", ended);
}
