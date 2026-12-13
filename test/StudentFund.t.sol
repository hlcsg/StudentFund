// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.39;

import {StudentFund} from "../contracts/StudentFund.sol";

interface Vm {
    function deal(address account, uint256 balance) external;
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function expectRevert(bytes4 selector) external;
    function expectRevert(bytes calldata data) external;
    function expectEmit(bool topic1, bool topic2, bool topic3, bool data, address emitter) external;
}

contract RejectingUniversity {
    function approve(StudentFund fund, uint256 id) external {
        fund.confirmEligibility(id, true);
    }

    receive() external payable { revert(); }
}

contract StudentFundTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant UNIVERSITY = address(0x1001);
    address private constant DONOR = address(0x1002);
    uint256 private constant TARGET = 10 ether;
    StudentFund private fund;
    uint64 private close;
    uint64 private verify;

    event CampaignCreated(uint256 indexed campaignId, address indexed universityWallet,
        uint256 tuitionTarget, uint64 fundraisingDeadline, uint64 verificationDeadline);
    event CampaignSettled(uint256 indexed campaignId, StudentFund.Status outcome, uint256 payout,
        uint256 donationsCredited, uint256 subsidyReleased);

    function setUp() public {
        fund = new StudentFund();
        close = uint64(block.timestamp + 100);
        verify = close + 100;
        vm.deal(DONOR, 100 ether);
        vm.deal(UNIVERSITY, 0);
    }

    function testApplicationKeyCannotBeReusedEvenAfterSettlement() public {
        bytes32 key = keccak256("sf-101");
        uint256 id = fund.createCampaignForApplication(key, UNIVERSITY, TARGET, close, verify);
        require(fund.campaignForApplication(key) == id && id == 1);
        vm.warp(close);
        _decide(id, false);
        fund.settleCampaign(id);
        vm.expectRevert(abi.encodeWithSelector(StudentFund.ApplicationAlreadyLinked.selector, id));
        fund.createCampaignForApplication(key, DONOR, 2 ether, verify, verify + 100);
        require(fund.campaignCount() == 1 && fund.campaignForApplication(key) == id);
        require(fund.createCampaignForApplication(keccak256("sf-102"), UNIVERSITY, TARGET, verify, verify + 100) == 2);
    }

    function testOnlyValidAdminCreationConsumesApplicationKey() public {
        bytes32 key = keccak256("sf-101");
        vm.expectRevert(StudentFund.InvalidApplicationKey.selector);
        fund.createCampaignForApplication(bytes32(0), UNIVERSITY, TARGET, close, verify);
        vm.expectRevert(StudentFund.Unauthorized.selector);
        vm.prank(DONOR);
        fund.createCampaignForApplication(key, UNIVERSITY, TARGET, close, verify);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        fund.createCampaignForApplication(key, UNIVERSITY, 0, close, verify);
        require(fund.campaignForApplication(key) == 0 && fund.campaignCount() == 0);
        fund.createCampaignForApplication(key, UNIVERSITY, TARGET, close, verify);
        vm.expectRevert(abi.encodeWithSelector(StudentFund.ApplicationAlreadyLinked.selector, 1));
        fund.createCampaignForApplication(key, UNIVERSITY, TARGET, close, verify);
        require(fund.campaignCount() == 1);
    }

    function testFullDonationsPayTen() public {
        vm.expectEmit(true, true, false, true, address(fund));
        emit CampaignCreated(1, UNIVERSITY, TARGET, close, verify);
        uint256 id = _create(UNIVERSITY);
        _donate(id, 10 ether);
        vm.warp(close);
        _decide(id, true);
        _expectPayout(id, 10 ether);
        _ledger(0, 0, 0);
    }

    function testSubsidyCoversShortfallAndPaysTen() public {
        uint256 id = _sevenAndClose(4 ether);
        fund.allocateGeneralFund(id, 3 ether);
        _ledger(1 ether, 3 ether, 7 ether);
        _decide(id, true);
        _expectPayout(id, 10 ether);
        _ledger(1 ether, 0, 0);
    }

    function testSimulatedTopUpCountsAndOnlyNineIsTransferred() public {
        uint256 id = _sevenAndClose(3 ether);
        fund.allocateGeneralFund(id, 2 ether);
        vm.prank(UNIVERSITY);
        fund.confirmTopUp(id, 1 ether);
        StudentFund.Campaign memory item = fund.getCampaign(id);
        require(item.confirmedTopUp == 1 ether && item.status == StudentFund.Status.Pending);
        require(UNIVERSITY.balance == 0);
        _ledger(1 ether, 2 ether, 7 ether);
        _decide(id, true);
        _expectPayout(id, 9 ether);
        _ledger(1 ether, 0, 0);
    }

    function testZeroAllocationLeavesThreeEtherShortfall() public {
        uint256 id = _sevenAndClose(0);
        fund.allocateGeneralFund(id, 0);
        StudentFund.Campaign memory item = fund.getCampaign(id);
        require(item.allocationRecorded && item.allocatedAmount == 0 && item.confirmedTopUp == 0);
        require(item.tuitionTarget - item.donations - item.allocatedAmount == 3 ether);
        _ledger(0, 0, 7 ether);
    }

    function testRejectionReturnsDonationsAndReservedSubsidy() public {
        uint256 id = _sevenAndClose(2 ether);
        fund.allocateGeneralFund(id, 2 ether);
        _decide(id, false);
        _expectReallocation(id, 2 ether);
        _ledger(9 ether, 0, 0);
    }

    function testExpiryReturnsDonationsAndReservedSubsidy() public {
        uint256 id = _sevenAndClose(2 ether);
        fund.allocateGeneralFund(id, 2 ether);
        vm.warp(verify);
        _expectReallocation(id, 2 ether);
        _ledger(9 ether, 0, 0);
    }

    function testWrongUniversityCannotApprove() public {
        uint256 id = _sevenAndClose(0);
        vm.expectRevert(StudentFund.Unauthorized.selector);
        vm.prank(DONOR);
        fund.confirmEligibility(id, true);
    }

    function testCannotSettleWhileFundraisingOrVerificationIsPending() public {
        uint256 id = _create(UNIVERSITY);
        vm.expectRevert(StudentFund.SettlementUnavailable.selector);
        fund.settleCampaign(id);
        vm.warp(verify - 1);
        vm.expectRevert(StudentFund.SettlementUnavailable.selector);
        fund.settleCampaign(id);
    }

    function testAllMutationsRejectSettledCampaign() public {
        uint256 id = _sevenAndClose(0);
        _decide(id, false);
        fund.settleCampaign(id);
        vm.expectRevert(StudentFund.AlreadySettled.selector);
        fund.settleCampaign(id);
        vm.expectRevert(StudentFund.AlreadySettled.selector);
        vm.prank(DONOR);
        fund.donateToCampaign{value: 1 ether}(id);
        vm.expectRevert(StudentFund.AlreadySettled.selector);
        fund.allocateGeneralFund(id, 0);
        vm.expectRevert(StudentFund.AlreadySettled.selector);
        vm.prank(UNIVERSITY);
        fund.confirmTopUp(id, 3 ether);
        vm.expectRevert(StudentFund.AlreadySettled.selector);
        _decide(id, false);
    }

    function testDonationExceedingRemainingTargetOrAtCloseIsRejected() public {
        uint256 id = _create(UNIVERSITY);
        _donate(id, 7 ether);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        _donate(id, 3 ether + 1);
        vm.warp(close);
        vm.expectRevert(StudentFund.FundraisingClosed.selector);
        _donate(id, 1 ether);
        _ledger(0, 0, 7 ether);
    }

    function testAllocationRejectsInsufficientBalanceOverShortfallAndRepeat() public {
        uint256 id = _sevenAndClose(2 ether);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        fund.allocateGeneralFund(id, 3 ether);
        _donateGeneral(3 ether);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        fund.allocateGeneralFund(id, 3 ether + 1);
        fund.allocateGeneralFund(id, 0);
        vm.expectRevert(StudentFund.AllocationAlreadyRecorded.selector);
        fund.allocateGeneralFund(id, 1 ether);
    }

    function testReservedMoneyCannotBeAllocatedAgain() public {
        uint256 id = _create(UNIVERSITY);
        uint256 other = _sevenAndClose(2 ether);
        fund.allocateGeneralFund(id, 2 ether);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        fund.allocateGeneralFund(other, 1);
        _ledger(0, 2 ether, 7 ether);
    }

    function testRequiresExactSingleTopUpAndCompleteFundingForApproval() public {
        uint256 id = _sevenAndClose(0);
        vm.expectRevert(StudentFund.IncompleteFunding.selector);
        _decide(id, true);
        vm.expectRevert(StudentFund.AllocationRequired.selector);
        _topUp(id, 3 ether);
        fund.allocateGeneralFund(id, 0);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        _topUp(id, 3 ether - 1);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        _topUp(id, 3 ether + 1);
        _topUp(id, 3 ether);
        vm.expectRevert(StudentFund.TopUpAlreadyRecorded.selector);
        _topUp(id, 3 ether);
        _decide(id, true);
        vm.expectRevert(StudentFund.DecisionAlreadyRecorded.selector);
        _decide(id, false);
    }

    function testEarlyRejectionBeforeAllocationCreditsDonations() public {
        uint256 id = _sevenAndClose(0);
        _decide(id, false);
        vm.expectRevert(StudentFund.DecisionAlreadyRecorded.selector);
        fund.allocateGeneralFund(id, 0);
        _expectReallocation(id, 0);
        _ledger(7 ether, 0, 0);
    }

    function testExpiryBeforeAllocationCreditsDonations() public {
        uint256 id = _sevenAndClose(0);
        vm.warp(verify);
        _expectReallocation(id, 0);
        _ledger(7 ether, 0, 0);
    }

    function testGeneralFundAcceptsDonationsBeforeAnyCampaign() public {
        require(fund.campaignCount() == 0);
        _donateGeneral(2 ether);
        _ledger(2 ether, 0, 0);
    }

    function testReallocatedDonationsCanFundAnotherCampaign() public {
        uint256 next = _create(UNIVERSITY);
        _donate(next, 7 ether);
        uint256 failed = _sevenAndClose(0);
        _decide(failed, false);
        fund.settleCampaign(failed);
        fund.allocateGeneralFund(next, 3 ether);
        _decide(next, true);
        _expectPayout(next, 10 ether);
        _ledger(4 ether, 0, 0);
    }

    function testCreateValidatesInputsAndAdmin() public {
        vm.expectRevert(StudentFund.InvalidUniversity.selector);
        _create(address(0));
        vm.expectRevert(StudentFund.InvalidDeadline.selector);
        fund.createCampaign(UNIVERSITY, TARGET, uint64(block.timestamp), verify);
        vm.expectRevert(StudentFund.InvalidDeadline.selector);
        fund.createCampaign(UNIVERSITY, TARGET, close, close);
        vm.expectRevert(StudentFund.InvalidAmount.selector);
        fund.createCampaign(UNIVERSITY, 0, close, verify);
        vm.expectRevert(StudentFund.Unauthorized.selector);
        vm.prank(DONOR);
        _create(UNIVERSITY);
        require(fund.campaignCount() == 0);
    }

    function testUnauthorizedSettlementRejected() public {
        uint256 id = _sevenAndClose(0);
        _decide(id, false);
        vm.expectRevert(StudentFund.Unauthorized.selector);
        vm.prank(UNIVERSITY);
        fund.settleCampaign(id);
    }

    function testUniversityTransferRevertRollsBackStatusAndEveryBalance() public {
        RejectingUniversity school = new RejectingUniversity();
        uint256 id = _create(address(school));
        _donateGeneral(5 ether);
        _donate(id, 7 ether);
        vm.warp(close);
        fund.allocateGeneralFund(id, 3 ether);
        school.approve(fund, id);
        vm.expectRevert(StudentFund.UniversityTransferFailed.selector);
        fund.settleCampaign(id);
        require(fund.getCampaign(id).status == StudentFund.Status.Approved);
        require(address(school).balance == 0);
        _ledger(2 ether, 3 ether, 7 ether);
    }

    function testApprovalBeforeVerificationEndsCanBePaidAfterDeadline() public {
        uint256 id = _create(UNIVERSITY);
        _donate(id, TARGET);
        vm.warp(verify - 1);
        _decide(id, true);
        vm.warp(verify + 1);
        _expectPayout(id, TARGET);
    }

    function testVerificationExactTimeBoundaries() public {
        uint256 id = _create(UNIVERSITY);
        vm.warp(close - 1);
        _donate(id, 1);
        vm.expectRevert(StudentFund.OutsideVerificationWindow.selector);
        fund.allocateGeneralFund(id, 0);
        vm.expectRevert(StudentFund.OutsideVerificationWindow.selector);
        _decide(id, false);
        vm.warp(close);
        fund.allocateGeneralFund(id, 0);
        vm.warp(verify);
        vm.expectRevert(StudentFund.OutsideVerificationWindow.selector);
        _topUp(id, TARGET - 1);
        vm.expectRevert(StudentFund.OutsideVerificationWindow.selector);
        _decide(id, false);
        fund.settleCampaign(id);
        _ledger(1, 0, 0);
    }

    function testInvalidIdsRejectedByReadsAndWrites() public {
        bytes memory invalid = abi.encodeWithSelector(StudentFund.InvalidCampaign.selector, 1);
        vm.expectRevert(invalid);
        fund.getCampaign(1);
        vm.expectRevert(invalid);
        _donate(1, 1);
        vm.expectRevert(invalid);
        fund.allocateGeneralFund(1, 0);
        vm.expectRevert(invalid);
        _topUp(1, 1);
        vm.expectRevert(invalid);
        _decide(1, false);
        vm.expectRevert(invalid);
        fund.settleCampaign(1);
    }

    function testFuzzLedgerAndPayoutExcludeTopUp(uint96 gift, uint96 subsidyAmount) public {
        uint256 donations = uint256(gift) % TARGET;
        uint256 subsidy = uint256(subsidyAmount) % (TARGET - donations + 1);
        uint256 id = _create(UNIVERSITY);
        _donateGeneral(TARGET);
        if (donations != 0) _donate(id, donations);
        vm.warp(close);
        fund.allocateGeneralFund(id, subsidy);
        uint256 topUp = TARGET - donations - subsidy;
        if (topUp != 0) _topUp(id, topUp);
        _ledger(TARGET - subsidy, subsidy, donations);
        _decide(id, true);
        _expectPayout(id, donations + subsidy);
        _ledger(TARGET - subsidy, 0, 0);
    }

    function _create(address school) private returns (uint256) {
        return fund.createCampaign(school, TARGET, close, verify);
    }

    function _sevenAndClose(uint256 general) private returns (uint256 id) {
        id = _create(UNIVERSITY);
        if (general != 0) _donateGeneral(general);
        _donate(id, 7 ether);
        vm.warp(close);
    }

    function _donateGeneral(uint256 amount) private {
        vm.prank(DONOR);
        fund.donateToGeneralFund{value: amount}();
    }

    function _donate(uint256 id, uint256 amount) private {
        vm.prank(DONOR);
        fund.donateToCampaign{value: amount}(id);
    }

    function _decide(uint256 id, bool approved) private {
        vm.prank(UNIVERSITY);
        fund.confirmEligibility(id, approved);
    }

    function _topUp(uint256 id, uint256 amount) private {
        vm.prank(UNIVERSITY);
        fund.confirmTopUp(id, amount);
    }

    function _expectPayout(uint256 id, uint256 payout) private {
        uint256 before = UNIVERSITY.balance;
        vm.expectEmit(true, false, false, true, address(fund));
        emit CampaignSettled(id, StudentFund.Status.Paid, payout, 0, 0);
        fund.settleCampaign(id);
        require(UNIVERSITY.balance == before + payout);
        require(fund.getCampaign(id).status == StudentFund.Status.Paid);
    }

    function _expectReallocation(uint256 id, uint256 subsidy) private {
        vm.expectEmit(true, false, false, true, address(fund));
        emit CampaignSettled(id, StudentFund.Status.Reallocated, 0, 7 ether, subsidy);
        fund.settleCampaign(id);
        require(UNIVERSITY.balance == 0);
        require(fund.getCampaign(id).status == StudentFund.Status.Reallocated);
    }

    function _ledger(uint256 available, uint256 reserved, uint256 unsettled) private view {
        require(fund.generalFundAvailable() == available, "available");
        require(fund.reservedSubsidies() == reserved, "reserved");
        require(fund.unsettledDonations() == unsettled, "unsettled");
        require(address(fund).balance == available + reserved + unsettled, "balance");
    }
}
