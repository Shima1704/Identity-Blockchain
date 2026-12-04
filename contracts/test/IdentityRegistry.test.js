const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const KYC = { Pending: 0, Processing: 1, Verified: 2, Rejected: 3 };
const DID_STATUS = { None: 0, Active: 1, Revoked: 2, Suspended: 3 };
const sha = (s) => ethers.sha256(ethers.toUtf8Bytes(s));

const DID_A = "did:vnchain:0xaaaa";
const DID_B = "did:vnchain:0xbbbb";
const DATA_A = sha("NGUYEN VAN A|01/01/1990|001090000001");
const CCCD_A = sha("001090000001");
const CCCD_B = sha("001090000002");

async function deploy() {
  const [admin, operator, user, stranger] = await ethers.getSigners();
  const factory = await ethers.getContractFactory("IdentityRegistry");
  const registry = await upgrades.deployProxy(factory, [admin.address, operator.address], { kind: "uups" });
  return { registry, admin, operator, user, stranger };
}

async function registered() {
  const ctx = await deploy();
  await ctx.registry
    .connect(ctx.operator)
    .registerDID(DID_A, ctx.user.address, DATA_A, CCCD_A, KYC.Verified, 9100);
  return ctx;
}

describe("IdentityRegistry", () => {
  describe("registerDID", () => {
    it("registers a verified identity in one transaction", async () => {
      const { registry, operator, user } = await loadFixture(deploy);
      await expect(registry.connect(operator).registerDID(DID_A, user.address, DATA_A, CCCD_A, KYC.Verified, 9100))
        .to.emit(registry, "DIDRegistered").withArgs(DID_A, user.address, DATA_A, CCCD_A)
        .and.to.emit(registry, "KYCStatusUpdated").withArgs(DID_A, KYC.Verified, 9100);

      const id = await registry.getIdentity(DID_A);
      expect(id.controller).to.equal(user.address);
      expect(id.didStatus).to.equal(DID_STATUS.Active);
      expect(id.kycScore).to.equal(9100);
      expect(id.verifiedAt).to.be.greaterThan(0);
      expect(await registry.isKYCVerified(DID_A)).to.be.true;
      expect(await registry.totalIdentities()).to.equal(1);
    });

    it("lets one backend wallet register many custodial identities", async () => {
      const { registry, operator } = await loadFixture(deploy);
      const r = registry.connect(operator);
      await r.registerDID(DID_A, ethers.ZeroAddress, DATA_A, CCCD_A, KYC.Verified, 9000);
      await r.registerDID(DID_B, ethers.ZeroAddress, sha("B"), CCCD_B, KYC.Verified, 8000);
      expect(await registry.totalIdentities()).to.equal(2);
    });

    it("rejects a duplicate DID or CCCD", async () => {
      const { registry, operator } = await loadFixture(registered);
      const r = registry.connect(operator);
      await expect(r.registerDID(DID_A, ethers.ZeroAddress, DATA_A, CCCD_B, KYC.Verified, 0))
        .to.be.revertedWithCustomError(registry, "DIDAlreadyRegistered");
      await expect(r.registerDID(DID_B, ethers.ZeroAddress, DATA_A, CCCD_A, KYC.Verified, 0))
        .to.be.revertedWithCustomError(registry, "CCCDAlreadyRegistered");
      expect(await registry.isCCCDRegistered(CCCD_A)).to.be.true;
    });

    it("validates input", async () => {
      const { registry, operator } = await loadFixture(deploy);
      const r = registry.connect(operator);
      await expect(r.registerDID("", ethers.ZeroAddress, DATA_A, CCCD_A, 0, 0))
        .to.be.revertedWithCustomError(registry, "EmptyDID");
      await expect(r.registerDID(DID_A, ethers.ZeroAddress, ethers.ZeroHash, CCCD_A, 0, 0))
        .to.be.revertedWithCustomError(registry, "ZeroHash");
      await expect(r.registerDID(DID_A, ethers.ZeroAddress, DATA_A, CCCD_A, 0, 10_001))
        .to.be.revertedWithCustomError(registry, "InvalidKYCScore");
    });

    it("is restricted to OPERATOR_ROLE", async () => {
      const { registry, stranger } = await loadFixture(deploy);
      await expect(registry.connect(stranger).registerDID(DID_A, stranger.address, DATA_A, CCCD_A, 2, 0))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    });
  });

  describe("updateKYCStatus", () => {
    it("lets the operator change status and score", async () => {
      const { registry, operator } = await loadFixture(registered);
      await expect(registry.connect(operator).updateKYCStatus(DID_A, KYC.Rejected, 0))
        .to.emit(registry, "KYCStatusUpdated").withArgs(DID_A, KYC.Rejected, 0);
      expect(await registry.isKYCVerified(DID_A)).to.be.false;
    });

    it("rejects unknown DIDs and non-operators", async () => {
      const { registry, operator, stranger } = await loadFixture(registered);
      await expect(registry.connect(operator).updateKYCStatus(DID_B, KYC.Verified, 1))
        .to.be.revertedWithCustomError(registry, "DIDNotFound");
      await expect(registry.connect(stranger).updateKYCStatus(DID_A, KYC.Verified, 1))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    });
  });

  describe("updateDataHash", () => {
    it("keeps every version in events and updates the current hash", async () => {
      const { registry, user } = await loadFixture(registered);
      const next = sha("NGUYEN VAN A|01/01/1990|001090000001|new address");
      await expect(registry.connect(user).updateDataHash(DID_A, next, "ADDRESS_CHANGE"))
        .to.emit(registry, "DataHashUpdated").withArgs(DID_A, DATA_A, next, "ADDRESS_CHANGE");
      expect(await registry.verifyDataIntegrity(DID_A, next)).to.be.true;
      expect(await registry.verifyDataIntegrity(DID_A, DATA_A)).to.be.false;
    });

    it("allows the operator for custodial DIDs, rejects strangers and unchanged hashes", async () => {
      const { registry, operator, stranger } = await loadFixture(registered);
      await expect(registry.connect(stranger).updateDataHash(DID_A, sha("x"), ""))
        .to.be.revertedWithCustomError(registry, "Unauthorized");
      await expect(registry.connect(operator).updateDataHash(DID_A, DATA_A, ""))
        .to.be.revertedWithCustomError(registry, "HashUnchanged");
      await expect(registry.connect(operator).updateDataHash(DID_A, sha("x"), "")).to.emit(registry, "DataHashUpdated");
    });
  });

  describe("status changes", () => {
    it("controller can revoke, revoked DID is no longer valid and cannot be updated", async () => {
      const { registry, user } = await loadFixture(registered);
      await expect(registry.connect(user).revokeDID(DID_A, "USER_REQUEST"))
        .to.emit(registry, "DIDStatusChanged").withArgs(DID_A, DID_STATUS.Revoked, "USER_REQUEST");
      expect(await registry.isValidDID(DID_A)).to.be.false;
      await expect(registry.connect(user).updateDataHash(DID_A, sha("x"), ""))
        .to.be.revertedWithCustomError(registry, "DIDNotActive");
      await expect(registry.connect(user).revokeDID(DID_A, "again"))
        .to.be.revertedWithCustomError(registry, "InvalidStatusTransition");
    });

    it("a revoked DID frees its CCCD for a new DID and its KYC status is frozen", async () => {
      const { registry, admin, operator } = await loadFixture(registered);
      const r = registry.connect(operator);
      await registry.connect(admin).revokeDID(DID_A, "REISSUE");
      expect(await registry.isCCCDRegistered(CCCD_A)).to.be.false;
      await expect(r.updateKYCStatus(DID_A, KYC.Verified, 9500))
        .to.be.revertedWithCustomError(registry, "DIDNotActive");

      await r.registerDID(DID_B, ethers.ZeroAddress, DATA_A, CCCD_A, KYC.Verified, 9000);
      expect(await registry.isValidDID(DID_B)).to.be.true;
      expect(await registry.isCCCDRegistered(CCCD_A)).to.be.true;
      expect((await registry.getIdentity(DID_A)).didStatus).to.equal(DID_STATUS.Revoked);
    });

    it("stores every field of a new identity", async () => {
      const { registry, operator } = await loadFixture(deploy);
      await registry.connect(operator).registerDID(DID_B, ethers.ZeroAddress, DATA_A, CCCD_B, KYC.Processing, 0);
      const id = await registry.getIdentity(DID_B);
      expect(id.verifiedAt).to.equal(0n);
      expect(id.revokedAt).to.equal(0n);
      expect(id.createdAt).to.equal(id.updatedAt);
      expect(id.kycStatus).to.equal(KYC.Processing);
      expect(await registry.version()).to.equal("1.3.0");
    });

    it("the operator (backend) can revoke the DID of a deleted account, freeing its CCCD", async () => {
      const { registry, operator } = await loadFixture(registered);
      await expect(registry.connect(operator).revokeDID(DID_A, "ACCOUNT_DELETED"))
        .to.emit(registry, "DIDStatusChanged").withArgs(DID_A, DID_STATUS.Revoked, "ACCOUNT_DELETED");
      expect(await registry.isCCCDRegistered(CCCD_A)).to.be.false;
      await registry.connect(operator).registerDID(DID_B, ethers.ZeroAddress, DATA_A, CCCD_A, KYC.Verified, 9000);
      expect(await registry.isValidDID(DID_B)).to.be.true;
    });

    it("strangers cannot revoke", async () => {
      const { registry, stranger } = await loadFixture(registered);
      await expect(registry.connect(stranger).revokeDID(DID_A, "x"))
        .to.be.revertedWithCustomError(registry, "Unauthorized");
    });

    it("admin can suspend and unsuspend", async () => {
      const { registry, admin } = await loadFixture(registered);
      await registry.connect(admin).suspendDID(DID_A, "FRAUD_CHECK");
      expect(await registry.isValidDID(DID_A)).to.be.false;
      await expect(registry.connect(admin).suspendDID(DID_A, "again"))
        .to.be.revertedWithCustomError(registry, "InvalidStatusTransition");
      await registry.connect(admin).unsuspendDID(DID_A, "CLEARED");
      expect(await registry.isValidDID(DID_A)).to.be.true;
    });

    it("pause blocks writes", async () => {
      const { registry, admin, operator } = await loadFixture(deploy);
      await registry.connect(admin).pause();
      await expect(registry.connect(operator).registerDID(DID_A, ethers.ZeroAddress, DATA_A, CCCD_A, 2, 0))
        .to.be.revertedWithCustomError(registry, "EnforcedPause");
    });
  });

  describe("audit log anchors", () => {
    it("lets the operator anchor increasing entry numbers only", async () => {
      const { registry, operator, stranger } = await loadFixture(deploy);
      const r = registry.connect(operator);
      await expect(r.anchorAuditLog(10, sha("log-10")))
        .to.emit(registry, "AuditLogAnchored");
      expect(await registry.latestAuditSeq()).to.equal(10n);
      expect(await registry.auditAnchor(10)).to.equal(sha("log-10"));
      expect(await registry.auditAnchor(9)).to.equal(ethers.ZeroHash);
      await expect(r.anchorAuditLog(10, sha("again"))).to.be.revertedWithCustomError(registry, "AuditSeqNotIncreasing");
      await expect(r.anchorAuditLog(11, ethers.ZeroHash)).to.be.revertedWithCustomError(registry, "ZeroHash");
      await expect(registry.connect(stranger).anchorAuditLog(12, sha("x")))
        .to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
    });
  });

  describe("upgrades", () => {
    it("only the admin can upgrade", async () => {
      const { registry, stranger } = await loadFixture(registered);
      const factory = await ethers.getContractFactory("IdentityRegistry", stranger);
      await expect(upgrades.upgradeProxy(registry, factory)).to.be.revertedWithCustomError(
        registry, "AccessControlUnauthorizedAccount"
      );
    });

    it("keeps data after an upgrade", async () => {
      const { registry, admin } = await loadFixture(registered);
      const upgraded = await upgrades.upgradeProxy(registry, await ethers.getContractFactory("IdentityRegistry", admin));
      expect(await upgraded.verifyDataIntegrity(DID_A, DATA_A)).to.be.true;
    });
  });
});
