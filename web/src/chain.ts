import { BrowserProvider, Contract, FetchRequest, Interface, JsonRpcProvider, formatEther, isError } from "ethers";
import type { Eip1193Provider, TransactionReceipt } from "ethers";
import artifact from "../../artifacts/contracts/StudentFund.sol/StudentFund.json";
import local from "./local-network.json";

export { local };
export const localChainHex = `0x${local.chainId.toString(16)}`;

export enum Status { Pending, Approved, Rejected, Paid, Reallocated }

export interface Campaign {
  id: bigint;
  tuitionTarget: bigint;
  donations: bigint;
  allocationRecorded: boolean;
  allocatedAmount: bigint;
  confirmedTopUp: bigint;
  fundraisingDeadline: bigint;
  verificationDeadline: bigint;
  universityWallet: string;
  status: Status;
}

interface Deployment {
  address: string;
  transactionHash: string;
  blockHash: string;
  donor: string;
  university: string;
}

export interface Snapshot {
  deployment: Deployment;
  timestamp: bigint;
  admin: string;
  available: bigint;
  reserved: bigint;
  unsettled: bigint;
  campaigns: Campaign[];
}

export interface MetaMaskProvider extends Eip1193Provider {
  isMetaMask?: boolean;
  on(name: string, listener: (...args: unknown[]) => void): void;
  removeListener(name: string, listener: (...args: unknown[]) => void): void;
}

const request = new FetchRequest(local.rpcUrl);
request.timeout = 3500;
const readProvider = new JsonRpcProvider(request, local.chainId, { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 });
const abi = new Interface(artifact.abi);

export async function readSnapshot(): Promise<Snapshot> {
  const response = await fetch("/deployment.json", { cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("請啟動本機測試鏈，再執行 npm run deploy。");
  }
  const deployment: Deployment = await response.json();
  const block = await readProvider.getBlock("latest");
  if (!block) throw new Error("本機測試鏈尚未產生區塊。");
  const [receipt, chainId] = await Promise.all([
    readProvider.getTransactionReceipt(deployment.transactionHash),
    readProvider.send("eth_chainId", []),
  ]);
  if (BigInt(chainId) !== BigInt(local.chainId) || receipt?.blockHash !== deployment.blockHash) {
    throw new Error("部署資料與目前測試鏈不同，請重新執行 npm run deploy。");
  }
  const contract = new Contract(deployment.address, abi, readProvider);
  const atBlock = { blockTag: block.number };
  const [admin, available, reserved, unsettled, count] = await Promise.all([
    contract.admin(atBlock), contract.generalFundAvailable(atBlock), contract.reservedSubsidies(atBlock),
    contract.unsettledDonations(atBlock), contract.campaignCount(atBlock),
  ]);
  const campaigns: Campaign[] = [];
  for (let id = count as bigint; id > 0n;) {
    const page: bigint[] = [];
    for (; id > 0n && page.length < 16; id--) page.push(id);
    campaigns.push(...await Promise.all(page.map(async (campaignId) => {
      const record = (await contract.getCampaign(campaignId, atBlock)).toObject();
      return { ...record, id: campaignId, status: Number(record.status) } as Campaign;
    })));
  }
  return { deployment, timestamp: BigInt(block.timestamp), admin, available, reserved, unsettled, campaigns };
}

export async function chooseLocalNetwork(wallet: MetaMaskProvider) {
  if (BigInt(await wallet.request({ method: "eth_chainId" })) === BigInt(local.chainId)) return;
  const switchChain = () => wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: localChainHex }] });
  try {
    await switchChain();
  } catch (error) {
    if ((error as { code?: number })?.code !== 4902) throw error;
    await wallet.request({ method: "wallet_addEthereumChain", params: [{
      chainId: localChainHex,
      chainName: local.name,
      nativeCurrency: { name: "Test Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: [local.rpcUrl],
    }] });
    await switchChain();
  }
}

export type WriteMethod = "createCampaign" | "donateToGeneralFund" | "donateToCampaign" |
  "allocateGeneralFund" | "confirmTopUp" | "confirmEligibility" | "settleCampaign";

