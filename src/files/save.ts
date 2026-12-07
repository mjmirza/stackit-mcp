import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, resolve, sep } from "node:path";

export class FileError extends Error {}

/** Folders a tool must never write into: keys, shell and agent config. */
const BLOCKED = [".ssh", ".gnupg", ".aws", ".config/stackit", ".stackit", ".claude", ".npmrc", ".git"];

/** Accepts only absolute paths or ~ paths, so a file never lands in whatever folder the server was started from. */
export function expandPath(p: string): string {
  const expanded = p === "~" || p.startsWith("~/") ? homedir() + p.slice(1) : p;
  if (!isAbsolute(expanded)) throw new FileError("save_to must be an absolute path (or start with ~/).");
  return resolve(expanded);
}

export function assertWritable(path: string): void {
  if (!isAbsolute(path)) throw new FileError("save_to must be an absolute path (or start with ~).");
  const rel = path.startsWith(homedir() + sep) ? path.slice(homedir().length + 1) : "";
  if (BLOCKED.some((b) => rel === b || rel.startsWith(b + sep) || rel.startsWith(b + "/")) || /^\.(bash|zsh|profile)/.test(basename(path)))
    throw new FileError(`Refusing to write into ${path}: that location holds keys or shell configuration.`);
}

/** Writes owner-only (0600), because kubeconfigs and credentials are secrets. Never replaces a file unless asked. */
export function saveFile(target: string, content: string | Uint8Array, overwrite = false): string {
  const path = expandPath(target);
  assertWritable(path);
  if (existsSync(path) && !overwrite) throw new FileError(`${path} already exists. Pass overwrite: true to replace it.`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o600 });
  return path;
}
