# StudentFund

English · [繁體中文](README.md)

StudentFund is a local testnet MVP for student tuition fundraising. A single Solidity contract manages the General Education Fund and individual student campaigns. The React app reads on-chain data, and administrators, donors, and schools sign transactions with MetaMask. Student applications, document reviews, and student top-ups use fictional data.

## Getting started

Use Node.js 24 LTS (minimum 22.13), npm, and the MetaMask browser extension. If PowerShell blocks `npm.ps1`, use `npm.cmd` in the commands below.

From the project root, install dependencies and run the contract tests.

```bash
npm ci
npm test
```

Start the Hardhat node in your first terminal and leave it running.

```bash
npm run node
```

Deploy the contract and start the React app in a second terminal.

```bash
npm run deploy
npm run dev
```

Open [StudentFund](http://127.0.0.1:5173). The deploy command saves the contract address, deployment block, and demo wallet addresses for the frontend. If you restart the Hardhat node, deploy again and refresh the page. Both services bind to `127.0.0.1`.

### MetaMask test wallets

Use a dedicated test browser profile. In MetaMask, import the private keys printed for the three accounts below in the Hardhat terminal. These publicly known Hardhat keys are for local testing only.

| Hardhat account | Role | Demo actions |
| --- | --- | --- |
| `#0` | Administrator | Review demo applications, create campaigns, allocate fund subsidies, and settle campaigns |
| `#1` | Donor | Donate to the General Education Fund and individual campaigns |
| `#2` | Designated school | Record simulated top-ups, approve or reject eligibility, and receive payouts |

Select **Connect MetaMask** (`連接 MetaMask`) and grant the site access to the three test accounts. MetaMask prompts you to add or switch to the local network. You can also add the network manually using these settings.

| Setting | Value |
| --- | --- |
| Network name | StudentFund Local |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | `ETH` |

Switch accounts in MetaMask during the demo. The app header shows the current wallet address and role. Available actions update when you switch accounts. The app uses Traditional Chinese, so the walkthrough includes the button labels you will see on screen.

## Demo walkthrough

### Settle a partially subsidized campaign

This example covers `10 test ETH` of tuition with `7` in donations, `2` in subsidies, and a simulated `1` top-up. The school receives `9 test ETH` on-chain.

1. As donor `#1`, give `3 test ETH` to the General Education Fund using **Donate to the fund** (`捐給教育基金`). The available fund balance becomes `3`, even before the first campaign exists.
2. As administrator `#0`, open **Admin workspace** (`管理工作台`), select the sample campaign for Lin (`林同學學費募款`), and choose **Approve application** (`核准申請`). Keep the default school wallet `#2`, tuition target of `10`, fundraising period of `30` minutes, and verification period of `60` minutes. Choose **Create on-chain campaign** (`建立鏈上專案`) and note the campaign ID from the receipt.
3. As donor `#1`, give `7 test ETH` to the campaign using **Donate to this campaign** (`捐給此專案`). The unsettled campaign donations increase by `7`. The app explains that donations from an unsuccessful campaign are credited to the General Education Fund at settlement.
4. In a third terminal, run `npm run demo:time -- close 1`. Replace `1` with the campaign ID from the receipt. The command mines a block at the fundraising deadline if the chain has yet to reach it. The campaign enters school verification (`校方審核中`).
5. As administrator `#0`, enter `2 test ETH` and choose **Record fund allocation** (`記錄基金分配`). The available fund balance is now `1`, the reserved subsidy is `2`, and the remaining tuition shortfall is `1`.
6. As school `#2`, select **Simulate receipt of a student top-up** (`模擬校方收到學生補款`), then choose **Record simulated top-up** (`記錄模擬補款`). The transaction carries `0 ETH` in value and uses local test gas. The contract records a simulated top-up of `1 test ETH`, and the remaining shortfall becomes `0`.
7. As school `#2`, select **Reviewed demo enrollment and payment documents** (`已查閱示範學籍與繳費文件`) and choose **Approve eligibility** (`核准資格`). Switch to administrator `#0` and choose **Settle campaign** (`結案專案`). The receipt shows a payout of `9 test ETH`. The fund still has `1 test ETH` available, while the reserved subsidy and unsettled campaign donations both fall to zero.

### Zero subsidy, rejection, and expiry

- To demo zero subsidy, create another campaign with a target of `10 test ETH`, donate `7`, and advance to the fundraising deadline. As administrator, record a subsidy of `0`. **Fund allocation decision** (`基金分配決定`) shows **Recorded** (`已記錄`), and **Remaining tuition shortfall** (`剩餘學費缺口`) shows `3 test ETH`.
- To demo rejection, switch to the designated school and select **Reject eligibility** (`駁回資格`) during the verification period. The school can reject a campaign before the administrator records an allocation or while a shortfall remains. Settle as administrator and check how much the receipt credits to the fund and releases from reserve.
- To demo expiry, leave eligibility undecided and run `npm run demo:time -- verify 2`, replacing `2` with the campaign ID. Settle as administrator. The campaign donations are credited to the fund, and any reserved subsidy becomes available again. Advancing time affects deadlines for all campaigns on the local chain.

## Contract behavior

- The contract accounts in wei and tracks the available fund balance, reserved subsidies, and unsettled campaign donations independently. It updates the settlement status and balances before sending ETH. A failed payout reverts the entire transaction.
- Donations to a campaign close at the fundraising deadline. During verification, the administrator can allocate a subsidy and the school can record a top-up or decide eligibility when the applicable conditions are met. An undecided campaign can be settled at the verification deadline. Approval remains valid for settlement after that deadline.
- The deployer is the administrator. Each campaign has a designated school wallet. A simulated top-up closes part of the tuition shortfall by recording an amount. The on-chain payout consists of donations and allocated subsidies held by the contract. A payout of `0` can still be recorded on a successfully settled campaign.
- The browser stores fictional applications and their corresponding campaign names. Other browsers can read and operate on the same on-chain campaigns by ID.

See the [Solidity contract](contracts/StudentFund.sol).

## Testing and verification

| Command | What it verifies |
| --- | --- |
| `npm test` | Runs 24 Solidity tests covering the 16 acceptance scenarios and additional checks for accounting, permissions, deadline boundaries, and repeated settlement. |
| `npm run build` | Compiles the contract, checks TypeScript types, and builds the React app. |
| `npm run test:browser` | Exercises wallet switching, transaction receipts, a `9 test ETH` payout, a `3 test ETH` shortfall after zero allocation, and the mobile layout. |

GitHub Actions runs the Solidity tests and frontend build on pushes to `main` and pull requests. For the browser test, install Google Chrome, start the frontend, and deploy a fresh contract. Playwright uses a simulated MetaMask interface and sends transactions through Hardhat's local test accounts. The test creates and settles two campaigns. Follow the walkthrough above to verify the actual MetaMask extension manually. [Solidity tests](test/StudentFund.t.sol) · [Browser test](test/browser/studentfund.smoke.mjs) · [CI workflow](.github/workflows/ci.yml)

The MVP targets the local test chain. At delivery, `npm audit --omit=dev` reported zero advisories. A full audit still reported an advisory for Zod 3 in Hardhat's development dependencies.
