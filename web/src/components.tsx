import { useState, type FormEvent, type ReactNode } from "react";
import { isAddress, parseEther, ZeroAddress } from "ethers";
import { eth, remaining, sameAddress, shortAddress, Status, type Campaign, type Snapshot, type WriteMethod } from "./chain";
import { applications, type Application, type DemoRecords } from "./demo";

export type Run = (label: string, method: WriteMethod, args: unknown[], applicationId?: string) => Promise<boolean>;

const time = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" });

function deadlineLabel(timestamp: bigint) {
  return timestamp <= 8_640_000_000_000n ? time.format(Number(timestamp) * 1000) : `Unix ${timestamp}`;
}

function amount(value: string, limit?: bigint, allowZero = false) {
  if (!/^\d+(?:\.\d{1,18})?$/.test(value.trim())) throw new Error("請輸入金額，最多可輸入 18 位小數。");
  const parsed = parseEther(value.trim());
  if (parsed === 0n && !allowZero) throw new Error("請輸入大於 0 的金額。");
  if (limit !== undefined && parsed > limit) throw new Error(`金額最多為 ${eth(limit)} test ETH。`);
  return parsed;
}

export function Money({ value }: { value?: bigint }) {
  return <span className="money">{value === undefined ? "—" : eth(value)} <small>test ETH</small></span>;
}

