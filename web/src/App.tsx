import { useCallback, useEffect, useRef, useState } from "react";
import { ApplicationPanel, CampaignPanel, CampaignRow, Empty, FundPanel, Money, type Run } from "./components";
import { applications, readDemoRecords, writeDemoRecords, type DemoRecords } from "./demo";
import { errorMessage, eth, local, readSnapshot, receiptEvent, sameAddress, shortAddress, Status, submit, type Snapshot } from "./chain";
import { useWallet } from "./useWallet";

type View = "campaigns" | "fund" | "admin";
type Notice = { tone: "pending" | "success" | "error"; text: string; hash?: string };

export function App() {
  const { wallet, account, onLocalChain, connect } = useWallet();
  const [view, setView] = useState<View>("campaigns");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState<bigint>();
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const refreshId = useRef(0);
  const [demo, setDemo] = useState<{ key: string; records: DemoRecords }>({ key: "", records: {} });

  const refresh = useCallback(async () => {
    const id = ++refreshId.current;
    try {
      const result = await readSnapshot();
      if (id !== refreshId.current) return;
      setSnapshot(result);
      setLoadError("");
    } catch (error) {
      if (id !== refreshId.current) return;
      setLoadError(errorMessage(error));
      setSnapshot(undefined);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => { window.clearInterval(timer); refreshId.current++; };
  }, [refresh]);

  const demoKey = snapshot && `studentfund:${snapshot.deployment.blockHash}`;
  useEffect(() => {
    if (demoKey) setDemo({ key: demoKey, records: readDemoRecords(demoKey) });
  }, [demoKey]);
  const records: DemoRecords = { ...(demo.key === demoKey ? demo.records : {}) };
  for (const [id, campaignId] of Object.entries(snapshot?.applicationCampaigns ?? {})) {
    records[id] = { decision: "approved", campaignId: campaignId.toString() };
  }

  function updateDemo(key: string, id: string, record: DemoRecords[string]) {
    // Read storage again to preserve unrelated changes made in other tabs.
    const next = { ...(demo.key === key ? demo.records : {}), ...readDemoRecords(key), [id]: record };
    writeDemoRecords(key, next);
    setDemo({ key, records: next });
  }

  const isAdmin = onLocalChain && sameAddress(account, snapshot?.admin);
  const activeView = view === "admin" && !isAdmin ? "campaigns" : view;
  const canWrite = Boolean(wallet && account && onLocalChain && snapshot);
  const isUniversity = sameAddress(account, snapshot?.deployment.university)
    || snapshot?.campaigns.some((campaign) => sameAddress(account, campaign.universityWallet));
  const role = isAdmin ? "Admin" : isUniversity ? "School" : "Donor";
  const campaigns = snapshot?.campaigns ?? [];
  const selected = campaigns.find((campaign) => campaign.id === selectedId) ?? campaigns[0];
  const titles = new Map(applications.flatMap((application) => {
    const id = records[application.id]?.campaignId;
    return id ? [[id, application.title] as const] : [];
  }));
  const title = (id: bigint) => titles.get(id.toString()) ?? `Tuition Campaign #${id.toString()}`;

  async function connectWallet() {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setNotice(undefined);
    try { await connect(); }
    catch (error) { setNotice({ tone: "error", text: errorMessage(error) }); }
    finally { writing.current = false; setBusy(false); }
  }

  const run: Run = async (label, method, args) => {
    if (!wallet || !account || !onLocalChain || !snapshot || writing.current) return false;
    writing.current = true;
    setBusy(true);
    let hash: string | undefined;
    setNotice({ tone: "pending", text: "Confirm the transaction in MetaMask to continue." });
    try {
      const receipt = await submit(wallet, account, snapshot, method, args, (pendingHash) => {
        hash = pendingHash;
        setNotice({ tone: "pending", text: `${label} submitted. Waiting for confirmation.`, hash });
      });
      let text = `${label} confirmed.`;
      if (method === "createCampaignForApplication") {
        const created = receiptEvent(receipt, "CampaignCreated", snapshot.deployment.address);
        if (created) {
          const id = created.campaignId as bigint;
          setSelectedId(id);
          setView("campaigns");
          text = `Campaign #${id} created.`;
        }
      } else if (method === "settleCampaign") {
        const settled = receiptEvent(receipt, "CampaignSettled", snapshot.deployment.address);
        if (settled) {
          text = Number(settled.outcome) === Status.Paid
            ? `Campaign #${settled.campaignId} settled. The school received ${eth(settled.payout)} test ETH.`
            : `Campaign #${settled.campaignId} settled. The Education Fund received ${eth(settled.donationsCredited)} test ETH in donations and recovered ${eth(settled.subsidyReleased)} test ETH in reserved subsidies.`;
        }
      }
      await refresh();
      setNotice({ tone: "success", text, hash: receipt.hash });
      return true;
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error), hash });
      void refresh();
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  return <>
    <a href="#main" className="skip-link">Skip to main content</a>
    <header className="site-header">
      <div className="header-inner">
        <button className="brand" onClick={() => setView("campaigns")} type="button">
          <span className="brand-mark" aria-hidden="true"><span /><span /><span /><span /></span>
          <span>StudentFund</span>
        </button>
        <nav aria-label="Main navigation">
          <button type="button" aria-current={activeView === "campaigns" ? "page" : undefined} onClick={() => setView("campaigns")}>Campaigns</button>
          <button type="button" aria-current={activeView === "fund" ? "page" : undefined} onClick={() => setView("fund")}>Education Fund</button>
          {isAdmin && <button type="button" aria-current={activeView === "admin" ? "page" : undefined} onClick={() => setView("admin")}>Admin Workspace</button>}
        </nav>
        <div className="header-wallet">
          {account && onLocalChain ? <div className="wallet-badge" title={account}><span aria-hidden="true" />{role}<code>{shortAddress(account)}</code></div>
            : <button className="button wallet-button" type="button" disabled={busy} onClick={() => void connectWallet()}>
              {account ? "Switch to Local Network" : "Connect MetaMask"}</button>}
        </div>
      </div>
    </header>

    <main className="layout" id="main">
      <section className="hero" aria-labelledby="page-title">
        <div className="hero-copy"><p className="network"><span aria-hidden="true" />Local Testnet <span className="divider">/</span> Chain {local.chainId}</p>
          <h1 id="page-title">{activeView === "admin" ? "Manage Applications" : activeView === "fund" ? "Education Fund" : "Tuition Campaigns"}</h1>
          <p>{activeView === "admin" ? "Review demo applications and launch campaigns for approved students."
            : activeView === "fund" ? "Donations to the shared fund help cover students' tuition shortfalls."
              : "Support a student's tuition and track donations, school review, and payouts."}</p>
        </div>
        <div className="hero-metric"><span>Available fund balance</span><Money value={snapshot?.available} /></div>
      </section>

      {loadError && <div className="notice error" role="alert"><strong>{loadError}</strong><button type="button" className="button outline" onClick={() => void refresh()}>Retry</button></div>}
      {notice && <div className={`notice ${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
        <div><strong>{notice.text}</strong>{notice.hash && <code>{notice.hash}</code>}</div>
        {notice.tone !== "pending" && <button className="button outline" type="button" onClick={() => setNotice(undefined)}>Dismiss</button>}
      </div>}

      {activeView === "campaigns" && <div className="workspace">
        <div className="main-column">
          <div className="list-heading"><h2>Campaigns</h2><span>{snapshot ? `${campaigns.length} ${campaigns.length === 1 ? "campaign" : "campaigns"}` : "Loading"}</span></div>
          {snapshot && campaigns.length > 0 ? <div className="campaign-list" aria-label="Tuition campaigns">
            {campaigns.map((campaign) => <CampaignRow key={campaign.id.toString()} campaign={campaign} snapshot={snapshot}
              title={title(campaign.id)} selected={campaign === selected} onClick={() => setSelectedId(campaign.id)} />)}
          </div> : <Empty title={snapshot ? "No campaigns yet" : "Waiting for local chain data"}>
            {isAdmin ? "Approve a demo application in the Admin Workspace to create the first campaign." : "Campaigns will appear here once an admin creates them."}
          </Empty>}
          {selected && snapshot && <CampaignPanel key={`${snapshot.deployment.blockHash}:${selected.id}:${account}`}
            campaign={selected} snapshot={snapshot} title={title(selected.id)} account={onLocalChain ? account : undefined}
            canWrite={canWrite} busy={busy} run={run} />}
        </div>
        <aside><FundPanel snapshot={snapshot} disabled={!canWrite || busy} run={run} /></aside>
      </div>}
      {activeView === "fund" && <FundPanel snapshot={snapshot} disabled={!canWrite || busy} run={run} full />}
      {activeView === "admin" && snapshot && demoKey && <ApplicationPanel records={records} snapshot={snapshot} busy={busy || demo.key !== demoKey}
        decide={(id, decision) => updateDemo(demoKey, id, { decision })} run={run} />}
    </main>

    <footer className="site-footer"><span>StudentFund · Local Demo</span>
      {snapshot && <span>Contract <code title={snapshot.deployment.address}>{shortAddress(snapshot.deployment.address)}</code></span>}</footer>
  </>;
}
