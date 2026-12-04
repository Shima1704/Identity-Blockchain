const { expect } = require("chai");
const { ethers, upgrades } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

const Field = { FullName: 0, Dob: 1, Gender: 2, CccdNumber: 6, KycScore: 9 };
const mask = (...fields) => fields.reduce((m, f) => m | (1 << f), 0);

const SUBJECT = "did:vnchain:0xaaaa";
const BANK = "did:vnchain:bank";
const SHOP = "did:vnchain:shop";

async function deploy() {
  const [admin, operator, stranger] = await ethers.getSigners();
  const factory = await ethers.getContractFactory("DataAccessControl");
  const acl = await upgrades.deployProxy(factory, [admin.address, operator.address], { kind: "uups" });
  return { acl, operator, stranger };
}

describe("DataAccessControl", () => {
  it("grants access only to the selected fields", async () => {
    const { acl, operator } = await loadFixture(deploy);
    await expect(acl.connect(operator).grantAccess(SUBJECT, BANK, mask(Field.FullName, Field.Dob), "loan", 0))
      .to.emit(acl, "AccessGranted");
    expect(await acl.hasAccess(SUBJECT, BANK, Field.FullName)).to.be.true;
    expect(await acl.hasAccess(SUBJECT, BANK, Field.CccdNumber)).to.be.false;
    expect(await acl.hasAccess(SUBJECT, SHOP, Field.FullName)).to.be.false;
  });

  it("revokes and expires policies", async () => {
    const { acl, operator } = await loadFixture(deploy);
    const op = acl.connect(operator);
    const expiresAt = (await time.latest()) + 100;
    await op.grantAccess(SUBJECT, BANK, mask(Field.FullName), "kyc", 0);
    await op.grantAccess(SUBJECT, SHOP, mask(Field.KycScore), "age check", expiresAt);

    let [verifiers, fields] = await acl.getActiveVerifiers(SUBJECT);
    expect(verifiers).to.deep.equal([BANK, SHOP]);
    expect(fields).to.deep.equal([BigInt(mask(Field.FullName)), BigInt(mask(Field.KycScore))]);

    await op.revokeAccess(SUBJECT, BANK);
    await time.increaseTo(expiresAt + 1);
    [verifiers] = await acl.getActiveVerifiers(SUBJECT);
    expect(verifiers).to.deep.equal([]);
    await expect(op.revokeAccess(SUBJECT, BANK)).to.be.revertedWithCustomError(acl, "PolicyNotActive");

    // Cấp lại quyền không liệt kê bên xác minh hai lần.
    await op.grantAccess(SUBJECT, BANK, mask(Field.Gender), "kyc", 0);
    [verifiers] = await acl.getActiveVerifiers(SUBJECT);
    expect(verifiers).to.deep.equal([BANK]);
  });

  it("rejects unknown fields, past expiry and callers without OPERATOR_ROLE", async () => {
    const { acl, operator, stranger } = await loadFixture(deploy);
    const op = acl.connect(operator);
    await expect(op.grantAccess(SUBJECT, BANK, 0, "", 0)).to.be.revertedWithCustomError(acl, "InvalidFields");
    await expect(op.grantAccess(SUBJECT, BANK, 1 << 10, "", 0)).to.be.revertedWithCustomError(acl, "InvalidFields");
    await expect(op.grantAccess(SUBJECT, BANK, 1, "", 1)).to.be.revertedWithCustomError(acl, "ExpiryInPast");
    await expect(op.grantAccess("", BANK, 1, "", 0)).to.be.revertedWithCustomError(acl, "EmptyDID");
    await expect(acl.connect(stranger).grantAccess(SUBJECT, BANK, 1, "", 0))
      .to.be.revertedWithCustomError(acl, "AccessControlUnauthorizedAccount");
  });
});
