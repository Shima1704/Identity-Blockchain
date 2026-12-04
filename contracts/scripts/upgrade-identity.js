// Chỉ nâng cấp proxy IdentityRegistry lên code hiện tại (giữ nguyên dữ liệu lưu trữ). Chạy bằng khoá ADMIN:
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
  // Luôn triển khai code hiện tại: file manifest của plugin có thể ánh xạ code mới sang bản cài đặt cũ.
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
