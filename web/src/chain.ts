import { BrowserProvider, Contract, FetchRequest, Interface, JsonRpcProvider, formatEther, isError } from "ethers";
import type { Eip1193Provider, TransactionReceipt } from "ethers";
import artifact from "../../artifacts/contracts/StudentFund.sol/StudentFund.json";
import local from "./local-network.json";
import { applicationKey, applications } from "./demo";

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
  version: number;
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
  applicationCampaigns: Record<string, bigint>;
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
    throw new Error("Start the local test network, then run npm run deploy.");
  }
  const deployment: Deployment = await response.json();
  if (deployment.version !== 2) throw new Error("This deployment predates application tracking. Run npm run deploy again.");
  const block = await readProvider.getBlock("latest");
  if (!block) throw new Error("The local test network has no blocks yet.");
  const [receipt, chainId] = await Promise.all([
    readProvider.getTransactionReceipt(deployment.transactionHash),
    readProvider.send("eth_chainId", []),
  ]);
  if (BigInt(chainId) !== BigInt(local.chainId) || receipt?.blockHash !== deployment.blockHash) {
    throw new Error("The saved deployment does not match this test network. Run npm run deploy again.");
  }
  const contract = new Contract(deployment.address, abi, readProvider);
  const atBlock = { blockTag: block.number };
  const [admin, available, reserved, unsettled, count, links] = await Promise.all([
    contract.admin(atBlock), contract.generalFundAvailable(atBlock), contract.reservedSubsidies(atBlock),
    contract.unsettledDonations(atBlock), contract.campaignCount(atBlock),
    Promise.all(applications.map(async ({ id }) =>
      [id, await contract.campaignForApplication(applicationKey(id), atBlock) as bigint] as const)),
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
  const applicationCampaigns = Object.fromEntries(links.filter(([, id]) => id !== 0n));
  return { deployment, timestamp: BigInt(block.timestamp), admin, available, reserved, unsettled, campaigns, applicationCampaigns };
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

export type WriteMethod = "createCampaignForApplication" | "donateToGeneralFund" | "donateToCampaign" |
  "allocateGeneralFund" | "confirmTopUp" | "confirmEligibility" | "settleCampaign";

export async function submit(wallet: MetaMaskProvider, account: string, snapshot: Snapshot,
  method: WriteMethod, args: unknown[], onHash: (hash: string) => void): Promise<TransactionReceipt> {
  const chainId = await wallet.request({ method: "eth_chainId" });
  if (BigInt(chainId) !== BigInt(local.chainId)) throw new Error("Switch MetaMask to the local test network.");
  const browser = new BrowserProvider(wallet);
  const deploymentReceipt = await browser.getTransactionReceipt(snapshot.deployment.transactionHash);
  if (deploymentReceipt?.blockHash !== snapshot.deployment.blockHash) {
    throw new Error("MetaMask is connected to a different deployment. Check the local network and refresh the page.");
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
    throw new Error("The transaction receipt is still pending. Check the transaction hash before trying again.");
  }
  if (!receipt || receipt.status !== 1) throw new Error("The transaction failed on-chain.");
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
  Unauthorized: "This wallet does not have permission to perform that action.",
  InvalidCampaign: "Campaign not found.",
  ApplicationAlreadyLinked: "A campaign already exists for this application. Refresh to see its ID.",
  InvalidUniversity: "Enter a valid school wallet address.",
  InvalidDeadline: "The fundraising deadline must be in the future. The review deadline must come after it.",
  InvalidAmount: "The amount is outside the allowed range. Check the available balance and remaining shortfall.",
  FundraisingClosed: "Fundraising has closed for this campaign.",
  OutsideVerificationWindow: "This action is available only during the review period.",
  NoShortfall: "This campaign has no remaining tuition shortfall.",
  AllocationAlreadyRecorded: "A fund allocation is already on record for this campaign.",
  AllocationRequired: "An admin must record the fund allocation first.",
  TopUpAlreadyRecorded: "A top-up is already on record for this campaign.",
  DecisionAlreadyRecorded: "The school has already made its eligibility decision.",
  IncompleteFunding: "The school can approve eligibility once the tuition shortfall is covered.",
  SettlementUnavailable: "Settle the campaign after the school makes a decision or the review deadline passes.",
  AlreadySettled: "This campaign has already been settled.",
  UniversityTransferFailed: "The transfer to the school failed and settlement was reverted.",
};

export function errorMessage(error: unknown): string {
  if (isError(error, "ACTION_REJECTED") || (error as { code?: number })?.code === 4001) return "The MetaMask request was canceled.";
  if (isError(error, "CALL_EXCEPTION")) return (error.revert && contractErrors[error.revert.name]) || error.shortMessage;
  if (isError(error, "NETWORK_ERROR") || isError(error, "SERVER_ERROR") || error instanceof TypeError) {
    return "Could not reach the local services. Check that the Hardhat node and the app are running.";
  }
  return error instanceof Error ? error.message : "The action failed. Try again.";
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
