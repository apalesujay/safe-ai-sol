import { parentPort, workerData } from "node:worker_threads";
import { Wallet, WalletError } from "../../src/services/wallet.ts";

if (!parentPort) throw new Error("Worker thread required");
const port = parentPort;
const { path, from, to } = workerData;
const wallet = new Wallet(path);
port.once("message", () => {
  try {
    // All writers retry the same request before racing for the remaining funds.
    wallet.transfer(from, to, 1, "shared-request");
    let accepted = 0;
    for (let i = 0; i < 20; i++) {
      try {
        wallet.transfer(from, to, 1);
        accepted++;
      } catch (error) {
        if (!(error instanceof WalletError && error.code === "INSUFFICIENT_FUNDS")) throw error;
      }
    }
    port.postMessage(accepted);
  } finally {
    wallet.close();
  }
});
port.postMessage("ready");
