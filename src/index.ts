#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { runCli } from "./setup/commands.js";

const command = process.argv[2];
if (command) process.exitCode = await runCli(command, process.argv.slice(3));
else await createServer().connect(new StdioServerTransport());
