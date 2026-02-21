"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Timestamp, collection, doc, getDocs, limit, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { useEffect, useMemo, useState } from "react";
import { auth, db } from "../../firebase";
import { isAdminFromRoles, resolveUserAccess } from "../../role-access";

type ProfileFields = Record<string, unknown>;
type FormState = Record<string, string>;

const LOCKED_FOR_NON_ADMIN = new Set([
  "jabatan_nonstruktural",
  "jabatan_struktural",
  "jabatan_struktural_2",
  "status_jemaat",
  "status_dalam_organisasi",
]);
const ALWAYS_READONLY_FIELDS = new Set(["nomor_kk", "no_kk"]);
const HIDDEN_KEYS = new Set([
  "uid",
  "user_uid",
  "auth_uid",
  "role",
  "profil_lengkap",
  "profile_lengkap",
]);

const ORDER_SPECS: Array<{ label: string; keys: string[] }> = [
  { label: "Nomor Kartu Keluarga", keys: ["nomor_kk", "no_kk"] },
  { label: "Nomor Register Buku", keys: ["no_rek_buku", "no_reg_buku", "nomor_register_buku"] },
  { label: "Nama Panggilan", keys: ["nama_panggilan"] },
  { label: "Nama Keluarga", keys: ["nama_keluarga"] },
  { label: "Jenis Kelamin", keys: ["jenis_kelamin"] },
  { label: "Tempat Lahir", keys: ["tempat_lahir"] },
  { label: "Tanggal Lahir", keys: ["tanggal_lahir"] },
  { label: "Status Dalam Keluarga", keys: ["status_dalam_keluarga"] },
  { label: "Status Rumah", keys: ["status_rumah"] },
  { label: "Pekerjaan", keys: ["pekerjaan"] },
  { label: "Pendidikan", keys: ["pendidikan"] },
  { label: "Golongan Darah", keys: ["golongan_darah"] },
  { label: "Kategori Pelayanan", keys: ["kategori_pelayanan"] },
  { label: "Status Nikah", keys: ["status_pernikahan"] },
  { label: "Tempat Nikah (Jika Sudah Menikah)", keys: ["tempat_nikah"] },
  { label: "Tanggal Nikah", keys: ["tanggal_nikah"] },
  { label: "Alamat Rumah", keys: ["alamat_rumah"] },
  { label: "Alamat Domisili", keys: ["alamat_domisili"] },
  { label: "Status Dalam Organisasi", keys: ["status_dalam_organisasi"] },
  { label: "Lingkungan Pelayanan", keys: ["lingkungan_pelayanan"] },
  { label: "Jabatan Struktural", keys: ["jabatan_struktural"] },
  { label: "Jabatan Struktural 2", keys: ["jabatan_struktural_2"] },
  { label: "Jabatan Non Struktural", keys: ["jabatan_nonstruktural"] },
  { label: "Majelis Binaan", keys: ["majelis_binaan"] },
  { label: "Baptis", keys: ["status_baptis"] },
  { label: "Sidi", keys: ["status_sidi"] },
  { label: "Nomor HP", keys: ["no_hp"] },
  { label: "Email", keys: ["email"] },
  { label: "Tanggal Bergabung", keys: ["tgl_gabung_dijemaat"] },
  { label: "Status (Aktif / Nonaktif)", keys: ["status_jemaat"] },
];

const STATUS_ORGANISASI_OPTIONS = ["Pendeta", "Majelis", "Jemaat"];
const STATUS_ORGANISASI_MAJELIS_SUB_OPTIONS = ["Penatua", "Diaken"];
const STATUS_OPTIONS = ["Aktif", "Non Aktif"];
const STATUS_ORGANISASI_KEYS = new Set(["status_dalam_organisasi"]);
const STATUS_KEYS = new Set(["status_jemaat"]);
const TEXTAREA_KEYS = new Set(["alamat_rumah", "alamat_domisili"]);
const INACTIVE_STATUS_VALUES = new Set(["dinonaktifkan", "tidak aktif", "nonaktif", "non aktif", "inactive", "disabled"]);
const CANONICAL_FIELD_MAP: Record<string, string> = {
  no_kk: "nomor_kk",
  nomor_register_buku: "no_rek_buku",
  no_reg_buku: "no_rek_buku",
  no_register_buku: "no_rek_buku",
  register_buku: "no_rek_buku",
};
const DATE_KEYS = new Set(["tanggal_lahir", "tanggal_nikah", "tgl_gabung_dijemaat"]);
const LP_OPTIONS = Array.from({ length: 10 }, (_, i) => `LP ${i + 1}`);
const FIELD_SELECT_OPTIONS: Record<string, string[]> = {
  lingkungan_pelayanan: LP_OPTIONS,
  status_rumah: ["Milik Pribadi", "Sewa/Kontrak/Kost", "Tinggal Bersama Ortu/Family"],
  status_dalam_keluarga: ["Kepala Keluarga", "Istri", "Anak", "Cucu", "Menantu", "Saudara", "Family Lain", "Kakek", "Nenek", "Mertua"],
  status_baptis: ["Sudah", "Belum"],
  status_sidi: ["Sudah", "Belum"],
  golongan_darah: ["O", "A", "B", "AB", "Belum Tahu"],
  kategori_pelayanan: [
    "Bidang Pria Kaum Bapak (PKB)",
    "Bidang Wanita Kaum Ibu (WKI)",
    "Bidang LANSIA",
    "Bidang PEMUDA",
    "Bidang REMAJA",
    "Bidang ANAK",
  ],
  jenis_kelamin: ["Laki-Laki", "Perempuan"],
  status_pernikahan: ["Menikah", "Belum Menikah"],
};
const JABATAN_STRUKTURAL_TREE_PM: Record<string, string[]> = {
  "Badan Pekerja Harian Jemaat (BPHJ)": [
    "Ketua Jemaat",
    "Wakil Ketua I",
    "Wakil Ketua II",
    "Sekretaris",
    "Wakil Sekretaris",
    "Bendahara",
    "Wakil Bendahara",
  ],
  "Bidang Organisasi": [
    "Ketua Bidang Lansia",
    "Ketua Bidang Pria Kaum Bapak (PKB)",
    "Ketua Bidang Wanita Kaum Ibu (WKI)",
    "Ketua Bidang Pemuda",
    "Ketua Bidang Remaja",
    "Ketua Bidang Anak",
  ],
  "Bidang Kelembagaan": [
    "Ketua Bidang Pembangunan",
    "Ketua Bidang PWG",
    "Ketua Bidang Infokom",
    "Ketua Bidang USDET",
    "Ketua Bidang Kerumah Tanggaan",
    "Ketua Bidang Sos Diakonia",
    "Ketua Bidang Pemb. Ekonomi",
    "Ketua Bidang Pendidikan",
  ],
  "Koordinator Lingkungan": LP_OPTIONS.map((lp) => `Koordinator ${lp}`),
  "Pendeta Pelayan": ["Pendeta Pelayan I", "Pendeta Pelayan II", "Pendeta Pelayan III", "Pendeta Pelayan IV"],
};
const JABATAN_STRUKTURAL_TREE_JEMAAT: Record<string, string[]> = {
  BPPPG: ["Ketua BPPPG", "Sekretaris BPPPG", "Anggota BPPPG"],
};
const JABATAN_STRUKTURAL_2_OPTIONS = [
  "Koordinator Bidang Kelembagaan",
  "Koordinator Bidang Organisasi",
  ...LP_OPTIONS.map((lp) => `Koordinator ${lp}`),
  "Bendahara",
  "Bidang Lansia",
  "Bidang Pria Kaum Bapak (PKB)",
  "Bidang Wanita Kaum Ibu (WKI)",
  "Bidang Pemuda",
  "Bidang Remaja",
  "Bidang Anak",
  "Bidang Pembangunan",
  "Bidang PWG",
  "Bidang Infokom",
  "Bidang USDET",
  "Bidang Kerumah Tanggaan",
  "Bidang Sos Diakonia",
  "Bidang Pemb. Ekonomi",
  "Bidang Pendidikan",
  "Ketua Tim Multimedia",
];
const JABATAN_NONSTRUKTURAL_TREE: Record<string, string[]> = {
  Khusus: [
    "Ketua Panitia Pembangunan",
    "Sekretaris Panitia Pembangunan",
    "Bendahara Panitia Pembangunan",
    "Ketua PHBG",
    "Bendahara PHBG",
    "Sekretaris PHBG",
  ],
  Umum: [
    "Panitia PHBG",
    "Panitia Pembangunan",
    "Pengurus Bid. Pemuda Tk.Jemaat",
    "Pengurus Bid. PKB Tk. Jemaat",
    "Pengurus Bid. WKI Tk. Jemaat",
    "Pengurus Bid. Lansia Tk. Jemaat",
    "Pengurus Bid. Remaja Tk. Jemaat",
    "Pengurus Bidang PKB Linpgel",
    "Pengurus Bidang WKI Linpel",
    "Pengurus Bidang Pemuda Linpgel",
    "Pengurus Bidang Remaja Lingpel",
    "Pengurus Bidang Anak Lingpel",
    "Pegawai Organik Gereja",
    "Pegawai Honorer Gereja",
    "Kostor",
    "Security",
    "Admin",
    "Pengasuh Remaja",
    "Pengasuh Anak Sekolah Minggu",
    "Anggota Komisi",
    "Anggota PHBG",
    "Tim Multimedia",
  ],
};

