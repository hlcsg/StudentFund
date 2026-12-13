import { useState, type FormEvent, type ReactNode } from "react";
import { isAddress, parseEther, ZeroAddress } from "ethers";
import { eth, remaining, sameAddress, shortAddress, Status, type Campaign, type Snapshot, type WriteMethod } from "./chain";
import { applicationKey, applications, type Application, type DemoRecords } from "./demo";

export type Run = (label: string, method: WriteMethod, args: unknown[]) => Promise<boolean>;

const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium" });

function BlockTime({ timestamp }: { timestamp: bigint }) {
  if (timestamp > 8_640_000_000_000n) return <>Unix {timestamp.toString()}</>;
  const date = new Date(Number(timestamp) * 1000);
  return <time dateTime={date.toISOString()}>{time.format(date)}</time>;
}

function amount(value: string, limit?: bigint, allowZero = false) {
  if (!/^\d+(?:\.\d{1,18})?$/.test(value.trim())) throw new Error("Enter an amount with up to 18 decimal places.");
  const parsed = parseEther(value.trim());
  if (parsed === 0n && !allowZero) throw new Error("Enter an amount greater than zero.");
  if (limit !== undefined && parsed > limit) throw new Error(`The maximum amount is ${eth(limit)} test ETH.`);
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
      setError(problem instanceof Error ? problem.message : "Enter a valid amount.");
    }
  }
  return <form onSubmit={handle} className="amount-form">
    <label>{label}<span className="input-unit"><input aria-label={label} inputMode="decimal" value={value} onChange={(event) => {
      setValue(event.target.value); setError("");
    }} placeholder={allowZero ? "e.g. 0 or 2" : "0.00"} required disabled={disabled} /><span aria-hidden="true">test ETH</span></span></label>
    {hint && <p className="help">{hint}</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <button className="button primary" disabled={disabled}>{action}</button>
  </form>;
}

export function campaignPhase(campaign: Campaign, timestamp: bigint) {
  switch (campaign.status) {
    case Status.Approved: return { text: "Approved · Ready to settle", tone: "green" };
    case Status.Rejected: return { text: "Rejected · Ready to settle", tone: "red" };
    case Status.Paid: return { text: "Paid out", tone: "green" };
    case Status.Reallocated: return { text: "Settled · Returned to fund", tone: "neutral" };
    default:
      if (timestamp < campaign.fundraisingDeadline) return { text: "Fundraising", tone: "green" };
      if (timestamp < campaign.verificationDeadline) return { text: "In school review", tone: "amber" };
      return { text: "Expired · Ready to settle", tone: "red" };
  }
}

function allocationStatus(campaign: Campaign, timestamp: bigint) {
  if (campaign.allocationRecorded) return "Recorded";
  if (campaign.donations === campaign.tuitionTarget) return "Not required";
  if (campaign.status !== Status.Pending || timestamp >= campaign.verificationDeadline) return "Closed without allocation";
  return "Pending";
}

export function StatusPill({ text, tone }: { text: string; tone: string }) {
  return <span className={`status-pill ${tone}`}><span aria-hidden="true" />{text}</span>;
}

export function CampaignRow({ campaign, snapshot, title, selected, onClick }: {
  campaign: Campaign; snapshot: Snapshot; title: string; selected: boolean; onClick: () => void;
}) {
  const percent = Number((campaign.tuitionTarget - remaining(campaign)) * 100n / campaign.tuitionTarget);
  const returned = campaign.status === Status.Reallocated;
  return <button type="button" className={`campaign-row ${selected ? "selected" : ""}`} aria-pressed={selected} onClick={onClick}>
    <span className="campaign-row-top"><span><span className="case-id">Campaign #{campaign.id.toString()}</span><strong>{title}</strong></span>
      <StatusPill {...campaignPhase(campaign, snapshot.timestamp)} /></span>
    {!returned && <span className="campaign-progress" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>}
    <span className="campaign-row-bottom">
      {returned ? <span>Donations returned <b>{eth(campaign.donations)} test ETH</b></span> : <span><b>{percent}%</b> covered</span>}
      <span>Tuition target <b>{eth(campaign.tuitionTarget)} test ETH</b></span>
    </span>
  </button>;
}

