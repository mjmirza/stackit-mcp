// Live check: sign in the way the server does and list the organisations and projects you can see.
// Usage: STACKIT_MEMBER=<your login email> npx tsx test/live/auth-probe.ts
import { resolveTokenSource } from "../../src/auth/token-source.js";

const member = process.env.STACKIT_MEMBER;
if (!member) {
  console.error("Set STACKIT_MEMBER to the email you log in to STACKIT with.");
  process.exit(1);
}
const src = resolveTokenSource();
const token = await src.token();
console.log("source:", src.kind);
for (const kind of ["organizations", "projects"]) {
  const r = await fetch(`https://resource-manager.api.stackit.cloud/v2/${kind}?member=${encodeURIComponent(member)}`, { headers: { authorization: `Bearer ${token}` } });
  const body = (await r.json()) as { items?: { name: string; lifecycleState?: string }[] };
  console.log(kind, "HTTP", r.status, (body.items ?? []).map((i) => `${i.name} [${i.lifecycleState ?? "?"}]`));
}
