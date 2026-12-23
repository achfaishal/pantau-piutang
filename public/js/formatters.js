const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function formatMoney(value) {
  const text = String(value ?? "");
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return "—";
  const grouped = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimals = match[3] ? `,${match[3]}` : "";
  return `${match[1] === "-" ? "-" : ""}Rp ${grouped}${decimals}`;
}

export function formatDateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
  if (!match) return "—";
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${Number(match[3])} ${month} ${match[1]}` : "—";
}

export function formatOutcome(value) {
  return ({
    NO_RESPONSE: "Tidak ada respons",
    NO_CLEAR_RESPONSE: "Menunggu konfirmasi",
    PROMISE_TO_PAY: "Promise to Pay",
    CLAIMED_PAID: "Mengaku sudah bayar",
    DISPUTE_ISSUE: "Issue / dispute",
    OTHER: "Lainnya",
  })[value] ?? "Belum pernah di-follow-up";
}

export function formatClassification(value) {
  return ({
    FIRST_SNAPSHOT: "Snapshot pertama",
    NEWER_SNAPSHOT: "Snapshot lebih baru",
    IDEMPOTENT_SAME_DATE: "Konten identik",
    REVISED_SAME_DATE: "Revisi tanggal yang sama",
  })[value] ?? value;
}

export function stateLabel(item) {
  if (item.operationalFlags?.includes("JANJI_BAYAR_HARI_INI")) return "Janji Bayar Hari Ini";
  if (item.operationalFlags?.includes("PTP_DATE_PASSED_OUTSTANDING")) return "PTP Date Passed — Outstanding Remains";
  if (item.verificationLate) return "Verifikasi ERP terlambat";
  if (item.verificationDue) return item.nextCheckDate ? "Verifikasi ERP jatuh tempo" : "Perlu verifikasi ERP sekarang";
  return ({
    NEVER_FOLLOWED_UP: "Belum pernah di-follow-up",
    SCHEDULED_FUTURE: "Terjadwal",
    DUE_TODAY: "Follow-up hari ini",
    LATE: "Late Follow-Up",
    NO_PENDING_FOLLOW_UP: "Tidak ada follow-up customer terjadwal",
  })[item.operationalState] ?? item.operationalState;
}