const toDisplayText = (value: unknown): string => {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : "-";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "object" && value && "seconds" in (value as Record<string, unknown>)) {
    const ts = value as { seconds: number };
    return new Date(ts.seconds * 1000).toLocaleString("id-ID");
  }

  if (Array.isArray(value)) {
    const lines = value
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (typeof item === "object" && item) {
          const obj = item as Record<string, unknown>;
          const name = typeof obj.name === "string" ? obj.name : "";
          const code = typeof obj.code === "string" ? obj.code : "";
          const category = typeof obj.category === "string" ? obj.category : "";
          const lpSpecific = typeof obj.lp_specific === "string" ? obj.lp_specific : "";
          const main = [name, code].filter(Boolean).join(" ");
          const suffix = [category, lpSpecific].filter(Boolean).join(" | ");
          const combined = [main, suffix].filter(Boolean).join(" - ");
          return combined || "";
        }
        return "";
      })
      .filter(Boolean);
    return lines.length > 0 ? lines.join("\n") : "-";
  }

  if (typeof value === "object" && value) {
    const obj = value as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name : "";
    const code = typeof obj.code === "string" ? obj.code : "";
    const category = typeof obj.category === "string" ? obj.category : "";
    const combined = [name, code, category].filter(Boolean).join(" - ");
    return combined || "-";
  }

  return "-";
};

const stripKnownTitle = (name: string): string => name.replace(/^(Pdt\.|Pnt\.|Dkn\.)\s+/i, "").trim();

const resolveUserTitle = (statusDalamOrganisasi: unknown): string => {
  const status = String(statusDalamOrganisasi || "").trim().toLowerCase();
  if (!status) return "";
  if (status.includes("pendeta")) return "Pdt.";
  if (status.includes("penatua")) return "Pnt.";
  if (status.includes("diaken")) return "Dkn.";
  return "";
};

const formatDisplayNameWithTitle = (name: unknown, statusDalamOrganisasi: unknown): string => {
  const rawName = toDisplayText(name);
  if (rawName === "-") return "-";
  const title = resolveUserTitle(statusDalamOrganisasi);
  const cleanName = stripKnownTitle(rawName);
  return title ? `${title} ${cleanName}` : cleanName;
};

const toFormString = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "object" && value && "seconds" in (value as Record<string, unknown>)) {
    const ts = value as { seconds: number };
    return new Date(ts.seconds * 1000).toISOString();
  }
  return JSON.stringify(value);
};

const isEditableScalar = (value: unknown): boolean =>
  value === null || value === undefined || ["string", "number", "boolean"].includes(typeof value);

const isInactiveStatus = (value: unknown): boolean => {
  if (typeof value !== "string") return false;
  return INACTIVE_STATUS_VALUES.has(value.trim().toLowerCase());
};

const hasMeaningfulValue = (value: unknown): boolean => {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  return true;
};

const coalesceFieldValue = (source: ProfileFields, keys: string[]): unknown => {
  for (const key of keys) {
    if (hasMeaningfulValue(source[key])) return source[key];
  }
  return source[keys[0]];
};

const pickPreferredKeyFromFields = (keys: string[], source: ProfileFields): string => {
  const withValue = keys.find((key) => hasMeaningfulValue(source[key]));
  if (withValue) return withValue;
  const existing = keys.find((key) => key in source);
  return existing || keys[0];
};

