const DAY = 86_400_000;
const palette = {
  overdue2: { label: "Lewat > 2 minggu", short: "> 2 minggu", color: "#d84636", bg: "#ffe5df", tone: "#8d2f24" },
  overdue1to2: { label: "Lewat 1–2 minggu", short: "1–2 minggu lewat", color: "#ff735f", bg: "#ffebe7", tone: "#9e382b" },
  overdue1: { label: "Lewat ≤ 1 minggu", short: "≤ 1 minggu lewat", color: "#f59c61", bg: "#fff0e7", tone: "#8c4b21" },
  today: { label: "Jatuh tempo hari ini", short: "Hari ini", color: "#e8ac32", bg: "#fff3d4", tone: "#775000" },
  due1: { label: "Jatuh tempo ≤ 1 minggu", short: "≤ 1 minggu", color: "#f6c658", bg: "#fff5d9", tone: "#725407" },
  due1to2: { label: "Jatuh tempo 1–2 minggu", short: "1–2 minggu", color: "#a9c45b", bg: "#edf5d7", tone: "#48601d" },
  future: { label: "Jatuh tempo > 2 minggu", short: "> 2 minggu", color: "#71917e", bg: "#e6efea", tone: "#355346" },
};

const order = ["overdue2", "overdue1to2", "overdue1", "today", "due1", "due1to2", "future"];
const els = Object.fromEntries([
  "fileInput", "uploadButton", "dropZone", "dataStamp", "agingTrack", "agingList", "invoiceBody",
  "searchInput", "activeFilter", "tableTitle", "tableCount", "showMore", "resetFilter", "toast",
  "totalBalance", "openCount", "overdueBalance", "overdueCount", "upcomingBalance", "upcomingCount",
  "futureBalance", "futureCount",
].map((id) => [id, document.getElementById(id)]));

