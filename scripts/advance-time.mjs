import { readFile } from "node:fs/promises";
import { Contract, JsonRpcProvider } from "ethers";
import local from "../web/src/local-network.json" with { type: "json" };

const [phase, id, extra] = process.argv.slice(2);
if (!["close", "verify"].includes(phase) || !/^[1-9]\d*$/.test(id ?? "") || extra) {
  throw new Error("Usage: npm run demo:time -- <close|verify> <campaignId>");
}

const deployment = JSON.parse(await readFile(new URL("../web/public/deployment.json", import.meta.url), "utf8"));
const artifact = JSON.parse(await readFile(new URL("../artifacts/contracts/StudentFund.sol/StudentFund.json", import.meta.url), "utf8"));
const provider = new JsonRpcProvider(local.rpcUrl, undefined, { batchMaxCount: 1 });
try {
  if ((await provider.getNetwork()).chainId !== BigInt(local.chainId)) throw new Error("Wrong chain.");
  const receipt = await provider.getTransactionReceipt(deployment.transactionHash);
  if (receipt?.blockHash !== deployment.blockHash) throw new Error("Run npm run deploy for this chain.");
  const campaign = await new Contract(deployment.address, artifact.abi, provider).getCampaign(id);
  const deadline = Number(phase === "close" ? campaign.fundraisingDeadline : campaign.verificationDeadline);
  if (deadline > 8_640_000_000_000) throw new Error("Deadline is beyond the demo tool's date range.");
  const latest = await provider.getBlock("latest");
  if (latest.timestamp < deadline) {
    await provider.send("evm_setNextBlockTimestamp", [deadline]);
    await provider.send("evm_mine", []);
  }
  console.log(`Campaign #${id}: ${phase} deadline reached at ${new Date(deadline * 1000).toISOString()}`);
} finally {
  provider.destroy();
}