const pickPreferredKeyFromForm = (keys: string[], source: FormState): string => {
  const withValue = keys.find((key) => (source[key] || "").trim() !== "");
  if (withValue) return withValue;
  const existing = keys.find((key) => source[key] !== undefined);
  return existing || keys[0];
};

const normalizeProfileFields = (raw: ProfileFields): ProfileFields => {
  const normalized: ProfileFields = { ...raw };
  normalized.golongan_darah = coalesceFieldValue(normalized, ["golongan_darah", "gol_darah"]);
  normalized.tempat_lahir = coalesceFieldValue(normalized, ["tempat_lahir", "tmpt_lahir"]);
  normalized.tanggal_lahir = coalesceFieldValue(normalized, ["tanggal_lahir", "tgl_lahir"]);
  normalized.tanggal_nikah = coalesceFieldValue(normalized, ["tanggal_nikah", "tgl_nikah"]);
  normalized.tgl_gabung_dijemaat = coalesceFieldValue(normalized, [
    "tgl_gabung_dijemaat",
    "tanggal_bergabung",
    "tgl_bergabung",
  ]);
  normalized.alamat_domisili = coalesceFieldValue(normalized, ["alamat_domisili", "alamat_domisli"]);
  normalized.status_pernikahan = coalesceFieldValue(normalized, ["status_pernikahan", "status_nikah"]);
  normalized.status_dalam_organisasi = coalesceFieldValue(normalized, ["status_dalam_organisasi", "status_organisasi"]);
  normalized.lingkungan_pelayanan = coalesceFieldValue(normalized, ["lingkungan_pelayanan", "lingkungan"]);
  normalized.jabatan_nonstruktural = coalesceFieldValue(normalized, ["jabatan_nonstruktural", "jabatan"]);
  normalized.status_jemaat = coalesceFieldValue(normalized, ["status_jemaat", "status_aktif", "status"]);
  normalized.nomor_kk = coalesceFieldValue(normalized, ["nomor_kk", "no_kk"]);
  normalized.nomor_register_buku = coalesceFieldValue(normalized, [
    "no_rek_buku",
    "no_reg_buku",
    "nomor_register_buku",
    "no_register_buku",
    "register_buku",
  ]);
  return normalized;
};

const sanitizeAlnum = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

const extractBirthYear = (value: unknown): string => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "";
  const m = text.match(/(\d{4})/g);
  if (!m || m.length === 0) return "";
  return m[m.length - 1];
};

const buildNoIdJemaat = (docId: string, values: Record<string, unknown>): string => {
  const autoPart = sanitizeAlnum(docId).slice(0, 4);
  const registerPart = sanitizeAlnum(
    String(
      values.no_rek_buku ||
        values.no_reg_buku ||
        values.nomor_register_buku ||
        values.no_register_buku ||
        values.register_buku ||
        "",
    ),
  );
  const lpPart = sanitizeAlnum(String(values.lingkungan_pelayanan || ""));
  const yearPart = sanitizeAlnum(extractBirthYear(values.tanggal_lahir)).slice(-4);
  const parts = [autoPart, registerPart, lpPart, yearPart];
  if (parts.some((part) => !part)) return "";
  return parts.join("");
};

const buildNomorKk = (values: Record<string, unknown>): string => {
  const statusKeluarga = String(values.status_dalam_keluarga || "").trim().toLowerCase();
  if (statusKeluarga !== "kepala keluarga") return "";

  const familyPart = sanitizeAlnum(String(values.nama_keluarga || "")).slice(0, 3);
  const registerDigits = String(
    values.no_rek_buku || values.no_reg_buku || values.nomor_register_buku || values.no_register_buku || "",
  ).replace(/\D/g, "");
  const registerPart = registerDigits.slice(0, 2);
  const lpPart = sanitizeAlnum(String(values.lingkungan_pelayanan || ""));
  const joinYearPart = sanitizeAlnum(extractBirthYear(values.tgl_gabung_dijemaat)).slice(-4);
  const parts = [familyPart, registerPart, lpPart, joinYearPart];
  if (parts.some((part) => !part)) return "";
  return parts.join("");
};

const getMissingNoIdFields = (values: Record<string, unknown>): string[] => {
  const missing: string[] = [];
  if (
    !sanitizeAlnum(
      String(
        values.no_rek_buku ||
          values.no_reg_buku ||
          values.nomor_register_buku ||
          values.no_register_buku ||
          values.register_buku ||
          "",
      ),
    )
  ) {
    missing.push("Nomor Register Buku");
  }
  if (!sanitizeAlnum(String(values.lingkungan_pelayanan || ""))) missing.push("Lingkungan Pelayanan");
  if (!sanitizeAlnum(extractBirthYear(values.tanggal_lahir))) missing.push("Tanggal Lahir (tahun)");
  return missing;
};

const extractTextList = (value: unknown): string[] => {
  if (value === null || value === undefined) return [];
  if (typeof value === "string") {
    const v = value.trim();
    return v ? [v] : [];
  }
  if (Array.isArray(value)) {
    return value
      .flatMap((item) => extractTextList(item))
      .filter(Boolean);
  }
  if (typeof value === "object" && value) {
    const obj = value as Record<string, unknown>;
    const preferred = [obj.name, obj.jabatan, obj.title, obj.code]
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim())
      .filter(Boolean);
    if (preferred.length > 0) return [preferred.join(" ")];
  }
  return [];
};

const extractPrimaryJabatan = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    for (const item of value) {
      const extracted = extractPrimaryJabatan(item);
      if (extracted) return extracted;
    }
    return "";
  }
  if (typeof value === "object" && value) {
    const obj = value as Record<string, unknown>;
    if (typeof obj.name === "string" && obj.name.trim()) return obj.name.trim();
    if (typeof obj.jabatan === "string" && obj.jabatan.trim()) return obj.jabatan.trim();
    if (typeof obj.title === "string" && obj.title.trim()) return obj.title.trim();
    return "";
  }
  return "";
};

const normalizeJabatanString = (value: unknown): string => extractPrimaryJabatan(value);
const normalizeStatusOrg = (value: string): string => value.trim().toLowerCase();
const getStrukturalTreeByStatusOrg = (statusOrg: string): Record<string, string[]> => {
  const normalized = normalizeStatusOrg(statusOrg);
  if (normalized.includes("jemaat")) return JABATAN_STRUKTURAL_TREE_JEMAAT;
  return JABATAN_STRUKTURAL_TREE_PM;
};
const findGroupByValue = (tree: Record<string, string[]>, value: string): string => {
  const target = value.trim();
  if (!target) return "";
  for (const [group, items] of Object.entries(tree)) {
    if (items.includes(target)) return group;
  }
  return "";
};
const flattenTreeValues = (tree: Record<string, string[]>): string[] => Object.values(tree).flatMap((items) => items);

