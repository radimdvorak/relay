import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  relayEnv,
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from "../fixtures/electron";

test.skip(process.platform !== "win32", "Windows ends sessions its own way");

const WM_ENDSESSION = 0x16;

/** The handle of the hidden window that listens for the session ending. */
function listenerHandle(app: ElectronApplication) {
  return app.evaluate(({ BaseWindow, BrowserWindow }) => {
    const pages = new Set(BrowserWindow.getAllWindows().map((win) => win.id));
    const listener = BaseWindow.getAllWindows().find(
      (win) => !pages.has(win.id),
    );
    return listener!.getNativeWindowHandle().readBigUInt64LE().toString();
  });
}

/** Tells one window what Windows tells them all: the session ends, or doesn't after all. */
function sendSessionEnd(handle: string, ending: boolean) {
  const script = `
    Add-Type -Namespace Win -Name User -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);'
    $result = [IntPtr]::Zero
    [void][Win.User]::SendMessageTimeout([IntPtr]${handle}, ${WM_ENDSESSION}, [IntPtr]${ending ? 1 : 0}, [IntPtr]0, 2, 5000, [ref]$result)`;
  execFileSync("powershell", ["-NoProfile", "-Command", script]);
}

test("Windows shutting down under a Relay in the tray isn't a crash", async () => {
  const data = await mkdtemp(join(tmpdir(), "relay-shutdown-"));
  const marker = join(data, "running.json");
  const app = await electron.launch({
    env: { ...relayEnv(), RELAY_TEST_DATA: data },
  });
  try {
    await app.firstWindow();
    const handle = await listenerHandle(app);
    await app.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) win.destroy();
    });

    // Another app held the shutdown up and the user called it off.
    sendSessionEnd(handle, false);
    expect(existsSync(marker)).toBe(true);

    const closed = app.waitForEvent("close");
    sendSessionEnd(handle, true);
    await closed;
    expect(existsSync(marker)).toBe(false);
  } finally {
    await rm(data, { recursive: true, force: true });
  }
});
