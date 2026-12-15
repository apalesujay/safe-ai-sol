import { parentPort, workerData } from "node:worker_threads";
import { Wallet, WalletError } from "../../src/services/wallet.ts";

if (!parentPort) throw new Error("Worker thread required");
const port = parentPort;
const { path, from, to } = workerData;
const wallet = new Wallet(path);
await wallet.balance(from);
port.once("message", async () => {
  let accepted = 0;
  try {
    // All writers retry the same request before racing for the remaining funds.
    await wallet.transfer(from, to, 1, "shared-request");
    for (let i = 0; i < 20; i++) {
      try {
        await wallet.transfer(from, to, 1);
        accepted++;
      } catch (error) {
        if (!(error instanceof WalletError && error.code === "INSUFFICIENT_FUNDS")) throw error;
      }
    }
  } finally {
    await wallet.close();
  }
  port.postMessage(accepted);
});
port.postMessage("ready");
