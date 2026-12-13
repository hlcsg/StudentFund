import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import local from "../../web/src/local-network.json" with { type: "json" };

const project = new URL("../../", import.meta.url);
const deployment = JSON.parse(await readFile(new URL("web/public/deployment.json", project), "utf8"));
const { rpcUrl } = local;
const webUrl = "http://127.0.0.1:5173";
const rpc = async (method, params = []) => {
  const response = await fetch(rpcUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = await response.json();
  if (body.error) throw Object.assign(new Error(body.error.message), body.error);
  return body.result;
};

const browser = await chromium.launch({ channel: "chrome", headless: true, timeout: 15_000 });
try {
  const page = await browser.newPage({ locale: "zh-TW", viewport: { width: 1280, height: 950 } });
  page.setDefaultTimeout(15_000);
  const exceptions = [];
  page.on("pageerror", (error) => exceptions.push(error.message));
  const installWallet = (target) => target.addInitScript(({ admin, donor, university, rpcUrl }) => {
    let currentAccount = donor;
    let connected = false;
    let chain = "0x1";
    let added = false;
    const listeners = new Map();
    const sent = [];
    const requests = [];
    let nextId = 0;
    let rejectNext = false;
    const emit = (event, value) => listeners.get(event)?.forEach((listener) => listener(value));
    const wallet = {
      isMetaMask: true,
      on(event, handler) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(handler);
      },
      removeListener(event, handler) { listeners.get(event)?.delete(handler); },
      async request({ method, params = [] }) {
        requests.push(method);
        if (method === "eth_accounts") return connected ? [currentAccount] : [];
        if (method === "eth_requestAccounts") { connected = true; return [currentAccount]; }
        if (method === "eth_chainId") return chain;
        if (method === "wallet_addEthereumChain") { added = true; return null; }
        if (method === "wallet_switchEthereumChain") {
          if (!added) throw Object.assign(new Error("Unrecognized chain"), { code: 4902 });
          chain = params[0].chainId; emit("chainChanged", chain); return null;
        }
        if (method === "eth_sendTransaction") {
          if (rejectNext) {
            rejectNext = false;
            throw Object.assign(new Error("User rejected request"), { code: 4001 });
          }
          sent.push(params[0]);
        }
        const response = await fetch(rpcUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
        const body = await response.json();
        if (body.error) throw Object.assign(new Error(body.error.message), body.error);
        return body.result;
      },
    };
    window.addEventListener("eip6963:requestProvider", () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", {
      detail: { info: { rdns: "io.metamask", name: "MetaMask Test Provider" }, provider: wallet },
    })));
    window.exampleWallet = {
      select(role) { currentAccount = { admin, donor, university }[role]; emit("accountsChanged", [currentAccount]); },
      changeChain(next) { chain = next; emit("chainChanged", chain); },
      reject() { rejectNext = true; },
      sent, requests,
    };
  }, { ...deployment, rpcUrl });
  await installWallet(page);

  const button = (name) => page.getByRole("button", { name, exact: true });
  const text = (value) => page.getByText(value, { exact: true });
  const success = (value) => page.getByRole("status").filter({ hasText: value }).waitFor();
  const select = async (role) => {
    await page.evaluate((value) => window.exampleWallet.select(value), role);
    await page.locator(".wallet-badge").filter({ hasText: { admin: "Admin", donor: "Donor", university: "School" }[role] }).waitFor();
  };
  const fill = (label, value) => page.getByLabel(label, { exact: true }).fill(value);
  const metric = async (label, value) => {
    const metric = page.locator(".campaign-metrics > div").filter({ has: text(label) }).locator("dd");
    await metric.getByText(value, { exact: true }).waitFor();
  };
  const create = async (n) => {
    await select("admin");
    await button("Admin Workspace").click();
    if (n === 2) await page.getByRole("button", { name: /Chen's Tuition Campaign/ }).click();
    if (n === 3) await page.getByRole("button", { name: /Hsu's Tuition Campaign/ }).click();
    await button("Approve Application").click();
    await button("Create Campaign").click();
    await success(`Campaign #${n} created.`);
  };
  const donateAndClose = async (n, amount) => {
    await select("donor");
    await fill("Campaign donation amount", amount);
    await button("Donate to This Campaign").click();
    await success(`Donation to campaign #${n} confirmed.`);
    if (n === 1) {
      // Schedule the deadline, then leave mining and UI refresh entirely to the node and app.
      const before = await rpc("eth_getBlockByNumber", ["latest", false]);
      const target = Date.parse(await deadline.locator("time").getAttribute("datetime")) / 1000;
      assert(target > Number(before.timestamp));
      await rpc("evm_setNextBlockTimestamp", [target]);
      await page.locator(".detail-heading").getByText("In school review").waitFor();
      const after = await rpc("eth_getBlockByNumber", ["latest", false]);
      assert(Number(after.timestamp) >= target && Number(after.number) > Number(before.number));
      assert.equal(await button("Donate to This Campaign").count(), 0);
    } else {
      await promisify(execFile)(process.execPath, ["scripts/advance-time.mjs", "close", String(n)], { cwd: project });
    }
  };

  await page.goto(webUrl);
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  await text("No campaigns yet").waitFor();
  assert.equal(await button("Donate to the Fund").isEnabled(), false);
  await button("Connect MetaMask").click();
  await page.locator(".wallet-badge").filter({ hasText: "Donor" }).waitFor();
  assert((await page.evaluate(() => window.exampleWallet.requests)).includes("wallet_addEthereumChain"));
  await page.evaluate(() => window.exampleWallet.reject());
  await fill("Fund donation amount", "3");
  await button("Donate to the Fund").click();
  await page.getByRole("alert").filter({ hasText: "The MetaMask request was canceled." }).waitFor();
  await button("Donate to the Fund").click();
  await success("Education Fund donation confirmed.");

  await create(1);
  // A separate browser profile has no access to the first admin's localStorage.
  const other = await browser.newPage();
  other.setDefaultTimeout(15_000);
  await installWallet(other);
  await other.goto(webUrl);
  await other.getByRole("button", { name: "Connect MetaMask" }).click();
  await other.locator(".wallet-badge").waitFor();
  await other.evaluate(() => window.exampleWallet.select("admin"));
  await other.getByRole("button", { name: "Admin Workspace" }).click();
  await other.getByText("Created campaign #1 on-chain.", { exact: true }).waitFor();
  assert.equal(await other.getByRole("button", { name: /Approve Application|Create Campaign/ }).count(), 0);
  await other.close();
  const deadline = page.locator(".metrics.details > div").filter({ has: text("Fundraising deadline") }).locator("dd");
  assert.match(await deadline.innerText(), /^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}:\d{2}\s[AP]M$/);
  await page.getByText(/Deadlines follow blockchain time/).waitFor();
  await donateAndClose(1, "7");
  await metric("Fund allocation decision", "Pending");
  await select("admin");
  await fill("Subsidy amount", "2");
  await button("Record Fund Allocation").click();
  await success("Fund allocation for campaign #1 confirmed.");
  await metric("Remaining tuition shortfall", "1 test ETH");

  await select("university");
  assert.equal(await button("Approve Eligibility").isEnabled(), false);
  const contractBefore = await rpc("eth_getBalance", [deployment.address, "latest"]);
  await page.getByLabel("Simulate receiving the student top-up").check();
  await button("Record Simulated Top-Up").click();
  await success("Simulated top-up for campaign #1 confirmed.");
  const latestWrite = await page.evaluate(() => window.exampleWallet.sent.at(-1));
  assert.equal(BigInt(latestWrite.value ?? "0"), 0n);
  assert.equal(await rpc("eth_getBalance", [deployment.address, "latest"]), contractBefore);
  await metric("Confirmed top-up", "1 test ETH");
  await metric("Remaining tuition shortfall", "0 test ETH");
  await page.getByLabel("I reviewed the sample enrollment and payment documents").check();
  await button("Approve Eligibility").click();
  await success("Eligibility approval for campaign #1 confirmed.");
  const schoolBefore = BigInt(await rpc("eth_getBalance", [deployment.university, "latest"]));
  await select("admin");
  await button("Settle Campaign").click();
  await success("Campaign #1 settled. The school received 9 test ETH.");
  await metric("Fund allocation decision", "Recorded");
  assert.equal(BigInt(await rpc("eth_getBalance", [deployment.university, "latest"])) - schoolBefore, 9n * 10n ** 18n);

  await create(2);
  await donateAndClose(2, "7");
  const selectedRow = page.locator(".campaign-row.selected");
  assert.match(await selectedRow.innerText(), /70% covered/);
  await select("admin");
  await fill("Subsidy amount", "0");
  await button("Record Fund Allocation").click();
  await success("Fund allocation for campaign #2 confirmed.");
  await metric("Fund allocation decision", "Recorded");
  await metric("Remaining tuition shortfall", "3 test ETH");
  await select("university");
  await button("Reject Eligibility").click();
  await success("Eligibility rejection for campaign #2 confirmed.");
  await select("admin");
  await button("Settle Campaign").click();
  await success("The Education Fund received 7 test ETH in donations");
  assert.doesNotMatch(await selectedRow.innerText(), /% covered/);
  assert.equal(await selectedRow.locator(".campaign-progress").count(), 0);
  await metric("Donations returned to fund", "7 test ETH");
  await metric("Subsidy released", "0 test ETH");
  assert.equal(await text("Remaining tuition shortfall").count(), 0);

  await create(3);
  await donateAndClose(3, "10");
  await metric("Fund allocation decision", "Not required");
  await select("university");
  await page.getByLabel("I reviewed the sample enrollment and payment documents").check();
  await button("Approve Eligibility").click();
  await success("Eligibility approval for campaign #3 confirmed.");
  await select("admin");
  await button("Settle Campaign").click();
  await success("Campaign #3 settled. The school received 10 test ETH.");
  await metric("Fund allocation decision", "Not required");

  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  for (const width of [760, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Horizontal overflow at ${width}px`);
    assert(await navigation.evaluate((nav) => nav.scrollWidth <= nav.clientWidth), `Navigation overflow at ${width}px`);
  }
  await page.evaluate(() => window.exampleWallet.changeChain("0x1"));
  await button("Switch to Local Network").waitFor();
  assert.equal(await button("Donate to the Fund").isEnabled(), false);
  assert.deepEqual(exceptions, []);
  console.log("Browser smoke passed: cross-profile deduplication, 9 and 10 ETH payouts, allocation labels, returned donations, wallet and mobile UI.");
} finally {
  await browser.close();
}
