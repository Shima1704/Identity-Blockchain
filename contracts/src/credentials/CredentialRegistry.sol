// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title Sổ đăng ký chứng chỉ xác minh được của VNChain
/// @notice Bên cấp neo mã băm của một chứng chỉ xác minh được (VC) và có thể thu hồi về sau.
contract CredentialRegistry is Initializable, AccessControlUpgradeable, UUPSUpgradeable {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

    enum VCStatus { None, Active, Revoked }

    struct Credential {
        bytes32 credentialHash;
        VCStatus status;
        uint64 issuedAt;
        uint64 expiresAt; // 0 = không bao giờ hết hạn
        uint64 revokedAt;
        string vcType;
        string issuerDID;
        string subjectDID;
    }

    mapping(bytes32 vcKey => Credential) private _credentials;
    mapping(bytes32 subjectKey => string[]) private _subjectVCs;

    event CredentialIssued(
        string indexed vcId, string indexed subjectDID, string issuerDID, string vcType, bytes32 credentialHash, uint64 expiresAt
    );
    event CredentialRevoked(string indexed vcId, string indexed subjectDID, string reason);

    error EmptyVCId();
    error EmptyDID();
    error ZeroHash();
    error ExpiryInPast();
    error CredentialExists();
    error CredentialNotFound();
    error CredentialNotActive();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address admin, address issuer) external initializer {
        __AccessControl_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ISSUER_ROLE, issuer);
    }

    function issueCredential(
        string calldata vcId,
        string calldata vcType,
        string calldata issuerDID,
        string calldata subjectDID,
        bytes32 credentialHash,
        uint64 expiresAt
    ) external onlyRole(ISSUER_ROLE) {
        if (bytes(vcId).length == 0) revert EmptyVCId();
        if (bytes(issuerDID).length == 0 || bytes(subjectDID).length == 0) revert EmptyDID();
        if (credentialHash == bytes32(0)) revert ZeroHash();
        if (expiresAt != 0 && expiresAt <= block.timestamp) revert ExpiryInPast();

        Credential storage vc = _credentials[_key(vcId)];
        if (vc.status != VCStatus.None) revert CredentialExists();

        vc.credentialHash = credentialHash;
        vc.status = VCStatus.Active;
        vc.issuedAt = uint64(block.timestamp);
        vc.expiresAt = expiresAt;
        vc.vcType = vcType;
        vc.issuerDID = issuerDID;
        vc.subjectDID = subjectDID;
        _subjectVCs[_key(subjectDID)].push(vcId);

        emit CredentialIssued(vcId, subjectDID, issuerDID, vcType, credentialHash, expiresAt);
    }

    function revokeCredential(string calldata vcId, string calldata reason) external onlyRole(ISSUER_ROLE) {
        Credential storage vc = _existing(vcId);
        if (vc.status != VCStatus.Active) revert CredentialNotActive();

        vc.status = VCStatus.Revoked;
        vc.revokedAt = uint64(block.timestamp);

        emit CredentialRevoked(vcId, vc.subjectDID, reason);
    }

    /// @return valid True chỉ khi chứng chỉ còn hiệu lực, chưa hết hạn và khớp với `hashToVerify`.
    /// @return reason "VALID", "REVOKED", "EXPIRED" hoặc "HASH_MISMATCH".
    function verifyCredential(string calldata vcId, bytes32 hashToVerify)
        external
        view
        returns (bool valid, string memory reason)
    {
        Credential storage vc = _existing(vcId);
        if (vc.status == VCStatus.Revoked) return (false, "REVOKED");
        if (vc.expiresAt != 0 && block.timestamp > vc.expiresAt) return (false, "EXPIRED");
        if (vc.credentialHash != hashToVerify) return (false, "HASH_MISMATCH");
        return (true, "VALID");
    }

    function getCredential(string calldata vcId) external view returns (Credential memory) {
        return _existing(vcId);
    }

    /// @notice Phiên bản của bản cài đặt, tăng sau mỗi lần nâng cấp.
    function version() external pure returns (string memory) {
        return "1.1.0";
    }

    function getSubjectCredentials(string calldata subjectDID) external view returns (string[] memory) {
        return _subjectVCs[_key(subjectDID)];
    }

    function _key(string calldata s) private pure returns (bytes32) {
        return keccak256(bytes(s));
    }

    function _existing(string calldata vcId) private view returns (Credential storage vc) {
        vc = _credentials[_key(vcId)];
        if (vc.status == VCStatus.None) revert CredentialNotFound();
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
