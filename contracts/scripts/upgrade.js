// Nâng cấp các proxy UUPS đã triển khai lên code hợp đồng hiện tại; dữ liệu lưu trữ (danh tính, chứng chỉ,
// chính sách) được giữ. Phải chạy bằng khoá ADMIN. Cách dùng:
//   npx hardhat run scripts/upgrade.js --network <network>
const fs = require("fs");
const path = require("path");
const { ethers, upgrades } = require("hardhat");

const CONTRACTS = [
  ["identityRegistry", "IdentityRegistry"],
  ["credentialRegistry", "CredentialRegistry"],
  ["accessControl", "DataAccessControl"],
];

async function main() {
  const network = await ethers.provider.getNetwork();
  const dir = path.join(__dirname, "..", "..", "deployments");
  const file = [`addresses.${network.chainId}.json`, "addresses.json"]
    .map(f => path.join(dir, f))
    .find(f => fs.existsSync(f) && JSON.parse(fs.readFileSync(f, "utf8")).chainId === Number(network.chainId));
  if (!file) throw new Error(`No deployment found for chainId ${network.chainId} in ${dir}`);
  const addresses = JSON.parse(fs.readFileSync(file, "utf8"));

  for (const [key, name] of CONTRACTS) {
    const proxy = addresses[key];
    if (!proxy) continue;
    const before = await upgrades.erc1967.getImplementationAddress(proxy);
    const upgraded = await upgrades.upgradeProxy(proxy, await ethers.getContractFactory(name), { kind: "uups" });
    await upgraded.waitForDeployment();
    const after = await upgrades.erc1967.getImplementationAddress(proxy);
    console.log(`${name.padEnd(20)} ${proxy}  impl ${before} -> ${after}  v${await upgraded.version()}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
