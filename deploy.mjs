// Deploys the contract from a browser wallet (OKX, MetaMask...), so no private key is ever typed. See README.md.
// The chain decides which one is next, so a stopped run can be continued.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createPublicClient, encodeDeployData, encodeFunctionData, http, isAddress, numberToHex } from "viem";

const { ARTIFACT, VAULT_ADDRESS: vault, CODE_HASH: codeHash, USD_TOKEN: usd, RPC_URL } = process.env;
const chainId = Number(process.env.EXPECT_CHAIN_ID);
if (!ARTIFACT || !isAddress(vault ?? "") || !isAddress(usd ?? "") || !/^0x[0-9a-f]{64}$/i.test(codeHash ?? "") || !chainId || !RPC_URL) throw new Error("set ARTIFACT, VAULT_ADDRESS, CODE_HASH, USD_TOKEN, RPC_URL and EXPECT_CHAIN_ID (see README.md)");
const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const { abi, bytecode } = JSON.parse(readFileSync(ARTIFACT, "utf8"));
const pub = createPublicClient({ transport: http(RPC_URL) });
if ((await pub.getChainId()) !== chainId) throw new Error(`the RPC is not chain ${chainId}`);
if (!(await pub.getCode({ address: usd }))) throw new Error(`USD_TOKEN ${usd} has no contract on chain ${chainId}`);

const PENDING = at("deployment.pending.json"), DONE = at("deployment.json");
let state = existsSync(PENDING) ? JSON.parse(readFileSync(PENDING, "utf8")) : null; // { contract, owner }
const read = (functionName, args = []) => pub.readContract({ address: state.contract, abi, functionName, args });
const call = (functionName, args) => ({ to: state.contract, data: encodeFunctionData({ abi, functionName, args }) });

/** The next transaction this account has to sign, or { step: "done" }. */
async function next(account) {
  let t;
  if (!state) t = { step: "deploy", data: encodeDeployData({ abi, bytecode, args: [account] }) };
  else if (state.owner.toLowerCase() !== account.toLowerCase()) throw new Error(`The contract was created by ${state.owner}. Choose that account in the wallet and try again.`);
  else if ((await read("approvedVault", [vault])) !== codeHash) t = { step: "vault", ...call("approveVault", [vault, codeHash]) };
  else if (!(await read("allowedToken", [usd]))) t = { step: "usd", ...call("setAllowedToken", [usd, true]) };
  else return { step: "done", contract: state.contract };
  const [balance, price] = await Promise.all([pub.getBalance({ address: account }), pub.getGasPrice()]);
  // Without any ETH the estimate itself fails with an unclear error.
  if (balance === 0n) throw new Error("This account has no ETH on this chain to pay the network fee.");
  const gas = (await pub.estimateGas({ account, to: t.to, data: t.data })) * 13n / 10n;
  if (balance < gas * price) throw new Error("This account has too little ETH to pay the network fee.");
  return { ...t, gas: numberToHex(gas), contract: state?.contract };
}

/** Waits for a transaction the page sent. Only our own deployment is accepted as the contract. */
async function sent(hash, account) {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== "success") throw Object.assign(new Error(`Transaction ${hash} failed on-chain.`), { settled: true });
  if (state) return;
  const tx = await pub.getTransaction({ hash });
  if (!r.contractAddress || tx.input !== encodeDeployData({ abi, bytecode, args: [account] })) throw Object.assign(new Error("That transaction did not deploy this contract."), { settled: true });
  state = { contract: r.contractAddress, block: Number(r.blockNumber), owner: account };
  writeFileSync(PENDING, JSON.stringify(state)); // saved at once: a failure below must not lose the address
  console.log(`contract ${state.contract}`);
}

const chain = { chainId: numberToHex(chainId), chainName: "Robinhood Chain", rpcUrls: [RPC_URL], nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, blockExplorerUrls: ["https://robinhoodchain.blockscout.com"] };
const token = randomBytes(16).toString("hex"); // keeps other sites open in the browser away from this server
const page = readFileSync(new URL("./page.html", import.meta.url), "utf8").replace("__CHAIN__", () => JSON.stringify(chain));

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const reply = (code, body, type = "application/json") => res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store", "x-frame-options": "DENY" }).end(body);
  if (url.searchParams.get("t") !== token) return reply(403, "{}");
  if (req.method === "GET") return reply(200, page, "text/html");
  try {
    let raw = "";
    for await (const c of req) if ((raw += c).length > 10_000) throw new Error("too large");
    const { account, hash } = JSON.parse(raw);
    if (!isAddress(account ?? "")) throw new Error("That is not a wallet address.");
    if (hash) await sent(hash, account);
    const n = await next(account);
    reply(200, JSON.stringify(n));
    if (n.step !== "done") return;
    writeFileSync(PENDING, JSON.stringify({ contract: state.contract, block: state.block, chainId, owner: state.owner, vault, deployedAt: new Date().toISOString(), usd }, null, 2));
    renameSync(PENDING, DONE);
    server.close();
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 500);
  } catch (e) { reply(400, JSON.stringify({ error: e.shortMessage ?? e.message, settled: e.settled })); }
});
server.listen(Number(process.env.DEPLOY_PORT ?? 4663), "127.0.0.1", () => {
  const link = `http://localhost:${server.address().port}/?t=${token}`;
  console.log(`Open this in the browser that has your wallet: ${link}`);
  if (process.platform === "darwin" && !process.env.NO_OPEN) spawn("open", ["-a", "Brave Browser", link], { stdio: "ignore" }).on("error", () => {});
});
