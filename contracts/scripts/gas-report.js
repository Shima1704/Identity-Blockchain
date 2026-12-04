// Lượng gas của các lời gọi mà backend thực hiện (chạy: npx hardhat run scripts/gas-report.js).
const { ethers, upgrades } = require("hardhat");

async function main() {
  const [admin, operator, user] = await ethers.getSigners();
  const deploy = async name =>
    (await upgrades.deployProxy(await ethers.getContractFactory(name), [admin.address, operator.address], { kind: "uups" })).connect(operator);
  const gas = async tx => Number((await (await tx).wait()).gasUsed);
  const h = s => ethers.id(s);

  const ids = await deploy("IdentityRegistry");
  const rows = [
    ["IdentityRegistry.registerDID (custodial)", await gas(ids.registerDID("did:vnchain:1", ethers.ZeroAddress, h("d1"), h("c1"), 2, 8500))],
    ["IdentityRegistry.registerDID (controller)", await gas(ids.registerDID("did:vnchain:2", user.address, h("d2"), h("c2"), 2, 9000))],
    ["IdentityRegistry.updateKYCStatus", await gas(ids.updateKYCStatus("did:vnchain:1", 2, 9100))],
    ["IdentityRegistry.updateDataHash", await gas(ids.updateDataHash("did:vnchain:1", h("d1b"), "edit"))],
    ["IdentityRegistry.revokeDID", await gas(ids.connect(admin).revokeDID("did:vnchain:1", "test"))],
  ];
  const vcs = await deploy("CredentialRegistry");
  rows.push(["CredentialRegistry.issueCredential", await gas(vcs.issueCredential("vc:1", "KYC", "did:vnchain:issuer", "did:vnchain:2", h("vc"), 0))]);
  const acl = await deploy("DataAccessControl");
  rows.push(["DataAccessControl.grantAccess", await gas(acl.grantAccess("did:vnchain:2", "did:vnchain:bank", 3, "loan", 0))]);
  for (const [name, g] of rows) console.log(name.padEnd(45), String(g).padStart(8));
}

main().catch(e => { console.error(e); process.exit(1); });
