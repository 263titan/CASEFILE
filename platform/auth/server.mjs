import { createCasefileAuthServer } from "./app.mjs";

const { app, pool } = createCasefileAuthServer();
const port = Number.parseInt(process.env.PORT ?? "3000", 10);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port");
}

const server = app.listen(port, "0.0.0.0", () => {
  // Intentionally log only the listening port; never log configuration or secrets.
  process.stdout.write("CASEFILE private identity runtime listening on port " + port + "\n");
});

async function shutdown(signal) {
  process.stdout.write("CASEFILE identity runtime received " + signal + "\n");
  server.close(async () => {
    try {
      await pool.end();
      process.exitCode = 0;
    } catch {
      process.exitCode = 1;
    }
  });
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
