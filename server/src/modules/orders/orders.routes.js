import express from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import {
  getMenu,
  getOrder,
  getTable,
  postCancelOrder,
  postOrder,
} from "./orders.controller.js";
import { validateCreateOrder } from "./orders.validators.js";

const router = express.Router();
// Customer limits. Every diner on the restaurant Wi-Fi shares one public IP, so
// per-IP limits must cover the whole dining room, not one phone. Order tracking
// polls (every 5s without Realtime), so it is limited per order instead, with a
// high per-IP ceiling against reference guessing.
const WINDOW_MS = 15 * 60 * 1000;

function customerLimiter(max, keyGenerator) {
  return rateLimit({
    windowMs: WINDOW_MS,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    message: { error: { code: "RATE_LIMITED", message: "Too many customer requests. Please try again shortly." } },
  });
}

const perOrderKey = (req) => `${ipKeyGenerator(req.ip)}|${req.params.orderRef}`;

export const CUSTOMER_RATE_LIMITS = Object.freeze({
  menuPerIp: 600, // table check + menu, about two per seated party
  createPerIp: 120, // order submissions from the whole dining room
  trackingPerOrder: 300, // 5s polling for 15 minutes is 180
  trackingPerIp: 3000,
  cancelPerOrder: 20,
});

const menuLimiter = customerLimiter(CUSTOMER_RATE_LIMITS.menuPerIp);
const createOrderLimiter = customerLimiter(CUSTOMER_RATE_LIMITS.createPerIp);
const trackingIpLimiter = customerLimiter(CUSTOMER_RATE_LIMITS.trackingPerIp);
const trackingOrderLimiter = customerLimiter(CUSTOMER_RATE_LIMITS.trackingPerOrder, perOrderKey);
const cancelLimiter = customerLimiter(CUSTOMER_RATE_LIMITS.cancelPerOrder, perOrderKey);

// Validate the create-order body before entering the controller.
function validateCreateOrderMiddleware(req, _res, next) {
  try {
    req.validatedOrder = validateCreateOrder(req.body);
    next();
  } catch (error) {
    next(error);
  }
}

router.get("/customer/tables/:tableCode", menuLimiter, getTable);
router.get("/customer/menu", menuLimiter, getMenu);
router.post("/orders", createOrderLimiter, validateCreateOrderMiddleware, postOrder);
router.get("/orders/:orderRef", trackingIpLimiter, trackingOrderLimiter, getOrder);
router.post("/orders/:orderRef/cancel", trackingIpLimiter, cancelLimiter, postCancelOrder);

export default router;
