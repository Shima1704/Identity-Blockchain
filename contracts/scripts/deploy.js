const fs = require("fs");
const path = require("path");
const { ethers, upgrades } = require("hardhat");

// [key in addresses.json, contract, role given to the backend wallet]
const CONTRACTS = [
  ["identityRegistry", "IdentityRegistry", "OPERATOR_ROLE"],
  ["credentialRegistry", "CredentialRegistry", "ISSUER_ROLE"],
  ["accessControl", "DataAccessControl", "OPERATOR_ROLE"],
];

const LOCAL_CHAINS = new Set([31337n, 1337n]);

function addressFromEnv(name, fallback) {
  const value = process.env[name];
  if (!value) return fallback;
  if (!ethers.isAddress(value)) throw new Error(`${name} is not a valid address: ${value}`);
  return ethers.getAddress(value);
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const network = await ethers.provider.getNetwork();
  const local = LOCAL_CHAINS.has(network.chainId);

  // ADMIN_ADDRESS: DEFAULT_ADMIN_ROLE (upgrades, pause, revoke). Use a multisig on a public network.
  // BACKEND_WALLET: the key the backend signs with; gets only OPERATOR_ROLE / ISSUER_ROLE.
  const admin = addressFromEnv("ADMIN_ADDRESS", deployer.address);
  const backend = addressFromEnv("BACKEND_WALLET", deployer.address);

  console.log(`Network:  ${network.name} (chainId ${network.chainId})`);
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Admin:    ${admin}`);
  console.log(`Backend:  ${backend}\n`);
  if (!local && backend === admin) {
    console.warn("WARNING: the backend wallet is also the admin. If the backend key leaks, the contracts can be upgraded.");
    console.warn("         Set ADMIN_ADDRESS (ideally a multisig) and BACKEND_WALLET to different addresses.\n");
  }

  const addresses = {};
  for (const [key, name, role] of CONTRACTS) {
    const factory = await ethers.getContractFactory(name);
    const proxy = await upgrades.deployProxy(factory, [admin, backend], { kind: "uups" });
    await proxy.waitForDeployment();
    addresses[key] = await proxy.getAddress();

    const ok = (await proxy.hasRole(await proxy.DEFAULT_ADMIN_ROLE(), admin))
      && (await proxy.hasRole(await proxy[role](), backend));
    if (!ok) throw new Error(`${name}: roles were not granted as expected`);
    const impl = await upgrades.erc1967.getImplementationAddress(addresses[key]);
    console.log(`${name.padEnd(20)} proxy ${addresses[key]}  impl ${impl}  v${await proxy.version()}`);
  }

  const out = path.join(__dirname, "..", "..", "deployments", local ? "addresses.json" : `addresses.${network.chainId}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ chainId: Number(network.chainId), admin, backend, ...addresses }, null, 2) + "\n");
  console.log(`\nSaved to ${path.relative(process.cwd(), out)}`);
  console.log(`Set IDENTITY_CONTRACT_ADDRESS=${addresses.identityRegistry} in backend/.env`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