const normalizeDateString = (value: string): string => {
  const text = value.trim();
  if (!text) return "";
  const ymd = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymd) {
    const [, y, m, d] = ymd;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  return text;
};

const toTimestamp = (dateText: string): Timestamp | null => {
  if (!dateText) return null;
  const m = dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [, y, mo, d] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), 0, 0, 0);
  if (Number.isNaN(date.getTime())) return null;
  return Timestamp.fromDate(date);
};

const toSudahBelum = (value: unknown): string => {
  if (typeof value === "boolean") return value ? "Sudah" : "Belum";
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return "-";
    if (["true", "sudah", "yes", "ya", "1"].includes(normalized)) return "Sudah";
    if (["false", "belum", "no", "tidak", "0"].includes(normalized)) return "Belum";
    return value.trim();
  }
  return toDisplayText(value);
};

const getDisplayFieldValue = (key: string, value: unknown, allFields: ProfileFields): string => {
  if (["status_baptis", "status_sidi"].includes(key)) {
    return toSudahBelum(value);
  }

  if (key === "jabatan_struktural") {
    const strukturalList = extractTextList(value);
    return strukturalList.length > 0 ? strukturalList.join(", ") : "-";
  }

  if (key === "jabatan_nonstruktural") {
    const primary = extractPrimaryJabatan(value);
    if (!primary) return "-";
    const strukturalSet = new Set(extractTextList(allFields.jabatan_struktural).map((v) => v.toLowerCase()));
    return strukturalSet.has(primary.toLowerCase()) ? "-" : primary;
  }

  return toDisplayText(value);
};

