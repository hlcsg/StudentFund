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
  const page = await browser.newPage({ viewport: { width: 1280, height: 950 } });
  page.setDefaultTimeout(15_000);
  const exceptions = [];
  page.on("pageerror", (error) => exceptions.push(error.message));
  await page.addInitScript(({ admin, donor, university, rpcUrl }) => {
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

  const button = (name) => page.getByRole("button", { name, exact: true });
  const text = (value) => page.getByText(value, { exact: true });
  const success = (value) => page.getByRole("status").filter({ hasText: value }).waitFor();
  const select = async (role) => {
    await page.evaluate((value) => window.exampleWallet.select(value), role);
    await page.locator(".wallet-badge").filter({ hasText: { admin: "管理者", donor: "捐款人", university: "學校" }[role] }).waitFor();
  };
  const fill = (label, value) => page.getByLabel(label, { exact: true }).fill(value);
  const metric = async (label, value) => {
    const metric = page.locator(".campaign-metrics > div").filter({ has: text(label) }).locator("dd");
    await metric.getByText(value, { exact: true }).waitFor();
  };
  const create = async (n) => {
    await select("admin");
    await button("管理工作台").click();
    if (n === 2) await page.getByRole("button", { name: /陳同學學費募款/ }).click();
    await button("核准申請").click();
    await button("建立鏈上專案").click();
    await success(`已建立專案 #${n}。`);
  };
  const donateSevenAndClose = async (n) => {
    await select("donor");
    await fill("專案捐款金額", "7");
    await button("捐給此專案").click();
    await success(`專案 #${n} 捐款已確認。`);
    await promisify(execFile)(process.execPath, ["scripts/advance-time.mjs", "close", String(n)], { cwd: project });
  };

  await page.goto(webUrl);
  await text("目前沒有募款專案").waitFor();
  assert.equal(await button("捐給教育基金").isEnabled(), false);
  await button("連接 MetaMask").click();
  await page.locator(".wallet-badge").filter({ hasText: "捐款人" }).waitFor();
  assert((await page.evaluate(() => window.exampleWallet.requests)).includes("wallet_addEthereumChain"));
  await page.evaluate(() => window.exampleWallet.reject());
  await fill("基金捐款金額", "3");
  await button("捐給教育基金").click();
  await page.getByRole("alert").filter({ hasText: "已取消 MetaMask 請求" }).waitFor();
  await button("捐給教育基金").click();
  await success("教育基金捐款已確認。");

  await create(1);
  await donateSevenAndClose(1);
  await select("admin");
  await fill("補助金額", "2");
  await button("記錄基金分配").click();
  await success("專案 #1 分配基金已確認。");
  await metric("剩餘學費缺口", "1 test ETH");

  await select("university");
  assert.equal(await button("核准資格").isEnabled(), false);
  const contractBefore = await rpc("eth_getBalance", [deployment.address, "latest"]);
  await page.getByLabel("模擬校方收到學生補款").check();
  await button("記錄模擬補款").click();
  await success("專案 #1 確認模擬補款已確認。");
  const latestWrite = await page.evaluate(() => window.exampleWallet.sent.at(-1));
  assert.equal(BigInt(latestWrite.value ?? "0"), 0n);
  assert.equal(await rpc("eth_getBalance", [deployment.address, "latest"]), contractBefore);
  await metric("已確認補款", "1 test ETH");
  await metric("剩餘學費缺口", "0 test ETH");
  await page.getByLabel("已查閱示範學籍與繳費文件").check();
  await button("核准資格").click();
  await success("專案 #1 核准資格已確認。");
  const schoolBefore = BigInt(await rpc("eth_getBalance", [deployment.university, "latest"]));
  await select("admin");
  await button("結案專案").click();
  await success("專案 #1 已結案。已撥款 9 test ETH。");
  assert.equal(BigInt(await rpc("eth_getBalance", [deployment.university, "latest"])) - schoolBefore, 9n * 10n ** 18n);

  await create(2);
  await donateSevenAndClose(2);
  await select("admin");
  await fill("補助金額", "0");
  await button("記錄基金分配").click();
  await success("專案 #2 分配基金已確認。");
  await metric("基金分配決定", "已記錄");
  await metric("剩餘學費缺口", "3 test ETH");
  await select("university");
  await button("駁回資格").click();
  await success("專案 #2 駁回資格已確認。");
  await select("admin");
  await button("結案專案").click();
  await success("7 test ETH 捐款已轉入教育基金");

  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.evaluate(() => window.exampleWallet.changeChain("0x1"));
  await button("切換至本機測試鏈").waitFor();
  assert.equal(await button("捐給教育基金").isEnabled(), false);
  assert.deepEqual(exceptions, []);
  console.log("Browser smoke passed: chain switching, wallet roles, receipt/cancellation, 9 ETH payout, zero allocation, rejection and mobile layout.");
} finally {
  await browser.close();
}
