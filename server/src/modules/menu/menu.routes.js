import express from "express";
import { authenticate, requireRoles } from "../../middleware/auth.js";
import {
  getCategories,
  postCategory,
  putCategory,
  patchCategoryStatus,
  removeCategory,
  getMenuItems,
  postMenuItem,
  putMenuItem,
  patchAvailability,
  patchStatus,
  postMenuImage,
} from "./menu.controller.js";

const router = express.Router();

// All menu management routes require an authenticated admin.
router.use(authenticate, requireRoles("admin"));

// ── Categories ───────────────────────────────────────────────────────────────
router.get("/categories", getCategories);
router.post("/categories", postCategory);
router.put("/categories/:id", putCategory);
router.patch("/categories/:id/status", patchCategoryStatus);
router.delete("/categories/:id", removeCategory);

// ── Menu Items ───────────────────────────────────────────────────────────────
router.get("/items", getMenuItems);
router.post("/items", postMenuItem);
router.put("/items/:id", putMenuItem);
router.patch("/items/:id/availability", patchAvailability);
router.patch("/items/:id/status", patchStatus);

// ── Menu Photos ──────────────────────────────────────────────────────────────
// Body: { dataUrl }. Returns { imageUrl, path }; save imageUrl on the item.
router.post("/images", postMenuImage);

export default router;
