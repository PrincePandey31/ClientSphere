import "dotenv/config";
import { app } from "./app.js";

const port = Number(process.env.PORT || 5010);

const server = app.listen(port, () => {
  console.log(`ClientSphere API running on port ${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
