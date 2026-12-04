// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title VNChain identity registry
/// @notice Anchors verified identities on-chain. Only hashes are stored; personal data stays off-chain.
/// @dev The backend (OPERATOR_ROLE) registers identities on behalf of users. A DID may optionally have a
///      `controller` wallet that can update or revoke it itself. Data history is kept in events, not storage.
contract IdentityRegistry is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");
    uint16 public constant MAX_KYC_SCORE = 10_000; // 100.00%

    enum DIDStatus { None, Active, Revoked, Suspended }
    enum KYCStatus { Pending, Processing, Verified, Rejected, Expired }

    /// @dev Packed into 4 storage slots.
    struct Identity {
        bytes32 dataHash;
        bytes32 cccdHash;
        address controller;
        DIDStatus didStatus;
        KYCStatus kycStatus;
        uint16 kycScore;
        uint64 createdAt;
        uint64 updatedAt;
        uint64 verifiedAt;
        uint64 revokedAt;
    }

    mapping(bytes32 didKey => Identity) private _identities;
    mapping(bytes32 cccdHash => bool) private _cccdRegistered;
    uint256 public totalIdentities;

    // ── v1.2.0: anchors of the back-office activity log (appended: storage layout stays compatible) ──
    /// @dev Hash of the off-chain audit-log hash chain at a given entry number.
    mapping(uint64 seq => bytes32) private _auditAnchors;
    /// @notice Number of the last activity-log entry anchored on-chain.
    uint64 public latestAuditSeq;

    event DIDRegistered(string indexed did, address indexed controller, bytes32 dataHash, bytes32 cccdHash);
    event KYCStatusUpdated(string indexed did, KYCStatus status, uint16 kycScore);
    event DataHashUpdated(string indexed did, bytes32 oldHash, bytes32 newHash, string note);
    event DIDStatusChanged(string indexed did, DIDStatus status, string reason);
    event AuditLogAnchored(uint64 indexed seq, bytes32 chainHash, uint64 anchoredAt);

    error EmptyDID();
    error ZeroHash();
    error DIDAlreadyRegistered();
    error CCCDAlreadyRegistered();
    error DIDNotFound();
    error DIDNotActive();
    error InvalidKYCScore();
    error HashUnchanged();
    error Unauthorized();
    error InvalidStatusTransition();
    error AuditSeqNotIncreasing();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address admin, address operator) external initializer {
        __AccessControl_init();
        __Pausable_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, operator);
    }

    // ─── Writes ──────────────────────────────────────────────────────────────

    /// @notice Registers a verified identity in a single transaction.
    /// @param controller Wallet that controls the DID, or address(0) when the system holds it on the user's behalf.
    function registerDID(
        string calldata did,
        address controller,
        bytes32 dataHash,
        bytes32 cccdHash,
        KYCStatus kycStatus,
        uint16 kycScore
    ) external onlyRole(OPERATOR_ROLE) whenNotPaused {
        if (bytes(did).length == 0) revert EmptyDID();
        if (dataHash == bytes32(0) || cccdHash == bytes32(0)) revert ZeroHash();
        if (kycScore > MAX_KYC_SCORE) revert InvalidKYCScore();

        Identity storage id = _identities[_key(did)];
        if (id.didStatus != DIDStatus.None) revert DIDAlreadyRegistered();
        if (_cccdRegistered[cccdHash]) revert CCCDAlreadyRegistered();

        // Field-by-field writes to a fresh record are cheaper here than a struct literal,
        // which is first built in memory (measured with scripts/gas-report.js).
        uint64 now_ = uint64(block.timestamp);
        id.dataHash = dataHash;
        id.cccdHash = cccdHash;
        id.controller = controller;
        id.didStatus = DIDStatus.Active;
        id.kycStatus = kycStatus;
        id.kycScore = kycScore;
        id.createdAt = now_;
        id.updatedAt = now_;
        if (kycStatus == KYCStatus.Verified) id.verifiedAt = now_;

        _cccdRegistered[cccdHash] = true;
        unchecked { ++totalIdentities; }

        emit DIDRegistered(did, controller, dataHash, cccdHash);
        emit KYCStatusUpdated(did, kycStatus, kycScore);
    }

    function updateKYCStatus(string calldata did, KYCStatus status, uint16 kycScore)
        external
        onlyRole(OPERATOR_ROLE)
        whenNotPaused
    {
        if (kycScore > MAX_KYC_SCORE) revert InvalidKYCScore();
        Identity storage id = _existing(did);
        if (id.didStatus == DIDStatus.Revoked) revert DIDNotActive();

        uint64 now_ = uint64(block.timestamp);
        id.kycStatus = status;
        id.kycScore = kycScore;
        id.updatedAt = now_;
        if (status == KYCStatus.Verified) id.verifiedAt = now_;

        emit KYCStatusUpdated(did, status, kycScore);
    }

    /// @notice Records a new version of the off-chain data. Previous versions remain in DataHashUpdated events.
    function updateDataHash(string calldata did, bytes32 newHash, string calldata note) external whenNotPaused {
        Identity storage id = _existing(did);
        _requireControllerOrRole(id, OPERATOR_ROLE);
        if (id.didStatus != DIDStatus.Active) revert DIDNotActive();
        if (newHash == bytes32(0)) revert ZeroHash();

        bytes32 oldHash = id.dataHash;
        if (newHash == oldHash) revert HashUnchanged();

        id.dataHash = newHash;
        id.updatedAt = uint64(block.timestamp);

        emit DataHashUpdated(did, oldHash, newHash, note);
    }

    /// @notice Permanently revokes a DID. The record is kept (the chain cannot forget), only its status changes.
    ///         The CCCD is released, so the same citizen can later be issued a new DID.
    ///         Allowed to the controller, the admin, and the operator (the backend revokes the DID of
    ///         an account it deletes; otherwise the CCCD would stay taken and could never register again).
    function revokeDID(string calldata did, string calldata reason) external whenNotPaused {
        Identity storage id = _existing(did);
        if (msg.sender != id.controller && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender) && !hasRole(OPERATOR_ROLE, msg.sender)) {
            revert Unauthorized();
        }
        if (id.didStatus == DIDStatus.Revoked) revert InvalidStatusTransition();

        uint64 now_ = uint64(block.timestamp);
        id.didStatus = DIDStatus.Revoked;
        id.revokedAt = now_;
        id.updatedAt = now_;
        delete _cccdRegistered[id.cccdHash];

        emit DIDStatusChanged(did, DIDStatus.Revoked, reason);
    }

    function suspendDID(string calldata did, string calldata reason) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setStatus(did, DIDStatus.Active, DIDStatus.Suspended, reason);
    }

    function unsuspendDID(string calldata did, string calldata reason) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setStatus(did, DIDStatus.Suspended, DIDStatus.Active, reason);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Anchors the hash of the off-chain activity log after entry `seq`. Entries are hash-chained
    ///         off-chain, so editing or deleting any entry up to `seq` no longer matches this value.
    ///         Contains no personal data and no staff names.
    function anchorAuditLog(uint64 seq, bytes32 chainHash) external onlyRole(OPERATOR_ROLE) whenNotPaused {
        if (chainHash == bytes32(0)) revert ZeroHash();
        if (seq <= latestAuditSeq) revert AuditSeqNotIncreasing();
        _auditAnchors[seq] = chainHash;
        latestAuditSeq = seq;
        emit AuditLogAnchored(seq, chainHash, uint64(block.timestamp));
    }

    // ─── Reads ───────────────────────────────────────────────────────────────

    /// @notice Anchored activity-log hash at entry `seq` (zero if that entry was not anchored).
    function auditAnchor(uint64 seq) external view returns (bytes32) {
        return _auditAnchors[seq];
    }


    /// @notice Implementation version, bumped on every upgrade.
    function version() external pure returns (string memory) {
        return "1.3.0";
    }

    function getIdentity(string calldata did) external view returns (Identity memory) {
        return _existing(did);
    }

    function isValidDID(string calldata did) external view returns (bool) {
        return _identities[_key(did)].didStatus == DIDStatus.Active;
    }

    function isKYCVerified(string calldata did) external view returns (bool) {
        Identity storage id = _identities[_key(did)];
        return id.didStatus == DIDStatus.Active && id.kycStatus == KYCStatus.Verified;
    }

    function isCCCDRegistered(bytes32 cccdHash) external view returns (bool) {
        return _cccdRegistered[cccdHash];
    }

    function verifyDataIntegrity(string calldata did, bytes32 hashToVerify) external view returns (bool) {
        return _existing(did).dataHash == hashToVerify;
    }

    // ─── Internals ───────────────────────────────────────────────────────────

    /// @dev Same value as the `did` topic of the events, so off-chain indexers can join on it.
    function _key(string calldata did) private pure returns (bytes32) {
        return keccak256(bytes(did));
    }

    function _existing(string calldata did) private view returns (Identity storage id) {
        id = _identities[_key(did)];
        if (id.didStatus == DIDStatus.None) revert DIDNotFound();
    }

    function _requireControllerOrRole(Identity storage id, bytes32 role) private view {
        if (msg.sender != id.controller && !hasRole(role, msg.sender)) revert Unauthorized();
    }

    function _setStatus(string calldata did, DIDStatus from, DIDStatus to, string calldata reason) private {
        Identity storage id = _existing(did);
        if (id.didStatus != from) revert InvalidStatusTransition();
        id.didStatus = to;
        id.updatedAt = uint64(block.timestamp);
        emit DIDStatusChanged(did, to, reason);
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
