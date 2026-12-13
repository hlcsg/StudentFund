import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { ContractFactory, JsonRpcProvider } from "ethers";
import local from "../web/src/local-network.json" with { type: "json" };

const provider = new JsonRpcProvider(local.rpcUrl, undefined, { batchMaxCount: 1 });
try {
  if ((await provider.getNetwork()).chainId !== BigInt(local.chainId)) {
    throw new Error(`Expected the local chain ${local.chainId}`);
  }
  const [admin, donor, university] = await provider.listAccounts();
  if (!admin || !donor || !university) throw new Error("Start the default Hardhat node first.");
  const artifact = JSON.parse(await readFile(new URL("../artifacts/contracts/StudentFund.sol/StudentFund.json", import.meta.url), "utf8"));
  const contract = await new ContractFactory(artifact.abi, artifact.bytecode, admin).deploy();
  const receipt = await contract.deploymentTransaction().wait();
  if (receipt?.status !== 1) throw new Error("StudentFund deployment failed.");

  const deployment = {
    version: 2,
    address: await contract.getAddress(),
    blockHash: receipt.blockHash,
    transactionHash: receipt.hash,
    admin: admin.address,
    donor: donor.address,
    university: university.address,
  };
  const publicDir = new URL("../web/public/", import.meta.url);
  await mkdir(publicDir, { recursive: true });
  const temporary = new URL(`deployment.${process.pid}.tmp`, publicDir);
  await writeFile(temporary, `${JSON.stringify(deployment, null, 2)}\n`);
  await rename(temporary, new URL("deployment.json", publicDir));
  console.table(deployment);
} finally {
  provider.destroy();
}