export function FundPanel({ snapshot, disabled, run, full = false }: {
  snapshot?: Snapshot; disabled: boolean; run: Run; full?: boolean;
}) {
  return <section className={`card fund-card ${full ? "fund-full" : ""}`} aria-labelledby="fund-title">
    <div className="section-top"><div className="fund-mark" aria-hidden="true">+</div><h2 id="fund-title">Education Fund</h2></div>
    <div className="fund-balance"><span className="muted">Available balance</span><Money value={snapshot?.available} /></div>
    <dl className="metrics ledger"><div><dt>Reserved subsidies</dt><dd><Money value={snapshot?.reserved} /></dd></div>
      <div><dt>Unsettled campaign donations</dt><dd><Money value={snapshot?.unsettled} /></dd></div></dl>
    <p className="help">The fund accepts donations at any time. Admins can use it to cover tuition shortfalls after fundraising closes.</p>
    <AmountForm label="Fund donation amount" action="Donate to the Fund" disabled={disabled}
      onSubmit={(value) => run("Education Fund donation", "donateToGeneralFund", [{ value }])} />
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
  const returned = campaign.status === Status.Reallocated;
  const settled = campaign.status === Status.Paid || returned;
  const admin = sameAddress(account, snapshot.admin);
  const university = sameAddress(account, campaign.universityWallet);
  const canSettle = !settled && !fundraising && (!pending || !verifying);
  const disabled = !canWrite || busy;
  const cap = snapshot.available < shortfall ? snapshot.available : shortfall;

  return <section className="card detail-card" aria-labelledby="detail-title">
    <div className="detail-heading"><div><p className="case-id">Campaign #{id.toString()}</p><h2 id="detail-title">{title}</h2></div>
      <StatusPill {...campaignPhase(campaign, snapshot.timestamp)} /></div>
    <dl className="metrics campaign-metrics">
      <div><dt>Tuition target</dt><dd><Money value={campaign.tuitionTarget} /></dd></div>
      <div><dt>{returned ? "Donations returned to fund" : "Campaign donations"}</dt><dd><Money value={campaign.donations} /></dd></div>
      <div><dt>{returned ? "Subsidy released" : "Fund subsidy"}</dt><dd><Money value={campaign.allocatedAmount} /></dd></div>
      <div><dt>Confirmed top-up</dt><dd><Money value={campaign.confirmedTopUp} /></dd></div>
      {!returned && <div className="highlight"><dt>Remaining tuition shortfall</dt><dd><Money value={shortfall} /></dd></div>}
      <div><dt>Fund allocation decision</dt><dd>{allocationStatus(campaign, snapshot.timestamp)}</dd></div>
    </dl>
    <dl className="metrics details">
      <div><dt>Fundraising deadline</dt><dd><BlockTime timestamp={campaign.fundraisingDeadline} /></dd></div>
      <div><dt>Review deadline</dt><dd><BlockTime timestamp={campaign.verificationDeadline} /></dd></div>
      <div><dt>Designated school wallet</dt><dd><code title={campaign.universityWallet}>{shortAddress(campaign.universityWallet)}</code></dd></div>
    </dl>
    {!settled && <p className="help">
      Latest block time: <BlockTime timestamp={snapshot.timestamp} />. Deadlines follow blockchain time.
      The local node mines a block every 5 seconds, even without transactions.
    </p>}

    {fundraising && shortfall > 0n && <section className="operation" aria-label="Campaign donation">
      <h3>Support This Student</h3>
      <p className="help">If the campaign is rejected or expires without approval, your donation goes to the Education Fund at settlement.</p>
      <AmountForm label="Campaign donation amount" action="Donate to This Campaign" limit={shortfall} disabled={disabled}
        onSubmit={(value) => run(`Donation to campaign #${id}`, "donateToCampaign", [id, { value }])} />
    </section>}

    {admin && verifying && pending && shortfall > 0n && !campaign.allocationRecorded && <section className="operation" aria-label="Fund allocation">
      <h3>Allocate an Education Fund Subsidy</h3>
      <AmountForm label="Subsidy amount" action="Record Fund Allocation" limit={cap} allowZero disabled={disabled}
        hint={`You can allocate up to ${eth(cap)} test ETH. Enter 0 if this campaign will receive no subsidy.`}
        onSubmit={(value) => run(`Fund allocation for campaign #${id}`, "allocateGeneralFund", [id, value])} />
    </section>}

    {university && verifying && pending && <section className="operation" aria-label="School review">
      <h3>School Review</h3>
      {shortfall > 0n && !campaign.allocationRecorded && <p className="help">The tuition shortfall is {eth(shortfall)} test ETH. An admin must record the fund allocation before the school can record a top-up.</p>}
      {shortfall > 0n && campaign.allocationRecorded && <div className="receipt-box">
        <p><strong>Sample top-up receipt</strong><span>SF-{id.toString()} · {eth(shortfall)} test ETH</span></p>
        <label className="check"><input type="checkbox" checked={simulated} onChange={(event) => setSimulated(event.target.checked)} />Simulate receiving the student top-up</label>
        <button className="button secondary" type="button" disabled={disabled || !simulated}
          onClick={() => void run(`Simulated top-up for campaign #${id}`, "confirmTopUp", [id, shortfall])}>Record Simulated Top-Up</button>
        <p className="help">This transaction records the receipt amount and sends 0 ETH.</p>
      </div>}
      <label className="check"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />I reviewed the sample enrollment and payment documents</label>
      <div className="actions">
        <button className="button primary" type="button" disabled={disabled || !reviewed || shortfall > 0n}
          onClick={() => void run(`Eligibility approval for campaign #${id}`, "confirmEligibility", [id, true])}>Approve Eligibility</button>
        <button className="button outline danger" type="button" disabled={disabled}
          onClick={() => void run(`Eligibility rejection for campaign #${id}`, "confirmEligibility", [id, false])}>Reject Eligibility</button>
      </div>
    </section>}

    {admin && canSettle && <section className="operation" aria-label="Campaign settlement">
      <h3>Settlement</h3>
      <p className="help">{campaign.status === Status.Approved
        ? `The school will receive ${eth(campaign.donations + campaign.allocatedAmount)} test ETH.`
        : `Settlement credits ${eth(campaign.donations)} test ETH in donations to the fund and releases ${eth(campaign.allocatedAmount)} test ETH in reserved subsidies.`}</p>
      <button className="button primary" type="button" disabled={disabled}
        onClick={() => void run(`Settlement for campaign #${id}`, "settleCampaign", [id])}>Settle Campaign</button>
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
    <section className="card application-list" aria-labelledby="inbox-title"><h2 id="inbox-title">Demo Applications</h2>
      {applications.map((application) => <button key={application.id} className={`application-row ${application.id === selected.id ? "selected" : ""}`}
        type="button" aria-pressed={application.id === selected.id} onClick={() => setSelected(application)}><strong>{application.title}</strong>
        <span>{records[application.id]?.campaignId ? "Campaign created" : records[application.id]?.decision === "approved" ? "Approved" : records[application.id]?.decision === "rejected" ? "Rejected" : "Awaiting review"}</span></button>)}
    </section>
    <section className="card detail-card" aria-labelledby="application-title">
      <p className="case-id">{selected.id.toUpperCase()} · Demo application</p><h2 id="application-title">{selected.title}</h2>
      <p>{selected.school}. {selected.purpose}</p>
      <ul className="file-list"><li>Proof of enrollment <span>Sample document</span></li><li>Tuition bill <span>Sample document</span></li></ul>
      {!record && <div className="actions"><button className="button primary" type="button" disabled={busy}
        onClick={() => decide(selected.id, "approved")}>Approve Application</button>
        <button className="button outline danger" type="button" disabled={busy} onClick={() => decide(selected.id, "rejected")}>Reject Application</button></div>}
      {record?.decision === "rejected" && <p className="help">This application was rejected.</p>}
      {record?.campaignId && <p className="help">Created campaign #{record.campaignId} on-chain.</p>}
      {record?.decision === "approved" && !record.campaignId && <CreateForm key={selected.id} snapshot={snapshot} busy={busy}
        onCreate={(args) => run("Campaign creation", "createCampaignForApplication", [applicationKey(selected.id), ...args])} />}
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
      if (!isAddress(university) || sameAddress(university, ZeroAddress)) throw new Error("Enter a valid school wallet address.");
      const tuition = amount(String(form.get("tuition")), (1n << 256n) - 1n);
      const deadline = (value: FormDataEntryValue | null) => {
        const minutes = Number(value);
        if (!Number.isSafeInteger(minutes) || minutes < 1) throw new Error("Enter a period of at least one whole minute.");
        return BigInt(minutes) * 60n;
      };
      const fundraisingDeadline = snapshot.timestamp + deadline(form.get("fundraising"));
      const verificationDeadline = fundraisingDeadline + deadline(form.get("verification"));
      await onCreate([university, tuition, fundraisingDeadline, verificationDeadline]);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not create the campaign.");
    }
  }
  return <form className="create-form operation" onSubmit={handle}>
    <h3>Create a Campaign</h3>
    <label>Designated school wallet<input name="university" defaultValue={snapshot.deployment.university} required spellCheck={false} disabled={busy} /></label>
    <label>Full tuition target (test ETH)<input name="tuition" defaultValue="10" inputMode="decimal" required disabled={busy} /></label>
    <div className="form-grid">
      <label>Fundraising period (minutes)<input name="fundraising" type="number" defaultValue="30" min="1" required disabled={busy} /></label>
      <label>Review period after fundraising (minutes)<input name="verification" type="number" defaultValue="60" min="1" required disabled={busy} /></label>
    </div>
    <p className="help">Fundraising starts at the current block time. Review starts when fundraising closes.</p>
    {error && <p className="field-error" role="alert">{error}</p>}
    <button className="button primary" disabled={busy}>Create Campaign</button>
  </form>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty card"><div className="empty-mark" aria-hidden="true"><span /><span /><span /></div><h3>{title}</h3>
    <p>{children}</p></div>;
}
