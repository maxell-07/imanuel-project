"use client";
import { Inter } from "next/font/google";
import "./globals.css";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { auth } from "./firebase";
import { signOut, onAuthStateChanged, User } from "firebase/auth";
import { useEffect, useState } from "react";

const inter = Inter({ subsets: ["latin"] });

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user && pathname !== "/login") {
      router.replace("/login");
      return;
    }
    if (user && pathname === "/login") {
      router.replace("/");
    }
  }, [authLoading, user, pathname, router]);

  const handleLogout = async () => {
    await signOut(auth);
    router.replace("/login");
  };

  if (pathname === "/login") {
    return (
      <html lang="id">
        <body className={inter.className}>{children}</body>
      </html>
    );
  }

  return (
    <html lang="id">
      <body className={inter.className}>
        {authLoading ? (
          <main className="min-h-screen flex items-center justify-center bg-gray-100 text-gray-600">
            Memeriksa sesi login...
          </main>
        ) : !user ? (
          <main className="min-h-screen flex items-center justify-center bg-gray-100 text-gray-600">
            Mengarahkan ke halaman login...
          </main>
        ) : (
          <>
            <nav className="bg-blue-900 text-white shadow-lg sticky top-0 z-50">
              <div className="max-w-7xl mx-auto px-4">
                <div className="flex justify-between items-center h-16">
                  <div className="flex items-center space-x-2">
                    <div className="bg-white text-blue-900 p-1 rounded-full">
                      <svg
                        className="w-6 h-6"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2"
                          d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"
                        />
                      </svg>
                    </div>
                    <span className="font-bold text-lg tracking-wider hidden sm:block">
                      JIG DIGITAL
                    </span>
                  </div>

                  <div className="flex items-center space-x-2 sm:space-x-4">
                    <Link
                      href="/"
                      className={`px-3 py-2 rounded-md text-sm font-medium transition ${pathname === "/" ? "bg-blue-800" : "hover:bg-blue-700"}`}
                    >
                      Absensi
                    </Link>

                    <Link
                      href="/jemaat"
                      className={`px-3 py-2 rounded-md text-sm font-medium transition ${pathname === "/jemaat" ? "bg-blue-800" : "hover:bg-blue-700"}`}
                    >
                      Data Jemaat
                    </Link>

                    <button
                      onClick={handleLogout}
                      className="ml-4 bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded-md text-sm font-bold transition"
                    >
                      Keluar
                    </button>
                  </div>
                </div>
              </div>
            </nav>

            {children}
          </>
        )}
      </body>
    </html>
  );
}
