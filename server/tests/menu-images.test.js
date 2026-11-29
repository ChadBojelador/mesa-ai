import assert from "node:assert/strict";
import test from "node:test";
import { validateMenuImageUpload, MENU_IMAGE_MAX_BYTES } from "../src/modules/menu/menu.validators.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const toDataUrl = (type, buf) => `data:${type};base64,${buf.toString("base64")}`;

test("menu photo upload accepts JPEG and PNG data URLs", () => {
  const jpeg = validateMenuImageUpload({ dataUrl: toDataUrl("image/jpeg", JPEG) });
  assert.equal(jpeg.contentType, "image/jpeg");
  assert.equal(jpeg.extension, "jpg");
  assert.deepEqual(jpeg.buffer, JPEG);
  assert.equal(validateMenuImageUpload({ dataUrl: toDataUrl("image/png", PNG) }).extension, "png");
});

test("menu photo upload rejects other types, mismatched bytes and oversize files", () => {
  assert.throws(() => validateMenuImageUpload({}), /dataUrl/);
  assert.throws(() => validateMenuImageUpload({ dataUrl: toDataUrl("image/gif", JPEG) }), /dataUrl/);
  assert.throws(() => validateMenuImageUpload({ dataUrl: toDataUrl("image/png", JPEG) }), /does not match/);
  const big = Buffer.concat([JPEG, Buffer.alloc(MENU_IMAGE_MAX_BYTES)]);
  assert.throws(() => validateMenuImageUpload({ dataUrl: toDataUrl("image/jpeg", big) }), /3 MB/);
});
