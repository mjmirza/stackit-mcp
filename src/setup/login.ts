import { spawn } from "node:child_process";

export interface LoginStart {
  /** The sign-in address the CLI opened, when it printed one. */
  url?: string;
  /** True when the CLI already finished, i.e. the user was signed in quickly or it failed. */
  finished: boolean;
  exitCode?: number | null;
  output: string;
}

const URL_RE = /https:\/\/accounts\.stackit\.cloud\/\S+/;

/**
 * Starts `stackit auth login` in the background. The CLI opens the browser itself and keeps waiting
 * for the redirect, so this returns as soon as the sign-in address is known instead of blocking.
 */
export function startLogin(cli: string, env: NodeJS.ProcessEnv = process.env, waitMs = 8_000): Promise<LoginStart> {
  return new Promise((resolve) => {
    const child = spawn(cli, ["auth", "login"], { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let output = "";
    let done = false;
    const finish = (r: LoginStart) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Keep the CLI alive in the background until the user finishes signing in.
      child.stdout?.removeAllListeners("data");
      child.stderr?.removeAllListeners("data");
      child.unref();
      resolve(r);
    };
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const url = URL_RE.exec(output)?.[0];
      if (url) finish({ url, finished: false, output });
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", (e) => finish({ finished: true, exitCode: null, output: `${output}${e.message}` }));
    child.on("exit", (code) => finish({ url: URL_RE.exec(output)?.[0], finished: true, exitCode: code, output }));
    const timer = setTimeout(() => finish({ url: URL_RE.exec(output)?.[0], finished: false, output }), waitMs);
  });
}
