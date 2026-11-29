import express from "express";
import { authenticate, requireRoles } from "../../middleware/auth.js";
import {
  getStaff,
  patchStaffStatus,
  postStaff,
  postStaffPhoto,
  putStaff,
} from "./staff.controller.js";

const router = express.Router();

// All staff management routes require an authenticated admin.
router.use(authenticate, requireRoles("admin"));

router.get("/", getStaff);
router.post("/", postStaff);
// Body: { dataUrl }. Returns { photoUrl, path }; save photoUrl on the staff member.
router.post("/photos", postStaffPhoto);
router.put("/:id", putStaff);
router.patch("/:id/status", patchStaffStatus);

export default router;
