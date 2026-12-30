import app from "./app.js";
import {startRecovery} from "./recovery.js";
import { checkStockFlowConfig } from "./stockflow.js";

checkStockFlowConfig();

const port = Number(process.env.PORT ?? 3001);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a whole number between 1 and 65535.");
}

app.listen(port, "0.0.0.0", () => {
  console.log(`VoltCart is running on port ${port}`);
  startRecovery();
});
