// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title Sổ đăng ký danh tính VNChain
/// @notice Neo các danh tính đã xác thực lên chuỗi. Chỉ lưu mã băm; dữ liệu cá nhân nằm ngoài chuỗi.
/// @dev Backend (OPERATOR_ROLE) đăng ký danh tính thay cho người dùng. Một DID có thể có ví
///      `controller` tự cập nhật hoặc thu hồi nó. Lịch sử dữ liệu nằm trong sự kiện, không nằm trong bộ nhớ lưu trữ.
contract IdentityRegistry is Initializable, AccessControlUpgradeable, PausableUpgradeable, UUPSUpgradeable {
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");
    uint16 public constant MAX_KYC_SCORE = 10_000; // 100.00%

    enum DIDStatus { None, Active, Revoked, Suspended }
    enum KYCStatus { Pending, Processing, Verified, Rejected, Expired }

    /// @dev Được nén vào 4 ô lưu trữ.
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

    // ── v1.2.0: điểm neo của nhật ký hoạt động trang quản trị (thêm vào cuối: bố cục lưu trữ vẫn tương thích) ──
    /// @dev Mã băm của chuỗi mã băm nhật ký ngoài chuỗi tại một số thứ tự mục.
    mapping(uint64 seq => bytes32) private _auditAnchors;
    /// @notice Số thứ tự của mục nhật ký hoạt động cuối cùng đã neo lên chuỗi.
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

    // ─── Ghi ─────────────────────────────────────────────────────────────────

    /// @notice Đăng ký một danh tính đã xác thực trong một giao dịch.
    /// @param controller Ví điều khiển DID, hoặc address(0) khi hệ thống giữ nó thay người dùng.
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

        // Ghi từng trường vào một bản ghi mới ở đây rẻ hơn dùng struct literal,
        // vốn được dựng trong bộ nhớ trước (đo bằng scripts/gas-report.js).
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

    /// @notice Ghi một phiên bản mới của dữ liệu ngoài chuỗi. Các phiên bản trước vẫn nằm trong sự kiện DataHashUpdated.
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

    /// @notice Thu hồi vĩnh viễn một DID. Bản ghi vẫn giữ (chuỗi không thể quên), chỉ trạng thái thay đổi.
    ///         CCCD được giải phóng, nên cùng công dân đó sau này có thể được cấp DID mới.
    ///         Được phép với controller, admin và operator (backend thu hồi DID của
    ///         tài khoản mà nó xoá; nếu không, CCCD vẫn bị chiếm và không bao giờ đăng ký lại được).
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

    /// @notice Neo mã băm của nhật ký hoạt động ngoài chuỗi sau mục `seq`. Các mục được nối chuỗi mã băm
    ///         ngoài chuỗi, nên sửa hay xoá bất kỳ mục nào tới `seq` sẽ không còn khớp với giá trị này.
    ///         Không chứa dữ liệu cá nhân hay tên nhân viên.
    function anchorAuditLog(uint64 seq, bytes32 chainHash) external onlyRole(OPERATOR_ROLE) whenNotPaused {
        if (chainHash == bytes32(0)) revert ZeroHash();
        if (seq <= latestAuditSeq) revert AuditSeqNotIncreasing();
        _auditAnchors[seq] = chainHash;
        latestAuditSeq = seq;
        emit AuditLogAnchored(seq, chainHash, uint64(block.timestamp));
    }

    // ─── Đọc ─────────────────────────────────────────────────────────────────

    /// @notice Mã băm nhật ký hoạt động đã neo tại mục `seq` (bằng 0 nếu mục đó chưa được neo).
    function auditAnchor(uint64 seq) external view returns (bytes32) {
        return _auditAnchors[seq];
    }


    /// @notice Phiên bản của bản cài đặt, tăng sau mỗi lần nâng cấp.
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

    // ─── Nội bộ ──────────────────────────────────────────────────────────────

    /// @dev Cùng giá trị với topic `did` của các sự kiện, để công cụ lập chỉ mục ngoài chuỗi nối được.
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
