#!/usr/bin/env node

import { initializeApp, cert, applicationDefault, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      out[key] = "true";
    } else {
      out[key] = value;
      i += 1;
    }
  }
  return out;
}

function usageAndExit() {
  console.error(
    [
      "Usage:",
      "  node scripts/admin-user.mjs grant --uid <UID> [--email <EMAIL>] [--project <PROJECT_ID>]",
      "  node scripts/admin-user.mjs revoke --uid <UID> [--project <PROJECT_ID>]",
      "",
      "Auth options:",
      "  - Set GOOGLE_APPLICATION_CREDENTIALS to a service account JSON path",
      "  - OR set FIREBASE_SERVICE_ACCOUNT_JSON with raw JSON content",
    ].join("\n"),
  );
  process.exit(1);
}

function initAdmin(projectId) {
  if (getApps().length > 0) return getApps()[0];

  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    return initializeApp({
      credential: cert(sa),
      projectId: projectId || sa.project_id,
    });
  }

  return initializeApp({
    credential: applicationDefault(),
    projectId,
  });
}

async function grantAdmin({ uid, email, project }) {
  const app = initAdmin(project);
  const auth = getAuth(app);
  const db = getFirestore(app);

  const user = uid ? await auth.getUser(uid) : await auth.getUserByEmail(email);
  const resolvedUid = user.uid;
  const claims = user.customClaims || {};
  await auth.setCustomUserClaims(resolvedUid, { ...claims, admin: true, superadmin: true });

  await db.collection("admins").doc(resolvedUid).set(
    {
      uid: resolvedUid,
      email: user.email || email || null,
      displayName: user.displayName || null,
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  console.log(`Admin granted for uid=${resolvedUid} email=${user.email || email || "-"}`);
}

async function revokeAdmin({ uid, project }) {
  const app = initAdmin(project);
  const auth = getAuth(app);
  const db = getFirestore(app);

  const user = await auth.getUser(uid);
  const claims = { ...(user.customClaims || {}) };
  delete claims.admin;
  delete claims.superadmin;
  await auth.setCustomUserClaims(uid, claims);

  await db.collection("admins").doc(uid).delete();
  console.log(`Admin revoked for uid=${uid}`);
}

async function main() {
  const [action, ...rest] = process.argv.slice(2);
  if (!action || !["grant", "revoke"].includes(action)) usageAndExit();

  const args = parseArgs(rest);
  const uid = args.uid;
  const email = args.email;
  if (action === "grant" && !uid && !email) usageAndExit();
  if (action === "revoke" && !uid) usageAndExit();

  try {
    if (action === "grant") {
      await grantAdmin({ uid, email, project: args.project });
      return;
    }
    await revokeAdmin({ uid, project: args.project });
  } catch (err) {
    console.error("Failed:", err?.message || err);
    process.exit(1);
  }
}

await main();