export function AmountForm({ label, action, limit, allowZero = false, disabled, hint, onSubmit }: {
  label: string; action: string; limit?: bigint; allowZero?: boolean; disabled: boolean; hint?: string;
  onSubmit: (value: bigint) => Promise<boolean>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  async function handle(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      if (await onSubmit(amount(value, limit, allowZero))) setValue("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "金額格式無效。");
    }
  }
  return <form onSubmit={handle} className="amount-form">
    <label>{label}<span className="input-unit"><input aria-label={label} inputMode="decimal" value={value} onChange={(event) => {
      setValue(event.target.value); setError("");
    }} placeholder={allowZero ? "例如 0 或 2" : "0.00"} required disabled={disabled} /><span aria-hidden="true">test ETH</span></span></label>
    {hint && <p className="help">{hint}</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <button className="button primary" disabled={disabled}>{action}</button>
  </form>;
}

export function campaignPhase(campaign: Campaign, timestamp: bigint) {
  switch (campaign.status) {
    case Status.Approved: return { text: "已核准・待結案", tone: "green" };
    case Status.Rejected: return { text: "已駁回・待結案", tone: "red" };
    case Status.Paid: return { text: "已撥款", tone: "green" };
    case Status.Reallocated: return { text: "已結案・轉入基金", tone: "neutral" };
    default:
      if (timestamp < campaign.fundraisingDeadline) return { text: "募款中", tone: "green" };
      if (timestamp < campaign.verificationDeadline) return { text: "校方審核中", tone: "amber" };
      return { text: "審核逾期・待結案", tone: "red" };
  }
}

export function StatusPill({ text, tone }: { text: string; tone: string }) {
  return <span className={`status-pill ${tone}`}><span aria-hidden="true" />{text}</span>;
}

export function CampaignRow({ campaign, snapshot, title, selected, onClick }: {
  campaign: Campaign; snapshot: Snapshot; title: string; selected: boolean; onClick: () => void;
}) {
  const percent = Number((campaign.tuitionTarget - remaining(campaign)) * 100n / campaign.tuitionTarget);
  return <button type="button" className={`campaign-row ${selected ? "selected" : ""}`} aria-pressed={selected} onClick={onClick}>
    <span className="campaign-row-top"><span><span className="case-id">專案 #{campaign.id.toString()}</span><strong>{title}</strong></span>
      <StatusPill {...campaignPhase(campaign, snapshot.timestamp)} /></span>
    <span className="campaign-progress" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
    <span className="campaign-row-bottom"><span>已覆蓋 <b>{percent}%</b></span><span>學費目標 <b>{eth(campaign.tuitionTarget)} test ETH</b></span></span>
  </button>;
}

export function FundPanel({ snapshot, disabled, run, full = false }: {
  snapshot?: Snapshot; disabled: boolean; run: Run; full?: boolean;
}) {
  return <section className={`card fund-card ${full ? "fund-full" : ""}`} aria-labelledby="fund-title">
    <div className="section-top"><div className="fund-mark" aria-hidden="true">＋</div><h2 id="fund-title">教育基金</h2></div>
    <div className="fund-balance"><span className="muted">可用餘額</span><Money value={snapshot?.available} /></div>
    <dl className="metrics ledger"><div><dt>已保留的補助</dt><dd><Money value={snapshot?.reserved} /></dd></div>
      <div><dt>未結案的專案捐款</dt><dd><Money value={snapshot?.unsettled} /></dd></div></dl>
    <p className="help">基金隨時接受捐款，並在專案募款截止後補助學費缺口。</p>
    <AmountForm label="基金捐款金額" action="捐給教育基金" disabled={disabled}
      onSubmit={(value) => run("教育基金捐款", "donateToGeneralFund", [{ value }])} />
  </section>;
}

export function CampaignPanel({ campaign, snapshot, title, account, canWrite, busy, run }: {
  campaign: Campaign; snapshot: Snapshot; title: string; account?: string; canWrite: boolean; busy: boolean; run: Run;
}) {
  const [simulated, setSimulated] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const { id } = campaign;
  const shortfall = remaining(campaign);
  const fundraising = snapshot.timestamp < campaign.fundraisingDeadline;
  const verifying = !fundraising && snapshot.timestamp < campaign.verificationDeadline;
  const pending = campaign.status === Status.Pending;
  const settled = campaign.status === Status.Paid || campaign.status === Status.Reallocated;
  const admin = sameAddress(account, snapshot.admin);
  const university = sameAddress(account, campaign.universityWallet);
  const canSettle = !settled && !fundraising && (!pending || !verifying);
  const disabled = !canWrite || busy;
  const cap = snapshot.available < shortfall ? snapshot.available : shortfall;

  return <section className="card detail-card" aria-labelledby="detail-title">
    <div className="detail-heading"><div><p className="case-id">專案 #{id.toString()}</p><h2 id="detail-title">{title}</h2></div>
      <StatusPill {...campaignPhase(campaign, snapshot.timestamp)} /></div>
    <dl className="metrics campaign-metrics">
      <div><dt>學費目標</dt><dd><Money value={campaign.tuitionTarget} /></dd></div>
      <div><dt>專案捐款</dt><dd><Money value={campaign.donations} /></dd></div>
      <div><dt>基金補助</dt><dd><Money value={campaign.allocatedAmount} /></dd></div>
      <div><dt>已確認補款</dt><dd><Money value={campaign.confirmedTopUp} /></dd></div>
      <div className="highlight"><dt>剩餘學費缺口</dt><dd><Money value={shortfall} /></dd></div>
      <div><dt>基金分配決定</dt><dd>{campaign.allocationRecorded ? "已記錄" : "未記錄"}</dd></div>
    </dl>
    <dl className="metrics details">
      <div><dt>募款截止</dt><dd>{deadlineLabel(campaign.fundraisingDeadline)}</dd></div>
      <div><dt>審核截止</dt><dd>{deadlineLabel(campaign.verificationDeadline)}</dd></div>
      <div><dt>指定學校錢包</dt><dd><code title={campaign.universityWallet}>{shortAddress(campaign.universityWallet)}</code></dd></div>
    </dl>

    {fundraising && shortfall > 0n && <section className="operation" aria-label="專案捐款">
      <h3>支持這個學生</h3>
      <p className="help">專案若未成功結案，這筆捐款會轉入教育基金。</p>
      <AmountForm label="專案捐款金額" action="捐給此專案" limit={shortfall} disabled={disabled}
        onSubmit={(value) => run(`專案 #${id} 捐款`, "donateToCampaign", [id, { value }])} />
    </section>}

    {admin && verifying && pending && shortfall > 0n && !campaign.allocationRecorded && <section className="operation" aria-label="管理者分配基金">
      <h3>分配教育基金</h3>
      <AmountForm label="補助金額" action="記錄基金分配" limit={cap} allowZero disabled={disabled}
        hint={`可分配上限為 ${eth(cap)} test ETH。輸入 0 代表本案無補助。`}
        onSubmit={(value) => run(`專案 #${id} 分配基金`, "allocateGeneralFund", [id, value])} />
    </section>}

    {university && verifying && pending && <section className="operation" aria-label="校方審核">
      <h3>校方審核</h3>
      {shortfall > 0n && !campaign.allocationRecorded && <p className="help">已知學費缺口為 {eth(shortfall)} test ETH。請等待管理者完成基金分配。</p>}
      {shortfall > 0n && campaign.allocationRecorded && <div className="receipt-box">
        <p><strong>示範補款收據</strong><span>SF-{id.toString()} · {eth(shortfall)} test ETH</span></p>
        <label className="check"><input type="checkbox" checked={simulated} onChange={(event) => setSimulated(event.target.checked)} />模擬校方收到學生補款</label>
        <button className="button secondary" type="button" disabled={disabled || !simulated}
          onClick={() => void run(`專案 #${id} 確認模擬補款`, "confirmTopUp", [id, shortfall])}>記錄模擬補款</button>
        <p className="help">這筆交易只記錄收據金額，交易附帶金額為 0 ETH。</p>
      </div>}
      <label className="check"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />已查閱示範學籍與繳費文件</label>
      <div className="actions">
        <button className="button primary" type="button" disabled={disabled || !reviewed || shortfall > 0n}
          onClick={() => void run(`專案 #${id} 核准資格`, "confirmEligibility", [id, true])}>核准資格</button>
        <button className="button outline danger" type="button" disabled={disabled}
          onClick={() => void run(`專案 #${id} 駁回資格`, "confirmEligibility", [id, false])}>駁回資格</button>
      </div>
    </section>}

    {admin && canSettle && <section className="operation" aria-label="管理者結案">
      <h3>結案</h3>
      <p className="help">{campaign.status === Status.Approved
        ? `將 ${eth(campaign.donations + campaign.allocatedAmount)} test ETH 撥至指定學校。`
        : `將 ${eth(campaign.donations)} test ETH 捐款轉入教育基金，並釋放 ${eth(campaign.allocatedAmount)} test ETH 補助。`}</p>
      <button className="button primary" type="button" disabled={disabled}
        onClick={() => void run(`專案 #${id} 結案`, "settleCampaign", [id])}>結案專案</button>
    </section>}
  </section>;
}

export function ApplicationPanel({ records, snapshot, busy, decide, run }: {
  records: DemoRecords; snapshot: Snapshot; busy: boolean;
  decide: (id: string, decision: "approved" | "rejected") => void; run: Run;
}) {
  const [selected, setSelected] = useState<Application>(applications[0]);
  const record = records[selected.id];
  return <div className="application-grid">
    <section className="card application-list" aria-labelledby="inbox-title"><h2 id="inbox-title">示範申請</h2>
      {applications.map((application) => <button key={application.id} className={`application-row ${application.id === selected.id ? "selected" : ""}`}
        type="button" aria-pressed={application.id === selected.id} onClick={() => setSelected(application)}><strong>{application.title}</strong>
        <span>{records[application.id]?.campaignId ? "已建立募款" : records[application.id]?.decision === "approved" ? "已核准" : records[application.id]?.decision === "rejected" ? "已退回" : "待審核"}</span></button>)}
    </section>
    <section className="card detail-card" aria-labelledby="application-title">
      <p className="case-id">{selected.id.toUpperCase()} · 模擬申請</p><h2 id="application-title">{selected.title}</h2>
      <p>{selected.school}。{selected.purpose}</p>
      <ul className="file-list"><li>學籍證明 <span>示範文件</span></li><li>學費繳費單 <span>示範文件</span></li></ul>
      {!record && <div className="actions"><button className="button primary" type="button" disabled={busy}
        onClick={() => decide(selected.id, "approved")}>核准申請</button>
        <button className="button outline danger" type="button" disabled={busy} onClick={() => decide(selected.id, "rejected")}>退回申請</button></div>}
      {record?.decision === "rejected" && <p className="help">此示範申請已退回。</p>}
      {record?.campaignId && <p className="help">已建立鏈上專案 #{record.campaignId}。</p>}
      {record?.decision === "approved" && !record.campaignId && <CreateForm key={selected.id} snapshot={snapshot} busy={busy}
        onCreate={(args) => run("建立募款專案", "createCampaign", args, selected.id)} />}
    </section>
  </div>;
}

function CreateForm({ snapshot, busy, onCreate }: { snapshot: Snapshot; busy: boolean; onCreate: (args: unknown[]) => Promise<boolean> }) {
  const [error, setError] = useState("");
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const university = String(form.get("university")).trim();
      if (!isAddress(university) || sameAddress(university, ZeroAddress)) throw new Error("請輸入有效的學校錢包。");
      const tuition = amount(String(form.get("tuition")), (1n << 256n) - 1n);
      const deadline = (value: FormDataEntryValue | null) => {
        const minutes = Number(value);
        if (!Number.isSafeInteger(minutes) || minutes < 1) throw new Error("請以正整數分鐘設定期間。");
        return BigInt(minutes) * 60n;
      };
      const fundraisingDeadline = snapshot.timestamp + deadline(form.get("fundraising"));
      const verificationDeadline = fundraisingDeadline + deadline(form.get("verification"));
      await onCreate([university, tuition, fundraisingDeadline, verificationDeadline]);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "無法建立專案。");
    }
  }
  return <form className="create-form operation" onSubmit={handle}>
    <h3>建立募款專案</h3>
    <label>指定學校錢包<input name="university" defaultValue={snapshot.deployment.university} required spellCheck={false} disabled={busy} /></label>
    <label>完整學費目標（test ETH）<input name="tuition" defaultValue="10" inputMode="decimal" required disabled={busy} /></label>
    <div className="form-grid">
      <label>募款期間（分鐘）<input name="fundraising" type="number" defaultValue="30" min="1" required disabled={busy} /></label>
      <label>募款結束後的審核期間（分鐘）<input name="verification" type="number" defaultValue="60" min="1" required disabled={busy} /></label>
    </div>
    <p className="help">截止時間以目前鏈上區塊時間為起點。</p>
    {error && <p className="field-error" role="alert">{error}</p>}
    <button className="button primary" disabled={busy}>建立鏈上專案</button>
  </form>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty card"><div className="empty-mark" aria-hidden="true"><span /><span /><span /></div><h3>{title}</h3>
    <p>{children}</p></div>;
}
