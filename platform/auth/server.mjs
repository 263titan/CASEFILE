import { createCasefileAuthServer } from "./app.mjs";

const { app, pool, sessionStore, accountLinkingService, workspaceInvitationService } = createCasefileAuthServer();
const cleanupInterval = setInterval(() => {
  void sessionStore.pruneExpiredSessions(1000).catch(() => {
    process.stderr.write("CASEFILE expired-session cleanup failed\n");
  });
  void accountLinkingService.pruneExpiredAttempts(1000).catch(() => {
    process.stderr.write("CASEFILE expired identity-link cleanup failed\n");
  });
  void workspaceInvitationService.pruneExpired(1000).catch(() => {
    process.stderr.write("CASEFILE expired workspace-invitation cleanup failed\n");
  });
}, 60 * 60 * 1000);
cleanupInterval.unref();
void sessionStore.pruneExpiredSessions(1000).catch(() => {
  process.stderr.write("CASEFILE expired-session cleanup failed\n");
});
void accountLinkingService.pruneExpiredAttempts(1000).catch(() => {
  process.stderr.write("CASEFILE expired identity-link cleanup failed\n");
});
void workspaceInvitationService.pruneExpired(1000).catch(() => {
  process.stderr.write("CASEFILE expired workspace-invitation cleanup failed\n");
});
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
  clearInterval(cleanupInterval);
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
