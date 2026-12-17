# StudentFund

[English](https://github.com/hlcsg/StudentFund/blob/59f70d639438fb451b1972445c47b21135b5c38f/README.en.md)

StudentFund 是本機學費募款 MVP。單一 Solidity 合約管理教育基金與學生專案，React 可直接讀取鏈上資料，管理者、捐款人、學校透過 MetaMask 簽署交易。介面預設為英文。學生申請、文件審核與學生補款使用虛構資料。

## 啟動方式

需要 Node.js 24 LTS（最低 22.13）、npm 與瀏覽器版 MetaMask。Windows PowerShell 若限制執行 `npm.ps1`，請使用下方的 `npm.cmd` 等價指令。

### 一鍵啟動（Windows、macOS）

任選一種方式，會自動安裝套件、啟動本機鏈、部署合約、啟動前端並開啟瀏覽器：

| 方式 | 操作 |
| --- | --- |
| 雙擊（Windows） | 雙擊 `start.bat` |
| 雙擊（macOS） | 雙擊 `start.command`。首次若被系統擋下，請在檔案上按右鍵選「打開」 |
| 終端機 | `npm start` |

視窗保持開啟即可使用，按 `Ctrl+C` 會一起關閉所有服務。若 8545 埠已有 StudentFund 的本機鏈在執行，會沿用它並重新部署合約。若預設瀏覽器沒有 MetaMask，請改用有安裝的瀏覽器開啟畫面上顯示的網址。每次啟動全新的本機鏈後，請在 MetaMask 對三個測試帳戶執行 **Settings → Developer tools → Delete activity and nonce data**，否則交易會出現 `Nonce too high`。

### 手動啟動

```bash
npm ci
npm test
```

保留第一個終端機執行本機鏈，再於第二個終端機完成部署及啟動前端。

```bash
# 終端機一
npm run node
```

```bash
# 終端機二
npm run deploy
npm run dev
```

開啟 [StudentFund 本機頁面](http://127.0.0.1:5173)。`deploy` 會同步前端使用的合約地址、部署區塊與示範錢包。首次更新到支援申請去重的版本或重新啟動 Hardhat 節點後，請重新部署並重新整理頁面。新合約從空白帳本開始，不會匯入舊專案。所有節點及網頁服務綁定 `127.0.0.1`。

### 本機鏈時間

合約以區塊時間判定截止。新版 `npm run node` 在沒有交易時每 5 秒出一個區塊，有交易時立即出塊。前端每 5 秒讀取一次，專案內的 **Latest block time** 和截止時間都以瀏覽器時區顯示。一般情況下，跨過截止時間後約 10 秒內會更新，不需另外送交易。使用 `demo:time` 快轉後，鏈上時間可能早於現實時間抵達下一個截止點。

已在執行的舊節點須重新啟動才會套用定時出塊設定。停止舊節點會清除該次本機鏈的資料，請先完成進行中的展示，再重啟、重新部署並重新整理頁面。

### MetaMask 測試錢包

在專用測試瀏覽器設定檔開啟 MetaMask，匯入以下帳戶的私鑰。這些是 Hardhat 公開的測試帳戶，每個人的電腦都相同，只用於本機鏈，請勿在真實網路使用。使用 `npm start` 時，這些資料也會顯示在終端機。

| Hardhat 帳戶 | 角色 | 操作 | 地址與私鑰 |
| --- | --- | --- | --- |
| `#0` | 管理者 | 審核示範申請、建立募款、分配基金及結案 | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`<br>`0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80` |
| `#1` | 捐款人 | 捐給教育基金及個別專案 | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`<br>`0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d` |
| `#2` | 指定學校 | 記錄模擬補款、核准或駁回資格、接收撥款 | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC`<br>`0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a` |

在頁面選擇 **Connect MetaMask**，授權這三個測試帳戶。連線流程會提示切換或新增本機網路，也可以在 MetaMask 手動輸入以下資料。

| 設定 | 值 |
| --- | --- |
| 網路名稱 | StudentFund Local |
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| 貨幣符號 | `ETH` |

展示時在 MetaMask 切換帳戶。頁首會顯示目前角色與錢包地址，畫面上的可用操作會跟著更新。

## 展示步驟

### 部分補助與補款後撥款 9 test ETH

1. 用捐款人 `#1` 按 **Donate to the Fund**，捐 `3` test ETH 給教育基金。即使還沒有專案，基金也會顯示 `3`。
2. 切到管理者 `#0`，開啟 **Admin Workspace**，選 **Lin's Tuition Campaign** 並按 **Approve Application**。保留學校錢包 `#2`、學費目標 `10`、募款期間 `30` 分鐘與審核期間 `60` 分鐘，按 **Create Campaign**。收據會顯示新專案 ID，首次部署通常是 `#1`。
3. 切到捐款人 `#1`，按 **Donate to This Campaign**，在該專案捐 `7` test ETH。未結案的專案捐款會顯示 `7`。捐款時畫面會提示，未成功結案的款項將轉入教育基金。
4. 用第三個終端機執行 `npm run demo:time -- close 1`。`1` 請替換成收據中的專案 ID。幾秒內畫面會顯示 **In school review**。這個指令讓本機鏈出塊並將區塊時間快轉到募款截止。
5. 切到管理者 `#0`，輸入 `2` test ETH 並按 **Record Fund Allocation**。基金可用餘額變為 `1`，已保留補助變為 `2`，剩餘缺口為 `1`。
6. 切到學校 `#2`，勾選 **Simulate receiving the student top-up**，按 **Record Simulated Top-Up**。MetaMask 交易金額為 `0 ETH`，仍需付本機測試 gas。收據表示合約記錄了 `1` test ETH 的模擬補款，缺口歸零。
7. 勾選 **I reviewed the sample enrollment and payment documents**，按 **Approve Eligibility**。切回管理者 `#0` 並按 **Settle Campaign**。收據顯示撥款 `9` test ETH，教育基金仍可用 `1`，保留補助與未結案捐款都歸零。

### 零補助、駁回與逾期

- 建立另一個目標 `10` 的專案，捐 `7` 後快轉募款截止。用管理者記錄補助 `0`。**Fund allocation decision** 會顯示 **Recorded**，**Remaining tuition shortfall** 會顯示 `3 test ETH`。
- 校方可在募款截止後、審核截止前按 **Reject Eligibility**，即使基金分配尚未完成或仍有缺口。駁回後由管理者結案，檢查收據中的轉入基金捐款與釋放補助數額。
- 若校方在審核期間沒有決定，執行 `npm run demo:time -- verify <專案ID>`，再用管理者結案。基金收回該案捐款及原有保留補助。快轉會推進整條本機鏈，並影響其他專案的時限。

## 規則與驗證

- `contracts/StudentFund.sol` 以 wei 精確記帳，並分別記錄可用教育基金、已保留補助、未結案捐款。合約發送 ETH 前先更新結案狀態與內部帳本，失敗時整筆交易回滾。
- 募款截止前可捐款，從募款截止起可分配基金、確認補款或決定資格，審核截止當下可結案逾期專案。已核准的專案可在審核截止後撥款。
- 管理者由部署者擔任，每案由管理者指定一個學校錢包。結案撥款金額等於合約為該案持有的捐款與補助。若實際持有金額為 0，結案仍會記錄成功及 0 撥款。
- 學生資料、文件與建案前的審核決定留在鏈下，尚未建案的審核狀態只存在目前瀏覽器。前端透過 `createCampaignForApplication` 把虛構申請編號的雜湊與專案 ID 綁定。同一部署的其他瀏覽器可讀取對應專案，每個申請代碼只能建案一次，結案後仍有效。規格原有的四參數 `createCampaign` 保留給無申請代碼的直接呼叫，無法辨識學生身分或防止使用不同代碼重複申請。

`npm test` 執行 26 項 Solidity 測試，涵蓋規格的 16 組驗收情境與額外的建案去重、帳本、權限、時間邊界及重複結案檢查。`npm run build` 執行合約編譯、TypeScript 型別檢查和前端建置。GitHub Actions 對推送與 PR 執行這兩道檢查。

安裝 Google Chrome 後，可在全新部署且前端運作時執行 `npm run test:browser`。Playwright 以模擬 MetaMask 介面切換錢包，交易由本機 Hardhat 節點的測試帳戶送出。測試會建立並結案三筆專案，驗證跨瀏覽器防重複建案、撥款 `9 test ETH`、零補助後的 `3 test ETH` 缺口、款項退回基金、全額募得 `10 test ETH` 時顯示 **Not required** 及手機版面。手動驗證實體 MetaMask 擴充功能時，依上方展示步驟操作。

| 驗收主題 | 驗證位置 |
| --- | --- |
| 全額募得、基金補足、模擬補款及零分配 | `testFullDonations…`、`testSubsidyCovers…`、`testSimulatedTopUp…`、`testZeroAllocation…`，以及上方前端展示 |
| 駁回、審核逾期、尚未分配及基金回收再分配 | `testRejectionReturns…`、`testExpiryReturns…`、`testEarlyRejection…`、`testExpiryBeforeAllocation…`、`testReallocatedDonations…` |
| 角色、截止時間、金額上限、單次決定與重複結案 | `testWrongUniversity…`、`testUnauthorizedSettlement…`、`testDonationExceeding…`、`testAllocationRejects…`、`testRequiresExactSingleTopUp…`、`testCannotSettle…`、`testAllMutationsRejectSettledCampaign` |
| 建案前捐基金、建案輸入、轉帳失敗與延後撥款 | `testGeneralFundAccepts…`、`testCreateValidates…`、`testUniversityTransferRevert…`、`testApprovalBeforeVerificationEnds…` |

本專案的合約、錢包與交易流程以本機測試鏈為範圍。

本次 `npm audit --omit=dev` 為零警示。完整稽核仍列出 Hardhat 開發工具所依賴的 Zod 3 警示。
