import { User } from "firebase/auth";
import { collection, doc, getDoc, getDocs, limit, query, where } from "firebase/firestore";
import { db } from "./firebase";

type ProfileData = Record<string, unknown>;
type UserAccess = { roles: string[]; profileId: string | null };

const normalizeRoles = (data: ProfileData): string[] => {
  const role = typeof data.role === "string" ? [data.role] : [];
  const roles = Array.isArray(data.roles)
    ? data.roles.filter((v): v is string => typeof v === "string")
    : [];
  return [...new Set([...role, ...roles].map((v) => v.toLowerCase().trim()).filter(Boolean))];
};

const findUserAccessInProfile = async (user: User): Promise<UserAccess> => {
  try {
    const directDoc = await getDoc(doc(db, "jemaat", user.uid));
    if (directDoc.exists()) {
      const roles = normalizeRoles(directDoc.data() as ProfileData);
      return { roles, profileId: directDoc.id };
    }
  } catch {
    // Ignore and continue to field lookups.
  }

  const fieldChecks: Array<[string, string | null]> = [
    ["uid", user.uid],
    ["user_uid", user.uid],
    ["auth_uid", user.uid],
    ["email", user.email],
  ];

  for (const [field, value] of fieldChecks) {
    if (!value) continue;
    try {
      const snap = await getDocs(query(collection(db, "jemaat"), where(field, "==", value), limit(1)));
      if (snap.empty) continue;
      const roles = normalizeRoles(snap.docs[0].data() as ProfileData);
      return { roles, profileId: snap.docs[0].id };
    } catch {
      // Ignore this lookup and continue.
    }
  }

  return { roles: [], profileId: null };
};

export const resolveUserRoles = async (user: User | null): Promise<string[]> => {
  if (!user) return [];
  const access = await findUserAccessInProfile(user);
  return access.roles;
};

export const resolveUserAccess = async (user: User | null): Promise<UserAccess> => {
  if (!user) return { roles: [], profileId: null };
  return findUserAccessInProfile(user);
};

export const isAdminFromRoles = (roles: string[]): boolean =>
  roles.includes("admin") || roles.includes("superadmin");
