import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallDeps } from "../api/client.js";
import { REGION_PARAM } from "../api/client.js";
import { getOperation } from "./catalog.js";
import { executeCall } from "./generic.js";

/** Everyday jobs as named tools. Each is a front for one real operation and uses the same safety path as stackit_call. */
export const TYPED: [tool: string, operationId: string][] = [
  ["stackit_list_projects", "resource-manager.listprojects"],
  ["stackit_get_project", "resource-manager.getproject"],
  ["stackit_project_costs", "cost.getcostsforproject"],
  ["stackit_list_servers", "iaas.listservers"],
  ["stackit_get_server", "iaas.getserver"],
  ["stackit_create_server", "iaas.createserver"],
  ["stackit_delete_server", "iaas.deleteserver"],
  ["stackit_start_server", "iaas.startserver"],
  ["stackit_stop_server", "iaas.stopserver"],
  ["stackit_reboot_server", "iaas.rebootserver"],
  ["stackit_list_machine_types", "iaas.listmachinetypes"],
  ["stackit_list_images", "iaas.listimages"],
  ["stackit_list_networks", "iaas.listnetworks"],
  ["stackit_create_network", "iaas.createnetwork"],
  ["stackit_delete_network", "iaas.deletenetwork"],
  ["stackit_list_security_groups", "iaas.listsecuritygroups"],
  ["stackit_create_security_group", "iaas.createsecuritygroup"],
  ["stackit_delete_security_group", "iaas.deletesecuritygroup"],
  ["stackit_add_security_group_rule", "iaas.createsecuritygrouprule"],
  ["stackit_list_public_ips", "iaas.listpublicips"],
  ["stackit_create_public_ip", "iaas.createpublicip"],
  ["stackit_delete_public_ip", "iaas.deletepublicip"],
  ["stackit_list_volumes", "iaas.listvolumes"],
  ["stackit_create_volume", "iaas.createvolume"],
  ["stackit_delete_volume", "iaas.deletevolume"],
  ["stackit_list_ssh_keys", "iaas.listkeypairs"],
  ["stackit_add_ssh_key", "iaas.createkeypair"],
  ["stackit_delete_ssh_key", "iaas.deletekeypair"],
  ["stackit_list_kubernetes_clusters", "ske.listclusters"],
  ["stackit_get_kubernetes_cluster", "ske.getcluster"],
  ["stackit_create_or_update_kubernetes_cluster", "ske.createorupdatecluster"],
  ["stackit_delete_kubernetes_cluster", "ske.deletecluster"],
  ["stackit_create_kubeconfig", "ske.createkubeconfig"],
  ["stackit_kubernetes_options", "ske.listprovideroptions"],
  ["stackit_list_dns_zones", "dns.listzones"],
  ["stackit_create_dns_zone", "dns.createzone"],
  ["stackit_delete_dns_zone", "dns.deletezone"],
  ["stackit_list_dns_records", "dns.listrecordsets"],
  ["stackit_create_dns_record", "dns.createrecordset"],
  ["stackit_delete_dns_record", "dns.deleterecordset"],
  ["stackit_list_postgres_instances", "postgres-flex.listinstances"],
  ["stackit_postgres_flavors", "postgres-flex.listflavors"],
  ["stackit_create_postgres_instance", "postgres-flex.createinstance"],
  ["stackit_delete_postgres_instance", "postgres-flex.deleteinstance"],
  ["stackit_create_postgres_user", "postgres-flex.createuser"],
  ["stackit_list_buckets", "object-storage.listbuckets"],
  ["stackit_create_bucket", "object-storage.createbucket"],
  ["stackit_delete_bucket", "object-storage.deletebucket"],
  ["stackit_create_object_storage_key", "object-storage.createaccesskey"],
  ["stackit_list_secrets_instances", "secrets-manager.listinstances"],
];

const scalar = z.union([z.string(), z.number(), z.boolean()]);

export function registerTypedTools(server: McpServer, deps: (signal?: AbortSignal) => CallDeps): void {
  for (const [name, id] of TYPED) {
    const op = getOperation(id);
    if (!op) throw new Error(`Typed tool ${name} points at unknown operation ${id}. Rebuild the index or fix the table.`);
    // Region and projectId fill themselves from the environment, so they are optional here.
    const pathShape = Object.fromEntries(
      op.params
        .filter((p) => p.in === "path")
        .map((p) => {
          const optional = REGION_PARAM.test(p.name) || p.name === "projectId";
          const field = z.union([z.string(), z.number()]).describe(p.description?.slice(0, 200) ?? p.name);
          return [p.name, optional ? field.optional() : field];
        }),
    );
    const hasQuery = op.params.some((p) => p.in === "query");
    server.registerTool(
      name,
      {
        title: op.summary,
        description: `${op.summary}${op.write ? " Changes your STACKIT account: returns a preview and a confirm_token first." : ""} (operation ${op.id}; stackit_describe_operation shows the full body schema.)`,
        inputSchema: {
          ...pathShape,
          ...(hasQuery ? { query: z.record(z.string(), z.union([scalar, z.array(scalar)])).optional().describe(`Query parameters: ${op.params.filter((p) => p.in === "query").map((p) => p.name).join(", ")}`) } : {}),
          ...(op.body ? { body: op.body.required ? z.unknown().describe("JSON request body") : z.unknown().optional().describe("JSON request body") } : {}),
          ...(op.write ? { confirm: z.boolean().optional(), confirm_token: z.string().optional() } : {}),
          region: z.string().optional().describe("eu01 (Germany) or eu02 (Austria); defaults to STACKIT_REGION"),
          ...(op.id === "ske.createkubeconfig" || op.id === "object-storage.createaccesskey"
            ? { save_to: z.string().optional().describe("Absolute path to save the answer owner-only instead of showing it"), save_field: z.string().optional(), overwrite: z.boolean().optional() }
            : {}),
        },
        annotations: op.write ? { destructiveHint: op.method === "delete", openWorldHint: true } : { readOnlyHint: true, openWorldHint: true },
      },
      async (args: Record<string, unknown>, extra) => {
        const pathNames = op.params.filter((p) => p.in === "path").map((p) => p.name);
        const path_params = Object.fromEntries(pathNames.filter((n) => args[n] !== undefined).map((n) => [n, args[n] as string | number]));
        const region = args.region as string | undefined;
        return executeCall(
          op,
          { path_params, query: args.query as never, body: args.body, confirm: args.confirm as boolean | undefined, confirm_token: args.confirm_token as string | undefined, save_to: args.save_to as string | undefined, save_field: args.save_field as string | undefined, overwrite: args.overwrite as boolean | undefined },
          { ...deps(extra.signal), ...(region ? { region } : {}) },
        );
      },
    );
  }
}
