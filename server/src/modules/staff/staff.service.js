import { randomUUID } from "node:crypto";
import { supabase } from "../../config/supabase.js";
import { createAuthError } from "../../lib/errors.js";
import { setStaffPin } from "../auth/auth.service.js";

// "*" so staff screens keep working before the staff-photos migration adds
// photo_url. pin_hash is read only to report hasPin and is never returned.
const STAFF_SELECT = "*";

export const STAFF_PHOTO_BUCKET = "staff-photos";

function isMissingPhotoColumn(error) {
  const message = error?.message || "";
  return (
    (error?.code === "PGRST204" || error?.code === "42703") &&
    message.includes("photo_url")
  );
}

function photoNotReadyError() {
  return createAuthError(
    503,
    "STAFF_PHOTOS_NOT_READY",
    "Staff photos are not set up yet. Apply the staff-photos migration in Supabase."
  );
}

function formatStaffRecord(profile, authUser, activeAdminCount) {
  const hasPin = Boolean(profile.pin_hash);
  const isLastActiveAdmin =
    profile.role === "admin" && profile.is_active && activeAdminCount <= 1;

  return {
    id: profile.id,
    fullName: profile.full_name,
    email: authUser?.email ?? null,
    role: profile.role,
    isActive: profile.is_active,
    photoUrl: profile.photo_url ?? null,
    hasPin,
    isLastActiveAdmin,
    createdAt: profile.created_at,
    updatedAt: profile.updated_at,
  };
}

/**
 * Load all Supabase Auth users indexed by user id.
 */
async function listAuthUsersMap() {
  const userMap = new Map();
  let page = 1;
  const perPage = 1000;

  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) throw error;

    const users = data?.users || [];
    for (const user of users) {
      userMap.set(user.id, user);
    }

    if (users.length < perPage) break;
    page += 1;
  }

  return userMap;
}

async function getStaffProfileById(id) {
  const { data, error } = await supabase
    .from("staff_profiles")
    .select(STAFF_SELECT)
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw createAuthError(404, "STAFF_NOT_FOUND", "Staff member not found.");
  }
  return data;
}

