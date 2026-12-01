import { useEffect, useState } from "react";
import { chooseLocalNetwork, local, type MetaMaskProvider } from "./chain";

interface InjectedWindow extends Window {
  ethereum?: MetaMaskProvider & { providers?: MetaMaskProvider[] };
}

export function useWallet() {
  const [wallet, setWallet] = useState<MetaMaskProvider>();
  const [account, setAccount] = useState<string>();
  const [chainId, setChainId] = useState<number>();

  useEffect(() => {
    const discover = (event: Event) => {
      const detail = (event as CustomEvent<{ info: { rdns: string }; provider: MetaMaskProvider }>).detail;
      if (detail?.info.rdns === "io.metamask") setWallet(detail.provider);
    };
    const injected = (window as InjectedWindow).ethereum;
    const legacy = injected?.providers?.find((provider) => provider.isMetaMask) ?? injected;
    if (legacy?.isMetaMask) setWallet(legacy);
    window.addEventListener("eip6963:announceProvider", discover);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => window.removeEventListener("eip6963:announceProvider", discover);
  }, []);

  useEffect(() => {
    if (!wallet) return;
    let active = true;
    let accountEvent = false;
    let chainEvent = false;
    const onAccounts = (accounts: unknown) => {
      accountEvent = true;
      setAccount(Array.isArray(accounts) && typeof accounts[0] === "string" ? accounts[0] : undefined);
    };
    const onChain = (id: unknown) => {
      chainEvent = true;
      setChainId(typeof id === "string" ? Number(id) : undefined);
    };
    const onDisconnect = () => { onAccounts([]); onChain(undefined); };
    wallet.on("accountsChanged", onAccounts);
    wallet.on("chainChanged", onChain);
    wallet.on("disconnect", onDisconnect);
    void wallet.request({ method: "eth_accounts" }).then((result) => {
      if (active && !accountEvent) onAccounts(result);
    }).catch(() => {});
    void wallet.request({ method: "eth_chainId" }).then((result) => {
      if (active && !chainEvent) onChain(result);
    }).catch(() => {});
    return () => {
      active = false;
      wallet.removeListener("accountsChanged", onAccounts);
      wallet.removeListener("chainChanged", onChain);
      wallet.removeListener("disconnect", onDisconnect);
    };
  }, [wallet]);

  async function connect() {
    if (!wallet) throw new Error("Install the MetaMask browser extension, then refresh this page.");
    const accounts: string[] = await wallet.request({ method: "eth_requestAccounts" });
    setAccount(accounts[0]);
    await chooseLocalNetwork(wallet);
    setChainId(Number(await wallet.request({ method: "eth_chainId" })));
  }

  return { wallet, account, onLocalChain: chainId === local.chainId, connect };
}
