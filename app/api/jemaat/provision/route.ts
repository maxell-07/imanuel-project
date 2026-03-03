import { adminAuth, adminDb } from "../../../../lib/firebase-admin.js";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

type ProvisionBody = {
  docId?: string;
  jemaatData?: Record<string, unknown>;
  loginEmail?: string;
  loginPassword?: string;
};

const normalizeRoles = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => String(v).trim().toLowerCase())
    .filter(Boolean);
};

const hasAdminRole = (data: Record<string, unknown>): boolean => {
  const role =
    typeof data.role === "string"
      ? data.role.trim().toLowerCase()
      : "";

  const roles = normalizeRoles(data.roles);

  return (
    role === "admin" ||
    role === "superadmin" ||
    roles.includes("admin") ||
    roles.includes("superadmin")
  );
};

async function isRequestAdmin(idToken: string): Promise<boolean> {
  const auth = adminAuth();
  const db = adminDb();

  const decoded = await auth.verifyIdToken(idToken);

  if (decoded.admin === true || decoded.superadmin === true)
    return true;

  const tokenRole =
    typeof decoded.role === "string"
      ? decoded.role.toLowerCase()
      : "";

  const tokenRoles = Array.isArray(decoded.roles)
    ? decoded.roles.map((v) => String(v).toLowerCase())
    : [];

  if (
    tokenRole === "admin" ||
    tokenRole === "superadmin" ||
    tokenRoles.includes("admin") ||
    tokenRoles.includes("superadmin")
  ) {
    return true;
  }

  const adminsDoc = await db
    .collection("admins")
    .doc(decoded.uid)
    .get();

  if (adminsDoc.exists) return true;

  const directJemaatDoc = await db
    .collection("jemaat")
    .doc(decoded.uid)
    .get();

  if (
    directJemaatDoc.exists &&
    hasAdminRole(directJemaatDoc.data() || {})
  ) {
    return true;
  }

  const lookupPairs: Array<[string, string | undefined]> = [
    ["uid", decoded.uid],
    ["user_uid", decoded.uid],
    ["auth_uid", decoded.uid],
    ["email", decoded.email],
  ];

  for (const [field, value] of lookupPairs) {
    if (!value) continue;

    const snap = await db
      .collection("jemaat")
      .where(field, "==", value)
      .limit(1)
      .get();

    if (snap.empty) continue;

    if (hasAdminRole(snap.docs[0].data() || {}))
      return true;
  }

  return false;
}
export async function GET() {
  return NextResponse.json({ message: "API is alive" });
}

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    if (!token) {
      return NextResponse.json(
        { ok: false, error: "missing-auth-token" },
        { status: 401 }
      );
    }

    const allowed = await isRequestAdmin(token);

    if (!allowed) {
      return NextResponse.json(
        { ok: false, error: "forbidden" },
        { status: 403 }
      );
    }

    const auth = adminAuth();
    const db = adminDb();

    const body = (await req.json()) as ProvisionBody;

    const loginEmail =
      (body.loginEmail || "").trim().toLowerCase();

    const loginPassword = body.loginPassword || "";
    const jemaatData = body.jemaatData || {};

    if (!loginEmail || loginPassword.length < 6) {
      return NextResponse.json(
        { ok: false, error: "invalid-email-or-password" },
        { status: 400 }
      );
    }

    let userUid = "";

    try {
      const created = await auth.createUser({
        email: loginEmail,
        password: loginPassword,
        displayName:
          typeof jemaatData.nama === "string"
            ? jemaatData.nama
            : undefined,
      });

      userUid = created.uid;
    } catch {
      const existing =
        await auth.getUserByEmail(loginEmail);

      userUid = existing.uid;
    }

    const docRef = body.docId
      ? db.collection("jemaat").doc(body.docId)
      : db.collection("jemaat").doc();

    await docRef.set(
      {
        ...jemaatData,
        email:
          (typeof jemaatData.email === "string" &&
            jemaatData.email) ||
          loginEmail,
        uid: userUid,
        user_uid: userUid,
        auth_uid: userUid,
      },
      { merge: true }
    );

    return NextResponse.json({
      ok: true,
      docId: docRef.id,
      uid: userUid,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "unknown-error";

    return NextResponse.json(
      { ok: false, error: message },
      { status: 500 }
    );
  }
}