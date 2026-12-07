import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { callOperation, CallError, type CallDeps } from "../api/client.js";
import { AuthError } from "../auth/token-source.js";
import { assertWritable, expandPath, FileError } from "../files/save.js";
import { getOperation } from "./catalog.js";
import { checkConfirmToken, issueConfirmToken } from "./confirm.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ ...text(message), isError: true });

export function guessDiskFormat(file: string): "raw" | "qcow2" | "iso" | undefined {
  const ext = extname(file).toLowerCase();
  return ext === ".qcow2" ? "qcow2" : ext === ".iso" ? "iso" : ext === ".raw" || ext === ".img" ? "raw" : undefined;
}

export function registerImageUploadTool(server: McpServer, deps: (signal?: AbortSignal) => CallDeps): void {
  server.registerTool(
    "stackit_upload_image",
    {
      title: "Upload a server image to STACKIT",
      description:
        "Creates a STACKIT server image and uploads a local disk file (raw, qcow2 or iso) to it, the two steps STACKIT requires. Returns a preview and a confirm_token first. Image storage is billed.",
      inputSchema: {
        file: z.string().describe("Absolute path of the local image file"),
        name: z.string().describe("Image name in STACKIT"),
        disk_format: z.enum(["raw", "qcow2", "iso"]).optional().describe("Guessed from the file extension when left out"),
        project_id: z.string().optional(),
        region: z.string().optional(),
        confirm: z.boolean().optional(),
        confirm_token: z.string().optional(),
      },
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    async ({ file, name, disk_format, project_id, region, confirm, confirm_token }, extra) => {
      try {
        const path = expandPath(file);
        assertWritable(path);
        const format = disk_format ?? guessDiskFormat(path);
        if (!format) return fail("Cannot tell the disk format from the file name. Pass disk_format: raw, qcow2 or iso.");
        const size = statSync(path).size;
        const d = { ...deps(extra.signal), ...(region ? { region } : {}) };
        const create = getOperation("iaas.createimage")!;
        const fingerprint = { tool: "stackit_upload_image", path, size, name, format, project_id: project_id ?? d.projectId, region: d.region };
        if (confirm !== true)
          return text({ preview: true, note: "Creates an image in STACKIT and uploads the file to it. Image storage is billed per GB. Nothing was sent.", ...fingerprint, confirm_token: issueConfirmToken(fingerprint) });
        const refused = checkConfirmToken(confirm_token, fingerprint);
        if (refused) return fail(refused);
        const created = await callOperation(create, { pathParams: project_id ? { projectId: project_id } : {}, body: { name, diskFormat: format } }, d);
        const body = created.body as { id?: string; uploadUrl?: string } | null;
        if (created.status >= 300 || !body?.uploadUrl) return { ...text({ step: "create", ...created }), isError: true };
        // The upload address is pre-signed by STACKIT, so it takes no bearer token.
        const put = await (d.fetchImpl ?? fetch)(body.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: readFileSync(path), signal: AbortSignal.timeout(3_600_000) });
        if (!put.ok)
          return fail(`Image ${body.id} was created but the upload failed (HTTP ${put.status}). Delete it with stackit_call iaas.deleteimage or upload again.`);
        return text({ image_id: body.id, uploaded_bytes: size, next_step: `STACKIT now imports the file. Poll with stackit_wait_for operation_id iaas.getimage, path_params {imageId: "${body.id}"}, field status, until ["AVAILABLE"].` });
      } catch (e) {
        if (e instanceof CallError || e instanceof AuthError || e instanceof FileError) return fail(e.message);
        return fail(`Image upload failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );
}
