const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

const VC = "urn:uuid:7f1e2d3c";
const SUBJECT = "did:vnchain:0xaaaa";
const ISSUER = "did:vnchain:issuer";
const HASH = ethers.sha256(ethers.toUtf8Bytes("credential"));

async function deploy() {
  const [admin, issuer, stranger] = await ethers.getSigners();
  const factory = await ethers.getContractFactory("CredentialRegistry");
  const registry = await upgrades.deployProxy(factory, [admin.address, issuer.address], { kind: "uups" });
  return { registry, issuer, stranger };
}

describe("CredentialRegistry", () => {
  it("issues, verifies and revokes a credential", async () => {
    const { registry, issuer } = await loadFixture(deploy);
    const r = registry.connect(issuer);
    await expect(r.issueCredential(VC, "IdentityCredential", ISSUER, SUBJECT, HASH, 0)).to.emit(registry, "CredentialIssued");

    expect(await registry.verifyCredential(VC, HASH)).to.deep.equal([true, "VALID"]);
    expect(await registry.verifyCredential(VC, ethers.ZeroHash)).to.deep.equal([false, "HASH_MISMATCH"]);
    expect(await registry.getSubjectCredentials(SUBJECT)).to.deep.equal([VC]);

    await expect(r.revokeCredential(VC, "LOST")).to.emit(registry, "CredentialRevoked").withArgs(VC, SUBJECT, "LOST");
    expect(await registry.verifyCredential(VC, HASH)).to.deep.equal([false, "REVOKED"]);
    await expect(r.revokeCredential(VC, "again")).to.be.revertedWithCustomError(registry, "CredentialNotActive");
  });

  it("reports expired credentials", async () => {
    const { registry, issuer } = await loadFixture(deploy);
    const expiresAt = (await time.latest()) + 60;
    await registry.connect(issuer).issueCredential(VC, "AgeCredential", ISSUER, SUBJECT, HASH, expiresAt);
    await time.increaseTo(expiresAt + 1);
    expect(await registry.verifyCredential(VC, HASH)).to.deep.equal([false, "EXPIRED"]);
  });

  it("rejects duplicates, bad input and non-issuers", async () => {
    const { registry, issuer, stranger } = await loadFixture(deploy);
    const r = registry.connect(issuer);
    await r.issueCredential(VC, "T", ISSUER, SUBJECT, HASH, 0);
    await expect(r.issueCredential(VC, "T", ISSUER, SUBJECT, HASH, 0)).to.be.revertedWithCustomError(registry, "CredentialExists");
    await expect(r.issueCredential("", "T", ISSUER, SUBJECT, HASH, 0)).to.be.revertedWithCustomError(registry, "EmptyVCId");
    await expect(r.issueCredential("x", "T", ISSUER, SUBJECT, ethers.ZeroHash, 0)).to.be.revertedWithCustomError(registry, "ZeroHash");
    await expect(r.issueCredential("x", "T", "", SUBJECT, HASH, 0)).to.be.revertedWithCustomError(registry, "EmptyDID");
    await expect(r.issueCredential("x", "T", ISSUER, "", HASH, 0)).to.be.revertedWithCustomError(registry, "EmptyDID");
    await expect(r.issueCredential("x", "T", ISSUER, SUBJECT, HASH, 1)).to.be.revertedWithCustomError(registry, "ExpiryInPast");
    await expect(registry.connect(stranger).issueCredential("y", "T", ISSUER, SUBJECT, HASH, 0))
      .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    await expect(registry.verifyCredential("missing", HASH)).to.be.revertedWithCustomError(registry, "CredentialNotFound");
  });
});
