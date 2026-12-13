// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

/// @notice Holds test ETH for tuition campaigns and the General Education Fund.
contract StudentFund {
    enum Status { Pending, Approved, Rejected, Paid, Reallocated }

    struct Campaign {
        uint256 tuitionTarget;
        uint256 donations;
        bool allocationRecorded;
        uint256 allocatedAmount;
        uint256 confirmedTopUp;
        uint64 fundraisingDeadline;
        uint64 verificationDeadline;
        address universityWallet;
        Status status;
    }

    error Unauthorized();
    error InvalidCampaign(uint256 campaignId);
    error InvalidApplicationKey();
    error ApplicationAlreadyLinked(uint256 campaignId);
    error InvalidUniversity();
    error InvalidDeadline();
    error InvalidAmount();
    error FundraisingClosed();
    error OutsideVerificationWindow();
    error NoShortfall();
    error AllocationAlreadyRecorded();
    error AllocationRequired();
    error TopUpAlreadyRecorded();
    error DecisionAlreadyRecorded();
    error IncompleteFunding();
    error SettlementUnavailable();
    error AlreadySettled();
    error UniversityTransferFailed();

    event CampaignCreated(uint256 indexed campaignId, address indexed universityWallet,
        uint256 tuitionTarget, uint64 fundraisingDeadline, uint64 verificationDeadline);
    event GeneralFundDonation(address indexed donor, uint256 amount);
    event CampaignDonation(uint256 indexed campaignId, address indexed donor, uint256 amount);
    event GeneralFundAllocated(uint256 indexed campaignId, uint256 amount);
    event TopUpConfirmed(uint256 indexed campaignId, uint256 amount);
    event EligibilityConfirmed(uint256 indexed campaignId, bool approved);
    event CampaignSettled(uint256 indexed campaignId, Status outcome, uint256 payout,
        uint256 donationsCredited, uint256 subsidyReleased);

    address public immutable admin;
    uint256 public campaignCount;
    uint256 public generalFundAvailable;
    uint256 public reservedSubsidies;
    uint256 public unsettledDonations;
    mapping(uint256 => Campaign) private campaigns;
    mapping(bytes32 => uint256) public campaignForApplication;

    constructor() {
        admin = msg.sender;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert Unauthorized();
        _;
    }

    modifier openCampaign(uint256 campaignId) {
        Campaign storage campaign = _campaign(campaignId);
        if (campaign.status == Status.Paid || campaign.status == Status.Reallocated) revert AlreadySettled();
        _;
    }

    /// @notice Creates the on-chain campaign after an off-chain application approval.
    function createCampaign(address universityWallet, uint256 tuitionTarget,
        uint64 fundraisingDeadline, uint64 verificationDeadline) external onlyAdmin returns (uint256 campaignId)
    {
        return _createCampaign(universityWallet, tuitionTarget, fundraisingDeadline, verificationDeadline);
    }

    /// @notice Links an opaque off-chain application key exactly once, even across concurrent submissions.
    function createCampaignForApplication(bytes32 applicationKey, address universityWallet, uint256 tuitionTarget,
        uint64 fundraisingDeadline, uint64 verificationDeadline) external onlyAdmin returns (uint256 campaignId)
    {
        if (applicationKey == bytes32(0)) revert InvalidApplicationKey();
        uint256 existing = campaignForApplication[applicationKey];
        if (existing != 0) revert ApplicationAlreadyLinked(existing);
        campaignId = _createCampaign(universityWallet, tuitionTarget, fundraisingDeadline, verificationDeadline);
        campaignForApplication[applicationKey] = campaignId;
    }

    function _createCampaign(address universityWallet, uint256 tuitionTarget,
        uint64 fundraisingDeadline, uint64 verificationDeadline) private returns (uint256 campaignId)
    {
        if (universityWallet == address(0)) revert InvalidUniversity();
        if (tuitionTarget == 0) revert InvalidAmount();
        if (fundraisingDeadline <= block.timestamp || verificationDeadline <= fundraisingDeadline) {
            revert InvalidDeadline();
        }

        campaignId = ++campaignCount;
        Campaign storage campaign = campaigns[campaignId];
        campaign.tuitionTarget = tuitionTarget;
        campaign.fundraisingDeadline = fundraisingDeadline;
        campaign.verificationDeadline = verificationDeadline;
        campaign.universityWallet = universityWallet;
        emit CampaignCreated(campaignId, universityWallet, tuitionTarget, fundraisingDeadline, verificationDeadline);
    }

    function getCampaign(uint256 campaignId) external view returns (Campaign memory) {
        return _campaign(campaignId);
    }

    function donateToGeneralFund() external payable {
        if (msg.value == 0) revert InvalidAmount();
        generalFundAvailable += msg.value;
        emit GeneralFundDonation(msg.sender, msg.value);
    }

    function donateToCampaign(uint256 campaignId) external payable openCampaign(campaignId) {
        Campaign storage campaign = campaigns[campaignId];
        if (block.timestamp >= campaign.fundraisingDeadline) revert FundraisingClosed();
        if (msg.value == 0 || msg.value > campaign.tuitionTarget - campaign.donations) revert InvalidAmount();
        campaign.donations += msg.value;
        unsettledDonations += msg.value;
        emit CampaignDonation(campaignId, msg.sender, msg.value);
    }

    function allocateGeneralFund(uint256 campaignId, uint256 amount) external onlyAdmin openCampaign(campaignId) {
        Campaign storage campaign = campaigns[campaignId];
        _requirePendingVerification(campaign);
        if (campaign.allocationRecorded) revert AllocationAlreadyRecorded();
        uint256 shortfall = campaign.tuitionTarget - campaign.donations;
        if (shortfall == 0) revert NoShortfall();
        if (amount > shortfall || amount > generalFundAvailable) revert InvalidAmount();

        campaign.allocationRecorded = true;
        campaign.allocatedAmount = amount;
        generalFundAvailable -= amount;
        reservedSubsidies += amount;
        emit GeneralFundAllocated(campaignId, amount);
    }

    /// @notice Records a simulated receipt in wei without receiving any ETH.
    function confirmTopUp(uint256 campaignId, uint256 amount) external openCampaign(campaignId) {
        Campaign storage campaign = campaigns[campaignId];
        if (msg.sender != campaign.universityWallet) revert Unauthorized();
        _requirePendingVerification(campaign);
        if (!campaign.allocationRecorded) revert AllocationRequired();
        if (campaign.confirmedTopUp != 0) revert TopUpAlreadyRecorded();
        uint256 shortfall = campaign.tuitionTarget - campaign.donations - campaign.allocatedAmount;
        if (shortfall == 0) revert NoShortfall();
        if (amount != shortfall) revert InvalidAmount();

        campaign.confirmedTopUp = amount;
        emit TopUpConfirmed(campaignId, amount);
    }

    function confirmEligibility(uint256 campaignId, bool approved) external openCampaign(campaignId) {
        Campaign storage campaign = campaigns[campaignId];
        if (msg.sender != campaign.universityWallet) revert Unauthorized();
        _requirePendingVerification(campaign);
        if (approved && campaign.donations + campaign.allocatedAmount + campaign.confirmedTopUp < campaign.tuitionTarget) {
            revert IncompleteFunding();
        }
        campaign.status = approved ? Status.Approved : Status.Rejected;
        emit EligibilityConfirmed(campaignId, approved);
    }

    function settleCampaign(uint256 campaignId) external onlyAdmin openCampaign(campaignId) {
        Campaign storage campaign = campaigns[campaignId];
        Status decision = campaign.status;
        if (block.timestamp < campaign.fundraisingDeadline
            || (decision == Status.Pending && block.timestamp < campaign.verificationDeadline)) {
            revert SettlementUnavailable();
        }

        uint256 donations = campaign.donations;
        uint256 subsidy = campaign.allocatedAmount;
        unsettledDonations -= donations;
        reservedSubsidies -= subsidy;
        if (decision == Status.Approved) {
            campaign.status = Status.Paid;
            uint256 payout = donations + subsidy;
            if (payout != 0) {
                (bool success,) = campaign.universityWallet.call{value: payout}("");
                if (!success) revert UniversityTransferFailed();
            }
            emit CampaignSettled(campaignId, Status.Paid, payout, 0, 0);
        } else {
            campaign.status = Status.Reallocated;
            generalFundAvailable += donations + subsidy;
            emit CampaignSettled(campaignId, Status.Reallocated, 0, donations, subsidy);
        }
    }

    function _campaign(uint256 campaignId) private view returns (Campaign storage) {
        if (campaignId == 0 || campaignId > campaignCount) revert InvalidCampaign(campaignId);
        return campaigns[campaignId];
    }

    function _requirePendingVerification(Campaign storage campaign) private view {
        if (block.timestamp < campaign.fundraisingDeadline || block.timestamp >= campaign.verificationDeadline) {
            revert OutsideVerificationWindow();
        }
        if (campaign.status != Status.Pending) revert DecisionAlreadyRecorded();
    }
}
