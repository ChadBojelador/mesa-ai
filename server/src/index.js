import "dotenv/config";
import dns from "node:dns";
import compression from "compression";
import cors from "cors";

dns.setDefaultResultOrder("ipv4first");
import express from "express";
import { env } from "./config/server-config.js";
import authRoutes from "./modules/auth/auth.routes.js";
import menuRoutes from "./modules/menu/menu.routes.js";
import tablesRoutes from "./modules/tables/tables.routes.js";
import staffRoutes from "./modules/staff/staff.routes.js";
import ordersRoutes from "./modules/orders/orders.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";
import paymentsRoutes from "./modules/payments/payments.routes.js";
import kitchenRoutes from "./modules/kitchen/kitchen.routes.js";
import inventoryRoutes from "./modules/inventory/inventory.routes.js";
import advisorRoutes from "./modules/advisor/planning-events.routes.js";
import analyticsRoutes from "./modules/analytics/analytics.routes.js";
import { requestLogger } from "./middleware/observability.js";
import { startExpiryJob } from "./jobs/expire-unpaid-orders.job.js";
import {
  errorHandler,
  notFoundHandler,
} from "./middleware/errorHandler.js";

const app = express();

app.set("trust proxy", 1);
app.use(requestLogger);
// Gzip JSON responses over 1 KB (menus, analytics, planning). Smaller bodies
// are sent as-is, since compressing them saves too little to be worth it.
app.use(compression({ threshold: 1024 }));

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, Postman)
    if (!origin) return callback(null, true);
    // Allow any localhost origin in development
    if (/^http:\/\/localhost(:\d+)?$/.test(origin)) return callback(null, true);
    // Allow the configured CLIENT_URL in production
    if (origin === env.CLIENT_URL) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));
// Menu and staff photo uploads carry a base64 image, so those routes get a larger
// body limit. It runs first; the default parser skips already-parsed bodies.
app.use("/api/menu/images", express.json({ limit: "5mb" }));
app.use("/api/staff/photos", express.json({ limit: "5mb" }));
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

app.use("/api", authRoutes);
app.use("/api/menu", menuRoutes);
app.use("/api/tables", tablesRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api", ordersRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/payments", paymentsRoutes);
app.use("/api/kitchen", kitchenRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/advisor", advisorRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use(notFoundHandler);
app.use(errorHandler);

app.listen(env.PORT, () => {
  console.log(`Server listening on port ${env.PORT}`);
  startExpiryJob();
});
