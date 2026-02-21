"use client";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { auth, db } from "../firebase";
import { onAuthStateChanged } from "firebase/auth";
import { Timestamp, collection, doc, onSnapshot, query, where, writeBatch } from "firebase/firestore";
import * as XLSX from "xlsx";
import { isAdminFromRoles, resolveUserAccess } from "../role-access";

interface JemaatItem {
  id: string;
  no_id_jemaat?: string;
  no_rek_buku?: string;
  no_reg_buku?: string;
  nomor_register_buku?: string;
  nama_keluarga?: string;
  status_dalam_keluarga?: string;
  nama?: string;
  nama_panggilan?: string;
  jenis_kelamin?: string;
  lingkungan?: string;
  lingkungan_pelayanan?: string;
  no_hp?: string;
  alamat?: string;
  status_baptis?: string;
  status_sidi?: string;
  status_pernikahan?: string;
  status_keanggotaan?: string;
  status_organisasi?: string;
  status_dalam_organisasi?: string;
  pekerjaan?: string;
  nik?: string;
  no_kk?: string;
  nomor_kk?: string;
  foto_url?: string;
  status?: string;
  status_aktif?: string;
  status_jemaat?: string;
  status_akun?: string;
  jabatan?: string;
  jabatan_nonstruktural?: string;
  jabatan_struktural?: string;
  jabatan_struktural_2?: string;
  uid?: string;
  user_uid?: string;
  auth_uid?: string;
  email?: string;
  role?: string;
  roles?: string[];
}

const INACTIVE_STATUS_VALUES = new Set(["dinonaktifkan", "tidak aktif", "nonaktif", "non aktif", "inactive", "disabled"]);
const ACTIVE_STATUS_VALUES = ["Aktif", "aktif", "AKTIF"];
const PENDING_ACCOUNT_VALUES = new Set(["pending"]);
const DATE_KEYS = new Set(["tanggal_lahir", "tanggal_nikah", "tgl_gabung_dijemaat"]);

const isInactiveStatus = (value: unknown): boolean => {
  if (typeof value !== "string") return false;
  return INACTIVE_STATUS_VALUES.has(value.trim().toLowerCase());
};

const isSudahValue = (value: unknown): boolean => {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return ["sudah", "true", "ya", "yes", "1"].includes(normalized);
};

const stripKnownTitle = (name: string): string => name.replace(/^(Pdt\.|Pnt\.|Dkn\.)\s+/i, "").trim();

const resolveUserTitle = (statusDalamOrganisasi: unknown): string => {
  const status = toText(statusDalamOrganisasi).toLowerCase();
  if (!status) return "";
  if (status.includes("pendeta")) return "Pdt.";
  if (status.includes("penatua")) return "Pnt.";
  if (status.includes("diaken")) return "Dkn.";
  return "";
};

const formatDisplayNameWithTitle = (name: unknown, statusDalamOrganisasi: unknown): string => {
  const rawName = toText(name);
  if (!rawName) return "";
  const title = resolveUserTitle(statusDalamOrganisasi);
  const cleanName = stripKnownTitle(rawName);
  return title ? `${title} ${cleanName}` : cleanName;
};

const normalizeHeader = (value: string): string =>
  value
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "_");

const toText = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value).trim();
};

const toSudahBelum = (value: unknown): string => {
  const normalized = toText(value).toLowerCase();
  if (!normalized) return "";
  if (["true", "sudah", "ya", "yes", "1"].includes(normalized)) return "Sudah";
  if (["false", "belum", "tidak", "no", "0"].includes(normalized)) return "Belum";
  return toText(value);
};

const sanitizeAlnum = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

const extractBirthYear = (value: unknown): string => {
  const text = toText(value);
  if (!text) return "";
  const m = text.match(/(\d{4})/g);
  if (!m || m.length === 0) return "";
  return m[m.length - 1];
};

const buildNoIdJemaat = (docId: string, values: Record<string, unknown>): string => {
  const autoPart = sanitizeAlnum(docId).slice(0, 4);
  const registerPart = sanitizeAlnum(
    toText(
      values.no_rek_buku ||
        values.no_reg_buku ||
        values.nomor_register_buku ||
        values.no_register_buku ||
        values.register_buku,
    ),
  );
  const lpPart = sanitizeAlnum(toText(values.lingkungan_pelayanan));
  const yearPart = sanitizeAlnum(extractBirthYear(values.tanggal_lahir)).slice(-4);
  const parts = [autoPart, registerPart, lpPart, yearPart];
  if (parts.some((part) => !part)) return "";
  return parts.join("");
};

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

