// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

/// @title Chính sách truy cập dữ liệu VNChain
/// @notice Ghi lại bên xác minh nào được đọc trường danh tính nào của một chủ thể, và đến khi nào.
/// @dev Chính sách do backend (OPERATOR_ROLE) ghi sau khi chủ thể đồng ý ngoài chuỗi.
///      Các trường là mặt nạ bit theo `Field`, ví dụ (1 << uint8(Field.FullName)) | (1 << uint8(Field.Dob)).
contract DataAccessControl is Initializable, AccessControlUpgradeable, UUPSUpgradeable {
    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");

    enum Field { FullName, Dob, Gender, Hometown, Address, Nationality, CccdNumber, CccdExpiry, KycStatus, KycScore }

    uint16 public constant ALL_FIELDS = uint16((1 << (uint8(type(Field).max) + 1)) - 1);

    /// @dev Chiếm một ô lưu trữ.
    struct Policy {
        uint16 fields;
        uint64 grantedAt;
        uint64 expiresAt; // 0 = không bao giờ hết hạn
        bool active;
    }

    mapping(bytes32 policyKey => Policy) private _policies;
    mapping(bytes32 subjectKey => string[]) private _subjectVerifiers;
    mapping(bytes32 policyKey => bool) private _listed;

    event AccessGranted(
        string indexed subjectDID, string indexed verifierDID, uint16 fields, string purpose, uint64 expiresAt
    );
    event AccessRevoked(string indexed subjectDID, string indexed verifierDID);

    error EmptyDID();
    error InvalidFields();
    error ExpiryInPast();
    error PolicyNotActive();

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address admin, address operator) external initializer {
        __AccessControl_init();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, operator);
    }

    function grantAccess(
        string calldata subjectDID,
        string calldata verifierDID,
        uint16 fields,
        string calldata purpose,
        uint64 expiresAt
    ) external onlyRole(OPERATOR_ROLE) {
        if (bytes(subjectDID).length == 0 || bytes(verifierDID).length == 0) revert EmptyDID();
        if (fields == 0 || fields & ~ALL_FIELDS != 0) revert InvalidFields();
        if (expiresAt != 0 && expiresAt <= block.timestamp) revert ExpiryInPast();

        bytes32 key = _policyKey(subjectDID, verifierDID);
        _policies[key] = Policy({fields: fields, grantedAt: uint64(block.timestamp), expiresAt: expiresAt, active: true});
        if (!_listed[key]) {
            _listed[key] = true;
            _subjectVerifiers[keccak256(bytes(subjectDID))].push(verifierDID);
        }

        emit AccessGranted(subjectDID, verifierDID, fields, purpose, expiresAt);
    }

    function revokeAccess(string calldata subjectDID, string calldata verifierDID) external onlyRole(OPERATOR_ROLE) {
        Policy storage p = _policies[_policyKey(subjectDID, verifierDID)];
        if (!p.active) revert PolicyNotActive();
        p.active = false;
        emit AccessRevoked(subjectDID, verifierDID);
    }

    function hasAccess(string calldata subjectDID, string calldata verifierDID, Field field)
        external
        view
        returns (bool)
    {
        Policy memory p = _policies[_policyKey(subjectDID, verifierDID)];
        return _isLive(p) && (p.fields & (uint16(1) << uint8(field))) != 0;
    }

    /// @notice Phiên bản của bản cài đặt, tăng sau mỗi lần nâng cấp.
    function version() external pure returns (string memory) {
        return "1.1.0";
    }

    function getPolicy(string calldata subjectDID, string calldata verifierDID) external view returns (Policy memory) {
        return _policies[_policyKey(subjectDID, verifierDID)];
    }

    /// @return verifiers Các bên xác minh còn chính sách hiệu lực với chủ thể.
    /// @return fields Mặt nạ bit các trường được cấp cho từng bên.
    function getActiveVerifiers(string calldata subjectDID)
        external
        view
        returns (string[] memory verifiers, uint16[] memory fields)
    {
        string[] storage all = _subjectVerifiers[keccak256(bytes(subjectDID))];
        uint256 n = all.length;
        verifiers = new string[](n);
        fields = new uint16[](n);
        uint256 count;
        for (uint256 i; i < n; ++i) {
            Policy memory p = _policies[_policyKey(subjectDID, all[i])];
            if (_isLive(p)) {
                verifiers[count] = all[i];
                fields[count] = p.fields;
                ++count;
            }
        }
        // Thu nhỏ cả hai mảng về số chính sách còn hiệu lực (chỉ giảm độ dài).
        assembly ("memory-safe") {
            mstore(verifiers, count)
            mstore(fields, count)
        }
    }

    function _isLive(Policy memory p) private view returns (bool) {
        return p.active && (p.expiresAt == 0 || block.timestamp <= p.expiresAt);
    }

    function _policyKey(string memory subjectDID, string memory verifierDID) private pure returns (bytes32) {
        return keccak256(abi.encode(subjectDID, verifierDID));
    }

    function _authorizeUpgrade(address) internal override onlyRole(DEFAULT_ADMIN_ROLE) {}
}