let rows = [];
let activeBucket = null;
let activeGroup = null;
let rowLimit = 8;

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("id-ID", { notation: "compact", compactDisplay: "short", maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function midnightToday() {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseDate(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
  if (typeof value === "number" && Number.isFinite(value)) return new Date(Date.UTC(1899, 11, 30) + Math.round(value) * DAY);
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, agu: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, des: 11 };
  const named = raw.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[-/ ](\d{2,4})/);
  if (named) {
    const year = Number(named[3]) + (named[3].length === 2 ? 2000 : 0);
    const month = months[named[2].toLowerCase()];
    if (month !== undefined) return new Date(Date.UTC(year, month, Number(named[1])));
  }
  const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
  const numeric = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (numeric) {
    const year = Number(numeric[3]) + (numeric[3].length === 2 ? 2000 : 0);
    return new Date(Date.UTC(year, Number(numeric[2]) - 1, Number(numeric[1])));
  }
  return null;
}

function classify(dueDate) {
  if (!dueDate) return { bucket: "future", days: null };
  const days = Math.round((dueDate.getTime() - midnightToday()) / DAY);
  if (days < -14) return { bucket: "overdue2", days };
  if (days < -7) return { bucket: "overdue1to2", days };
  if (days < 0) return { bucket: "overdue1", days };
  if (days === 0) return { bucket: "today", days };
  if (days <= 7) return { bucket: "due1", days };
  if (days <= 14) return { bucket: "due1to2", days };
  return { bucket: "future", days };
}

function normalizeRow(row) {
  const dueDate = parseDate(row.dueDate ?? row.fdjt);
  const status = classify(dueDate);
  return {
    invoice: String(row.invoice ?? row.fcnoinv ?? "").trim(),
    customerCode: String(row.customerCode ?? row.fckdcust ?? "").trim(),
    customer: String(row.customer ?? row.fcnmcust ?? row.fckdcust ?? "Tanpa nama").trim() || String(row.fckdcust ?? "Tanpa nama"),
    dueDate,
    balance: Number(row.balance ?? row.fnsaldo ?? 0) || 0,
    phone: String(row.phone ?? "").replace(/\D/g, ""),
    needsReview: Boolean(Number(row.needsReview ?? 0)),
    contactCount: Number(row.contactCount ?? 0),
    ...status,
  };
}

function summarize(data = rows) {
  const byBucket = Object.fromEntries(order.map((key) => [key, { count: 0, balance: 0 }]));
  data.forEach((row) => {
    byBucket[row.bucket].count += 1;
    byBucket[row.bucket].balance += row.balance;
  });
  const total = data.reduce((sum, row) => sum + row.balance, 0);
  const overdueKeys = ["overdue2", "overdue1to2", "overdue1"];
  const upcomingKeys = ["today", "due1", "due1to2"];
  return {
    total,
    count: data.length,
    overdueBalance: overdueKeys.reduce((sum, key) => sum + byBucket[key].balance, 0),
    overdueCount: overdueKeys.reduce((sum, key) => sum + byBucket[key].count, 0),
    upcomingBalance: upcomingKeys.reduce((sum, key) => sum + byBucket[key].balance, 0),
    upcomingCount: upcomingKeys.reduce((sum, key) => sum + byBucket[key].count, 0),
    futureBalance: byBucket.future.balance,
    futureCount: byBucket.future.count,
    byBucket,
  };
}

function humanPosition(row) {
  if (row.days === null) return "Tanggal belum ada";
  if (row.days === 0) return "Hari ini";
  const abs = Math.abs(row.days);
  return row.days < 0 ? `${abs} hari lewat` : `${abs} hari lagi`;
}

function initials(name) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function whatsappMessage(row) {
  const timing = row.days !== null && row.days < 0 ? "telah jatuh tempo" : "akan jatuh tempo";
  const date = row.dueDate ? dateFormat.format(row.dueDate) : "tanggal yang tercantum pada invoice";
  return `Halo ${row.customer}, kami dari tim Finance MG BOX ingin mengingatkan bahwa invoice ${row.invoice} sebesar ${rupiah.format(row.balance).replace(",00", "")} ${timing} pada ${date}. Mohon konfirmasi status pembayarannya. Terima kasih.`;
}

function whatsappCell(row) {
  if (row.phone && /^628\d{7,12}$/.test(row.phone) && !row.needsReview) {
    const href = `https://wa.me/${row.phone}?text=${encodeURIComponent(whatsappMessage(row))}`;
    return `<a class="whatsapp-button" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" aria-label="Chat ${escapeHtml(row.customer)} di WhatsApp" title="Buka draft WhatsApp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.6a8 8 0 0 1-11.7 7.1L4 20l1.3-4.1A8 8 0 1 1 20 11.6Z"/><path d="M8.4 8.1c.3 3.5 2 5.2 5.5 5.5M13.9 13.6l1.7-1.2M8.4 8.1 9.7 6.7"/></svg><span>Chat</span></a>`;
  }
  const label = row.needsReview || row.contactCount > 1 ? "Cek nomor" : "Belum ada";
  const title = row.needsReview ? "Customer punya lebih dari satu nomor; tentukan PIC utama dahulu" : "Nomor WhatsApp customer belum ditemukan";
  return `<span class="whatsapp-unavailable" title="${escapeHtml(title)}">${label}</span>`;
}

function render() {
  const summary = summarize();
  els.totalBalance.textContent = `Rp ${compact.format(summary.total).replace(/^Rp\s?/, "")}`;
  els.openCount.textContent = `${summary.count} invoice`;
  els.overdueBalance.textContent = `Rp ${compact.format(summary.overdueBalance).replace(/^Rp\s?/, "")}`;
  els.overdueCount.textContent = `${summary.overdueCount} invoice`;
  els.upcomingBalance.textContent = `Rp ${compact.format(summary.upcomingBalance).replace(/^Rp\s?/, "")}`;
  els.upcomingCount.textContent = `${summary.upcomingCount} invoice`;
  els.futureBalance.textContent = `Rp ${compact.format(summary.futureBalance).replace(/^Rp\s?/, "")}`;
  els.futureCount.textContent = `${summary.futureCount} invoice`;

  els.agingTrack.replaceChildren(...order.map((key) => {
    const item = summary.byBucket[key];
    const button = document.createElement("button");
    button.type = "button";
    button.style.background = palette[key].color;
    button.style.flex = Math.max(item.balance, summary.total * .008);
    button.title = `${palette[key].label}: ${rupiah.format(item.balance)}`;
    button.setAttribute("aria-label", button.title);
    button.addEventListener("click", () => setBucket(key));
    return button;
  }));

  els.agingList.replaceChildren(...order.map((key) => {
    const item = summary.byBucket[key];
    const button = document.createElement("button");
    button.type = "button";
    button.className = `aging-item${activeBucket === key ? " is-active" : ""}`;
    button.innerHTML = `<span class="aging-label"><span class="aging-dot" style="background:${palette[key].color}"></span>${palette[key].short}</span><span class="aging-number">${rupiah.format(item.balance).replace(",00", "")} · ${item.count}</span>`;
    button.addEventListener("click", () => setBucket(key));
    return button;
  }));

  const query = els.searchInput.value.trim().toLowerCase();
  const visible = rows
    .filter((row) => {
      if (activeGroup === "overdue" && !row.bucket.startsWith("overdue")) return false;
      if (activeGroup === "upcoming" && !["today", "due1", "due1to2"].includes(row.bucket)) return false;
      if (activeBucket && row.bucket !== activeBucket) return false;
      return !query || `${row.invoice} ${row.customer}`.toLowerCase().includes(query);
    })
    .sort((a, b) => (a.days ?? 99999) - (b.days ?? 99999) || b.balance - a.balance);

  els.invoiceBody.replaceChildren(...visible.slice(0, rowLimit).map((row) => {
    const tr = document.createElement("tr");
    const style = palette[row.bucket];
    tr.innerHTML = `<td class="invoice-id">#${escapeHtml(row.invoice)}</td><td><span class="customer-cell"><span class="avatar">${escapeHtml(initials(row.customer))}</span>${escapeHtml(row.customer)}</span></td><td>${row.dueDate ? dateFormat.format(row.dueDate) : "—"}</td><td><span class="status-pill" style="color:${style.tone};background:${style.bg}">${escapeHtml(humanPosition(row))}</span></td><td>${whatsappCell(row)}</td><td class="align-right balance">${rupiah.format(row.balance).replace(",00", "")}</td>`;
    return tr;
  }));

  const filterLabel = activeBucket ? palette[activeBucket].label : activeGroup === "overdue" ? "Semua yang sudah lewat jatuh tempo" : activeGroup === "upcoming" ? "Jatuh tempo dalam 14 hari" : "";
  els.activeFilter.hidden = !filterLabel;
  els.activeFilter.textContent = filterLabel ? `Filter aktif: ${filterLabel}` : "";
  els.tableTitle.textContent = filterLabel || "Semua piutang terbuka";
  els.tableCount.textContent = `Menampilkan ${Math.min(visible.length, rowLimit)} dari ${visible.length} invoice`;
  els.showMore.hidden = visible.length <= rowLimit;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function setBucket(bucket) {
  activeBucket = activeBucket === bucket ? null : bucket;
  activeGroup = null;
  rowLimit = 8;
  render();
  document.querySelector(".table-panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

function setGroup(group) {
  activeGroup = activeGroup === group ? null : group;
  activeBucket = null;
  rowLimit = 8;
  render();
}

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.className = `toast is-visible${isError ? " is-error" : ""}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { els.toast.className = "toast"; }, 4200);
}

async function parseXlsx(file) {
  if (!window.JSZip) throw new Error("Pembaca Excel belum siap.");
  if (file.size > 10 * 1024 * 1024) throw new Error("Ukuran file lebih dari 10 MB.");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const workbookXml = await zip.file("xl/workbook.xml")?.async("string");
  const relsXml = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
  if (!workbookXml || !relsXml) throw new Error("Struktur file Excel tidak dikenali.");
  const xml = (text) => new DOMParser().parseFromString(text, "application/xml");
  const firstSheet = xml(workbookXml).querySelector("sheet");
  const relationshipId = firstSheet?.getAttribute("r:id");
  const relationship = [...xml(relsXml).querySelectorAll("Relationship")].find((node) => node.getAttribute("Id") === relationshipId);
  const target = relationship?.getAttribute("Target")?.replace(/^\//, "") || "worksheets/sheet1.xml";
  const sheetPath = target.startsWith("xl/") ? target : `xl/${target}`;
  const sheetXml = await zip.file(sheetPath)?.async("string");
  if (!sheetXml) throw new Error("Sheet pertama tidak bisa dibaca.");

  const sharedXml = await zip.file("xl/sharedStrings.xml")?.async("string");
  const shared = sharedXml ? [...xml(sharedXml).querySelectorAll("si")].map((node) => [...node.querySelectorAll("t")].map((textNode) => textNode.textContent).join("")) : [];
  const matrix = [...xml(sheetXml).querySelectorAll("sheetData row")].map((rowNode) => {
    const row = [];
    [...rowNode.querySelectorAll("c")].forEach((cell) => {
      const ref = cell.getAttribute("r") || "A1";
      const letters = ref.match(/[A-Z]+/i)?.[0] || "A";
      const column = [...letters.toUpperCase()].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1;
      const type = cell.getAttribute("t");
      const raw = cell.querySelector("v")?.textContent ?? "";
      if (type === "s") row[column] = shared[Number(raw)] ?? "";
      else if (type === "inlineStr") row[column] = [...cell.querySelectorAll("t")].map((node) => node.textContent).join("");
      else row[column] = raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
    });
    return row;
  });

  const headerIndex = matrix.findIndex((row) => row.some((value) => String(value).toLowerCase() === "fcnoinv"));
  if (headerIndex < 0) throw new Error("Kolom fcnoinv tidak ditemukan. Pastikan format file sama dengan contoh.");
  const headers = matrix[headerIndex].map((value) => String(value ?? "").trim().toLowerCase());
  const required = ["fcnoinv", "fckdcust", "fdjt", "fnsaldo"];
  const missing = required.filter((name) => !headers.includes(name));
  if (missing.length) throw new Error(`Kolom wajib belum ada: ${missing.join(", ")}.`);

  const parsed = matrix.slice(headerIndex + 1).map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index]])))
    .filter((row) => row.fcnoinv && Number(row.fnsaldo) > 0)
    .map(normalizeRow);
  if (!parsed.length) throw new Error("Tidak ada invoice dengan saldo terbuka di file ini.");
  return parsed;
}

async function handleFile(file) {
  if (!file) return;
  try {
    showToast("Sedang membaca dan mengecek file…");
    const parsed = await parseXlsx(file);
    showToast("File valid. Menyimpan snapshot ke database…");
    const response = await fetch("/api/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: file.name, rows: parsed }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Database belum bisa menyimpan data.");
    rows = (result.rows ?? []).map(normalizeRow).filter((row) => row.invoice && row.balance > 0);
    activeBucket = null;
    activeGroup = null;
    rowLimit = 8;
    els.searchInput.value = "";
    els.dataStamp.textContent = `${file.name} · tersimpan di D1`;
    render();
    showToast(`${rows.length} invoice bersaldo terbuka berhasil disimpan.`);
  } catch (error) {
    showToast(error.message || "File belum bisa diproses.", true);
  } finally {
    els.fileInput.value = "";
  }
}

function openPicker() { els.fileInput.click(); }
els.uploadButton.addEventListener("click", openPicker);
els.dropZone.addEventListener("click", openPicker);
els.fileInput.addEventListener("change", () => handleFile(els.fileInput.files[0]));
els.searchInput.addEventListener("input", () => { rowLimit = 8; render(); });
els.resetFilter.addEventListener("click", () => { activeBucket = null; activeGroup = null; els.searchInput.value = ""; rowLimit = 8; render(); });
els.showMore.addEventListener("click", () => { rowLimit += 20; render(); });
document.querySelectorAll(".kpi-card[data-filter]").forEach((card) => card.addEventListener("click", () => setGroup(card.dataset.filter)));
["dragenter", "dragover"].forEach((eventName) => els.dropZone.addEventListener(eventName, (event) => { event.preventDefault(); els.dropZone.classList.add("is-dragging"); }));
["dragleave", "drop"].forEach((eventName) => els.dropZone.addEventListener(eventName, (event) => { event.preventDefault(); els.dropZone.classList.remove("is-dragging"); }));
els.dropZone.addEventListener("drop", (event) => handleFile(event.dataTransfer.files[0]));

async function initialize() {
  try {
    const response = await fetch("/api/invoices", { headers: { accept: "application/json" } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Database belum bisa dibaca.");
    rows = (result.rows ?? []).map(normalizeRow).filter((row) => row.invoice && row.balance > 0);
    if (result.meta) {
      const updated = new Date(result.meta.importedAt).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
      els.dataStamp.textContent = `${result.meta.fileName} · ${updated}`;
    } else {
      els.dataStamp.textContent = "Belum ada upload · D1 siap";
    }
  } catch (error) {
    console.error(error);
    els.dataStamp.textContent = "Mode contoh · database belum tersambung";
    showToast(error.message || "Database belum bisa dibaca.", true);
  }
  if (!rows.length) {
    const response = await fetch("sample-data.json");
    rows = (await response.json()).map(normalizeRow).filter((row) => row.balance > 0);
  }
  render();
}

function registerWebMcp() {
  const context = document.modelContext;
  if (!context?.registerTool) return;
  const controller = new AbortController();
  context.registerTool({
    name: "filter_receivables",
    title: "Filter piutang",
    description: "Menampilkan kelompok piutang tertentu pada tabel utama.",
    inputSchema: { type: "object", properties: { bucket: { type: "string", enum: ["all", ...order] } }, required: ["bucket"], additionalProperties: false },
    annotations: { readOnlyHint: false, untrustedContentHint: false },
    execute(input) {
      const bucket = input?.bucket;
      if (!["all", ...order].includes(bucket)) throw new Error("Kelompok tidak valid.");
      activeBucket = bucket === "all" ? null : bucket;
      activeGroup = null;
      rowLimit = 8;
      render();
      return { filter: bucket, visibleInvoices: document.querySelectorAll("#invoiceBody tr").length };
    },
  }, { signal: controller.signal });
  context.registerTool({
    name: "import_customer_contacts",
    title: "Import master kontak customer",
    description: "Menyimpan daftar nomor WhatsApp customer yang sudah dinormalisasi ke database D1. Gunakan hanya untuk data master yang sudah ditinjau admin.",
    inputSchema: {
      type: "object",
      properties: {
        seedVersion: { type: "string" },
        contacts: {
          type: "array",
          maxItems: 2000,
          items: {
            type: "object",
            properties: {
              customer_name: { type: "string" },
              customer_key: { type: "string" },
              phones: { type: "array", items: { type: "string" }, minItems: 1 },
              preferred_phone: { type: ["string", "null"] },
              needs_review: { type: "boolean" },
            },
            required: ["customer_name", "customer_key", "phones", "needs_review"],
            additionalProperties: false,
          },
        },
      },
      required: ["seedVersion", "contacts"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, untrustedContentHint: false },
    async execute(input) {
      const response = await fetch("/api/admin/contacts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Kontak belum bisa disimpan.");
      return result;
    },
  }, { signal: controller.signal });
}

initialize().then(registerWebMcp).catch(() => showToast("Data contoh belum bisa dimuat.", true));
