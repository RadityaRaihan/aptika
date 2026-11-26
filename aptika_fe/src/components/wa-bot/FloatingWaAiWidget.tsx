"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Send,
  X,
  MessageSquare,
  CalendarClock,
  Megaphone,
  Minimize2,
  Maximize2,
  Plus,
  CheckCircle2,
  RefreshCw,
  Clock,
  MapPin,
  Users,
  FileText,
  Sparkles,
  Phone,
  QrCode,
  LayoutDashboard,
  Search,
  Check,
} from "lucide-react";

interface GroupItem {
  id: string;
  subject: string;
  size?: number;
}

const MODULE_CONTEXT_MAP: Record<
  string,
  {
    label: string;
    prompts: { label: string; query: string }[];
  }
> = {
  dashboard: {
    label: "Beranda Utama",
    prompts: [
      { label: "Daftar Jadwal (ID)", query: "!jadwal list" },
      { label: "Panduan !jadwal", query: "!jadwal help" },
      { label: "Agenda Hari Ini", query: "jadwal hari ini" },
      { label: "Data Pegawai", query: "info pegawai" },
    ],
  },
  admin: {
    label: "Panel Admin",
    prompts: [
      { label: "Daftar Jadwal (ID)", query: "!jadwal list" },
      { label: "Panduan !jadwal", query: "!jadwal help" },
      { label: "Data Pegawai", query: "info pegawai" },
      { label: "Aset TI", query: "daftar aset" },
    ],
  },
  "wa-bot": {
    label: "Dashboard WA Bot",
    prompts: [
      { label: "Daftar Jadwal (ID)", query: "!jadwal list" },
      { label: "Panduan !jadwal", query: "!jadwal help" },
      { label: "2 Jadwal Pertama", query: "tampilkan 2 schedule pertama hari ini" },
      { label: "Data Pegawai", query: "info pegawai" },
    ],
  },
  administrasisurat: {
    label: "Administrasi Surat",
    prompts: [
      { label: "Nota Dinas", query: "info surat nota dinas" },
      { label: "Hasil Pentest", query: "info pentest" },
      { label: "Advis Kerentanan", query: "info kerentanan" },
      { label: "Rekap Sistem", query: "ringkasan sistem" },
    ],
  },
  magang: {
    label: "Manajemen Magang",
    prompts: [
      { label: "Magang Aktif", query: "info magang" },
      { label: "Magang November", query: "magang november" },
      { label: "Agenda Hari Ini", query: "agenda hari ini" },
    ],
  },
  manajementugasdigital: {
    label: "Tugas Digital",
    prompts: [
      { label: "Tugas Terbaru", query: "info tugas" },
      { label: "Agenda Hari Ini", query: "agenda hari ini" },
      { label: "Data Pegawai", query: "info pegawai" },
    ],
  },
  smki: {
    label: "Tata Kelola SMKI",
    prompts: [
      { label: "Dokumen SMKI", query: "info smki" },
      { label: "Daftar Aset TI", query: "daftar aset" },
      { label: "Perubahan TI", query: "info perubahan ti" },
    ],
  },
  "daftar-aset-ti": {
    label: "Daftar Aset TI",
    prompts: [
      { label: "Aset TI Resmi", query: "daftar aset" },
      { label: "Dokumen SMKI", query: "info smki" },
      { label: "Rekap Sistem", query: "ringkasan sistem" },
    ],
  },
  "perubahan-it": {
    label: "Perubahan TI (RFC)",
    prompts: [
      { label: "Daftar RFC", query: "info perubahan ti" },
      { label: "Dokumen SMKI", query: "info smki" },
    ],
  },
  spd: {
    label: "Perjalanan Dinas",
    prompts: [
      { label: "Data SPD", query: "info spd" },
      { label: "Data Pegawai", query: "info pegawai" },
    ],
  },
  master: {
    label: "Data Master",
    prompts: [
      { label: "Data Pegawai", query: "info pegawai" },
      { label: "Daftar Aset TI", query: "daftar aset" },
      { label: "Rekap Sistem", query: "ringkasan sistem" },
    ],
  },
};

