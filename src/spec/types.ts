export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

export interface OperationParam {
  name: string;
  in: "path" | "query" | "header" | "cookie";
  required: boolean;
  description?: string;
  schema?: unknown;
}

export interface Operation {
  /** "<service>.<operation>" for the preferred API version, "<service>@<version>.<operation>" for the others. */
  id: string;
  service: string;
  version: string;
  preferred: boolean;
  /** "stable", "beta" or "alpha", from the version name. */
  maturity: "stable" | "beta" | "alpha";
  method: HttpMethod;
  path: string;
  summary: string;
  description?: string;
  write: boolean;
  params: OperationParam[];
  body?: { required: boolean; contentTypes: string[]; schema?: unknown };
  /** Server URL template. "{region}" in it is replaced with "<region>." (e.g. "eu01."), or removed for global APIs. */
  server: string;
  /** True when the host itself carries the region, false when the region is a path parameter or absent. */
  regionalHost: boolean;
}

export interface OperationIndex {
  specCommit: string;
  generatedFrom: number;
  operations: Operation[];
}