async function countActiveAdmins(excludeId = null) {
  let query = supabase
    .from("staff_profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("is_active", true);

  if (excludeId) {
    query = query.neq("id", excludeId);
  }

  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

function buildLastAdminError(nextActive) {
  if (!nextActive) {
    return createAuthError(
      400,
      "LAST_ADMIN_CANNOT_BE_DEACTIVATED",
      "Cannot deactivate the last active administrator. At least one active admin must remain."
    );
  }
  return createAuthError(
    400,
    "CANNOT_DEMOTE_LAST_ADMIN",
    "Cannot change role: at least one active administrator must remain."
  );
}

/**
 * Enforce that deactivating or demoting an active admin never leaves zero active admins.
 */
async function assertNotLastActiveAdmin(currentProfile, nextRole, nextActive) {
  const isRemovingAdmin =
    currentProfile.role === "admin" &&
    currentProfile.is_active &&
    (nextRole !== "admin" || !nextActive);

  if (!isRemovingAdmin) return;

  const remainingAdmins = await countActiveAdmins(currentProfile.id);
  if (remainingAdmins === 0) {
    throw buildLastAdminError(nextActive);
  }
}

/**
 * Post-update invariant check that restores the prior admin state on concurrent removal.
 */
async function verifyActiveAdminInvariant(previousProfile, nextRole, nextActive) {
  const wasRemovingAdmin =
    previousProfile.role === "admin" &&
    previousProfile.is_active &&
    (nextRole !== "admin" || !nextActive);

  if (!wasRemovingAdmin) return;

  const totalActiveAdmins = await countActiveAdmins();
  if (totalActiveAdmins === 0) {
    await supabase
      .from("staff_profiles")
      .update({
        role: previousProfile.role,
        is_active: previousProfile.is_active,
      })
      .eq("id", previousProfile.id);

    throw buildLastAdminError(nextActive);
  }
}

function isDuplicateEmailError(error) {
  const message = (error?.message || "").toLowerCase();
  return (
    error?.code === "email_exists" ||
    error?.status === 422 ||
    message.includes("already been registered") ||
    message.includes("already exists")
  );
}

/**
 * List all staff profiles joined with Supabase Auth email and PIN status.
 */
export async function getAllStaff() {
  const [{ data: profiles, error }, authUsersMap] = await Promise.all([
    supabase
      .from("staff_profiles")
      .select(STAFF_SELECT)
      .order("full_name", { ascending: true }),
    listAuthUsersMap(),
  ]);

  if (error) throw error;

  const rows = profiles || [];
  const activeAdminCount = rows.filter(
    (row) => row.role === "admin" && row.is_active
  ).length;

  return rows.map((row) =>
    formatStaffRecord(row, authUsersMap.get(row.id), activeAdminCount)
  );
}

/**
 * Provision a new staff account in Supabase Auth and staff_profiles.
 */
export async function provisionStaff({
  fullName,
  email,
  password,
  role,
  pinCode,
  isActive = true,
  photoUrl = null,
}) {
  // Never store plaintext PIN in auth user_metadata (which is embedded in JWTs).
  const userMetadata = { full_name: fullName };

  const { data: authData, error: authError } =
    await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: userMetadata,
    });

  if (authError || !authData?.user) {
    if (isDuplicateEmailError(authError)) {
      throw createAuthError(
        409,
        "STAFF_EMAIL_EXISTS",
        `A staff account with email "${email}" already exists.`
      );
    }
    throw createAuthError(
      400,
      "STAFF_PROVISION_FAILED",
      authError?.message || "Failed to provision staff account."
    );
  }

  const createdUser = authData.user;

  const profileRow = {
    id: createdUser.id,
    full_name: fullName,
    role,
    is_active: isActive,
  };
  if (photoUrl) profileRow.photo_url = photoUrl;

  const { data: profile, error: profileError } = await supabase
    .from("staff_profiles")
    .insert(profileRow)
    .select(STAFF_SELECT)
    .single();

  if (profileError) {
    await supabase.auth.admin.deleteUser(createdUser.id).catch(() => {});
    throw isMissingPhotoColumn(profileError) ? photoNotReadyError() : profileError;
  }

  if (pinCode) await setStaffPin(createdUser.id, pinCode);
  const activeAdminCount = await countActiveAdmins();
  return formatStaffRecord(profile, createdUser, activeAdminCount);
}

/**
 * Update a staff member's profile, role, active state, PIN, or password.
 *
 * To avoid a non-atomic update where Auth rejects the password change but
 * staff_profiles is already modified, we validate the Auth update FIRST
 * and only commit the profile change afterwards.
 */