export async function submit(wallet: MetaMaskProvider, account: string, snapshot: Snapshot,
  method: WriteMethod, args: unknown[], onHash: (hash: string) => void): Promise<TransactionReceipt> {
  const chainId = await wallet.request({ method: "eth_chainId" });
  if (BigInt(chainId) !== BigInt(local.chainId)) throw new Error("請將 MetaMask 切換到本機測試鏈。");
  const browser = new BrowserProvider(wallet);
  const deploymentReceipt = await browser.getTransactionReceipt(snapshot.deployment.transactionHash);
  if (deploymentReceipt?.blockHash !== snapshot.deployment.blockHash) {
    throw new Error("MetaMask 的鏈上部署資料已變更，請確認本機測試鏈並重新整理頁面。");
  }
  const signer = await browser.getSigner(account);
  const contract = new Contract(snapshot.deployment.address, abi, signer);
  const tx = await contract[method](...args);
  onHash(tx.hash);
  // Follow the receipt on the fixed local RPC even if the user switches MetaMask networks.
  let receipt: TransactionReceipt | null;
  try {
    receipt = await readProvider.waitForTransaction(tx.hash, 1, 30_000);
  } catch (error) {
    if (!isError(error, "TIMEOUT")) throw error;
    throw new Error("尚未取得鏈上收據，請用交易雜湊查詢後再重試。");
  }
  if (!receipt || receipt.status !== 1) throw new Error("交易已送出，但鏈上執行失敗。");
  return receipt;
}

export function receiptEvent(receipt: TransactionReceipt, eventName: string, contractAddress: string) {
  for (const log of receipt.logs) {
    if (!sameAddress(log.address, contractAddress)) continue;
    const decoded = abi.parseLog(log);
    if (decoded?.name === eventName) return decoded.args;
  }
}

const contractErrors: Record<string, string> = {
  Unauthorized: "目前錢包沒有執行這項操作的權限。",
  InvalidCampaign: "找不到這個募款專案。",
  InvalidUniversity: "請輸入有效的學校錢包。",
  InvalidDeadline: "請確認截止時間晚於目前鏈上時間，且審核截止晚於募款截止。",
  InvalidAmount: "金額超出允許範圍，請確認目前的可用餘額與缺口。",
  FundraisingClosed: "這個專案已結束募款。",
  OutsideVerificationWindow: "目前已超出審核期間。",
  NoShortfall: "這個專案已無學費缺口。",
  AllocationAlreadyRecorded: "這個專案已記錄基金分配。",
  AllocationRequired: "請由管理者先記錄基金分配。",
  TopUpAlreadyRecorded: "這個專案已記錄補款。",
  DecisionAlreadyRecorded: "學校已完成審核。",
  IncompleteFunding: "學費仍有缺口，無法核准。",
  SettlementUnavailable: "專案需完成審核或等到審核截止才能結案。",
  AlreadySettled: "這個專案已結案。",
  UniversityTransferFailed: "學校錢包未能接收款項，結案已回滾。",
};

export function errorMessage(error: unknown): string {
  if (isError(error, "ACTION_REJECTED") || (error as { code?: number })?.code === 4001) return "已取消 MetaMask 請求。";
  if (isError(error, "CALL_EXCEPTION")) return (error.revert && contractErrors[error.revert.name]) || error.shortMessage;
  if (isError(error, "NETWORK_ERROR") || isError(error, "SERVER_ERROR") || error instanceof TypeError) {
    return "無法讀取本機服務，請確認 Hardhat 節點與網站已啟動。";
  }
  return error instanceof Error ? error.message : "操作失敗，請重試。";
}

export function sameAddress(a?: string, b?: string) {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

export function eth(value: bigint) {
  return formatEther(value).replace(/\.0$/, "");
}

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function remaining(campaign: Campaign) {
  return campaign.tuitionTarget - campaign.donations - campaign.allocatedAmount - campaign.confirmedTopUp;
}
