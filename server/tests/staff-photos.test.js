import assert from "node:assert/strict";
import test from "node:test";
import {
  validateProvisionStaff,
  validateStaffPhotoUpload,
  validateUpdateStaff,
} from "../src/modules/staff/staff.validators.js";

const base = { fullName: "Demo Cashier", email: "c@example.com", password: "secret1", role: "cashier" };

test("staff photoUrl accepts https links and site paths, and empty clears it", () => {
  assert.equal(
    validateProvisionStaff({ ...base, photoUrl: "https://x.supabase.co/storage/v1/object/public/staff-photos/staff/a.jpg" }).photoUrl,
    "https://x.supabase.co/storage/v1/object/public/staff-photos/staff/a.jpg"
  );
  assert.equal(validateProvisionStaff(base).photoUrl, null);
  assert.equal(validateUpdateStaff({ photoUrl: " /staff-photos/cashier.jpg " }).photoUrl, "/staff-photos/cashier.jpg");
  assert.equal(validateUpdateStaff({ photoUrl: "" }).photoUrl, null);
  assert.equal(validateUpdateStaff({ photoUrl: null }).photoUrl, null);
});

test("staff photoUrl rejects scripts, protocol-relative links and non-strings", () => {
  assert.throws(() => validateUpdateStaff({ photoUrl: "javascript:alert(1)" }), /photoUrl/);
  assert.throws(() => validateUpdateStaff({ photoUrl: "//evil.example/a.jpg" }), /photoUrl/);
  assert.throws(() => validateUpdateStaff({ photoUrl: 42 }), /photoUrl/);
  assert.throws(() => validateUpdateStaff({ photoUrl: `/${"a".repeat(600)}` }), /photoUrl/);
});

test("staff photo upload reuses the image checks", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const ok = validateStaffPhotoUpload({ dataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}` });
  assert.equal(ok.extension, "jpg");
  assert.throws(() => validateStaffPhotoUpload({ dataUrl: `data:image/png;base64,${jpeg.toString("base64")}` }), /does not match/);
});
