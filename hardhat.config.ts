import { createRequire } from "node:module";
import { defineConfig } from "hardhat/config";

const require = createRequire(import.meta.url);

export default defineConfig({
  networks: {
    // Keep the local demo clock moving between transactions without delaying wallet confirmations.
    node: { type: "edr-simulated", mining: { auto: true, interval: 5_000 } },
  },
  solidity: {
    version: "0.8.39",
    path: require.resolve("solc/soljson.js"),
    settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 200 } },
  },
});
