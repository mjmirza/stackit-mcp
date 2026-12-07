<div align="center">

<img src="https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/assets/stackit-logo.png" alt="STACKIT" height="72" />

# stackit-mcp

**Run your whole STACKIT cloud from Claude, Cursor or any AI assistant, in plain words.**
Servers, Kubernetes, databases, DNS, storage, secrets and every other STACKIT API. One sign-in, no keys to copy, nothing changes without your yes.

[![npm version](https://img.shields.io/npm/v/stackit-mcp?logo=npm)](https://www.npmjs.com/package/stackit-mcp)
[![npm downloads](https://img.shields.io/npm/dm/stackit-mcp?logo=npm)](https://www.npmjs.com/package/stackit-mcp)
[![CI](https://img.shields.io/github/actions/workflow/status/mjmirza/stackit-mcp/ci.yml?branch=main&label=tests&logo=github)](https://github.com/mjmirza/stackit-mcp/actions/workflows/ci.yml)
[![MCP](https://img.shields.io/badge/MCP-server-000000)](#set-it-up-in-3-steps)
[![Node](https://img.shields.io/badge/node-%3E%3D22-339933?logo=nodedotjs&logoColor=white)](package.json)
[![License](https://img.shields.io/badge/License-OpenRoots_ORA_2.3-2ea44f)](LICENSE)
[![STACKIT APIs](https://img.shields.io/badge/STACKIT_APIs-53_services_%C2%B7_1%2C076_operations-0f6b4f)](#what-it-covers)

[![Sponsor](https://img.shields.io/badge/Sponsor-mjmirza-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/mjmirza)
[![Stars](https://img.shields.io/github/stars/mjmirza/stackit-mcp?style=social)](https://github.com/mjmirza/stackit-mcp/stargazers)
[![Follow mjmirza](https://img.shields.io/github/followers/mjmirza?label=Follow&style=social)](https://github.com/mjmirza)

<sub>STACKIT and the STACKIT logo are trademarks of STACKIT GmbH &amp; Co. KG, part of Schwarz Digits, shown only to identify the service this tool works with. This project is independent and is not affiliated with, endorsed by or sponsored by STACKIT or Schwarz Digits. See <a href="NOTICE">NOTICE</a>.</sub>

</div>

> **License, in one line.** OpenRoots ORA 2.3. Free for any individual, nonprofit, school or government body, and for any company at or below USD 20 million annual revenue. Larger companies pay a small capped royalty. AI training needs a separate Compute licence. Questions or a team set-up, get in touch through [next8n.com](https://next8n.com).

## The fastest way, let your assistant install it

Copy this into Claude Code (or any assistant that can run commands) and press enter.

```text
Install the STACKIT MCP server for me. Run `npx -y stackit-mcp@latest setup` in a terminal.
It installs the STACKIT CLI if needed, opens the STACKIT sign-in in my browser, and connects
my AI apps. Wait for me to finish signing in, then tell me which apps were connected and what
I have to restart.
```

That is all. You sign in once in your browser, the rest happens for you.

## What you get

- **Ask in plain words, get real answers.** "Which servers are running in my project?" "Create a small Postgres database." "What does a Kubernetes cluster cost per hour?" No portal clicking, no API to learn.
- **Nothing changes without your yes.** Anything that creates, changes or deletes first shows you exactly what it will do, and only runs after you confirm.
- **You see the price before you pay.** Live STACKIT list prices come straight from STACKIT's own price catalog, so you know the cost before anything is created.
- **No keys to copy around.** You sign in with your normal STACKIT login in the browser. No API keys are written into your app settings.
- **Everything STACKIT offers.** All 53 STACKIT services and all 1,076 operations, generated from STACKIT's own published API specifications and refreshed every week.

## Set it up in 3 steps

You need [Node.js 22 or newer](https://nodejs.org) and a STACKIT account. About five minutes.

1. **Open a terminal and run one command.**
   ```bash
   npx -y stackit-mcp@latest setup
   ```
   It installs the official STACKIT command line tool if you do not have it yet (downloaded from STACKIT's GitHub and checked against STACKIT's own checksums), then opens the STACKIT sign-in in your browser.
2. **Sign in in the browser.** Use your normal STACKIT login. When the page says "Login Successful", go back to the terminal.
3. **Restart your AI app.** Setup connects Claude Desktop, Claude Code, Cursor and Windsurf if they are installed, and tells you exactly what to restart.

Now ask something, for example *"List my STACKIT projects."*

![One command sets everything up](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/01-setup.png)

**Something not working?** Run `npx -y stackit-mcp@latest doctor`. It checks your sign-in and settings and tells you exactly what to fix.

![doctor](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/02-doctor.png)

On a brand-new computer it tells you the next step instead of failing silently.

![A brand-new computer gets told exactly what to do](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/03-doctor-fresh.png)

## See it working

Every image below is real output from this server against the real STACKIT API. Only personal values (email, account ids, organization name) are masked.

| What | Screenshot |
|---|---|
| The tools your assistant gets | ![tools](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/04-tools.png) |
| Find any operation in plain words | ![search](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/05-search.png) |
| Live prices before you create anything | ![price](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/06-price.png) |
| Real answers from your account | ![read](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/07-read.png) |
| A delete returns a preview first | ![preview](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/08-preview.png) |
| CLI-only features through the official STACKIT CLI | ![cli](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/09-cli.png) |
| Every operation checked against the live API | ![sweep](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/10-sweep.png) |
| Automated tests | ![tests](https://raw.githubusercontent.com/mjmirza/stackit-mcp/main/docs/screenshots/11-tests.png) |

## How it keeps you safe

- **Preview, then confirm.** Every call that creates, changes or deletes returns a preview and a one-time token. It only runs when your assistant calls again with that exact token, within 10 minutes. Change anything in the request and the token no longer fits.
- **Created at most once.** Reads are retried on network hiccups. Changes are sent exactly once, so a retry can never create a second, billed resource. If the connection drops during a change, you are told it may already have happened.
- **Project lock.** Set `STACKIT_ALLOWED_PROJECTS` and every tool refuses any other project before anything is sent, including the CLI tool.
- **Secrets stay out of the chat.** A kubeconfig or an access key can be saved straight to a file readable only by you. Folders like `~/.ssh` are refused, both for writing and for uploading.
- **Your apps' settings are never overwritten.** Setup only adds its own entry, keeps a backup, refuses broken or linked config files, and leaves everything else as it was.

## What it covers

**Everyday tools**, each a named tool your assistant understands. Projects and costs, servers (create, start, stop, reboot, delete), networks, security groups, public IPs, volumes, SSH keys, Kubernetes (SKE) clusters and kubeconfigs, DNS zones and records, PostgreSQL Flex, object storage buckets and keys, Secrets Manager.

**Everything else**, through three tools that reach all 1,076 operations of all 53 STACKIT services.

| Tool | What it does |
|---|---|
| `stackit_search_operations` | Finds the right operation from plain words |
| `stackit_describe_operation` | Shows its parameters and request body |
| `stackit_call` | Runs it, with preview and confirm for changes |

**Plus**

| Tool | What it does |
|---|---|
| `stackit_setup` | Shows who is signed in, or installs the CLI and signs you in |
| `stackit_price` | Live STACKIT prices, per hour and per month |
| `stackit_wait_for` | Waits until a cluster or database is ready, or gone |
| `stackit_object_storage` | Lists, downloads, uploads and deletes files in a bucket (S3) |
| `stackit_upload_image` | Creates a server image and uploads your disk file |
| `stackit_cli` | Runs the official STACKIT CLI for CLI-only features, for example `ske kubeconfig create --login` |

The services covered include compute (IaaS), Kubernetes (SKE), load balancers (ALB, network LB, WAF), DNS, CDN, certificates, object storage, file storage (SFS), PostgreSQL Flex, MongoDB Flex, SQL Server Flex, MariaDB, Redis, Valkey, RabbitMQ, OpenSearch, LogMe, observability, logs, telemetry, KMS, Secrets Manager, IAM and service accounts, resource manager, cost, prices (PIM), git, functions, workflows, AI model serving, Dremio, Pub/Sub, VPN, server backup and update, run command, edge, marketplace, and more.

## Settings (all optional)

| Variable | What it does |
|---|---|
| `STACKIT_PROJECT_ID` | The project used when you do not name one |
| `STACKIT_REGION` | `eu01` (Germany, default) or `eu02` (Austria) |
| `STACKIT_ALLOWED_PROJECTS` | Comma-separated project ids. Every other project is refused |
| `STACKIT_CLI_PROFILE` | Which STACKIT CLI profile to use, for several accounts |
| `STACKIT_SERVICE_ACCOUNT_KEY_PATH` | For servers and CI. Signs in with a STACKIT service account key file instead of your login |
| `STACKIT_S3_ACCESS_KEY_ID`, `STACKIT_S3_SECRET_ACCESS_KEY` or `STACKIT_S3_CREDENTIALS_FILE` | Object storage keys for file access |

Set them in your app's MCP settings under the `stackit` entry.

### Prefer to set it up by hand?

Add this to your app's MCP config, then run `npx -y stackit-mcp@latest setup --no-apps` once to sign in.

```json
{
  "mcpServers": {
    "stackit": { "command": "npx", "args": ["-y", "stackit-mcp@latest"] }
  }
}
```

## How it was tested

Tested against the real STACKIT API, not described from documentation.

- **All 1,076 operations called live.** 1,069 reached STACKIT and answered as expected, with 0 server errors, 0 unreachable addresses and 0 resources created by accident. The 7 remaining are calls that would create something real, kept for the paid test below. This run found and fixed two real bugs that unit tests could not, a race when several calls sign in at once, and a region setting that 324 operations name differently.
- **Sign-in, setup and doctor run live**, including a simulated brand-new computer with no CLI.
- **S3 request signing is byte-identical to Amazon's own botocore library** on tricky file names (spaces, brackets, umlauts, `+ ~ = & ? #`), locked in as regression tests.
- **70 automated tests** covering retries, dropped connections, the project lock, confirm tokens, file safety and the app-config merge. Key safety checks were proven by breaking the code on purpose and watching the tests fail.
- **Not yet done, said plainly.** A full create, wait and delete pass on real billed resources (each at its smallest size, capped at a few euros) is still pending. Until then, creating resources is checked for correct requests but not yet observed end to end. This section is updated after that run.

## Troubleshooting

| You see | Do this |
|---|---|
| "No active STACKIT CLI session" | Run `npx -y stackit-mcp@latest setup` again and sign in |
| "The STACKIT CLI is not installed" | The same command installs it for you |
| "outside STACKIT_ALLOWED_PROJECTS" | The project lock is on. Add the project to the list or name an allowed one |
| An app does not show the tools | Restart that app fully. In Claude Code, run `/mcp` |
| "Not allowed to create ... ORGANIZATION ... CREATING" | Your STACKIT organization is still being set up. Check the STACKIT portal |

## Credits

Generated from the [STACKIT API specifications](https://github.com/stackitcloud/stackit-api-specifications) (Apache License 2.0). Uses the official [STACKIT CLI](https://github.com/stackitcloud/stackit-cli) for sign-in. See [NOTICE](NOTICE).

## Disclaimer

This software is provided as is, without warranty. It can create, change and delete real cloud resources that STACKIT bills you for. You are responsible for what you confirm. Prices shown are STACKIT list prices without VAT, read live from STACKIT, and your contract may differ.

## License

OpenRoots Agent License 2.3 (ORA 2.3), see [LICENSE](LICENSE) and the canonical text at [openroots.org](https://openroots.org/licenses/ora/2.3). The STACKIT API specifications this server is generated from stay under their own Apache License 2.0, credited in [NOTICE](NOTICE). Guidance for AI agents is in [AGENTS.md](AGENTS.md). For a team set-up, reach out through [next8n.com](https://next8n.com).