export async function updateStaff(id, updates) {
  const current = await getStaffProfileById(id);

  const nextRole = updates.role ?? current.role;
  const nextActive =
    updates.isActive !== undefined ? updates.isActive : current.is_active;

  await assertNotLastActiveAdmin(current, nextRole, nextActive);

  // ── Step 1: Auth update FIRST (may reject weak password, etc.) ────────────
  const { data: existingAuth, error: fetchAuthError } =
    await supabase.auth.admin.getUserById(id);
  if (fetchAuthError || !existingAuth?.user) {
    throw createAuthError(
      404,
      "STAFF_NOT_FOUND",
      "Linked authentication account was not found."
    );
  }

  let authUser = existingAuth.user;
  const hasLegacyMetaPin =
    authUser.user_metadata && Object.hasOwn(authUser.user_metadata, "pin_code");
  const needsAuthUpdate =
    updates.password !== undefined ||
    updates.fullName !== undefined ||
    (updates.pinCode !== undefined && hasLegacyMetaPin);

  if (needsAuthUpdate) {
    const nextMeta = { ...(authUser.user_metadata || {}) };
    if (updates.fullName !== undefined) {
      nextMeta.full_name = updates.fullName;
    }
    // Strip any legacy plaintext pin_code from JWT user_metadata
    if (hasLegacyMetaPin) {
      delete nextMeta.pin_code;
    }

    const authPayload = { user_metadata: nextMeta };
    if (updates.password !== undefined) {
      authPayload.password = updates.password;
    }

    const { data: updatedAuth, error: authUpdateError } =
      await supabase.auth.admin.updateUserById(id, authPayload);

    if (authUpdateError || !updatedAuth?.user) {
      throw createAuthError(
        400,
        "STAFF_AUTH_UPDATE_FAILED",
        authUpdateError?.message || "Failed to update staff authentication settings."
      );
    }
    authUser = updatedAuth.user;
  }

  // ── Step 2: Profile update (only after Auth succeeds) ─────────────────────
  const profileUpdates = {};
  if (updates.fullName !== undefined) profileUpdates.full_name = updates.fullName;
  if (updates.role !== undefined) profileUpdates.role = updates.role;
  if (updates.isActive !== undefined) profileUpdates.is_active = updates.isActive;
  if (updates.photoUrl !== undefined) profileUpdates.photo_url = updates.photoUrl;

  let updatedProfile = current;
  if (Object.keys(profileUpdates).length > 0) {
    const { data, error } = await supabase
      .from("staff_profiles")
      .update(profileUpdates)
      .eq("id", id)
      .select(STAFF_SELECT)
      .single();

    if (error) throw isMissingPhotoColumn(error) ? photoNotReadyError() : error;
    updatedProfile = data;

    await verifyActiveAdminInvariant(current, nextRole, nextActive);
  }

  if (updates.pinCode !== undefined) {
    if (updates.pinCode === null) {
      const { error } = await supabase.from("staff_profiles").update({ pin_hash: null, pin_failed_attempts: 0, pin_locked_until: null }).eq("id", id);
      if (error) throw error;
    } else {
      await setStaffPin(id, updates.pinCode);
    }
  }
  const activeAdminCount = await countActiveAdmins();
  return formatStaffRecord(updatedProfile, authUser, activeAdminCount);
}

/**
 * Activate or deactivate a staff account while protecting the last active admin.
 */
export async function setStaffStatus(id, isActive) {
  const current = await getStaffProfileById(id);
  await assertNotLastActiveAdmin(current, current.role, isActive);

  const { data: updatedProfile, error } = await supabase
    .from("staff_profiles")
    .update({ is_active: isActive })
    .eq("id", id)
    .select(STAFF_SELECT)
    .single();

  if (error) throw error;

  await verifyActiveAdminInvariant(current, current.role, isActive);

  const { data: authData } = await supabase.auth.admin.getUserById(id);
  const activeAdminCount = await countActiveAdmins();

  return formatStaffRecord(updatedProfile, authData?.user, activeAdminCount);
}

/**
 * Store a validated staff photo in the public staff-photos bucket and return
 * its public URL. The URL is then saved with POST/PUT /api/staff as photoUrl.
 */
export async function uploadStaffPhoto({ buffer, contentType, extension }) {
  const path = `staff/${randomUUID()}.${extension}`;

  const { error } = await supabase.storage
    .from(STAFF_PHOTO_BUCKET)
    .upload(path, buffer, {
      contentType,
      cacheControl: "31536000",
      upsert: false,
    });

  if (error) {
    if (/bucket not found/i.test(error.message || "")) throw photoNotReadyError();
    throw createAuthError(
      502,
      "IMAGE_UPLOAD_FAILED",
      "The photo could not be uploaded. Please try again."
    );
  }

  const { data } = supabase.storage.from(STAFF_PHOTO_BUCKET).getPublicUrl(path);
  return { photoUrl: data.publicUrl, path };
}
