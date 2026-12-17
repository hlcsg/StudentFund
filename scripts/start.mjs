// One-command launcher for Windows, macOS and Linux: npm start
// Starts the local chain, deploys the contract, starts the web app and opens the browser.
// Only Node.js built-ins are used so this file also runs before `npm ci`.
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const local = JSON.parse(readFileSync(path.join(root, "web/src/local-network.json"), "utf8"));
const rpcPort = Number(new URL(local.rpcUrl).port);
const webPort = 5173;
const webUrl = `http://127.0.0.1:${webPort}`;
const nodeLog = path.join(root, "hardhat-node.log");
const isWindows = process.platform === "win32";
const openBrowser = !process.argv.includes("--no-open");
const roles = ["Admin", "Donor", "School"];

const children = [];
let shuttingDown = false;

const step = (text) => console.log(`\n> ${text}`);

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  setTimeout(() => process.exit(code), 500);
}

function fail(message) {
  console.error(`\nERROR: ${message}`);
  shutdown(1);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => { console.log("\nStopping all services..."); shutdown(0); });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", ...options });
    children.push(child);
    child.on("error", reject);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(args[0] ?? command)} exited with code ${code}`))));
  });
}

function portInUse(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(true));
    server.once("listening", () => server.close(() => resolve(false)));
    server.listen(port, "127.0.0.1");
  });
}

async function rpcChainId() {
  try {
    const response = await fetch(local.rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: AbortSignal.timeout(1500),
    });
    return Number(BigInt((await response.json()).result));
  } catch {
    return undefined;
  }
}

async function webReady() {
  try {
    return (await fetch(webUrl, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
}

async function waitFor(check, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (shuttingDown) return false;
    if (await check()) return true;
    await sleep(500);
  }
  return false;
}

function watch(child, name) {
  children.push(child);
  child.on("exit", (code) => {
    if (!shuttingDown) fail(`${name} stopped unexpectedly (exit code ${code}).`);
  });
}

function open(url) {
  const [command, args] = process.platform === "darwin" ? ["open", [url]]
    : isWindows ? ["cmd", ["/c", "start", "", url]]
      : ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => console.log(`Open ${url} in your browser.`));
  child.unref();
}

// Hardhat prints its public test accounts when the node starts; read the first three from its log.
async function testAccounts() {
  for (let i = 0; i < 10; i++) {
    const text = existsSync(nodeLog) ? readFileSync(nodeLog, "utf8") : "";
    const found = [...text.matchAll(/Account #(\d+):\s+(0x[0-9a-fA-F]{40})[^\n]*\n\s*Private Key:\s+(0x[0-9a-fA-F]{64})/g)]
      .filter((match) => Number(match[1]) < roles.length);
    if (found.length === roles.length) return found.map((match) => ({ index: match[1], address: match[2], key: match[3] }));
    await sleep(300);
  }
  return [];
}

async function main() {
  // 1. Node.js version
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    return fail(`Node.js 22.13 or newer is required (24 LTS recommended). You have ${process.versions.node}. Download it from https://nodejs.org`);
  }

  // 2. Dependencies
  if (!existsSync(path.join(root, "node_modules/hardhat"))) {
    step("First run: installing packages (this can take a few minutes)...");
    const npmCli = process.env.npm_execpath;
    if (npmCli?.endsWith(".js")) await run(process.execPath, [npmCli, "ci"]);
    else await run("npm", ["ci"], { shell: isWindows });
  }
  const bin = (pkg, name) => {
    const manifest = JSON.parse(readFileSync(path.join(root, "node_modules", pkg, "package.json"), "utf8"));
    return path.join(root, "node_modules", pkg, typeof manifest.bin === "string" ? manifest.bin : manifest.bin[name]);
  };
  const hardhat = bin("hardhat", "hardhat");
  const vite = bin("vite", "vite");

  // 3. Ports
  const existingChain = await rpcChainId();
  const reuseChain = existingChain === local.chainId;
  if (!reuseChain && await portInUse(rpcPort)) {
    return fail(`Port ${rpcPort} is already in use by another program. Close it and try again.`);
  }
  if (await portInUse(webPort)) {
    return fail(`Port ${webPort} is already in use. StudentFund may already be running; stop it first (Ctrl+C in its window).`);
  }

  // 4. Local chain
  let accounts = [];
  if (reuseChain) {
    step(`A local chain is already running (chain ${local.chainId}). Reusing it.`);
  } else {
    step("Starting the local blockchain...");
    const log = createWriteStream(nodeLog);
    const chain = spawn(process.execPath, [hardhat, "node", "--hostname", "127.0.0.1"], {
      cwd: root, stdio: ["ignore", "pipe", "pipe"],
    });
    chain.stdout.pipe(log);
    chain.stderr.pipe(log);
    watch(chain, "The local blockchain");
    if (!await waitFor(async () => (await rpcChainId()) === local.chainId, 60)) {
      return fail(`The local blockchain did not start within 60 seconds. See ${nodeLog}`);
    }
    accounts = await testAccounts();
  }
  if (shuttingDown) return;

  // 5. Compile and deploy
  step("Compiling and deploying the contract...");
  await run(process.execPath, [hardhat, "build"]);
  await run(process.execPath, [path.join(root, "scripts/deploy.mjs")]);

  // 6. Web app
  step("Starting the web app...");
  const web = spawn(process.execPath, [vite, "web", "--host", "127.0.0.1", "--strictPort"], { cwd: root, stdio: "inherit" });
  watch(web, "The web server");
  if (!await waitFor(webReady, 60)) return fail("The web app did not start within 60 seconds.");
  if (shuttingDown) return;
  if (openBrowser) open(webUrl);

  const accountLines = accounts.length
    ? accounts.map((account, i) => `    #${account.index} ${roles[i].padEnd(6)} ${account.address}\n       Private key: ${account.key}`).join("\n")
    : "    See the MetaMask section of README.md (Hardhat accounts #0 Admin, #1 Donor, #2 School).";

  console.log(`
==================================================
 StudentFund is running: ${webUrl}
==================================================
 1. Open the address above in a browser that has MetaMask.${openBrowser ? "\n    (If your default browser has no MetaMask, copy the address into one that does.)" : ""}
 2. Import these public Hardhat test accounts into MetaMask (local chain only, never use them on a real network):
${accountLines}
 3. ${reuseChain
    ? "The contract was redeployed on the running chain, so MetaMask does not need to be reset."
    : "This is a brand-new chain. In MetaMask, for each of the three accounts, clear the old transaction history:\n    Settings > Developer tools > Delete activity and nonce data\n    (otherwise transactions fail with \"Nonce too high\")."}
 4. To jump past a fundraising deadline during a demo:
    npm run demo:time -- close <campaignId>
 5. Press Ctrl+C in this window to stop everything.
`);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
