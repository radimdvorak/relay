import { access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { win32 } from "node:path";

/**
 * A file-URL pathname on Windows keeps a leading slash before the drive
 * (`/C:/Users/…`), which Node resolves as `C:\C:\…`. Returns the drive path
 * without that slash, or null when `path` isn't one.
 */
export function slashDriveToWindows(path: string): string | null {
  const match = /^\/([a-z]):[\\/](.*)$/i.exec(path);
  return match ? win32.join(`${match[1]!.toUpperCase()}:\\`, match[2]!) : null;
}

/** Strips a stray leading slash before a Windows drive (`/C:/x` → `C:\x`) on Windows. */
export function normalizeWindowsDrivePath(
  path: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== "win32") return path;
  return slashDriveToWindows(path) ?? path;
}

/**
 * The Windows path Git Bash (MSYS) means by `path`, or null when it isn't
 * one of its own: `/tmp/x` is in the user's temp folder and `/c/x` on C:.
 * Agents on Windows run their commands in Git Bash and link files the way
 * it names them, which Node would read as `C:\tmp\x` instead.
 */
export function msysToWindows(path: string, temp = tmpdir()): string | null {
  const inTemp = /^\/tmp(?:\/(.*))?$/.exec(path);
  if (inTemp) return win32.join(temp, inTemp[1] ?? "");
  const onDrive = /^\/([a-z])(?:\/(.*))?$/i.exec(path);
  if (onDrive)
    return win32.join(`${onDrive[1].toUpperCase()}:\\`, onDrive[2] ?? "");
  return null;
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/**
 * Where the file an agent linked as `path` is on this computer. A real
 * `C:\tmp\x` wins over the Git Bash reading, since that's what Node opens.
 */
export async function linkedFileOnDisk(path: string): Promise<string> {
  if (process.platform !== "win32") return path;
  const drive = slashDriveToWindows(path);
  if (drive) return drive;
  const translated = msysToWindows(path);
  if (!translated || (await exists(path))) return path;
  return translated;
}
