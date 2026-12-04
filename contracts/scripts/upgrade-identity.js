// Upgrades only the IdentityRegistry proxy to the current code (storage is kept). Run with the ADMIN key:
//   npx hardhat run scripts/upgrade-identity.js --network <network>
const fs = require("fs");
const path = require("path");
const { ethers, upgrades } = require("hardhat");

async function main() {
  const network = await ethers.provider.getNetwork();
  const file = path.join(__dirname, "..", "..", "deployments", `addresses.${network.chainId}.json`);
  const { identityRegistry: proxy } = JSON.parse(fs.readFileSync(file, "utf8"));
  const before = await upgrades.erc1967.getImplementationAddress(proxy);
  const oldVersion = await (await ethers.getContractAt("IdentityRegistry", proxy)).version();
  // Always deploy the current code: the plugin's manifest can map new code to an old implementation.
  const upgraded = await upgrades.upgradeProxy(proxy, await ethers.getContractFactory("IdentityRegistry"),
    { kind: "uups", redeployImplementation: "always" });
  await upgraded.waitForDeployment();
  const after = await upgrades.erc1967.getImplementationAddress(proxy);
  console.log(`IdentityRegistry ${proxy}`);
  console.log(`  v${oldVersion} -> v${await upgraded.version()}  impl ${before} -> ${after}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