export default function FloatingWaAiWidget() {
  const pathname = usePathname();
  const router = useRouter();

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<"chat" | "agenda" | "wa">("chat");

  const [botStatus, setBotStatus] = useState<string>("disconnected");
  const [aiTone, setAiTone] = useState<"ramah" | "formal">("ramah");
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [agendaCount, setAgendaCount] = useState<number>(0);

  // Periodic Floating Greeting Bubble ("Butuh bantuan?")
  const [showBubble, setShowBubble] = useState(true);
  const [bubbleIndex, setBubbleIndex] = useState(0);
  const [bubbleDismissed, setBubbleDismissed] = useState(false);

  // Chat state
  const [chatInput, setChatInput] = useState("");
  const [loadingChat, setLoadingChat] = useState(false);
  const [chatHistory, setChatHistory] = useState<{ sender: "user" | "bot"; text: string; time: string }[]>([
    {
      sender: "bot",
      text: "Halo! 👋 Aku Asisten AI Aptika Tools (terhubung ke Gemini AI & Database Real-Time).\n\nKamu bisa tanya bebas pakai bahasa sehari-hari—misalnya soal jadwal hari ini, pegawai, anak magang, aset TI, surat, atau hal lainnya!",
      time: "Siap Membantu",
    },
  ]);
  const chatRef = useRef<HTMLDivElement>(null);

  // Quick Agenda state
  const [quickAgendaWaktu, setQuickAgendaWaktu] = useState("Pk. 09.00 - Selesai");
  const [quickAgendaKegiatan, setQuickAgendaKegiatan] = useState("");
  const [quickAgendaLokasi, setQuickAgendaLokasi] = useState("Lokasi : RR Bidang Aptika");
  const [quickAgendaPeserta, setQuickAgendaPeserta] = useState("Tim Aptika");
  const [savingAgenda, setSavingAgenda] = useState(false);
  const [agendaSuccessMsg, setAgendaSuccessMsg] = useState("");

  // Quick WA Send state (Multi-Group & Search Dropdown)
  const [waMode, setWaMode] = useState<"group" | "personal">("group");
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);
  const [groupSearch, setGroupSearch] = useState("");
  const [isGroupDropdownOpen, setIsGroupDropdownOpen] = useState(false);
  const groupDropdownRef = useRef<HTMLDivElement>(null);
  const [personalPhone, setPersonalPhone] = useState("");
  const [quickWaText, setQuickWaText] = useState("");
  const [sendingWa, setSendingWa] = useState(false);
  const [waSuccessMsg, setWaSuccessMsg] = useState("");

  const BOT_API = process.env.NEXT_PUBLIC_WA_BOT_URL || "http://localhost:3005/api/wa";

  const activeSegment = (pathname || "").split("/")[1] || "dashboard";
  const currentContext = useMemo(() => {
    return (
      MODULE_CONTEXT_MAP[activeSegment] || {
        label: `Modul ${activeSegment.toUpperCase()}`,
        prompts: MODULE_CONTEXT_MAP.dashboard.prompts,
      }
    );
  }, [activeSegment]);

  const greetingMessages = useMemo(
    () => [
      {
        title: "Butuh bantuan?",
        subtitle: `Tanya data ${currentContext.label} di sini`,
      },
      {
        title: "Asisten APTIKA Aktif",
        subtitle: "Cek rekap data & kirim WA cepat",
      },
      {
        title: "Ada agenda rapat hari ini?",
        subtitle: "Input & broadcast otomatis ke grup WA",
      },
      {
        title: "Cari data pegawai atau aset?",
        subtitle: "Klik untuk konsultasi instan dengan AI",
      },
    ],
    [currentContext.label]
  );

  useEffect(() => {
    if (isOpen || bubbleDismissed) return;
    const initTimer = setTimeout(() => setShowBubble(true), 50);

    const cycleInterval = setInterval(() => {
      setShowBubble(false);
      setTimeout(() => {
        setBubbleIndex((prev) => (prev + 1) % greetingMessages.length);
        setShowBubble(true);
      }, 2200);
    }, 9000);

    return () => {
      clearTimeout(initTimer);
      clearInterval(cycleInterval);
    };
  }, [isOpen, bubbleDismissed, greetingMessages.length, pathname]);

  const fetchWidgetStatus = useCallback(async () => {
    try {
      const res = await fetch(`${BOT_API}/status`);
      const data = await res.json();
      setBotStatus(data.status || "disconnected");
      if (data.aiTone === "ramah" || data.aiTone === "formal") setAiTone(data.aiTone);
      if (typeof data.counts?.agendas === "number") setAgendaCount(data.counts.agendas);

      if (data.status === "connected") {
        const resG = await fetch(`${BOT_API}/groups`);
        const dataG = await resG.json();
        if (dataG.success && Array.isArray(dataG.groups)) {
          setGroups(dataG.groups);
          setSelectedGroups((prev) =>
            prev.filter((id) => dataG.groups.some((g: GroupItem) => g.id === id))
          );
        }
      } else {
        setGroups([]);
        setSelectedGroups([]);
        setIsGroupDropdownOpen(false);
      }
    } catch {
      setBotStatus("offline");
      setGroups([]);
      setSelectedGroups([]);
      setIsGroupDropdownOpen(false);
    }
  }, [BOT_API]);

  useEffect(() => {
    const initFetch = setTimeout(() => {
      fetchWidgetStatus();
    }, 0);
    const timer = setInterval(fetchWidgetStatus, 3000);
    return () => {
      clearTimeout(initFetch);
      clearInterval(timer);
    };
  }, [fetchWidgetStatus]);

  useEffect(() => {
    if (chatRef.current) {
      chatRef.current.scrollTop = chatRef.current.scrollHeight;
    }
  }, [chatHistory, loadingChat, isOpen]);

  // Tutup dropdown daftar grup ketika klik di luar area search bar
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (groupDropdownRef.current && !groupDropdownRef.current.contains(e.target as Node)) {
        setIsGroupDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Hanya sembunyikan di halaman login publik
  if (!pathname || pathname === "/" || pathname.startsWith("/login")) {
    return null;
  }

  const getNowTime = () =>
    new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) + " WIB";

  const handleSendChat = async (queryText: string) => {
    const clean = queryText.trim();
    if (!clean || loadingChat) return;

    let userName = "Aparatur Aptika";
    if (typeof window !== "undefined") {
      try {
        const u = JSON.parse(localStorage.getItem("user") || "{}");
        if (u?.name) userName = u.name;
      } catch { }
    }

    setChatHistory((prev) => [...prev, { sender: "user", text: clean, time: getNowTime() }]);
    setLoadingChat(true);

    try {
      const res = await fetch(`${BOT_API}/web-chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: clean,
          pushName: userName,
          contextModule: currentContext.label,
          source: "floating-widget",
        }),
      });
      const data = await res.json();
      setChatHistory((prev) => [
        ...prev,
        {
          sender: "bot",
          text: data.reply || "Tidak ada balasan dari server.",
          time: getNowTime(),
        },
      ]);
      fetchWidgetStatus();
    } catch {
      setChatHistory((prev) => [
        ...prev,
        {
          sender: "bot",
          text: "Layanan WA Bot & AI (port 3005) sedang tidak terjangkau. Pastikan service wa-bot aktif.",
          time: getNowTime(),
        },
      ]);
    } finally {
      setLoadingChat(false);
    }
  };

  const handleToggleTone = async () => {
    const nextTone = aiTone === "ramah" ? "formal" : "ramah";
    setAiTone(nextTone);
    try {
      await fetch(`${BOT_API}/ai-config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true, tone: nextTone }),
      });
    } catch { }
  };

  const handleQuickAddAgenda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAgendaKegiatan.trim()) return;
    setSavingAgenda(true);
    setAgendaSuccessMsg("");
    try {
      const res = await fetch(`${BOT_API}/agendas`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          waktu: quickAgendaWaktu,
          kegiatan: quickAgendaKegiatan,
          lokasi: quickAgendaLokasi,
          peserta: quickAgendaPeserta,
          sender: "Asisten Integrasi Aptika",
          source: `Portal (${currentContext.label})`,
          scheduleFor: "Besok 07:00 WIB",
        }),
      });
      const data = await res.json();
      if (data.success) {
        setQuickAgendaKegiatan("");
        setAgendaCount(Array.isArray(data.agendas) ? data.agendas.length : agendaCount + 1);
        setAgendaSuccessMsg("Tersimpan ke daftar Agenda Resmi WA Bot!");
        setTimeout(() => setAgendaSuccessMsg(""), 4000);
      }
    } catch {
      alert("Gagal menyimpan agenda. Pastikan server wa-bot aktif.");
    } finally {
      setSavingAgenda(false);
    }
  };

  const filteredWidgetGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => (g.subject || "").toLowerCase().includes(q));
  }, [groups, groupSearch]);

  const toggleWidgetGroup = (jid: string) => {
    setSelectedGroups((prev) =>
      prev.includes(jid) ? prev.filter((id) => id !== jid) : [...prev, jid]
    );
  };

  const handleQuickSendWa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (waMode === "group") {
      if (selectedGroups.length === 0 || !quickWaText.trim()) return;
    } else {
      if (!personalPhone.trim() || !quickWaText.trim()) return;
    }
    setSendingWa(true);
    setWaSuccessMsg("");
    try {
      const payload =
        waMode === "group"
          ? { targets: selectedGroups, target: selectedGroups[0], message: quickWaText }
          : { target: personalPhone, message: quickWaText };
      const res = await fetch(`${BOT_API}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        setQuickWaText("");
        setWaSuccessMsg(data.message || "Pesan WhatsApp berhasil terkirim!");
        setTimeout(() => setWaSuccessMsg(""), 4000);
      } else {
        alert("Gagal mengirim WA: " + (data.error || "Pastikan WA sudah tertaut"));
      }
    } catch {
      alert("Gagal menghubungi server WA Bot.");
    } finally {
      setSendingWa(false);
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-50 print:hidden font-sans">
      {/* ── TOMBOL FLOATING BULAT (LOGO ICONIC) + FLOATING SPEECH BUBBLE "BUTUH BANTUAN?" ── */}
      {!isOpen && (
        <div className="relative flex items-center gap-3">
          {/* Floating Speech Bubble ("Butuh bantuan?") yang muncul berkala */}
          {showBubble && !bubbleDismissed && (
            <div
              onClick={() => setIsOpen(true)}
              className="relative cursor-pointer rounded-2xl bg-white dark:bg-[#0A2342] pl-3.5 pr-7 py-2.5 shadow-xl border border-slate-200/90 dark:border-[#1E4E8C] hover:border-[#005BAC] transition-all duration-300 animate-in fade-in slide-in-from-right-3 max-w-[230px]"
            >
              {/* Aksen Garis Kiri Tri-Warna Jabar (Biru - Hijau - Kuning) */}
              <div className="absolute left-0 inset-y-2 w-1 rounded-r-full overflow-hidden flex flex-col">
                <div className="flex-1 bg-[#005BAC]" />
                <div className="flex-1 bg-[#008744]" />
                <div className="flex-1 bg-[#F59E0B]" />
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowBubble(false);
                  setBubbleDismissed(true);
                }}
                title="Sembunyikan pesan"
                className="outline-none focus:outline-none absolute top-1.5 right-1.5 p-1 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
              >
                <X size={11} />
              </button>

              <p className="text-xs font-extrabold text-[#0A2342] dark:text-white leading-tight flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-[#008744] animate-pulse" />
                <span>{greetingMessages[bubbleIndex]?.title}</span>
              </p>
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-300 mt-0.5 leading-snug">
                {greetingMessages[bubbleIndex]?.subtitle}
              </p>

              {/* Segitiga penunjuk ke arah tombol bulat */}
              <div className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 rotate-45 bg-white dark:bg-[#0A2342] border-r border-t border-slate-200/90 dark:border-[#1E4E8C]" />
            </div>
          )}

          {/* Tombol Bulat Floating Chatbot (Iconic Launcher) */}
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            onMouseEnter={() => {
              setBubbleDismissed(false);
              setShowBubble(true);
            }}
            aria-label="Buka Asisten Digital APTIKA"
            className="outline-none focus:outline-none group relative flex items-center justify-center rounded-full bg-gradient-to-br from-[#0A2342] via-[#005BAC] to-[#008744] p-0.5 text-white shadow-2xl shadow-[#0A2342]/45 hover:scale-110 active:scale-95 transition-all duration-200"
            style={{ width: "60px", height: "60px" }}
          >
            {/* Ring Emas Jabar */}
            <span className="absolute inset-0 rounded-full border-2 border-[#F59E0B] group-hover:border-[#FACC15] transition-colors" />

            {/* Lingkaran Dalam dengan Lambang Jabar */}
            <div className="relative flex h-full w-full items-center justify-center rounded-full bg-[#0A2342] overflow-hidden">
              <img
                src="/logo-jabar.png"
                alt="Asisten APTIKA"
                className="h-8 w-8 object-contain group-hover:scale-110 transition-transform duration-200"
              />
            </div>

            {/* Badge Status Online (Hijau Jabar) di Kanan Atas */}
            <span className="absolute top-0 right-0 flex h-4 w-4">
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${botStatus === "connected" ? "bg-[#10B981]" : "bg-[#F59E0B]"
                  }`}
              />
              <span
                className={`relative inline-flex rounded-full h-4 w-4 border-2 border-white ${botStatus === "connected" ? "bg-[#008744]" : "bg-[#F59E0B]"
                  }`}
              />
            </span>

            {/* Mini Badge Ikon Chat (Kuning Emas Jabar) di Kiri Bawah */}
            <span className="absolute -bottom-0.5 -left-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#F59E0B] text-[#0A2342] border-2 border-white shadow-md">
              <MessageSquare size={11} strokeWidth={2.8} />
            </span>
          </button>
        </div>
      )}

      {/* ── JENDELA POP-UP CHATBOT (RAPI, PROPORSIONAL, TANPA TEKS TERPOTONG) ── */}
      {isOpen && (
        <div
          className={`flex flex-col rounded-2xl bg-white dark:bg-[#0B192C] border border-slate-200/95 dark:border-slate-800 shadow-[0_20px_50px_rgba(10,35,66,0.28)] overflow-hidden transition-all duration-200 ${isExpanded
            ? "w-[94vw] sm:w-[520px] h-[82vh] max-h-[700px]"
            : "w-[92vw] sm:w-[390px] h-[565px] max-h-[82vh]"
            }`}
        >
          {/* Strip Tri-Warna Jabar (Biru - Hijau - Kuning) */}
          <div className="h-1.5 w-full flex shrink-0">
            <div className="w-1/3 bg-[#005BAC]" />
            <div className="w-1/3 bg-[#008744]" />
            <div className="w-1/3 bg-[#F59E0B]" />
          </div>

          {/* Header Rapi & Proporsional */}
          <div className="bg-gradient-to-b from-[#0A2342] to-[#0D2B52] px-4 pt-3.5 pb-3 text-white shrink-0">
            <div className="flex items-center justify-between gap-2">
              {/* Kiri: Avatar Lambang Jabar + Judul Bersih */}
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="relative h-10 w-10 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center shrink-0 p-1.5 shadow-inner">
                  <img
                    src="/logo-jabar.png"
                    alt="Logo Jabar"
                    className="h-full w-full object-contain"
                  />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#0A2342] ${botStatus === "connected" ? "bg-[#10B981]" : "bg-[#F59E0B]"
                      }`}
                  />
                </div>

                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold tracking-tight text-white whitespace-nowrap">
                    Asisten APTIKA
                  </h3>
                  <div className="flex items-center gap-1.5 text-[10.5px] text-slate-300 truncate mt-0.5">
                    <span className="font-bold text-[#FACC15]">
                      {botStatus === "connected" ? "WA Online" : "Smart AI"}
                    </span>
                    <span>•</span>
                    <span className="truncate">{currentContext.label}</span>
                  </div>
                </div>
              </div>

              {/* Kanan: Tombol Dashboard Jelas (Selalu Tampil) + Expand + Tutup (X) */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (pathname.startsWith("/wa-bot")) {
                      setIsOpen(false);
                    } else {
                      router.push("/wa-bot");
                    }
                  }}
                  title="Buka Dashboard Lengkap WA Bot & AI"
                  className="outline-none focus:outline-none inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-[#F59E0B] hover:bg-[#FACC15] text-[#0A2342] text-[11px] font-extrabold shadow-xs transition"
                >
                  <LayoutDashboard size={12} strokeWidth={2.5} />
                  <span>Dashboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsExpanded(!isExpanded)}
                  title={isExpanded ? "Perkecil" : "Perbesar"}
                  className="outline-none focus:outline-none h-7 w-7 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white flex items-center justify-center transition"
                >
                  {isExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  title="Tutup"
                  className="outline-none focus:outline-none h-7 w-7 rounded-lg bg-white/10 hover:bg-rose-500 text-slate-200 hover:text-white flex items-center justify-center transition"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {/* Segmented Tab Bar Modern Tanpa Outline Putih */}
            <div className="grid grid-cols-3 gap-1 mt-3 bg-[#061529] p-1 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => setActiveTab("chat")}
                className={`outline-none focus:outline-none py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all ${activeTab === "chat"
                  ? "bg-[#005BAC] text-white shadow-sm"
                  : "text-slate-300 hover:text-white hover:bg-white/5"
                  }`}
              >
                <MessageSquare size={12} />
                <span>Chat AI</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("agenda")}
                className={`outline-none focus:outline-none py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all ${activeTab === "agenda"
                  ? "bg-[#F59E0B] text-[#0A2342] font-extrabold shadow-sm"
                  : "text-slate-300 hover:text-white hover:bg-white/5"
                  }`}
              >
                <CalendarClock size={12} />
                <span>Agenda</span>
                {agendaCount > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[9.5px] font-extrabold ${activeTab === "agenda"
                      ? "bg-[#0A2342] text-[#FACC15]"
                      : "bg-white/15 text-white"
                      }`}
                  >
                    {agendaCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("wa")}
                className={`outline-none focus:outline-none py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all ${activeTab === "wa"
                  ? "bg-[#008744] text-white shadow-sm"
                  : "text-slate-300 hover:text-white hover:bg-white/5"
                  }`}
              >
                <Megaphone size={12} />
                <span>WhatsApp</span>
              </button>
            </div>
          </div>

          {/* ── TAB 1: CHAT AI KONSULTASI DATA ── */}
          {activeTab === "chat" && (
            <>
              {/* Bar Pintasan Topik Kontekstual */}
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200/80 shrink-0 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                    Topik Cepat • {currentContext.label}
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleTone}
                    className="outline-none focus:outline-none inline-flex items-center gap-1 text-[10px] font-extrabold text-[#0A2342] bg-[#FEF3C7] hover:bg-[#FDE68A] border border-[#F59E0B]/40 px-2 py-0.5 rounded-full transition"
                  >
                    <Sparkles size={10} className="text-[#D97706]" />
                    <span>{aiTone === "formal" ? "Formal" : "Ramah"}</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {currentContext.prompts.map((p, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={loadingChat}
                      onClick={() => handleSendChat(p.query)}
                      className="outline-none focus:outline-none px-2.5 py-1 rounded-full bg-white hover:bg-[#005BAC] text-slate-700 hover:text-white border border-slate-200 hover:border-[#005BAC] text-[11px] font-semibold transition shadow-2xs"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Area Percakapan */}
              <div
                ref={chatRef}
                className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-[#F4F7FB]"
              >
                {chatHistory.map((m, i) => (
                  <div
                    key={i}
                    className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs whitespace-pre-line break-words leading-relaxed ${m.sender === "user"
                        ? "bg-[#005BAC] text-white rounded-br-xs shadow-xs"
                        : "bg-white text-slate-800 border border-slate-200/90 border-l-4 border-l-[#008744] rounded-bl-xs shadow-2xs"
                        }`}
                    >
                      {m.text}
                    </div>
                    <span className="text-[9.5px] font-semibold text-slate-400 mt-1 px-1">
                      {m.sender === "user" ? "Anda" : "Asisten APTIKA"} • {m.time}
                    </span>
                  </div>
                ))}
                {loadingChat && (
                  <div className="flex items-center gap-2 text-xs text-[#0A2342] font-semibold bg-white border border-slate-200 border-l-4 border-l-[#F59E0B] px-3.5 py-2.5 rounded-2xl w-fit shadow-2xs">
                    <RefreshCw size={12} className="animate-spin text-[#005BAC]" />
                    <span>Mengambil data dari sistem APTIKA...</span>
                  </div>
                )}
              </div>

              {/* Input Chat Pill Modern */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (chatInput.trim()) {
                    handleSendChat(chatInput);
                    setChatInput("");
                  }
                }}
                className="p-3 bg-white border-t border-slate-200/80 shrink-0"
              >
                <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50/70 pl-3.5 pr-1.5 py-1 focus-within:border-[#005BAC] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#005BAC]/10 transition">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Tanya data atau ketik /tambahagenda..."
                    className="flex-1 min-w-0 bg-transparent py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={loadingChat || !chatInput.trim()}
                    className="outline-none focus:outline-none rounded-lg bg-[#005BAC] hover:bg-[#0A2342] disabled:opacity-40 text-white h-8 w-8 flex items-center justify-center transition shrink-0"
                  >
                    <Send size={13} />
                  </button>
                </div>
              </form>
            </>
          )}

          {/* ── TAB 2: FORMULIR RAPI INPUT AGENDA RESMI ── */}
          {activeTab === "agenda" && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-[#F8FAFC]">
              {/* Header Info Compact */}
              <div className="flex items-center justify-between rounded-xl bg-white border border-slate-200/90 border-l-4 border-l-[#F59E0B] px-3.5 py-2.5 shadow-2xs">
                <div>
                  <p className="text-xs font-extrabold text-[#0A2342]">
                    Input Agenda Bidang Aptika
                  </p>
                  <p className="text-[10.5px] text-slate-500">
                    Otomatis disusun ke format resmi siaran WA
                  </p>
                </div>
                <span className="px-2 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] text-[10px] font-extrabold whitespace-nowrap">
                  {agendaCount} Terjadwal
                </span>
              </div>

              {agendaSuccessMsg && (
                <div className="rounded-xl bg-[#008744] text-white px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 shadow-xs">
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>{agendaSuccessMsg}</span>
                </div>
              )}

              <form
                onSubmit={handleQuickAddAgenda}
                className="rounded-xl bg-white border border-slate-200/90 p-3.5 shadow-2xs space-y-3"
              >
                <div>
                  <label className="block text-[11px] font-extrabold text-[#0A2342] mb-1">
                    Nama Kegiatan / Rapat <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <FileText
                      size={13}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                    />
                    <input
                      type="text"
                      required
                      value={quickAgendaKegiatan}
                      onChange={(e) => setQuickAgendaKegiatan(e.target.value)}
                      placeholder="Contoh: Rapat Koordinasi Integrasi Layanan"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white pl-8 pr-3 py-2 text-xs text-slate-800 focus:border-[#005BAC] focus:outline-none transition"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-extrabold text-[#0A2342] mb-1">
                      Waktu
                    </label>
                    <div className="relative">
                      <Clock
                        size={13}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                      />
                      <input
                        type="text"
                        value={quickAgendaWaktu}
                        onChange={(e) => setQuickAgendaWaktu(e.target.value)}
                        placeholder="Pk. 09.00 - Selesai"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white pl-8 pr-2.5 py-2 text-xs text-slate-800 focus:border-[#005BAC] focus:outline-none transition"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-[#0A2342] mb-1">
                      Peserta / PIC
                    </label>
                    <div className="relative">
                      <Users
                        size={13}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                      />
                      <input
                        type="text"
                        value={quickAgendaPeserta}
                        onChange={(e) => setQuickAgendaPeserta(e.target.value)}
                        placeholder="Tim Aptika"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white pl-8 pr-2.5 py-2 text-xs text-slate-800 focus:border-[#005BAC] focus:outline-none transition"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-[#0A2342] mb-1">
                    Tempat / Link Daring
                  </label>
                  <div className="relative">
                    <MapPin
                      size={13}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                    />
                    <input
                      type="text"
                      value={quickAgendaLokasi}
                      onChange={(e) => setQuickAgendaLokasi(e.target.value)}
                      placeholder="Lokasi : RR Bidang Aptika"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white pl-8 pr-3 py-2 text-xs text-slate-800 focus:border-[#005BAC] focus:outline-none transition"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingAgenda}
                  className="outline-none focus:outline-none w-full rounded-xl bg-[#005BAC] hover:bg-[#0A2342] py-2.5 text-xs font-extrabold text-white flex items-center justify-center gap-1.5 transition shadow-sm"
                >
                  <Plus size={14} />
                  <span>{savingAgenda ? "Menyimpan..." : "Simpan ke Agenda Resmi"}</span>
                </button>
              </form>

              {/* Mini Preview Format Resmi */}
              <div className="rounded-xl bg-white border border-slate-200/90 p-3 shadow-2xs">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    Preview Format Siaran WA
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("chat");
                      handleSendChat("agenda hari ini");
                    }}
                    className="outline-none focus:outline-none text-[10.5px] font-bold text-[#005BAC] hover:underline"
                  >
                    Lihat Semua Agenda →
                  </button>
                </div>
                <div className="rounded-lg bg-emerald-50/60 border border-emerald-200/60 px-3 py-2 text-[11px] text-slate-700 leading-relaxed font-medium">
                  <div>1. {quickAgendaWaktu || "Pk. 09.00 - Selesai"}</div>
                  <div className="font-bold text-[#0A2342]">
                    {quickAgendaKegiatan || "(Nama kegiatan rapat...)"}
                  </div>
                  {quickAgendaLokasi && <div>{quickAgendaLokasi}</div>}
                  <div className="text-slate-500">({quickAgendaPeserta || "Tim Aptika"})</div>
                </div>
              </div>
            </div>
          )}

          {/* ── TAB 3: KIRIM PESAN WHATSAPP CEPAT ── */}
          {activeTab === "wa" && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#F8FAFC]">
              {/* Status Koneksi WA Bar */}
              {botStatus !== "connected" && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FEF3C7] border border-[#F59E0B]/40 px-3 py-2 text-xs text-[#92400E]">
                  <div className="flex items-center gap-2 min-w-0">
                    <QrCode size={15} className="shrink-0 text-[#D97706]" />
                    <span className="text-[11px] font-bold truncate">
                      Perangkat WA belum tertaut QR
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => router.push("/wa-bot")}
                    className="outline-none focus:outline-none px-2.5 py-1 rounded-lg bg-[#0A2342] text-white text-[10.5px] font-extrabold shrink-0"
                  >
                    Tautkan QR
                  </button>
                </div>
              )}

              {waSuccessMsg && (
                <div className="rounded-xl bg-[#008744] text-white px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 shadow-xs">
                  <CheckCircle2 size={15} />
                  <span>{waSuccessMsg}</span>
                </div>
              )}

              <div className="rounded-xl bg-white border border-slate-200/90 p-3.5 shadow-2xs space-y-3">
                {/* Switcher Grup vs Personal */}
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setWaMode("group")}
                    className={`outline-none focus:outline-none py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${waMode === "group"
                      ? "bg-[#0A2342] text-white shadow-2xs"
                      : "text-slate-600 hover:text-[#0A2342]"
                      }`}
                  >
                    <Users size={12} />
                    <span>Grup WA</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaMode("personal")}
                    className={`outline-none focus:outline-none py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${waMode === "personal"
                      ? "bg-[#0A2342] text-white shadow-2xs"
                      : "text-slate-600 hover:text-[#0A2342]"
                      }`}
                  >
                    <Phone size={12} />
                    <span>Personal</span>
                  </button>
                </div>

                <form onSubmit={handleQuickSendWa} className="space-y-3">
                  {waMode === "group" ? (
                    <div className="space-y-2" ref={groupDropdownRef}>
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-extrabold text-[#0A2342]">
                          Grup Tujuan ({selectedGroups.length} dipilih)
                        </label>
                        {selectedGroups.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedGroups([])}
                            className="outline-none focus:outline-none px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-bold transition"
                          >
                            Reset Pilihan
                          </button>
                        )}
                      </div>

                      {/* Kotak Search Bar (Daftar grup hanya muncul saat search bar diklik/fokus) */}
                      <div className="relative">
                        <Search
                          size={13}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                        />
                        <input
                          type="text"
                          value={groupSearch}
                          disabled={botStatus !== "connected"}
                          onFocus={() => botStatus === "connected" && setIsGroupDropdownOpen(true)}
                          onClick={() => botStatus === "connected" && setIsGroupDropdownOpen(true)}
                          onChange={(e) => {
                            setGroupSearch(e.target.value);
                            setIsGroupDropdownOpen(true);
                          }}
                          placeholder={
                            botStatus === "connected"
                              ? `Klik / ketik cari nama grup (${groups.length} grup)...`
                              : "Tautkan QR WhatsApp terlebih dahulu untuk mencari grup..."
                          }
                          className="w-full rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed pl-8 pr-7 py-2 text-xs text-slate-800 focus:border-[#008744] focus:outline-none transition"
                        />
                        {(groupSearch || isGroupDropdownOpen) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (groupSearch) {
                                setGroupSearch("");
                              } else {
                                setIsGroupDropdownOpen(false);
                              }
                            }}
                            className="outline-none focus:outline-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                          >
                            <X size={12} />
                          </button>
                        )}

                        {/* Popover Dropdown Daftar Grup (Hanya Muncul Saat Search Bar Diklik) */}
                        {isGroupDropdownOpen && (
                          <div className="mt-1.5 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden">
                            <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-500">
                              <span>
                                Menampilkan {filteredWidgetGroups.length} grup
                              </span>
                              <div className="flex items-center gap-2">
                                {filteredWidgetGroups.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedGroups((prev) =>
                                        Array.from(
                                          new Set([...prev, ...filteredWidgetGroups.map((g) => g.id)])
                                        )
                                      )
                                    }
                                    className="outline-none focus:outline-none text-[#008744] hover:underline font-extrabold"
                                  >
                                    Pilih Semua
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setIsGroupDropdownOpen(false)}
                                  className="outline-none focus:outline-none text-[#0A2342] hover:underline font-extrabold"
                                >
                                  Selesai
                                </button>
                              </div>
                            </div>

                            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100">
                              {groups.length === 0 ? (
                                <p className="p-3 text-[11px] text-slate-400 italic text-center">
                                  (Daftar grup muncul saat WA terhubung)
                                </p>
                              ) : filteredWidgetGroups.length === 0 ? (
                                <p className="p-3 text-[11px] text-slate-400 italic text-center">
                                  Grup &ldquo;{groupSearch}&rdquo; tidak ditemukan
                                </p>
                              ) : (
                                filteredWidgetGroups.map((g) => {
                                  const isChecked = selectedGroups.includes(g.id);
                                  return (
                                    <button
                                      key={g.id}
                                      type="button"
                                      onClick={() => toggleWidgetGroup(g.id)}
                                      className={`outline-none focus:outline-none w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-[11.5px] transition ${isChecked
                                        ? "bg-emerald-50 text-[#0A2342] font-extrabold"
                                        : "hover:bg-slate-50 text-slate-700 font-medium"
                                        }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span
                                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${isChecked
                                            ? "bg-[#008744] border-[#008744] text-white"
                                            : "border-slate-300 bg-white"
                                            }`}
                                        >
                                          {isChecked && <Check size={9} strokeWidth={3} />}
                                        </span>
                                        <span className="truncate">{g.subject}</span>
                                      </div>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Grup yang Sudah Di-Select Muncul Terus di Bawah Search Bar */}
                      {selectedGroups.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {selectedGroups.map((jid) => {
                            const gObj = groups.find((g) => g.id === jid);
                            return (
                              <span
                                key={jid}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0A2342] text-white text-[10.5px] font-bold shadow-2xs"
                              >
                                <span className="truncate max-w-[160px]">{gObj?.subject || jid}</span>
                                <button
                                  type="button"
                                  onClick={() => toggleWidgetGroup(jid)}
                                  className="outline-none focus:outline-none text-slate-300 hover:text-[#FACC15]"
                                >
                                  <X size={11} />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-extrabold text-[#0A2342] mb-1">
                        Nomor WhatsApp Tujuan
                      </label>
                      <div className="relative">
                        <Phone
                          size={13}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                        />
                        <input
                          type="text"
                          value={personalPhone}
                          onChange={(e) => setPersonalPhone(e.target.value)}
                          placeholder="Contoh: 081234567890"
                          className="w-full rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white pl-8 pr-3 py-2 text-xs text-slate-800 focus:border-[#008744] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Template Cepat */}
                  <div>
                    <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">
                      Template Cepat
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setQuickWaText(
                            "*PENGUMUMAN BIDANG APTIKA*\nDiberitahukan kepada tim bahwa..."
                          )
                        }
                        className="outline-none focus:outline-none px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-[#008744] text-[10.5px] font-bold transition"
                      >
                        + Pengumuman
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setQuickWaText(
                            "*UNDANGAN RAPAT KOORDINASI*\nWaktu: Pk. 09.00 WIB\nLokasi: RR Bidang Aptika\nPeserta: Tim Aptika"
                          )
                        }
                        className="outline-none focus:outline-none px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-[#008744] text-[10.5px] font-bold transition"
                      >
                        + Undangan Rapat
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-[#0A2342] mb-1">
                      Isi Pesan
                    </label>
                    <textarea
                      rows={3}
                      value={quickWaText}
                      onChange={(e) => setQuickWaText(e.target.value)}
                      placeholder={`Tulis pesan WhatsApp dari ${currentContext.label}...`}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white px-3 py-2 text-xs text-slate-800 focus:border-[#008744] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={
                      sendingWa ||
                      botStatus !== "connected" ||
                      (waMode === "group" && selectedGroups.length === 0)
                    }
                    className="outline-none focus:outline-none w-full rounded-xl bg-[#008744] hover:bg-[#046A38] disabled:opacity-50 py-2.5 text-xs font-extrabold text-white flex items-center justify-center gap-1.5 transition shadow-sm"
                  >
                    <Send size={13} />
                    <span>
                      {sendingWa
                        ? "Mengirim..."
                        : botStatus === "connected"
                          ? waMode === "group"
                            ? `Kirim ke ${selectedGroups.length} Grup WA`
                            : "Kirim Pesan Personal"
                          : "Tautkan WhatsApp Terlebih Dahulu"}
                    </span>
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
