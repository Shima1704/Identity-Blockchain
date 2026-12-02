const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");

async function main() {
  const network = await ethers.provider.getNetwork();
  const latest = await ethers.provider.getBlockNumber();
  console.log(`Network: ${network.name} (chainId ${network.chainId}), latest block ${latest}`);

  const file = path.join(__dirname, "..", "..", "deployments", "addresses.json");
  if (!fs.existsSync(file)) {
    console.log("No deployments/addresses.json — run `npm run deploy:local` first.");
    return;
  }
  const addresses = JSON.parse(fs.readFileSync(file, "utf8"));
  console.log("Contracts:", addresses);

  const registry = await ethers.getContractAt("IdentityRegistry", addresses.identityRegistry);
  console.log(`Registered identities: ${await registry.totalIdentities()}`);

  console.log("\nRecent transactions:");
  for (let n = Math.max(0, latest - 5); n <= latest; n++) {
    const block = await ethers.provider.getBlock(n, true);
    for (const tx of block?.prefetchedTransactions ?? []) {
      console.log(`  #${n} ${tx.hash} ${tx.from} -> ${tx.to}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
