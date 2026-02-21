import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import path from "path";
import { readFileSync } from "fs";
import { NextRequest, NextResponse } from "next/server";

type ProvisionBody = {
  docId?: string;
  jemaatData?: Record<string, unknown>;
  loginEmail?: string;
  loginPassword?: string;
};

function getAdminApp() {
  if (getApps().length > 0) return getApps()[0];

  const serviceAccountPath = path.join(process.cwd(), "serviceAccountKey.json");
  const serviceAccount = JSON.parse(
    readFileSync(serviceAccountPath, "utf8")
  );

  return initializeApp({
    credential: cert(serviceAccount),
  });
}

const normalizeRoles = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
};

const hasAdminRole = (data: Record<string, unknown>): boolean => {
  const role = typeof data.role === "string" ? data.role.trim().toLowerCase() : "";
  const roles = normalizeRoles(data.roles);
  return role === "admin" || role === "superadmin" || roles.includes("admin") || roles.includes("superadmin");
};

async function isRequestAdmin(idToken: string): Promise<boolean> {
  const app = getAdminApp();
  const auth = getAuth(app);
  const db = getFirestore(app);
  const decoded = await auth.verifyIdToken(idToken);
  if (decoded.admin === true || decoded.superadmin === true) return true;
  const tokenRole = typeof decoded.role === "string" ? decoded.role.toLowerCase() : "";
  const tokenRoles = Array.isArray(decoded.roles) ? decoded.roles.map((v) => String(v).toLowerCase()) : [];
  if (tokenRole === "admin" || tokenRole === "superadmin" || tokenRoles.includes("admin") || tokenRoles.includes("superadmin")) {
    return true;
  }

  const adminsDoc = await db.collection("admins").doc(decoded.uid).get();
  if (adminsDoc.exists) return true;

  const directJemaatDoc = await db.collection("jemaat").doc(decoded.uid).get();
  if (directJemaatDoc.exists && hasAdminRole((directJemaatDoc.data() || {}) as Record<string, unknown>)) {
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
    const snap = await db.collection("jemaat").where(field, "==", value).limit(1).get();
    if (snap.empty) continue;
    const data = (snap.docs[0].data() || {}) as Record<string, unknown>;
    if (hasAdminRole(data)) return true;
  }

  return false;
}

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      return NextResponse.json({ ok: false, error: "missing-auth-token" }, { status: 401 });
    }
    const allowed = await isRequestAdmin(token);
    if (!allowed) {
      return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
    }

    const body = (await req.json()) as ProvisionBody;
    const loginEmail = (body.loginEmail || "").trim().toLowerCase();
    const loginPassword = body.loginPassword || "";
    const jemaatData = body.jemaatData || {};
    if (!loginEmail || !loginPassword || loginPassword.length < 6) {
      return NextResponse.json({ ok: false, error: "invalid-email-or-password" }, { status: 400 });
    }

    const app = getAdminApp();
    const auth = getAuth(app);
    const db = getFirestore(app);

    let userUid = "";
    try {
      const created = await auth.createUser({
        email: loginEmail,
        password: loginPassword,
        displayName: typeof jemaatData.nama === "string" ? jemaatData.nama : undefined,
      });
      userUid = created.uid;
    } catch {
      const existing = await auth.getUserByEmail(loginEmail);
      userUid = existing.uid;
    }

    const docRef = body.docId ? db.collection("jemaat").doc(body.docId) : db.collection("jemaat").doc();
    await docRef.set(
      {
        ...jemaatData,
        email: (typeof jemaatData.email === "string" && jemaatData.email) || loginEmail,
        uid: userUid,
        user_uid: userUid,
        auth_uid: userUid,
      },
      { merge: true },
    );

    return NextResponse.json({ ok: true, docId: docRef.id, uid: userUid });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown-error";
    if (
      message.toLowerCase().includes("default credentials") ||
      message.toLowerCase().includes("could not load the default credentials")
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "admin-sdk-not-configured: set FIREBASE_SERVICE_ACCOUNT_JSON (recommended) or GOOGLE_APPLICATION_CREDENTIALS on server",
        },
        { status: 500 },
      );
    }
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500 },
    );
  }
}
