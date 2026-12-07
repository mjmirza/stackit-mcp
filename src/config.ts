export interface Config {
  region: string;
  projectId?: string;
  allowedProjects?: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const allowed = (env.STACKIT_ALLOWED_PROJECTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    region: (env.STACKIT_REGION ?? "eu01").trim(),
    projectId: env.STACKIT_PROJECT_ID?.trim() || undefined,
    allowedProjects: allowed.length ? allowed : undefined,
  };
}
