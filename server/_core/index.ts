import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { registerMedicaoPdfRoutes } from "../medicao-pdf";
import { getAppBasePath } from "./basePath";
import { bootstrapHomologationAdmin, getHomologationLastUpdate, isCommercialHomologation } from "../commercial-homologation";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  if (isCommercialHomologation() && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
    throw new Error("Defina um JWT_SECRET exclusivo de pelo menos 32 caracteres para a homologação.");
  }
  if (isCommercialHomologation()) await bootstrapHomologationAdmin();
  const app = express();
  const server = createServer(app);
  if (isCommercialHomologation()) {
    app.get("/healthz", async (_req, res) => {
      try {
        await getHomologationLastUpdate();
        res.sendStatus(200);
      } catch {
        res.sendStatus(503);
      }
    });
  }
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  registerMedicaoPdfRoutes(app);
  const appBasePath = getAppBasePath();
  const trpcMiddleware = createExpressMiddleware({
    router: appRouter,
    createContext,
  });
  // tRPC API
  app.use("/api/trpc", trpcMiddleware);
  if (appBasePath) {
    app.use(`${appBasePath}/api/trpc`, trpcMiddleware);
  }
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app, appBasePath);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const preferredPortAvailable = await isPortAvailable(preferredPort);

  if (process.env.NODE_ENV === "production" && !preferredPortAvailable) {
    throw new Error(
      `Port ${preferredPort} is already in use. Stop the previous application instance before starting the new version.`
    );
  }

  const port = preferredPortAvailable
    ? preferredPort
    : await findAvailablePort(preferredPort + 1);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}${appBasePath || "/"}`);
  });
}

startServer().catch(console.error);
