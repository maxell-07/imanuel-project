"use client";
import { useEffect, useState } from "react";
import { db } from "./firebase";
import { collectionGroup, onSnapshot, query, orderBy, getDoc } from "firebase/firestore";
import type { Timestamp } from "firebase/firestore";
// 1. Import mesin pembuat Excel
import * as XLSX from 'xlsx';
import { auth } from "./firebase"; // sementara untuk ambil token

type WaktuValue = Timestamp | string | null | undefined;

interface AbsensiItem {
  id: string;
  nama: string;
  kegiatan: string;
  waktu: WaktuValue;
  waktuText: string;
}

interface KehadiranDoc {
  nama?: string;
  waktu?: WaktuValue;
}

export default function Home() {
  const [dataAbsensi, setDataAbsensi] = useState<AbsensiItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState("");
  const [search, setSearch] = useState("");
  const [tanggalMulai, setTanggalMulai] = useState("");
  const [tanggalSelesai, setTanggalSelesai] = useState("");

  const formatTanggal = (timestamp: WaktuValue) => {
    if (!timestamp) return "-";
    if (typeof timestamp === "object" && "seconds" in timestamp) {
      return new Date(timestamp.seconds * 1000).toLocaleDateString("id-ID", {
        day: 'numeric', month: 'short', year: '2-digit',
        hour: '2-digit', minute: '2-digit'
      }).replace('.', ':');
    }
    return timestamp;
  };

  useEffect(() => {
    const q = query(collectionGroup(db, "kehadiran"), orderBy("waktu", "desc"));
    const unsubscribe = onSnapshot(
      q,
      async (snapshot) => {
        setAccessError("");
        const listData = await Promise.all(snapshot.docs.map(async (docHadir): Promise<AbsensiItem> => {
          const dataHadir = docHadir.data() as KehadiranDoc;
          const parentRef = docHadir.ref.parent.parent;
          let namaKegiatan = "Kegiatan Umum";
          if (parentRef) {
            try {
              const parentDoc = await getDoc(parentRef);
              if (parentDoc.exists()) {
                const parentData = parentDoc.data() as { nama_kegiatan?: string };
                namaKegiatan = parentData.nama_kegiatan || "-";
              }
            } catch {
              namaKegiatan = "Kegiatan Umum";
            }
          }
          return {
            id: docHadir.id,
            nama: dataHadir.nama || "Tanpa Nama",
            kegiatan: namaKegiatan,
            waktu: dataHadir.waktu,
            // Kita simpan versi text untuk Excel
            waktuText: formatTanggal(dataHadir.waktu)
          };
        }));
        setDataAbsensi(listData);
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        if (error.code === "permission-denied") {
          setAccessError("Akses data absensi ditolak oleh aturan Firebase.");
          return;
        }
        setAccessError("Gagal memuat data absensi.");
      },
    );
    return () => unsubscribe();
  }, []);

  const getDateFromWaktu = (waktu: WaktuValue): Date | null => {
    if (!waktu) return null;
    if (typeof waktu === "object" && "seconds" in waktu) {
      return new Date(waktu.seconds * 1000);
    }
    const parsed = new Date(waktu);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  };

  const filteredData = dataAbsensi.filter((item) => {
    const searchMatch =
      item.nama.toLowerCase().includes(search.toLowerCase()) ||
      item.kegiatan.toLowerCase().includes(search.toLowerCase());

    const itemDate = getDateFromWaktu(item.waktu);
    const startDate = tanggalMulai ? new Date(`${tanggalMulai}T00:00:00`) : null;
    const endDateExclusive = tanggalSelesai
      ? new Date(new Date(`${tanggalSelesai}T00:00:00`).getTime() + 24 * 60 * 60 * 1000)
      : null;

    const dateMatch =
      !itemDate ||
      ((!startDate || itemDate >= startDate) &&
        (!endDateExclusive || itemDate < endDateExclusive));

    return searchMatch && dateMatch;
  });

  // 2. Fungsi Download Excel
  const handleDownloadExcel = () => {
    // Siapkan data yang rapi untuk Excel (Hapus ID yang tidak perlu)
    const dataUntukExcel = filteredData.map((item, index) => ({
      No: index + 1,
      "Nama Jemaat": item.nama,
      "Kegiatan": item.kegiatan,
      "Waktu Hadir": item.waktuText, // Pakai yang sudah diformat
      "Status": "Hadir"
    }));

    // Buat Workbook (Buku Excel) baru
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(dataUntukExcel);

    // Atur lebar kolom otomatis supaya rapi
    const wscols = [
      { wch: 5 },  // No
      { wch: 30 }, // Nama
      { wch: 20 }, // Kegiatan
      { wch: 25 }, // Waktu
      { wch: 10 }  // Status
    ];
    ws['!cols'] = wscols;

    XLSX.utils.book_append_sheet(wb, ws, "Laporan Absensi");

    // Download file
    XLSX.writeFile(wb, `Laporan_Absensi_JIG_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  return (
    <main className="min-h-screen bg-gray-100 py-10 px-4 font-sans">
      <div className="max-w-5xl mx-auto bg-white shadow-xl rounded-2xl overflow-hidden border border-gray-200">
        
        {/* HEADER */}
        <div className="bg-blue-800 p-6 flex flex-col md:flex-row justify-between items-center text-white gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-wide">MONITOR ABSENSI JIG</h1>
            <p className="text-blue-200 text-sm">Realtime Dashboard</p>
          </div>
          
          <div className="flex gap-2">
            {/* Tombol LIVE */}
            <div className="flex items-center space-x-2 bg-blue-700 px-4 py-2 rounded-lg border border-blue-500 shadow-inner">
              <span className="relative flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-green-500"></span>
              </span>
              <span className="text-xs font-bold tracking-wider hidden sm:inline">LIVE</span>
            </div>
          </div>
        </div>

        {/* TOOLBAR: SEARCH + FILTER TANGGAL + DOWNLOAD */}
        <div className="p-4 bg-gray-50 border-b border-gray-200 flex flex-col gap-3">
          
          {/* SEARCH BAR */}
          <div className="relative w-full">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <svg className="h-5 w-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </div>
            <input
              type="text"
              className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg bg-white focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
              placeholder="Cari nama jemaat..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="w-full sm:w-auto">
              <label htmlFor="tanggal-mulai" className="block text-xs font-semibold text-gray-600 mb-1">
                Dari Tanggal
              </label>
              <input
                id="tanggal-mulai"
                type="date"
                value={tanggalMulai}
                onChange={(e) => setTanggalMulai(e.target.value)}
                className="w-full sm:w-44 border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <div className="w-full sm:w-auto">
              <label htmlFor="tanggal-selesai" className="block text-xs font-semibold text-gray-600 mb-1">
                Sampai Tanggal
              </label>
              <input
                id="tanggal-selesai"
                type="date"
                value={tanggalSelesai}
                onChange={(e) => setTanggalSelesai(e.target.value)}
                className="w-full sm:w-44 border border-gray-300 rounded-lg bg-white px-3 py-2 text-sm focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setTanggalMulai("");
                setTanggalSelesai("");
              }}
              className="bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-semibold hover:bg-gray-100 transition"
            >
              Reset Tanggal
            </button>

            {/*Tombol untuk mendapatkan token admin (sementara)*/}
            <button
               onClick={async () => {
               const user = auth.currentUser;
                if (!user) {
                   console.error("Belum login");
                return;
              }

                const token = await user.getIdToken(true);
                console.log("ADMIN_ID_TOKEN:", token);
               }}
              >
             Get Admin Token
            </button>

            <button
              onClick={handleDownloadExcel}
              className="flex items-center space-x-2 bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg shadow transition transform hover:scale-105 w-full sm:w-auto justify-center"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span className="font-bold text-sm">Download Excel</span>
            </button>
          </div>

        </div>

        {/* TABEL DATA */}
        <div className="p-0">
          {accessError ? (
            <div className="p-8 text-center text-red-600 font-medium">{accessError}</div>
          ) : loading ? (
            <div className="p-10 text-center text-gray-500 animate-pulse">Sedang memuat data...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50 text-gray-600 text-sm uppercase tracking-wider border-b border-gray-200">
                    <th className="p-4 w-16 text-center">#</th>
                    <th className="p-4">Nama Jemaat</th>
                    <th className="p-4">Kegiatan</th>
                    <th className="p-4">Waktu Hadir</th>
                    <th className="p-4 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredData.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-gray-400 italic">
                        {search ? `Tidak ditemukan nama "${search}"` : "Belum ada data kehadiran."}
                      </td>
                    </tr>
                  ) : (
                    filteredData.map((item, index) => (
                      <tr key={item.id} className="hover:bg-blue-50 transition duration-150 group">
                        <td className="p-4 text-center font-mono text-gray-400 group-hover:text-blue-600">{index + 1}</td>
                        <td className="p-4 font-bold text-gray-800 text-base">{item.nama}</td>
                        <td className="p-4"><span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-xs font-medium border border-gray-200">{item.kegiatan}</span></td>
                        <td className="p-4 text-gray-600 font-mono text-sm">{item.waktuText}</td>
                        <td className="p-4 text-center"><span className="bg-green-100 text-green-700 px-3 py-1 rounded-full text-xs font-bold border border-green-200">Hadir</span></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
        
        <div className="bg-gray-50 p-4 border-t border-gray-200 text-center text-xs text-gray-400">
          Menampilkan {filteredData.length} dari {dataAbsensi.length} Jemaat
        </div>

      </div>
    </main>
  );
}
