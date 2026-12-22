# Peristyle: deploying without a private key

The tool that put the [Peristyle](https://peristyle.xyz) contract on Robinhood Chain. A small page on your own computer hands three transactions to a browser wallet, and the wallet signs them. The owner's private key is never typed, stored or sent to a server.

- The page listens on `127.0.0.1` only, behind a random link.
- The chain decides which step is next, so a stopped run continues instead of deploying twice.
- Only a transaction with exactly this contract's bytecode and owner is accepted as the deployment.

The result is public: [the deployment on the explorer](https://robinhoodchain.blockscout.com/address/0x1f9d584708824a4fed64c0a0683e6dd0db50d294).

## Use

```bash
npm install
ARTIFACT=path/to/Contract.json VAULT_ADDRESS=0x… CODE_HASH=0x… USD_TOKEN=0x… \
RPC_URL=https://rpc.mainnet.chain.robinhood.com EXPECT_CHAIN_ID=4663 npm run deploy
```

`ARTIFACT` is a compiled contract with `abi` and `bytecode`. It needs an owner as its only constructor argument, plus `approveVault` and `setAllowedToken`.

## Good to know

- The vault is a separate account whose key is on our server, because it signs training rounds by itself. It does not own the contract.
- The contract has not been audited by an independent firm.
- The contract itself is based on [CollegiumAI/collegium](https://github.com/CollegiumAI/collegium), which has no open licence, so it is not copied here.