const buildPasswordFromBirthDate = (value: unknown): string => {
  const normalized = normalizeDateString(toText(value));
  const m = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const [, y, mo, d] = m;
  return `${d}${mo}${y}`;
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

const buildNomorKk = (values: Record<string, unknown>): string => {
  const statusKeluarga = toText(values.status_dalam_keluarga).toLowerCase();
  if (statusKeluarga !== "kepala keluarga") return "";

  const familyPart = sanitizeAlnum(toText(values.nama_keluarga)).slice(0, 3);
  const registerDigits = toText(
    values.no_rek_buku || values.no_reg_buku || values.nomor_register_buku || values.no_register_buku || values.register_buku,
  ).replace(/\D/g, "");
  const registerPart = registerDigits.slice(0, 2);
  const lpPart = sanitizeAlnum(toText(values.lingkungan_pelayanan));
  const joinYearPart = sanitizeAlnum(extractBirthYear(values.tgl_gabung_dijemaat)).slice(-4);
  const parts = [familyPart, registerPart, lpPart, joinYearPart];
  if (parts.some((part) => !part)) return "";
  return parts.join("");
};

const TEMPLATE_COLUMNS: Array<[string, string]> = [
  ["no_id_jemaat", "07146"],
  ["nama", "John Max Hakim"],
  ["nama_keluarga", "Hakim-Matahari"],
  ["no_rek_buku", "146"],
  ["nama_panggilan", "Max"],
  ["jenis_kelamin", "Laki-laki"],
  ["tempat_lahir", "Loloda"],
  ["tanggal_lahir", "1995-08-19"],
  ["status_dalam_keluarga", "Kepala Keluarga"],
  ["pekerjaan", "PNS Polri"],
  ["golongan_darah", "O"],
  ["status_nikah", "Menikah"],
  ["tempat_nikah", "Imanuel Gamsungi"],
  ["tanggal_nikah", "2021-06-15"],
  ["alamat_rumah", "Kampung Baru Aspol"],
  ["alamat_domisili", "Kampung Baru Aspol"],
  ["status_dalam_organisasi", "Majelis (Diaken)"],
  ["lingkungan_pelayanan", "LP 7"],
  ["jabatan_struktural", "Koordinator LP 7"],
  ["jabatan_nonstruktural", "Pengurus Bid. Pemuda Tk.Jemaat"],
  ["majelis_binaan", "-"],
  ["status_baptis", "Sudah"],
  ["status_sidi", "Sudah"],
  ["no_hp", "0811433942"],
  ["email", "johnmaxhakim@gmail.com"],
  ["email_login", "johnmaxhakim@gmail.com"],
  ["password", "Password123"],
  ["tgl_gabung_dijemaat", "2020-01-15"],
  ["status_jemaat", "Aktif"],
  ["status_akun", "active"],
  ["nomor_kk", "197900"],
  ["foto_url", "https://..."],
  ["roles", "superadmin"],
];

const IMPORT_ALIAS: Record<string, string[]> = {
  no_id_jemaat: ["no_id_jemaat", "id_jemaat", "nomor_id_jemaat", "nomor_id", "id"],
  nama: ["nama", "nama_lengkap"],
  nama_panggilan: ["nama_panggilan", "panggilan"],
  nama_keluarga: ["nama_keluarga"],
  jenis_kelamin: ["jenis_kelamin", "jk"],
  tempat_lahir: ["tempat_lahir"],
  tanggal_lahir: ["tanggal_lahir"],
  status_dalam_keluarga: ["status_dalam_keluarga"],
  pekerjaan: ["pekerjaan"],
  golongan_darah: ["golongan_darah"],
  status_nikah: ["status_nikah", "status_pernikahan"],
  tempat_nikah: ["tempat_nikah"],
  tanggal_nikah: ["tanggal_nikah"],
  alamat_rumah: ["alamat_rumah", "alamat"],
  alamat_domisili: ["alamat_domisili"],
  status_dalam_organisasi: ["status_dalam_organisasi", "status_organisasi", "status_keanggotaan"],
  lingkungan_pelayanan: ["lingkungan_pelayanan", "lingkungan"],
  jabatan_struktural: ["jabatan_struktural"],
  jabatan_nonstruktural: ["jabatan_nonstruktural", "jabatan"],
  majelis_binaan: ["majelis_binaan"],
  status_baptis: ["status_baptis", "baptis"],
  status_sidi: ["status_sidi", "sidi"],
  no_hp: ["no_hp", "nomor_hp", "hp"],
  email: ["email"],
  email_login: ["email_login", "login_email", "email_auth", "email_akun"],
  password: ["password", "login_password", "password_login", "kata_sandi"],
  tgl_gabung_dijemaat: ["tgl_gabung_dijemaat", "tanggal_bergabung", "tgl_bergabung"],
  status_jemaat: ["status_jemaat", "status_aktif", "status"],
  status_akun: ["status_akun"],
  nomor_kk: ["nomor_kk", "no_kk"],
  nomor_register_buku: ["no_rek_buku", "no_reg_buku", "nomor_register_buku", "no_register_buku", "register_buku"],
  foto_url: ["foto_url", "foto"],
  roles: ["roles", "role"],
};

export default function DataJemaat() {
  const [jemaat, setJemaat] = useState<JemaatItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState("");
  const [search, setSearch] = useState("");
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [ownerProfileId, setOwnerProfileId] = useState<string | null>(null);
  const [manualFilter, setManualFilter] = useState({
    pendeta: false,
    majelis: false,
    penatua: false,
    diaken: false,
    jemaat: false,
    aktif: false,
    tidakAktif: false,
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importFileName, setImportFileName] = useState("");
  const [importRows, setImportRows] = useState<Array<Record<string, unknown>>>([]);
  const [importSkipped, setImportSkipped] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [importSuccess, setImportSuccess] = useState("");
  const [showManualAdd, setShowManualAdd] = useState(false);
  const [manualAdding, setManualAdding] = useState(false);
  const [manualAddError, setManualAddError] = useState("");
  const [manualAddSuccess, setManualAddSuccess] = useState("");
  const [manualForm, setManualForm] = useState({
    nama: "",
    email_login: "",
    password: "",
    no_rek_buku: "",
    nama_keluarga: "",
    status_dalam_keluarga: "Kepala Keluarga",
    lingkungan_pelayanan: "",
    tanggal_lahir: "",
    tgl_gabung_dijemaat: "",
    status_dalam_organisasi: "Jemaat",
    jenis_kelamin: "",
    no_hp: "",
  });

  const buildFamilyKkMap = () => {
    const familyToKk = new Map<string, string>();
    for (const item of jemaat) {
      const family = toText(item.nama_keluarga).toLowerCase();
      const kk = toText(item.nomor_kk || item.no_kk);
      if (!family || !kk) continue;
      const isHead = toText(item.status_dalam_keluarga).toLowerCase() === "kepala keluarga";
      if (isHead || !familyToKk.has(family)) {
        familyToKk.set(family, kk);
      }
    }
    return familyToKk;
  };

  const sanitizeImportRowForSave = (row: Record<string, unknown>) => {
    const cleaned = { ...row };
    delete cleaned.email_login;
    delete cleaned.login_email;
    delete cleaned.password;
    delete cleaned.login_password;
    delete cleaned.password_login;
    delete cleaned.kata_sandi;
    return cleaned;
  };

  const buildPreparedRow = (
    row: Record<string, unknown>,
    docId: string,
    familyToKk: Map<string, string>,
  ): Record<string, unknown> => {
    const generatedNoId = buildNoIdJemaat(docId, row);
    const generatedNomorKk = buildNomorKk(row);
    const familyKey = toText(row.nama_keluarga).toLowerCase();
    const inheritedNomorKk = familyKey ? familyToKk.get(familyKey) || "" : "";
    const finalNomorKk = generatedNomorKk || inheritedNomorKk || toText(row.nomor_kk || row.no_kk);
    if (familyKey && finalNomorKk) {
      const isHead = toText(row.status_dalam_keluarga).toLowerCase() === "kepala keluarga";
      if (isHead || !familyToKk.has(familyKey)) {
        familyToKk.set(familyKey, finalNomorKk);
      }
    }

    const nextRow: Record<string, unknown> = {
      ...sanitizeImportRowForSave(row),
      no_id_jemaat: generatedNoId || toText(row.no_id_jemaat),
      nomor_kk: finalNomorKk,
    };

    for (const dateKey of DATE_KEYS) {
      const val = normalizeDateString(toText(nextRow[dateKey]));
      if (val) {
        nextRow[dateKey] = val;
        const ts = toTimestamp(val);
        if (ts) nextRow[`${dateKey}_ts`] = ts;
      }
    }

    return nextRow;
  };

  const callProvisionApi = async (docId: string, jemaatData: Record<string, unknown>, loginEmail: string, loginPassword: string) => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error("Sesi login tidak ditemukan. Silakan login ulang.");
    }
    const idToken = await currentUser.getIdToken();
    const resp = await fetch("/api/jemaat/provision", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        docId,
        jemaatData,
        loginEmail,
        loginPassword,
      }),
    });
    const body = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!resp.ok || !body.ok) {
      throw new Error(body.error || "Provision akun gagal.");
    }
  };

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
    if (!authReady) return;
    const q = isAdmin
      ? query(collection(db, "jemaat"))
      : query(collection(db, "jemaat"), where("status_jemaat", "in", ACTIVE_STATUS_VALUES));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        setAccessError("");
        const listJemaat: JemaatItem[] = snapshot.docs
          .map((docSnap) => ({
            id: docSnap.id,
            ...(docSnap.data() as Omit<JemaatItem, "id">),
          }))
          .filter((item) => {
            if (isAdmin) return true;
            const statusAkun = (item.status_akun || "").toString().trim().toLowerCase();
            return !PENDING_ACCOUNT_VALUES.has(statusAkun);
          })
          .sort((a, b) => (a.nama || "").localeCompare(b.nama || "", "id"));

        setJemaat(listJemaat);
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        if (error.code === "permission-denied") {
          setAccessError("Akses data jemaat ditolak oleh aturan Firebase.");
          return;
        }
        setAccessError("Gagal memuat data jemaat.");
      },
    );

    return () => unsubscribe();
  }, [authReady, isAdmin]);

  const jemaatAktif = jemaat.filter((item) => !isInactiveStatus(item.status_jemaat || item.status_aktif || item.status));
  const totalNonaktif = jemaat.filter((item) => isInactiveStatus(item.status_jemaat || item.status_aktif || item.status)).length;
  const visibleData = isAdmin ? jemaat : jemaatAktif;

  const hasRoleManualFilter =
    manualFilter.pendeta ||
    manualFilter.majelis ||
    manualFilter.penatua ||
    manualFilter.diaken ||
    manualFilter.jemaat;
  const hasStatusManualFilter = manualFilter.aktif || manualFilter.tidakAktif;

  const filteredData = visibleData.filter((item) => {
    const lingkunganDisplay = item.lingkungan || item.lingkungan_pelayanan || "";
    const searchMatch =
      (item.nama || "").toLowerCase().includes(search.toLowerCase()) ||
      lingkunganDisplay.toLowerCase().includes(search.toLowerCase()) ||
      (item.no_hp || "").includes(search);

    const roleSource = [
      item.jabatan,
      item.jabatan_nonstruktural,
      item.jabatan_struktural,
      item.status_organisasi,
      item.status_dalam_organisasi,
      item.status_keanggotaan,
      item.role,
      ...(Array.isArray(item.roles) ? item.roles : []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const isJemaatRole =
      (item.status_dalam_organisasi || "").toLowerCase().includes("jemaat") ||
      (item.status_organisasi || "").toLowerCase().includes("jemaat") ||
      (item.role || "").toLowerCase().includes("jemaat") ||
      (Array.isArray(item.roles) ? item.roles.join(" ").toLowerCase() : "").includes("jemaat");

    const roleMatch =
      !hasRoleManualFilter ||
      (manualFilter.pendeta && roleSource.includes("pendeta")) ||
      (manualFilter.majelis && roleSource.includes("majelis")) ||
      (manualFilter.penatua && roleSource.includes("penatua")) ||
      (manualFilter.diaken && roleSource.includes("diaken")) ||
      (manualFilter.jemaat && isJemaatRole);

    const inactive = isInactiveStatus(item.status_jemaat || item.status_aktif || item.status);
    const statusMatch =
      !hasStatusManualFilter ||
      (manualFilter.aktif && !inactive) ||
      (manualFilter.tidakAktif && inactive);

    return searchMatch && roleMatch && statusMatch;
  });

  const handleDownloadExcel = () => {
    const dataExcel = filteredData.map((item, index) => ({
      No: index + 1,
      "ID Jemaat": item.no_id_jemaat || "-",
      "Nama Lengkap": formatDisplayNameWithTitle(item.nama, item.status_dalam_organisasi || item.status_organisasi),
      "Jenis Kelamin": item.jenis_kelamin,
      Lingkungan: item.lingkungan || item.lingkungan_pelayanan || "-",
      "Status Dalam Organisasi": item.status_dalam_organisasi || item.status_organisasi || "-",
      "Jabatan Struktural": item.jabatan_struktural || "-",
      "Jabatan Struktural 2": item.jabatan_struktural_2 || "-",
      "Jabatan Non Struktural": item.jabatan_nonstruktural || item.jabatan || "-",
      "No HP": item.no_hp || "-",
      Alamat: item.alamat || "-",
      "Status Baptis": item.status_baptis,
      "Status Sidi": item.status_sidi,
      "Status Jemaat": item.status_jemaat || item.status_aktif || item.status,
      Pekerjaan: item.pekerjaan,
      "No KK": (item.nomor_kk || item.no_kk) ? `'${item.nomor_kk || item.no_kk}` : "-",
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(dataExcel);
    XLSX.utils.book_append_sheet(wb, ws, "Data Jemaat");
    XLSX.writeFile(wb, `Data_Jemaat_JIG_${new Date().toISOString().split("T")[0]}.xlsx`);
  };

  const handleDownloadTemplate = () => {
    const templateRow = Object.fromEntries(TEMPLATE_COLUMNS);
    const ws = XLSX.utils.json_to_sheet([templateRow], { skipHeader: false });
    const petunjuk = XLSX.utils.json_to_sheet([
      { catatan: "1) Jangan ubah nama header kolom pada sheet Template." },
      { catatan: "2) Kolom wajib minimal: nama atau no_id_jemaat." },
      { catatan: "3) status_baptis/status_sidi: isi Sudah atau Belum (boleh true/false)." },
      { catatan: "4) roles bisa diisi: user, admin, superadmin (pisahkan koma jika lebih dari satu)." },
      { catatan: "5) status_jemaat: Aktif / Tidak Aktif / Dinonaktifkan." },
      { catatan: "6) no_id_jemaat otomatis: IDotomatis + nomor_register_buku + lingkungan_pelayanan + tahun_lahir." },
      { catatan: "7) email_login opsional untuk buat akun login. Jika password kosong, otomatis pakai tanggal_lahir (ddmmyyyy)." },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    XLSX.utils.book_append_sheet(wb, petunjuk, "Petunjuk");
    XLSX.writeFile(wb, "Template_Import_Jemaat.xlsx");
  };

  const handlePickImportFile = () => {
    fileInputRef.current?.click();
  };

  const handleImportFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportError("");
    setImportSuccess("");
    setImportRows([]);
    setImportSkipped(0);
    setImportFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = event.target?.result;
        if (!data) throw new Error("File tidak terbaca.");
        const workbook = XLSX.read(data, { type: "binary" });
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });

        const parsed: Array<Record<string, unknown>> = [];
        let skipped = 0;

        for (const rawRow of rawRows) {
          const normalizedRow = Object.fromEntries(
            Object.entries(rawRow).map(([k, v]) => [normalizeHeader(k), v]),
          ) as Record<string, unknown>;

          const payload: Record<string, unknown> = {};
          for (const [field, aliases] of Object.entries(IMPORT_ALIAS)) {
            const found = aliases
              .map((alias) => normalizedRow[normalizeHeader(alias)])
              .find((value) => toText(value) !== "");
            if (found === undefined) continue;

            if (field === "status_baptis" || field === "status_sidi") {
              payload[field] = toSudahBelum(found);
              continue;
            }
            if (field === "jabatan_struktural" || field === "jabatan_nonstruktural") {
              payload[field] = toText(found);
              continue;
            }
            if (field === "roles") {
              const rolesText = toText(found);
              if (rolesText) {
                payload.roles = rolesText
                  .split(",")
                  .map((item) => item.trim().toLowerCase())
                  .filter(Boolean);
              }
              continue;
            }

            const text = toText(found);
            payload[field] = DATE_KEYS.has(field) ? normalizeDateString(text) : text;
          }

          if (!toText(payload.nama) && !toText(payload.no_id_jemaat)) {
            skipped += 1;
            continue;
          }

          if (!payload.status_jemaat) payload.status_jemaat = "Aktif";
          if (!payload.status_akun) payload.status_akun = "active";
          parsed.push(payload);
        }

        setImportRows(parsed);
        setImportSkipped(skipped);
        if (parsed.length === 0) {
          setImportError("Tidak ada baris valid untuk diimport. Cek template dan isi kolom nama/no_id_jemaat.");
        }
      } catch {
        setImportError("Format file tidak valid. Gunakan file .xlsx dengan header sesuai template.");
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleImportSubmit = async () => {
    if (!isAdmin) return;
    if (importRows.length === 0) {
      setImportError("Belum ada data import yang valid.");
      return;
    }

    setImporting(true);
    setImportError("");
    setImportSuccess("");
      try {
      const familyToKk = buildFamilyKkMap();
      let importedCount = 0;
      let provisionedCount = 0;
      let failedCount = 0;
      const failedMessages: string[] = [];
      const pendingBatchRows: Array<{ refId: string; payload: Record<string, unknown> }> = [];

      for (const row of importRows) {
        const refId = doc(collection(db, "jemaat")).id;
        const prepared = buildPreparedRow(row, refId, familyToKk);

        const loginEmail = toText(row.email_login || row.login_email || row.email).toLowerCase();
        const birthDateSource = row.tanggal_lahir || row.tgl_lahir;
        const inputPassword = toText(row.password || row.login_password || row.password_login || row.kata_sandi);
        const loginPassword = inputPassword || buildPasswordFromBirthDate(birthDateSource);
        const shouldProvision = !!loginEmail;

        if (shouldProvision) {
          if (!loginPassword) {
            failedCount += 1;
            failedMessages.push(
              `${toText(row.nama) || loginEmail || refId}: password kosong dan tanggal_lahir tidak valid untuk generate ddmmyyyy`,
            );
            continue;
          }
          try {
            await callProvisionApi(refId, prepared, loginEmail, loginPassword);
            importedCount += 1;
            provisionedCount += 1;
          } catch (error) {
            failedCount += 1;
            failedMessages.push(`${toText(row.nama) || loginEmail || refId}: ${error instanceof Error ? error.message : "gagal"}`);
          }
          continue;
        }

        pendingBatchRows.push({ refId, payload: prepared });
      }

      const chunkSize = 400;
      for (let i = 0; i < pendingBatchRows.length; i += chunkSize) {
        const chunk = pendingBatchRows.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const row of chunk) {
          const ref = doc(collection(db, "jemaat"), row.refId);
          batch.set(ref, row.payload);
          importedCount += 1;
        }
        await batch.commit();
      }

      const successParts = [
        `Berhasil import ${importedCount} data.`,
        provisionedCount > 0 ? `Akun login dibuat: ${provisionedCount}.` : "",
        failedCount > 0 ? `Gagal: ${failedCount}.` : "",
      ].filter(Boolean);
      setImportSuccess(successParts.join(" "));

      if (failedMessages.length > 0) {
        setImportError(`Sebagian data gagal diproses: ${failedMessages.slice(0, 3).join(" | ")}`);
      }
      setImportRows([]);
      setImportFileName("");
      setImportSkipped(0);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch {
      setImportError("Import gagal. Pastikan akun Anda admin dan aturan Firebase mengizinkan write.");
    } finally {
      setImporting(false);
    }
  };

  const handleManualAddSubmit = async () => {
    if (!isAdmin) return;
    setManualAddError("");
    setManualAddSuccess("");

    const nama = toText(manualForm.nama);
    const loginEmail = toText(manualForm.email_login).toLowerCase();
    const loginPassword = toText(manualForm.password) || buildPasswordFromBirthDate(manualForm.tanggal_lahir);
    if (!nama) {
      setManualAddError("Nama wajib diisi.");
      return;
    }
    if (!loginEmail) {
      setManualAddError("Email login wajib diisi.");
      return;
    }
    if (!loginPassword) {
      setManualAddError("Isi password atau isi tanggal lahir agar password otomatis (ddmmyyyy) bisa dibuat.");
      return;
    }
    if (loginPassword.length < 6) {
      setManualAddError("Password minimal 6 karakter.");
      return;
    }

    setManualAdding(true);
    try {
      const refId = doc(collection(db, "jemaat")).id;
      const familyToKk = buildFamilyKkMap();
      const baseRow: Record<string, unknown> = {
        nama,
        email: loginEmail,
        email_login: loginEmail,
        password: loginPassword,
        no_rek_buku: manualForm.no_rek_buku,
        nama_keluarga: manualForm.nama_keluarga,
        status_dalam_keluarga: manualForm.status_dalam_keluarga,
        lingkungan_pelayanan: manualForm.lingkungan_pelayanan,
        tanggal_lahir: manualForm.tanggal_lahir,
        tgl_gabung_dijemaat: manualForm.tgl_gabung_dijemaat,
        status_dalam_organisasi: manualForm.status_dalam_organisasi,
        jenis_kelamin: manualForm.jenis_kelamin,
        no_hp: manualForm.no_hp,
        status_jemaat: "Aktif",
        status_akun: "active",
      };
      const prepared = buildPreparedRow(baseRow, refId, familyToKk);
      await callProvisionApi(refId, prepared, loginEmail, loginPassword);

      setManualAddSuccess("Jemaat baru berhasil ditambahkan dan akun login sudah dibuat.");
      setManualForm({
        nama: "",
        email_login: "",
        password: "",
        no_rek_buku: "",
        nama_keluarga: "",
        status_dalam_keluarga: "Kepala Keluarga",
        lingkungan_pelayanan: "",
        tanggal_lahir: "",
        tgl_gabung_dijemaat: "",
        status_dalam_organisasi: "Jemaat",
        jenis_kelamin: "",
        no_hp: "",
      });
    } catch (error) {
      setManualAddError(`Gagal menambahkan jemaat: ${error instanceof Error ? error.message : "unknown-error"}`);
    } finally {
      setManualAdding(false);
    }
  };

  return (
    <main className="min-h-screen bg-gray-50 py-10 px-4 font-sans">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col md:flex-row justify-between items-center mb-8 gap-4">
          <div>
            <h1 className="text-3xl font-bold text-gray-800">DATABASE JEMAAT</h1>
            <p className="text-gray-500">
              {isAdmin
                ? `Mode Admin - Total: ${jemaat.length} | Aktif: ${jemaatAktif.length} | Nonaktif: ${totalNonaktif}`
                : `Total Aktif: ${jemaatAktif.length} Jiwa`}
            </p>
          </div>

          <div className="flex gap-2 w-full md:w-auto">
            <input
              type="text"
              placeholder="Cari Nama / Lingkungan..."
              className="border p-3 rounded-lg w-full md:w-64 shadow-sm focus:ring-blue-500 focus:border-blue-500"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <button
              onClick={handleDownloadExcel}
              className="bg-green-600 text-white px-6 py-3 rounded-lg font-bold shadow hover:bg-green-700 transition whitespace-nowrap"
            >
              Excel
            </button>
          </div>
        </div>

        {isAdmin ? (
          <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition"
              >
                Download Template Import
              </button>
              <button
                type="button"
                onClick={() => setShowManualAdd((prev) => !prev)}
                className="rounded-md bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition"
              >
                {showManualAdd ? "Tutup Form Tambah Jemaat" : "Tambah Jemaat Manual"}
              </button>
              <button
                type="button"
                onClick={handlePickImportFile}
                className="rounded-md border border-blue-300 bg-white px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition"
              >
                Pilih File Excel
              </button>
              <button
                type="button"
                onClick={handleImportSubmit}
                disabled={importing || importRows.length === 0}
                className="rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition disabled:cursor-not-allowed disabled:opacity-60"
              >
                {importing ? "Mengimport..." : "Import ke Firebase"}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={handleImportFileChange}
              />
            </div>

            <p className="mt-2 text-xs text-blue-900">
              File: {importFileName || "-"} | Siap import: {importRows.length} | Dilewati: {importSkipped}
            </p>
            {importError ? <p className="mt-2 text-xs font-semibold text-red-700">{importError}</p> : null}
            {importSuccess ? <p className="mt-2 text-xs font-semibold text-emerald-700">{importSuccess}</p> : null}

            {showManualAdd ? (
              <div className="mt-4 rounded-md border border-blue-200 bg-white p-3">
                <p className="text-sm font-semibold text-gray-700 mb-2">Tambah Jemaat Manual</p>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  <input
                    type="text"
                    placeholder="Nama lengkap *"
                    value={manualForm.nama}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, nama: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="email"
                    placeholder="Email login *"
                    value={manualForm.email_login}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, email_login: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Password (kosong = otomatis dari tanggal lahir ddmmyyyy)"
                    value={manualForm.password}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, password: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Nomor Register Buku"
                    value={manualForm.no_rek_buku}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, no_rek_buku: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Nama keluarga"
                    value={manualForm.nama_keluarga}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, nama_keluarga: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <select
                    value={manualForm.status_dalam_keluarga}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, status_dalam_keluarga: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  >
                    {[
                      "Kepala Keluarga",
                      "Istri",
                      "Anak",
                      "Cucu",
                      "Menantu",
                      "Saudara",
                      "Family Lain",
                      "Kakek",
                      "Nenek",
                      "Mertua",
                    ].map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <select
                    value={manualForm.lingkungan_pelayanan}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, lingkungan_pelayanan: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  >
                    <option value="">Pilih Lingkungan Pelayanan</option>
                    {Array.from({ length: 10 }).map((_, idx) => {
                      const lp = `LP ${idx + 1}`;
                      return (
                        <option key={lp} value={lp}>
                          {lp}
                        </option>
                      );
                    })}
                  </select>
                  <select
                    value={manualForm.status_dalam_organisasi}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, status_dalam_organisasi: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  >
                    <option value="Pendeta">Pendeta</option>
                    <option value="Majelis - Penatua">Majelis - Penatua</option>
                    <option value="Majelis - Diaken">Majelis - Diaken</option>
                    <option value="Jemaat">Jemaat</option>
                  </select>
                  <select
                    value={manualForm.jenis_kelamin}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, jenis_kelamin: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  >
                    <option value="">Pilih Jenis Kelamin</option>
                    <option value="Laki-laki">Laki-laki</option>
                    <option value="Perempuan">Perempuan</option>
                  </select>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold text-gray-600">Tanggal Lahir</label>
                    <input
                      type="date"
                      value={manualForm.tanggal_lahir}
                      onChange={(e) => setManualForm((prev) => ({ ...prev, tanggal_lahir: e.target.value }))}
                      className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold text-gray-600">Tanggal Gabung Jemaat</label>
                    <input
                      type="date"
                      value={manualForm.tgl_gabung_dijemaat}
                      onChange={(e) => setManualForm((prev) => ({ ...prev, tgl_gabung_dijemaat: e.target.value }))}
                      className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Nomor HP"
                    value={manualForm.no_hp}
                    onChange={(e) => setManualForm((prev) => ({ ...prev, no_hp: e.target.value }))}
                    className="rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleManualAddSubmit}
                    disabled={manualAdding}
                    className="rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {manualAdding ? "Menyimpan..." : "Simpan Jemaat"}
                  </button>
                  {manualAddError ? <p className="text-xs font-semibold text-red-700">{manualAddError}</p> : null}
                  {manualAddSuccess ? <p className="text-xs font-semibold text-emerald-700">{manualAddSuccess}</p> : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="mb-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <p className="text-sm font-semibold text-gray-700 mb-2">Filter Manual</p>
          <div className="flex flex-wrap gap-4 text-sm text-gray-700">
            {[
              ["pendeta", "Pendeta"],
              ["majelis", "Majelis"],
              ["penatua", "Penatua"],
              ["diaken", "Diaken"],
              ["jemaat", "Jemaat"],
              ["aktif", "Aktif"],
              ["tidakAktif", "Tidak Aktif"],
            ].map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualFilter[key as keyof typeof manualFilter]}
                  onChange={(e) => setManualFilter((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() =>
              setManualFilter({
                pendeta: false,
                majelis: false,
                penatua: false,
                diaken: false,
                jemaat: false,
                aktif: false,
                tidakAktif: false,
              })
            }
            className="mt-3 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-100 transition"
          >
            Reset Filter Manual
          </button>
        </div>

        <div className="bg-white shadow-lg rounded-xl overflow-hidden border border-gray-200">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-100 text-gray-600 text-sm uppercase tracking-wider border-b">
                  <th className="p-4 w-10">No</th>
                  <th className="p-4">Foto</th>
                  <th className="p-4">Nama / ID</th>
                  <th className="p-4">Lingkungan</th>
                  <th className="p-4">Kontak / Alamat</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Pekerjaan</th>
                  <th className="p-4">Status Akun</th>
                  <th className="p-4 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {accessError ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-red-600 font-medium">
                      {accessError}
                    </td>
                  </tr>
                ) : loading ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center">
                      Sedang mengambil data...
                    </td>
                  </tr>
                ) : filteredData.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center text-gray-400">
                      Data tidak ditemukan.
                    </td>
                  </tr>
                ) : (
                  filteredData.map((item, index) => (
                    <tr key={item.id} className="hover:bg-blue-50 transition">
                      <td className="p-4 text-center text-gray-400">{index + 1}</td>
                      <td className="p-4">
                        {item.foto_url ? (
                          <Image
                            src={item.foto_url}
                            alt={item.nama || "Foto jemaat"}
                            width={40}
                            height={40}
                            className="w-10 h-10 rounded-full object-cover border"
                            unoptimized
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center text-gray-500 font-bold">
                            {item.nama?.charAt(0)}
                          </div>
                        )}
                      </td>
                      <td className="p-4">
                        <div className="font-bold text-gray-800 text-base">
                          {formatDisplayNameWithTitle(item.nama, item.status_dalam_organisasi || item.status_organisasi)}
                        </div>
                        <div className="text-xs text-blue-600 font-mono">{item.no_id_jemaat}</div>
                        {!isAdmin && ownerProfileId === item.id ? (
                          <div className="mt-1">
                            <span className="inline-flex items-center rounded bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                              Profil Saya
                            </span>
                          </div>
                        ) : null}
                      </td>
                      <td className="p-4">
                        <span className="bg-purple-100 text-purple-700 px-2 py-1 rounded text-xs font-bold">
                          {item.lingkungan || item.lingkungan_pelayanan || "-"}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="text-gray-700 font-medium">{item.no_hp || "-"}</div>
                        <div className="text-gray-500 text-xs mt-1 truncate max-w-xs" title={item.alamat}>
                          {item.alamat || "-"}
                        </div>
                      </td>
                      <td className="p-4">
                        <div className="flex flex-col gap-1">
                          {isSudahValue(item.status_baptis) && (
                            <span className="text-xs bg-blue-100 text-blue-600 px-2 py-0.5 rounded w-fit">Baptis</span>
                          )}
                          {isSudahValue(item.status_sidi) && (
                            <span className="text-xs bg-green-100 text-green-600 px-2 py-0.5 rounded w-fit">Sidi</span>
                          )}
                          {item.status_pernikahan === "Sudah Menikah" && (
                            <span className="text-xs bg-pink-100 text-pink-600 px-2 py-0.5 rounded w-fit">Nikah</span>
                          )}
                        </div>
                      </td>
                      <td className="p-4 text-gray-600">{item.pekerjaan || "-"}</td>
                      <td className="p-4">
                        <span
                          className={`rounded px-2 py-1 text-xs font-bold ${
                            isInactiveStatus(item.status_jemaat || item.status_aktif || item.status)
                              ? "bg-red-100 text-red-700"
                              : "bg-green-100 text-green-700"
                          }`}
                        >
                          {isInactiveStatus(item.status_jemaat || item.status_aktif || item.status) ? "Nonaktif" : "Aktif"}
                        </span>
                      </td>
                      <td className="p-4 text-center">
                        {isAdmin || ownerProfileId === item.id ? (
                          <Link
                            href={`/jemaat/${item.id}`}
                            className="inline-flex items-center rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition"
                          >
                            Detail
                          </Link>
                        ) : (
                          <span className="inline-flex items-center rounded-md bg-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-500">
                            Terkunci
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </main>
  );
}