function VerifiedBadge({ tone }: { tone: "gold" | "blue" | "gray" }) {
  const isGold = tone === "gold";
  const isGray = tone === "gray";
  return (
    <span className="inline-flex h-[15px] w-[15px] items-center justify-center align-middle" aria-hidden="true">
      <svg viewBox="0 0 32 32" className="h-[15px] w-[15px]">
        <defs>
          <linearGradient id={`verified-${tone}`} x1="0" y1="0" x2="0" y2="1">
            {isGold ? (
              <>
                <stop offset="0%" stopColor="#facc15" />
                <stop offset="100%" stopColor="#f59e0b" />
              </>
            ) : isGray ? (
              <>
                <stop offset="0%" stopColor="#9ca3af" />
                <stop offset="100%" stopColor="#6b7280" />
              </>
            ) : (
              <>
                <stop offset="0%" stopColor="#3b82f6" />
                <stop offset="100%" stopColor="#1d4ed8" />
              </>
            )}
          </linearGradient>
        </defs>
        <path
          d="M16 1.5c2.2 0 4 1.4 4.8 3.3 1-.4 2-.6 3-.6 4 0 7.2 3.2 7.2 7.2 0 1-.2 2-.6 3 1.9.8 3.3 2.6 3.3 4.8s-1.4 4-3.3 4.8c.4 1 .6 2 .6 3 0 4-3.2 7.2-7.2 7.2-1 0-2-.2-3-.6-.8 1.9-2.6 3.3-4.8 3.3s-4-1.4-4.8-3.3c-1 .4-2 .6-3 .6-4 0-7.2-3.2-7.2-7.2 0-1 .2-2 .6-3-1.9-.8-3.3-2.6-3.3-4.8s1.4-4 3.3-4.8c-.4-1-.6-2-.6-3 0-4 3.2-7.2 7.2-7.2 1 0 2 .2 3 .6.8-1.9 2.6-3.3 4.8-3.3z"
          fill={`url(#verified-${tone})`}
          stroke="#ffffff"
          strokeWidth="1.2"
        />
        <path
          d="M10.4 16.5l3.5 3.6 7.7-8"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function RowDetail({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="py-3 border-b border-gray-100">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-sm text-gray-800 mt-1 break-words whitespace-pre-line">{toDisplayText(value)}</p>
    </div>
  );
}

function FormInput({
  label,
  name,
  value,
  onChange,
  disabled = false,
  textarea = false,
  type = "text",
}: {
  label: string;
  name: string;
  value: string;
  onChange: (name: string, value: string) => void;
  disabled?: boolean;
  textarea?: boolean;
  type?: "text" | "date";
}) {
  return (
    <div>
      <label htmlFor={name} className="mb-1 block text-xs font-semibold uppercase text-gray-600">
        {label}
      </label>
      {textarea ? (
        <textarea
          id={name}
          value={value}
          onChange={(e) => onChange(name, e.target.value)}
          disabled={disabled}
          rows={3}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100"
        />
      ) : (
        <input
          id={name}
          type={type}
          value={value}
          onChange={(e) => onChange(name, e.target.value)}
          disabled={disabled}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100"
        />
      )}
    </div>
  );
}

function FormSelect({
  label,
  name,
  value,
  onChange,
  options,
  disabled = false,
  placeholder = "Pilih opsi",
}: {
  label: string;
  name: string;
  value: string;
  onChange: (name: string, value: string) => void;
  options: string[];
  disabled?: boolean;
  placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="mb-1 block text-xs font-semibold uppercase text-gray-600">
        {label}
      </label>
      <select
        id={name}
        value={value}
        onChange={(e) => onChange(name, e.target.value)}
        disabled={disabled}
        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100"
      >
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function ProfilJemaatPage() {
  const params = useParams<{ id: string }>();
  const [fields, setFields] = useState<ProfileFields | null>(null);
  const [form, setForm] = useState<FormState>({});
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [ownerProfileId, setOwnerProfileId] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveSuccess, setSaveSuccess] = useState("");
  const [majelisBinaanOptions, setMajelisBinaanOptions] = useState<string[]>([]);
  const [jabatanStrukturalGroup, setJabatanStrukturalGroup] = useState("");
  const [jabatanNonstrukturalGroup, setJabatanNonstrukturalGroup] = useState("");
  const [statusOrganisasiMain, setStatusOrganisasiMain] = useState("");
  const [statusOrganisasiMajelisSub, setStatusOrganisasiMajelisSub] = useState("");

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      const access = await resolveUserAccess(user);
      const admin = isAdminFromRoles(access.roles);
      setIsAdmin(admin);
      setOwnerProfileId(access.profileId);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);
  useEffect(() => {
    const unsubscribe = onSnapshot(
      query(collection(db, "jemaat")),
      (snapshot) => {
        const options = snapshot.docs
          .map((docSnap) => docSnap.data() as ProfileFields)
          .filter((item) => {
            const status = String(item.status_dalam_organisasi || item.status_organisasi || "").trim().toLowerCase();
            return status.includes("majelis");
          })
          .map((item) =>
            formatDisplayNameWithTitle(item.nama, item.status_dalam_organisasi || item.status_organisasi),
          )
          .filter(Boolean)
          .filter((name, index, arr) => arr.indexOf(name) === index)
          .sort((a, b) => a.localeCompare(b, "id"));
        setMajelisBinaanOptions(options);
      },
      () => {
        setMajelisBinaanOptions([]);
      },
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!params?.id || !authReady) return;
    if (!isAdmin && ownerProfileId !== params.id) {
      setPermissionDenied(true);
      setLoading(false);
      return;
    }
    const ref = doc(db, "jemaat", params.id);
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        setPermissionDenied(false);
        if (!snap.exists()) {
          setFields(null);
          setNotFound(true);
          setLoading(false);
          return;
        }

        const raw = snap.data() as ProfileFields;
        const jabatanRaw = typeof raw.jabatan_nonstruktural === "string" ? raw.jabatan_nonstruktural.trim() : "";
        const statusOrgRaw = typeof raw.status_dalam_organisasi === "string" ? raw.status_dalam_organisasi.trim() : "";
        const legacyJemaat = jabatanRaw.toLowerCase() === "jemaat" && !statusOrgRaw;
        const normalized = normalizeProfileFields({
          ...raw,
          status_dalam_organisasi: statusOrgRaw || (legacyJemaat ? "Jemaat" : raw.status_dalam_organisasi || ""),
          jabatan_nonstruktural: legacyJemaat ? "" : raw.jabatan_nonstruktural || raw.jabatan || "",
        });

        const nextForm: FormState = {};
        for (const [k, v] of Object.entries(normalized)) {
          if (HIDDEN_KEYS.has(k)) continue;
          if (k === "jabatan_struktural" || k === "jabatan_nonstruktural") {
            nextForm[k] = normalizeJabatanString(v);
            continue;
          }
          if (k === "jabatan_struktural_2") {
            const raw = toFormString(v);
            nextForm[k] = raw.toLowerCase().startsWith("bendahara") ? "Bendahara" : raw;
            continue;
          }
          if (isEditableScalar(v)) nextForm[k] = toFormString(v);
        }
        for (const spec of ORDER_SPECS) {
          const key = pickPreferredKeyFromFields(spec.keys, normalized);
          if (nextForm[key] === undefined) nextForm[key] = "";
        }

        setFields(normalized);
        setForm(nextForm);
        setNotFound(false);
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        if (error.code === "permission-denied") {
          setPermissionDenied(true);
          return;
        }
        setNotFound(true);
      },
    );

    return () => unsubscribe();
  }, [params?.id, authReady, isAdmin, ownerProfileId]);

  const orderedFieldEntries = useMemo(() => {
    const used = new Set<string>();
    const ordered = ORDER_SPECS.map((spec) => {
      const chosen = pickPreferredKeyFromForm(spec.keys, form);
      used.add(chosen);
      return { key: chosen, label: spec.label };
    });
    return ordered;
  }, [form]);
  useEffect(() => {
    const statusOrg = form.status_dalam_organisasi || "";
    const strukturalTree = getStrukturalTreeByStatusOrg(statusOrg);
    const detectedStrukturalGroup = findGroupByValue(strukturalTree, form.jabatan_struktural || "");
    setJabatanStrukturalGroup((prev) => (prev && strukturalTree[prev] ? prev : detectedStrukturalGroup));

    const detectedNonstrukturalGroup = findGroupByValue(JABATAN_NONSTRUKTURAL_TREE, form.jabatan_nonstruktural || "");
    setJabatanNonstrukturalGroup((prev) =>
      prev && JABATAN_NONSTRUKTURAL_TREE[prev] ? prev : detectedNonstrukturalGroup,
    );
  }, [form.status_dalam_organisasi, form.jabatan_struktural, form.jabatan_nonstruktural]);
  useEffect(() => {
    const statusOrg = form.status_dalam_organisasi || "";
    const currentStruktural = (form.jabatan_struktural || "").trim();
    if (!currentStruktural) return;
    const allowedStruktural = flattenTreeValues(getStrukturalTreeByStatusOrg(statusOrg));
    if (!allowedStruktural.includes(currentStruktural)) {
      setForm((prev) => ({ ...prev, jabatan_struktural: "" }));
    }
  }, [form.status_dalam_organisasi, form.jabatan_struktural]);
  useEffect(() => {
    const currentNonstruktural = (form.jabatan_nonstruktural || "").trim();
    if (!currentNonstruktural) return;
    const allowedNonstruktural = flattenTreeValues(JABATAN_NONSTRUKTURAL_TREE);
    if (!allowedNonstruktural.includes(currentNonstruktural)) {
      setForm((prev) => ({ ...prev, jabatan_nonstruktural: "" }));
    }
  }, [form.jabatan_nonstruktural]);
  useEffect(() => {
    const statusOrg = (form.status_dalam_organisasi || "").trim();
    if (!statusOrg) {
      setStatusOrganisasiMain("");
      setStatusOrganisasiMajelisSub("");
      return;
    }
    const lower = statusOrg.toLowerCase();
    if (lower.startsWith("majelis")) {
      setStatusOrganisasiMain("Majelis");
      if (lower.includes("penatua")) setStatusOrganisasiMajelisSub("Penatua");
      else if (lower.includes("diaken")) setStatusOrganisasiMajelisSub("Diaken");
      else setStatusOrganisasiMajelisSub("");
      return;
    }
    if (lower.includes("pendeta")) {
      setStatusOrganisasiMain("Pendeta");
      setStatusOrganisasiMajelisSub("");
      return;
    }
    if (lower.includes("jemaat")) {
      setStatusOrganisasiMain("Jemaat");
      setStatusOrganisasiMajelisSub("");
      return;
    }
    setStatusOrganisasiMain(statusOrg);
    setStatusOrganisasiMajelisSub("");
  }, [form.status_dalam_organisasi]);

  const statusValue = useMemo(
    () => fields?.status_jemaat ?? "",
    [fields],
  );
  const isDataLocked = isInactiveStatus(statusValue);
  const namaDisplay = useMemo(
    () => formatDisplayNameWithTitle(fields?.nama, fields?.status_dalam_organisasi ?? fields?.status_organisasi),
    [fields?.nama, fields?.status_dalam_organisasi, fields?.status_organisasi],
  );
  const idJemaatDisplay = useMemo(() => toDisplayText(fields?.no_id_jemaat), [fields?.no_id_jemaat]);
  const jabatanStrukturalDisplay = useMemo(
    () => (fields ? getDisplayFieldValue("jabatan_struktural", fields.jabatan_struktural, fields) : "-"),
    [fields],
  );
  const jabatanDisplay = useMemo(
    () => (fields ? getDisplayFieldValue("jabatan_nonstruktural", fields.jabatan_nonstruktural, fields) : "-"),
    [fields],
  );
  const jabatanStruktural2Display = useMemo(() => toDisplayText(fields?.jabatan_struktural_2), [fields?.jabatan_struktural_2]);

  const handleChange = (name: string, value: string) => {
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSave = async () => {
    if (!params?.id || !fields) return;
    if (isDataLocked && !isAdmin) {
      setSaveError("Data jemaat berstatus nonaktif dan terkunci.");
      return;
    }

    setSaving(true);
    setSaveError("");
    setSaveSuccess("");

    const payload: Record<string, unknown> = {};
    for (const key of Object.keys(form)) {
      const canonicalKey = CANONICAL_FIELD_MAP[key] || key;
      let nextValue = form[key]?.trim() || "";
      if (canonicalKey === "jabatan_struktural" || canonicalKey === "jabatan_nonstruktural") {
        nextValue = normalizeJabatanString(nextValue);
      }
      if (canonicalKey === "jabatan_struktural_2" && normalizeJabatanString(nextValue) === "Bendahara") {
        const lp = String(form.lingkungan_pelayanan || fields?.lingkungan_pelayanan || "").trim();
        nextValue = lp ? `Bendahara ${lp}` : "Bendahara";
      }
      if (DATE_KEYS.has(canonicalKey)) {
        nextValue = normalizeDateString(nextValue);
      }
      if (!payload[canonicalKey] || nextValue) {
        payload[canonicalKey] = nextValue;
      }
      if (DATE_KEYS.has(canonicalKey)) {
        const ts = toTimestamp(nextValue);
        if (ts) payload[`${canonicalKey}_ts`] = ts;
      }
    }

    const mergedValues: Record<string, unknown> = { ...fields, ...payload };
    const currentNoId = typeof mergedValues.no_id_jemaat === "string" ? mergedValues.no_id_jemaat.trim() : "";
    const missingNoIdFields = getMissingNoIdFields(mergedValues);
    if (!currentNoId && missingNoIdFields.length > 0) {
      setSaveError(
        `Gagal menyimpan: data input belum lengkap. Lengkapi ${missingNoIdFields.join(", ")} untuk membuat ID Jemaat otomatis.`,
      );
      return;
    }

    const generatedNoId = buildNoIdJemaat(params.id, mergedValues);
    if (generatedNoId) {
      payload.no_id_jemaat = generatedNoId;
    }
    const generatedNomorKk = buildNomorKk(mergedValues);
    if (generatedNomorKk) {
      payload.nomor_kk = generatedNomorKk;
    } else {
      const namaKeluarga = String(mergedValues.nama_keluarga || "").trim();
      const statusDalamKeluarga = String(mergedValues.status_dalam_keluarga || "").trim().toLowerCase();
      if (namaKeluarga && statusDalamKeluarga !== "kepala keluarga") {
        const familySnap = await getDocs(
          query(collection(db, "jemaat"), where("nama_keluarga", "==", namaKeluarga), limit(20)),
        );
        const familyNomorKk = familySnap.docs
          .filter((d) => d.id !== params.id)
          .map((d) => d.data() as ProfileFields)
          .sort((a, b) => {
            const aHead = String(a.status_dalam_keluarga || "").trim().toLowerCase() === "kepala keluarga" ? 0 : 1;
            const bHead = String(b.status_dalam_keluarga || "").trim().toLowerCase() === "kepala keluarga" ? 0 : 1;
            return aHead - bHead;
          })
          .map((d) => String(d.nomor_kk || "").trim())
          .find((v) => v);

        if (familyNomorKk) {
          payload.nomor_kk = familyNomorKk;
        }
      }
    }

    if (!isAdmin) {
      const preserveForUser = [
        "jabatan_nonstruktural",
        "jabatan_struktural",
        "jabatan_struktural_2",
        "status_jemaat",
        "status_dalam_organisasi",
      ];
      for (const key of preserveForUser) {
        const original = fields[key];
        payload[key] = typeof original === "string" ? original : "";
      }
    }

    const allowedStruktural = flattenTreeValues(getStrukturalTreeByStatusOrg(String(payload.status_dalam_organisasi || "")));
    const strukturalValue = String(payload.jabatan_struktural || "").trim();
    if (strukturalValue && !allowedStruktural.includes(strukturalValue)) {
      payload.jabatan_struktural = "";
    }
    const allowedNonstruktural = flattenTreeValues(JABATAN_NONSTRUKTURAL_TREE);
    const nonstrukturalValue = String(payload.jabatan_nonstruktural || "").trim();
    if (nonstrukturalValue && !allowedNonstruktural.includes(nonstrukturalValue)) {
      payload.jabatan_nonstruktural = "";
    }

    if (isDataLocked && isAdmin) {
      // Saat terkunci, admin hanya boleh melakukan reaktivasi melalui field status.
      for (const key of Object.keys(payload)) {
        if (STATUS_KEYS.has(key)) continue;
        const original = fields[key];
        payload[key] = typeof original === "string" ? original : "";
      }
    }

    try {
      await updateDoc(doc(db, "jemaat", params.id), payload);
      setSaveSuccess("Perubahan profil berhasil disimpan.");
      setIsEditing(false);
    } catch (error: unknown) {
      const message = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
      if (message.includes("permission-denied")) {
        setSaveError("Gagal menyimpan: akses ditolak oleh aturan Firebase.");
      } else {
        setSaveError("Gagal menyimpan perubahan. Periksa kelengkapan data lalu coba lagi.");
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-4xl rounded-xl border border-gray-200 bg-white p-8 text-center text-gray-500">
          Memuat profil jemaat...
        </div>
      </main>
    );
  }

  if (notFound || !fields) {
    return (
      <main className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-4xl rounded-xl border border-gray-200 bg-white p-8 text-center">
          <p className="text-gray-700 font-semibold">Data jemaat tidak ditemukan.</p>
          <Link
            href="/jemaat"
            className="mt-4 inline-block rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 transition"
          >
            Kembali ke Data Jemaat
          </Link>
        </div>
      </main>
    );
  }

  if (permissionDenied) {
    return (
      <main className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-4xl rounded-xl border border-red-200 bg-red-50 p-8 text-center">
          <p className="text-red-700 font-semibold">Akses profil jemaat ditolak oleh aturan Firebase.</p>
          <p className="mt-2 text-sm text-red-600">
            Minta admin mengaktifkan data atau perbarui hak akses akun Anda.
          </p>
          <Link
            href="/jemaat"
            className="mt-4 inline-block rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 transition"
          >
            Kembali ke Data Jemaat
          </Link>
        </div>
      </main>
    );
  }

  if (isDataLocked && !isAdmin) {
    return (
      <main className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-4xl rounded-xl border border-amber-200 bg-amber-50 p-8 text-center">
          <p className="text-amber-800 font-semibold">
            Data jemaat ini berstatus nonaktif/dinonaktifkan dan telah terkunci.
          </p>
          <p className="mt-2 text-sm text-amber-700">
            Data tidak diikutkan dalam pemanggilan daftar jemaat aktif dan tidak bisa diubah.
          </p>
          <Link
            href="/jemaat"
            className="mt-4 inline-block rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 transition"
          >
            Kembali ke Data Jemaat
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-5xl">
        <div className="mb-4">
          <Link href="/jemaat" className="text-sm font-semibold text-blue-700 hover:underline">
            Kembali ke Data Jemaat
          </Link>
        </div>

        <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-lg">
          <div className="bg-blue-800 px-6 py-5 text-white">
            <h1 className="text-2xl font-bold">Profil Jemaat</h1>
            <p className="text-blue-100 text-sm">Detail data pribadi jemaat</p>
            {isDataLocked ? (
              <p className="mt-2 text-xs font-semibold text-amber-200">
                Data ini sedang terkunci (status nonaktif). Admin hanya dapat mengubah status untuk mengaktifkan ulang.
              </p>
            ) : null}
          </div>

          <div className="grid gap-6 p-5 sm:p-6 md:grid-cols-[240px_1fr] md:gap-8">
            <div className="flex flex-col items-center text-center md:pt-1">
              {typeof fields.foto_url === "string" && fields.foto_url.trim() ? (
                <Image
                  src={fields.foto_url}
                  alt={typeof fields.nama === "string" ? fields.nama : "Foto jemaat"}
                  width={180}
                  height={180}
                  className="h-44 w-44 rounded-xl border object-cover"
                  unoptimized
                />
              ) : (
                <div className="flex h-44 w-44 items-center justify-center rounded-xl border bg-gray-100 text-4xl font-bold text-gray-400">
                  {typeof fields.nama === "string" && fields.nama ? fields.nama.charAt(0) : "?"}
                </div>
              )}
              <p className="mt-4 max-w-[220px] text-balance text-lg font-bold leading-tight text-gray-800 sm:text-xl">
                {namaDisplay}
              </p>
              <p className="mt-1 text-sm font-medium tracking-wide text-blue-700 font-mono">{idJemaatDisplay}</p>
              <div className="mt-4">
                <span className="inline-flex max-w-[220px] items-center justify-center gap-2 text-sm font-medium leading-snug text-gray-800">
                  <span className="text-balance">{jabatanStrukturalDisplay}</span>
                  {jabatanStrukturalDisplay !== "-" ? <VerifiedBadge tone="gold" /> : null}
                </span>
              </div>
              <div className="mt-2">
                <span className="inline-flex max-w-[220px] items-center justify-center gap-2 text-sm leading-snug text-gray-700">
                  <span className="text-balance">{jabatanStruktural2Display}</span>
                  {jabatanStruktural2Display !== "-" ? <VerifiedBadge tone="blue" /> : null}
                </span>
              </div>
              <div className="mt-2">
                <span className="inline-flex max-w-[220px] items-center justify-center gap-2 text-sm leading-snug text-gray-700">
                  <span className="text-balance">{jabatanDisplay}</span>
                  {jabatanDisplay !== "-" ? <VerifiedBadge tone="gray" /> : null}
                </span>
              </div>
            </div>

            <div className="grid gap-1 md:grid-cols-2 md:gap-x-8">
              {orderedFieldEntries.map(({ key, label }) => (
                <RowDetail key={key} label={label} value={getDisplayFieldValue(key, fields[key], fields)} />
              ))}
            </div>
          </div>

          <div className="border-t border-gray-200 bg-gray-50 px-6 py-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h2 className="text-base font-bold text-gray-800">Edit Profil</h2>
                <p className="text-sm text-gray-500">
                  Form menyesuaikan field yang tersedia di dokumen Firebase.
                </p>
                <p className="mt-1 text-xs font-semibold text-gray-600">
                  Mode akses: {isAdmin ? "Admin" : "User"}
                </p>
              </div>

              {!isEditing ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(true);
                    setSaveError("");
                    setSaveSuccess("");
                  }}
                  className="rounded-md bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-600 transition"
                >
                  Edit Profil
                </button>
              ) : null}
            </div>

            {isEditing ? (
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {orderedFieldEntries.map(({ key, label }) => {
                  if (["nama", "no_id_jemaat", "foto_url"].includes(key) || HIDDEN_KEYS.has(key)) {
                    return null;
                  }
                  const disabled =
                    ALWAYS_READONLY_FIELDS.has(key) ||
                    (!isAdmin && LOCKED_FOR_NON_ADMIN.has(key)) ||
                    (isDataLocked && isAdmin && !STATUS_KEYS.has(key));
                  if (key === "jabatan_struktural") {
                    if (!isAdmin) {
                      return (
                        <FormInput
                          key={key}
                          label={label}
                          name={key}
                          value={form[key] || ""}
                          onChange={handleChange}
                          disabled
                        />
                      );
                    }
                    const tree = getStrukturalTreeByStatusOrg(form.status_dalam_organisasi || "");
                    const groupOptions = Object.keys(tree);
                    const selectedGroup = jabatanStrukturalGroup || findGroupByValue(tree, form[key] || "");
                    const itemOptions = selectedGroup ? tree[selectedGroup] || [] : [];
                    return (
                      <div key={key} className="space-y-2">
                        <FormSelect
                          label={`${label} - Kelompok`}
                          name="jabatan_struktural_group"
                          value={selectedGroup}
                          onChange={(_, value) => {
                            setJabatanStrukturalGroup(value);
                            handleChange("jabatan_struktural", "");
                          }}
                          options={groupOptions}
                          disabled={disabled}
                          placeholder="Pilih kelompok jabatan"
                        />
                        <FormSelect
                          label={label}
                          name={key}
                          value={form[key] || ""}
                          onChange={handleChange}
                          options={itemOptions}
                          disabled={disabled || !selectedGroup}
                          placeholder="Pilih jabatan struktural"
                        />
                      </div>
                    );
                  }
                  if (key === "jabatan_nonstruktural") {
                    if (!isAdmin) {
                      return (
                        <FormInput
                          key={key}
                          label={label}
                          name={key}
                          value={form[key] || ""}
                          onChange={handleChange}
                          disabled
                        />
                      );
                    }
                    const groupOptions = Object.keys(JABATAN_NONSTRUKTURAL_TREE);
                    const selectedGroup = jabatanNonstrukturalGroup || findGroupByValue(JABATAN_NONSTRUKTURAL_TREE, form[key] || "");
                    const itemOptions = selectedGroup ? JABATAN_NONSTRUKTURAL_TREE[selectedGroup] || [] : [];
                    return (
                      <div key={key} className="space-y-2">
                        <FormSelect
                          label={`${label} - Kelompok`}
                          name="jabatan_nonstruktural_group"
                          value={selectedGroup}
                          onChange={(_, value) => {
                            setJabatanNonstrukturalGroup(value);
                            handleChange("jabatan_nonstruktural", "");
                          }}
                          options={groupOptions}
                          disabled={disabled}
                          placeholder="Pilih kelompok jabatan"
                        />
                        <FormSelect
                          label={label}
                          name={key}
                          value={form[key] || ""}
                          onChange={handleChange}
                          options={itemOptions}
                          disabled={disabled || !selectedGroup}
                          placeholder="Pilih jabatan non struktural"
                        />
                      </div>
                    );
                  }
                  if (key === "jabatan_struktural_2") {
                    return (
                      <FormSelect
                        key={key}
                        label={label}
                        name={key}
                        value={form[key] || ""}
                        onChange={handleChange}
                        options={JABATAN_STRUKTURAL_2_OPTIONS}
                        disabled={disabled}
                        placeholder="Pilih jabatan struktural 2"
                      />
                    );
                  }
                  if (key === "majelis_binaan") {
                    return (
                      <FormSelect
                        key={key}
                        label={label}
                        name={key}
                        value={form[key] || ""}
                        onChange={handleChange}
                        options={majelisBinaanOptions}
                        disabled={disabled}
                        placeholder="Pilih majelis binaan"
                      />
                    );
                  }
                  if (STATUS_ORGANISASI_KEYS.has(key)) {
                    if (!isAdmin) {
                      return (
                        <FormInput
                          key={key}
                          label={label}
                          name={key}
                          value={form[key] || ""}
                          onChange={handleChange}
                          disabled
                        />
                      );
                    }
                    return (
                      <div key={key} className="space-y-2">
                        <FormSelect
                          label={label}
                          name="status_dalam_organisasi_main"
                          value={statusOrganisasiMain}
                          onChange={(_, value) => {
                            setStatusOrganisasiMain(value);
                            if (value !== "Majelis") {
                              setStatusOrganisasiMajelisSub("");
                              handleChange("status_dalam_organisasi", value);
                            } else {
                              handleChange("status_dalam_organisasi", "Majelis");
                            }
                          }}
                          options={STATUS_ORGANISASI_OPTIONS}
                          disabled={disabled}
                          placeholder="Pilih status dalam organisasi"
                        />
                        {statusOrganisasiMain === "Majelis" ? (
                          <FormSelect
                            label="Level Majelis"
                            name="status_dalam_organisasi_majelis_sub"
                            value={statusOrganisasiMajelisSub}
                            onChange={(_, value) => {
                              setStatusOrganisasiMajelisSub(value);
                              handleChange("status_dalam_organisasi", value ? `Majelis - ${value}` : "Majelis");
                            }}
                            options={STATUS_ORGANISASI_MAJELIS_SUB_OPTIONS}
                            disabled={disabled}
                            placeholder="Pilih Level Majelis"
                          />
                        ) : null}
                      </div>
                    );
                  }
                  if (STATUS_KEYS.has(key)) {
                    return (
                      <FormSelect
                        key={key}
                        label={label}
                        name={key}
                        value={form[key] || ""}
                        onChange={handleChange}
                        options={STATUS_OPTIONS}
                        disabled={disabled}
                        placeholder="Pilih status jemaat"
                      />
                    );
                  }
                  if (FIELD_SELECT_OPTIONS[key]) {
                    return (
                      <FormSelect
                        key={key}
                        label={label}
                        name={key}
                        value={form[key] || ""}
                        onChange={handleChange}
                        options={FIELD_SELECT_OPTIONS[key]}
                        disabled={disabled}
                      />
                    );
                  }

                  return (
                    <div key={key} className={TEXTAREA_KEYS.has(key) ? "md:col-span-2" : ""}>
                      <FormInput
                        label={label}
                        name={key}
                        value={form[key] || ""}
                        onChange={handleChange}
                        disabled={disabled}
                        textarea={TEXTAREA_KEYS.has(key)}
                        type={DATE_KEYS.has(key) ? "date" : "text"}
                      />
                    </div>
                  );
                })}

                {!isAdmin ? (
                  <p className="md:col-span-2 text-xs font-medium text-amber-700">
                    Field Jabatan Non Struktural, Jabatan Struktural, Status Organisasi, dan Status (Aktif/Nonaktif) hanya dapat
                    diubah oleh akun admin.
                  </p>
                ) : null}

                <div className="md:col-span-2 flex gap-2">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 transition disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {saving ? "Menyimpan..." : "Simpan Perubahan"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setSaveError("");
                    }}
                    disabled={saving}
                    className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 transition disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Batal
                  </button>
                </div>
              </div>
            ) : null}

            {saveError ? <p className="mt-3 text-sm font-medium text-red-600">{saveError}</p> : null}
            {saveSuccess ? <p className="mt-3 text-sm font-medium text-green-700">{saveSuccess}</p> : null}
          </div>
        </div>
      </div>
    </main>
  );
}
