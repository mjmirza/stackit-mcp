import { readFileSync, statSync } from "node:fs";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { assertWritable, expandPath, FileError, saveFile } from "../files/save.js";
import { deleteObject, getObject, listObjects, loadS3Credentials, putObject, S3Error, type S3Deps } from "../s3/client.js";
import { checkConfirmToken, issueConfirmToken } from "./confirm.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ ...text(message), isError: true });
const MAX_UPLOAD = 512 * 1024 * 1024;
const INLINE_MAX = 64 * 1024;

export function registerObjectStorageTool(server: McpServer, deps: { region: string; env: NodeJS.ProcessEnv; fetchImpl?: typeof fetch }): void {
  server.registerTool(
    "stackit_object_storage",
    {
      title: "Work with files in STACKIT Object Storage",
      description:
        "List, download, upload and delete files (objects) in a STACKIT Object Storage bucket over its S3 interface. Uploads and deletes return a preview and a confirm_token first. Needs object storage keys in STACKIT_S3_ACCESS_KEY_ID/STACKIT_S3_SECRET_ACCESS_KEY or STACKIT_S3_CREDENTIALS_FILE.",
      inputSchema: {
        action: z.enum(["list", "download", "upload", "delete"]),
        bucket: z.string(),
        key: z.string().optional().describe("Object key, e.g. reports/2026/q4.pdf"),
        prefix: z.string().optional().describe("For list: only keys starting with this"),
        delimiter: z.string().optional().describe("For list: '/' groups keys into folders"),
        continuation_token: z.string().optional(),
        file: z.string().optional().describe("For upload: absolute path of the local file to upload"),
        save_to: z.string().optional().describe("For download: absolute path to save the file to"),
        overwrite: z.boolean().optional(),
        region: z.string().optional(),
        confirm: z.boolean().optional(),
        confirm_token: z.string().optional(),
      },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async (a) => {
      try {
        const s3: S3Deps = { creds: loadS3Credentials(deps.env), region: a.region ?? deps.region, fetchImpl: deps.fetchImpl };
        if (a.action === "list") {
          const r = await listObjects(s3, a.bucket, { prefix: a.prefix, delimiter: a.delimiter, token: a.continuation_token });
          return text({ bucket: a.bucket, ...r });
        }
        if (!a.key) return fail(`"key" is required to ${a.action}.`);
        if (a.action === "download") {
          const bytes = await getObject(s3, a.bucket, a.key);
          if (a.save_to) return text({ saved_to: saveFile(a.save_to, bytes, a.overwrite === true), bytes: bytes.length });
          if (bytes.length > INLINE_MAX) return fail(`${a.key} is ${bytes.length} bytes. Pass save_to to store it as a file.`);
          return text({ key: a.key, bytes: bytes.length, content: Buffer.from(bytes).toString("utf8") });
        }
        let body: Uint8Array | undefined;
        let file: string | undefined;
        if (a.action === "upload") {
          if (!a.file) return fail('"file" (absolute local path) is required to upload.');
          file = expandPath(a.file);
          assertWritable(file); // the same key-folder ban applies to reading, so secrets cannot be uploaded by accident
          const size = statSync(file).size;
          if (size > MAX_UPLOAD) return fail(`${file} is larger than 512 MB. Use a dedicated S3 tool for big files.`);
          body = new Uint8Array(readFileSync(file));
        }
        const fingerprint = { tool: "stackit_object_storage", action: a.action, bucket: a.bucket, key: a.key, region: s3.region, file, bytes: body?.length };
        if (a.confirm !== true)
          return text({ preview: true, note: `This ${a.action}s s3://${a.bucket}/${a.key}. Nothing was sent. Confirm with the user, then call again with confirm: true and the confirm_token.`, ...fingerprint, confirm_token: issueConfirmToken(fingerprint) });
        const refused = checkConfirmToken(a.confirm_token, fingerprint);
        if (refused) return fail(refused);
        if (a.action === "upload") return text({ uploaded: `s3://${a.bucket}/${a.key}`, bytes: body!.length, ...(await putObject(s3, a.bucket, a.key, body!)) });
        await deleteObject(s3, a.bucket, a.key);
        return text({ deleted: `s3://${a.bucket}/${a.key}` });
      } catch (e) {
        if (e instanceof S3Error || e instanceof FileError) return fail(e.message);
        return fail(`Object storage failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );
}
