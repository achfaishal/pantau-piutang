import { ApiError, createApiClient } from "./js/api-client.js";
import { element, clear, option } from "./js/dom.js";
import { FOLLOW_UP_OUTCOMES, buildRecordPayload, buildResultInput } from "./js/follow-up-form.js";
import { formatClassification, formatDateOnly, formatMoney, formatOutcome, stateLabel } from "./js/formatters.js";

const OUTCOME_LABELS = {
  NO_RESPONSE: "Tidak ada respons",
  NO_CLEAR_RESPONSE: "Menunggu konfirmasi",
  PROMISE_TO_PAY: "Promise to Pay",
  CLAIMED_PAID: "Mengaku sudah bayar",
  DISPUTE_ISSUE: "Issue / dispute",
  OTHER: "Lainnya",
};
const state = {
  session: null,
  dashboard: null,
  queue: null,
  selectedFollowUps: new Map(),
  preparedImport: null,
  importState: "IDLE",
  pendingWarningPayload: null,
  lastRecorded: null,
  customer: null,
};
const ids = ["authState","authTitle","authMessage","retrySession","authenticatedApp","sessionRole","globalSnapshot",
  "globalAlert","dashboardScreen","followupScreen","importScreen","customerScreen","dashboardContext","noSnapshotState",
  "dashboardContent","kpiGrid","customerRows","followupContext","followupNoSnapshot","followupContent","customerQueue",
  "verificationQueue","scheduledQueue","customerQueueCount","verificationQueueCount","followUpForm","defaultResultFields",
  "selectedInvoices","overrideFields","recordFollowUpButton","clearFollowUpSelection","correctionPanel","correctionForm",
  "correctionResultFields","importForm","importStateBadge","importResult","prepareImportButton","backToDashboard",
  "customerTitle","customerContext","customerInvoiceRows","contactDisplay","contactForm","toggleContactForm",
  "whatsappPreviewButton","whatsappPreview","warningDialog","warningDetails","proceedWarningButton","toast"];
const $ = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
const api = createApiClient({ onUnauthorized: () => showAuthState("SESSION_EXPIRED") });

function showAuthState(kind) {
  state.session = null;
  $.authenticatedApp.hidden = true;
  $.authState.hidden = false;
  $.authTitle.textContent = kind === "SESSION_EXPIRED" ? "Sesi berakhir" : "Sesi diperlukan";
  $.authMessage.textContent = kind === "SESSION_EXPIRED"
    ? "Sesi Anda sudah tidak berlaku. Masuk kembali melalui identity provider organisasi, lalu periksa sesi."
    : "Masuk melalui identity provider organisasi untuk menggunakan Pantau Piutang.";
}

function showToast(message, error = false) {
  $.toast.textContent = message;
  $.toast.className = `toast is-visible${error ? " is-error" : ""}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { $.toast.className = "toast"; }, 5000);
}

function showAlert(message, kind = "error", correlationId = null) {
  $.globalAlert.hidden = false;
  $.globalAlert.className = `alert is-${kind}`;
  $.globalAlert.textContent = correlationId ? `${message} · Correlation ID: ${correlationId}` : message;
}

function clearAlert() {
  $.globalAlert.hidden = true;
  $.globalAlert.textContent = "";
}

function handleError(error, context = "") {
  if (!(error instanceof ApiError)) {
    showAlert("Terjadi kesalahan UI yang tidak terduga.");
    return;
  }
  if (error.status === 401) return;
  const messages = {
    403: context === "contact" ? "Anda tidak memiliki izin untuk mengubah Contact/PIC." : "Anda tidak memiliki izin untuk tindakan ini.",
    413: "File atau request melebihi batas teknis runtime.",
    415: "Format request atau file tidak didukung.",
    422: error.message,
    500: "Server tidak dapat menyelesaikan request dengan aman.",
    503: "Konfigurasi internal runtime belum aman atau belum lengkap.",
  };
  if (error.status === 409 && ["STALE_WHATSAPP_CONTEXT","STALE_CONTACT_CONTEXT","STALE_IMPORT_BASELINE",
    "ACTIVATION_CONFLICT","PREPARED_IMPORT_ALREADY_FINALIZED"].includes(error.code)) {
    showAlert("Data berubah. Muat ulang dan periksa kembali customer, invoice, contact, atau snapshot sebelum melanjutkan.", "error", error.correlationId);
    return;
  }
  showAlert(messages[error.status] ?? error.message, error.status === 422 ? "info" : "error", error.correlationId);
}

function setBusy(button, busy, busyText = "Memproses…") {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.textContent = busyText;
  } else if (button.dataset.originalText) {
    button.textContent = button.dataset.originalText;
  }
  button.disabled = busy;
}

function showScreen(name) {
  for (const screen of ["dashboard","followup","import","customer"]) {
    $[`${screen}Screen`].hidden = screen !== name;
  }
  document.querySelectorAll("[data-screen]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.screen === name);
  });
  clearAlert();
}

function snapshotContext(snapshot) {
  if (!snapshot) return element("span", { text: "Belum ada snapshot aktif" });
  const freshness = snapshot.freshness?.status ?? snapshot.freshness ?? "UNKNOWN";
  return element("div", {}, [
    element("strong", { text: `Snapshot Date: ${formatDateOnly(snapshot.snapshotDate)}` }),
    element("span", { className: `freshness ${freshness === "STALE" ? "stale" : "fresh"}`,
      text: freshness === "STALE" ? "STALE — financial aging tetap berdasarkan Snapshot Date" : "FRESH" }),
    element("small", { text: `Version ${snapshot.snapshotVersion} · revision ${snapshot.activeRevision}` }),
  ]);
}

function updateGlobalContext() {
  const snapshot = state.dashboard?.snapshot ?? state.queue?.snapshot;
  if (!snapshot) {
    $.globalSnapshot.textContent = "Belum ada snapshot";
    $.globalSnapshot.className = "context-badge";
    return;
  }
  const freshness = snapshot.freshness?.status ?? snapshot.freshness;
  $.globalSnapshot.textContent = `${formatDateOnly(snapshot.snapshotDate)} · ${freshness}`;
  $.globalSnapshot.className = `context-badge${freshness === "STALE" ? " is-stale" : ""}`;
}

function kpi(label, amount, note) {
  return element("article", { className: "kpi-card" }, [
    element("div", { className: "kpi-label", text: label }),
    element("div", { className: "kpi-value", text: formatMoney(amount) }),
    element("div", { className: "kpi-note", text: note }),
  ]);
}

function renderDashboard() {
  const data = state.dashboard;
  clear($.dashboardContext, snapshotContext(data?.snapshot));
  if (!data || data.status === "NO_ACTIVE_SNAPSHOT") {
    $.noSnapshotState.hidden = false;
    $.dashboardContent.hidden = true;
    updateGlobalContext();
    return;
  }
  $.noSnapshotState.hidden = true;
  $.dashboardContent.hidden = false;
  const summary = data.summary;
  clear($.kpiGrid,
    kpi("Total Outstanding", summary.totalOutstanding, `${summary.counts.activeInvoiceCount} invoice · ${summary.counts.activeCustomerCount} customer`),
    kpi("Not Yet Due", summary.notYetDueOutstanding, `${summary.counts.aging.notYetDue} invoice`),
    kpi("Due Today", summary.dueTodayOutstanding, `${summary.counts.aging.dueToday} invoice`),
    kpi("Overdue", summary.overdueOutstanding, `${summary.counts.overdueInvoiceCount} invoice`),
    kpi("Aging 1–30", summary.aging.overdue1To30, `${summary.counts.aging.overdue1To30} invoice`),
    kpi("Aging 31–60", summary.aging.overdue31To60, `${summary.counts.aging.overdue31To60} invoice`),
    kpi("Aging 61–90", summary.aging.overdue61To90, `${summary.counts.aging.overdue61To90} invoice`),
    kpi("Aging >90", summary.aging.overdueGt90, `${summary.counts.aging.overdueGt90} invoice`),
  );
  clear($.customerRows, ...data.customers.map((customer) => {
    const tr = element("tr");
    tr.append(
      element("td", { text: String(customer.priorityRank) }),
      element("td", {}, element("button", { type: "button", className: "customer-link",
        text: customer.displayName ? `${customer.displayName} (${customer.customerId})` : customer.customerId,
        onclick: () => openCustomer(customer.customerId, customer.displayName) })),
      element("td", { text: String(customer.invoiceCount) }),
      element("td", { text: formatMoney(customer.totalOutstanding) }),
      element("td", { text: formatMoney(customer.overdueOutstanding) }),
      element("td", { text: customer.oldestOverdueDays === null ? "—" : `${customer.oldestOverdueDays} hari` }),
      element("td", {}, element("button", { type: "button", className: "text-button", text: "Lihat invoice",
        onclick: () => openCustomer(customer.customerId, customer.displayName) })),
    );
    return tr;
  }));
  updateGlobalContext();
}

async function refreshDashboard() {
  state.dashboard = await api.dashboard();
  renderDashboard();
}

function queueItem(item, verification = false) {
  const checked = state.selectedFollowUps.has(item.invoiceId);
  const checkbox = element("input", { type: "checkbox", value: item.invoiceId, "aria-label": `Pilih invoice ${item.invoiceId}` });
  checkbox.checked = checked;
  checkbox.addEventListener("change", () => toggleFollowUpSelection(item, checkbox.checked));
  return element("article", { className: `queue-item${item.lateFollowUp || item.verificationLate ? " is-late" : ""}${verification ? " is-verification" : ""}` }, [
    checkbox,
    element("div", {}, [
      element("div", { className: "queue-title", text: `${item.invoiceId} · ${item.customerId}` }),
      element("div", { className: "queue-meta",
        text: `${formatMoney(item.outstanding)} · Due ${formatDateOnly(item.dueDate)} · Aging ${item.agingDays} hari · ${formatOutcome(item.latestResult)}` }),
      element("div", { className: "queue-meta",
        text: verification
          ? `Next Check: ${item.nextCheckDate ? formatDateOnly(item.nextCheckDate) : "tidak ada"}`
          : `Next Follow-Up: ${item.nextFollowUpDate ? formatDateOnly(item.nextFollowUpDate) : "belum ada"}` }),
    ]),
    element("div", { className: "queue-state", text: stateLabel(item) }),
  ]);
}

function renderQueue() {
  const data = state.queue;
  clear($.followupContext, snapshotContext(data?.snapshot));
  if (!data || data.status === "NO_ACTIVE_SNAPSHOT") {
    $.followupNoSnapshot.hidden = false;
    $.followupContent.hidden = true;
    updateGlobalContext();
    return;
  }
  $.followupNoSnapshot.hidden = true;
  $.followupContent.hidden = false;
  $.customerQueueCount.textContent = String(data.queue.length);
  $.verificationQueueCount.textContent = String(data.needsVerificationQueue.length);
  clear($.customerQueue, ...(data.queue.length ? data.queue.map((item) => queueItem(item)) :
    [element("p", { className: "muted", text: "Tidak ada customer follow-up yang jatuh tempo." })]));
  clear($.verificationQueue, ...(data.needsVerificationQueue.length ? data.needsVerificationQueue.map((item) => queueItem(item, true)) :
    [element("p", { className: "muted", text: "Tidak ada verifikasi ERP yang jatuh tempo." })]));
  const scheduled = [...data.notCurrentlyDue, ...data.verificationNotCurrentlyDue];
  clear($.scheduledQueue, ...(scheduled.length ? scheduled.map((item) => queueItem(item, item.needsVerification)) :
    [element("p", { className: "muted", text: "Tidak ada item terjadwal." })]));
  renderFollowUpSelection();
  renderCorrectionPanel();
  updateGlobalContext();
}

async function refreshQueue() {
  state.queue = await api.followUpQueue();
  state.selectedFollowUps.clear();
  renderQueue();
}

function toggleFollowUpSelection(item, checked) {
  if (checked) {
    const existingCustomer = [...state.selectedFollowUps.values()][0]?.customerId;
    if (existingCustomer && existingCustomer !== item.customerId) {
      showToast("Satu aktivitas hanya dapat memilih invoice dari customer yang sama.", true);
      renderQueue();
      return;
    }
    state.selectedFollowUps.set(item.invoiceId, item);
  } else state.selectedFollowUps.delete(item.invoiceId);
  renderQueue();
}

function populateOutcomeSelect(select) {
  clear(select, ...FOLLOW_UP_OUTCOMES.map((value) => option(value, OUTCOME_LABELS[value])));
}

function configureResultFields(container) {
  const select = container.querySelector('[name="outcome"]');
  if (!select) return;
  const update = () => {
    const outcome = select.value;
    const promiseInput = container.querySelector('[name="promiseDate"]');
    const noteInput = container.querySelector('[name="note"]');
    const nextInput = container.querySelector('[name="nextFollowUpDate"]');
    const continuedInput = container.querySelector('[name="continuedActionRequired"]');
    const isDisputeOrOther = ["DISPUTE_ISSUE","OTHER"].includes(outcome);
    const continued = continuedInput?.checked === true;
    container.querySelectorAll(".promise-field").forEach((node) => { node.hidden = outcome !== "PROMISE_TO_PAY"; });
    container.querySelectorAll(".check-field").forEach((node) => { node.hidden = outcome !== "CLAIMED_PAID"; });
    container.querySelectorAll(".continued-field").forEach((node) => { node.hidden = !isDisputeOrOther; });
    container.querySelectorAll(".next-field").forEach((node) => {
      node.hidden = !isDisputeOrOther || !continued;
    });
    if (promiseInput) promiseInput.required = outcome === "PROMISE_TO_PAY";
    if (noteInput) noteInput.required = isDisputeOrOther;
    if (nextInput) nextInput.required = isDisputeOrOther && continued;
  };
  select.addEventListener("change", update);
  container.querySelector('[name="continuedActionRequired"]')?.addEventListener("change", update);
  update();
}

function resultFields(prefix = "") {
  const outcome = element("select", { name: "outcome", required: true });
  populateOutcomeSelect(outcome);
  const wrap = element("div", { className: "form-grid", dataset: { resultPrefix: prefix } }, [
    element("label", { text: "Hasil" }, outcome),
    element("label", { className: "result-note", text: "Catatan" }, element("textarea", { name: "note", rows: "2" })),
    element("label", { className: "promise-field", text: "Promise Date", hidden: true }, element("input", { name: "promiseDate", type: "date" })),
    element("label", { className: "check-field", text: "Next Check Date", hidden: true }, element("input", { name: "nextCheckDate", type: "date" })),
    element("label", { className: "continued-field checkbox-row", hidden: true }, [
      element("input", { name: "continuedActionRequired", type: "checkbox" }), document.createTextNode(" Perlu tindakan lanjutan"),
    ]),
    element("label", { className: "next-field", text: "Next Follow-Up", hidden: true }, element("input", { name: "nextFollowUpDate", type: "date" })),
  ]);
  configureResultFields(wrap);
  return wrap;
}

function readResult(container) {
  return buildResultInput({
    outcome: container.querySelector('[name="outcome"]').value,
    note: container.querySelector('[name="note"]')?.value,
    promiseDate: container.querySelector('[name="promiseDate"]')?.value,
    nextCheckDate: container.querySelector('[name="nextCheckDate"]')?.value,
    continuedActionRequired: container.querySelector('[name="continuedActionRequired"]')?.checked,
    nextFollowUpDate: container.querySelector('[name="nextFollowUpDate"]')?.value,
  });
}

function renderFollowUpSelection() {
  const items = [...state.selectedFollowUps.values()];
  clear($.selectedInvoices, ...items.map((item) => element("span", { className: "selection-chip", text: item.invoiceId })));
  $.defaultResultFields.disabled = items.length === 0;
  $.recordFollowUpButton.disabled = items.length === 0;
  clear($.overrideFields, ...items.map((item) => {
    const enabled = element("input", { type: "checkbox", className: "override-toggle" });
    const fields = resultFields(item.invoiceId);
    fields.hidden = true;
    enabled.addEventListener("change", () => { fields.hidden = !enabled.checked; });
    return element("details", { className: "override-card" }, [
      element("summary", {}, [enabled, document.createTextNode(` Override khusus ${item.invoiceId}`)]),
      fields,
    ]);
  }));
}

function currentRecordPayload(proceed = false) {
  const defaultResult = readResult($.defaultResultFields);
  const overrides = [...$.overrideFields.querySelectorAll(".override-card")].flatMap((card) => {
    const toggle = card.querySelector(".override-toggle");
    if (!toggle.checked) return [];
    const fields = card.querySelector("[data-result-prefix]");
    return [{ invoiceId: fields.dataset.resultPrefix, ...readResult(fields) }];
  });
  return buildRecordPayload({
    selectedInvoiceIds: [...state.selectedFollowUps.keys()],
    defaultResult,
    overrides,
    proceed,
  });
}

async function submitFollowUp(payload) {
  setBusy($.recordFollowUpButton, true, "Menyimpan…");
  try {
    const result = await api.recordFollowUp(payload);
    state.lastRecorded = result;
    state.pendingWarningPayload = null;
    state.selectedFollowUps.clear();
    showToast("Follow-up berhasil dicatat. Queue dimuat ulang dari server.");
    await refreshQueue();
  } catch (error) {
    if (error instanceof ApiError && error.code === "RECENT_FOLLOW_UP_WARNING") {
      state.pendingWarningPayload = payload;
      const warning = error.details ?? {};
      clear($.warningDetails,
        element("p", { text: `Business Date: ${formatDateOnly(warning.businessDate)}` }),
        element("p", { text: `Invoice terdampak: ${(warning.warnedInvoiceIds ?? []).join(", ")}` }),
        element("ul", {}, (warning.warnings ?? []).map((item) => element("li", {
          text: `${item.invoiceId}: hasil efektif sebelumnya ${formatOutcome(item.effectiveOutcome)}`,
        }))),
      );
      $.warningDialog.showModal();
    } else handleError(error, "follow-up");
  } finally {
    setBusy($.recordFollowUpButton, false);
    $.recordFollowUpButton.disabled = state.selectedFollowUps.size === 0;
  }
}

function renderCorrectionPanel() {
  if (!state.lastRecorded?.activityId) {
    $.correctionPanel.hidden = true;
    return;
  }
  $.correctionPanel.hidden = false;
  const select = $.correctionForm.elements.invoiceId;
  clear(select, ...state.lastRecorded.invoiceIds.map((id) => option(id, id)));
}

async function loadSession() {
  try {
    state.session = await api.session();
    $.authState.hidden = true;
    $.authenticatedApp.hidden = false;
    $.sessionRole.textContent = state.session.user.role;
    await Promise.all([refreshDashboard(), refreshQueue()]);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) showAuthState("UNAUTHENTICATED");
    else handleError(error);
  }
}

async function openCustomer(customerId, displayName) {
  showScreen("customer");
  $.customerTitle.textContent = displayName ? `${displayName} · ${customerId}` : customerId;
  try {
    const [invoices, contact] = await Promise.all([api.customerInvoices(customerId), api.contact(customerId)]);
    state.customer = { customerId, invoices, contact, selected: new Set(), preview: null };
    renderCustomer();
  } catch (error) { handleError(error); }
}

function renderCustomer() {
  const current = state.customer;
  if (!current) return;
  clear($.customerContext, snapshotContext(current.invoices.snapshot));
  clear($.customerInvoiceRows, ...current.invoices.invoices.map((invoice) => {
    const checkbox = element("input", { type: "checkbox", "aria-label": `Pilih ${invoice.invoiceId}` });
    checkbox.checked = current.selected.has(invoice.invoiceId);
    checkbox.addEventListener("change", () => {
      checkbox.checked ? current.selected.add(invoice.invoiceId) : current.selected.delete(invoice.invoiceId);
      current.preview = null;
      $.whatsappPreview.hidden = true;
    });
    const tr = element("tr");
    tr.append(
      element("td", {}, checkbox), element("td", { text: invoice.invoiceId }),
      element("td", { text: formatDateOnly(invoice.invoiceDate) }), element("td", { text: formatDateOnly(invoice.dueDate) }),
      element("td", { text: formatMoney(invoice.outstanding) }), element("td", { text: `${invoice.agingDays} hari` }),
      element("td", { text: invoice.agingBucket }),
    );
    return tr;
  }));
  renderContact();
}

function renderContact() {
  const result = state.customer.contact;
  const contact = result.contact;
  clear($.contactDisplay, ...(contact ? [
    element("div", { className: "contact-fact" }, [element("strong", { text: "PIC" }), element("span", { text: contact.picName ?? "—" })]),
    element("div", { className: "contact-fact" }, [element("strong", { text: "Phone" }), element("span", { text: contact.phoneE164 })]),
    element("div", { className: "contact-fact" }, [element("strong", { text: "Version" }), element("span", { text: String(contact.version) })]),
  ] : [element("p", { className: "muted", text: "Nomor WhatsApp belum tersedia." })]));
  const canEdit = state.session.capabilities.includes("CONTACT_EDIT");
  $.toggleContactForm.hidden = !canEdit;
  if (contact) {
    $.contactForm.elements.picName.value = contact.picName ?? "";
    $.contactForm.elements.phone.value = contact.phoneE164;
  }
}

async function previewWhatsApp() {
  const current = state.customer;
  if (!current?.selected.size) return showToast("Pilih minimal satu invoice untuk preview.", true);
  setBusy($.whatsappPreviewButton, true, "Memuat preview…");
  try {
    const preview = await api.whatsappPreview({
      selectedInvoiceIds: [...current.selected],
      expectedSnapshotId: current.invoices.snapshot.snapshotId,
      expectedActiveRevision: current.invoices.snapshot.activeRevision,
    });
    current.preview = preview;
    renderWhatsAppPreview();
  } catch (error) {
    current.preview = null;
    $.whatsappPreview.hidden = true;
    handleError(error, "whatsapp");
  } finally { setBusy($.whatsappPreviewButton, false); }
}

function renderWhatsAppPreview() {
  const preview = state.customer.preview;
  if (!preview) return;
  $.whatsappPreview.hidden = false;
  const draft = element("textarea", { rows: "4", placeholder: "Draft opsional — ditulis manual, bukan AI" });
  const open = element("button", { type: "button", className: "button button-primary", text: "Buka WhatsApp" });
  open.disabled = !preview.shortcutEligible;
  open.addEventListener("click", async () => {
    setBusy(open, true, "Memvalidasi ulang…");
    try {
      const result = await api.whatsappLink({
        selectedInvoiceIds: preview.invoices.map((invoice) => invoice.invoiceId),
        expectedSnapshotId: preview.snapshotId,
        expectedActiveRevision: preview.activeRevision,
        expectedContactVersionId: preview.contactVersionId,
        draft: draft.value,
      });
      window.open(result.url, "_blank", "noopener,noreferrer");
      showToast("WhatsApp dibuka manual. Kembali ke Pantau Piutang untuk mencatat hasil aktual.");
    } catch (error) {
      state.customer.preview = null;
      $.whatsappPreview.hidden = true;
      handleError(error, "whatsapp");
    } finally { setBusy(open, false); }
  });
  clear($.whatsappPreview, element("div", { className: "preview-card" }, [
    element("strong", { text: preview.customerDisplayName ? `${preview.customerDisplayName} · ${preview.customerId}` : preview.customerId }),
    element("span", { text: `PIC: ${preview.picName ?? "—"} · Phone: ${preview.displayPhone ?? "tidak tersedia"}` }),
    element("span", { text: `Snapshot Date ${formatDateOnly(preview.snapshotDate)} · ${preview.freshness.status}` }),
    element("ul", { className: "preview-invoices" }, preview.invoices.map((invoice) =>
      element("li", { text: `${invoice.invoiceId} · ${formatMoney(invoice.outstanding)}` }))),
    element("strong", { text: `Total dipilih: ${formatMoney(preview.totalSelectedOutstanding)}` }),
    ...(preview.shortcutEligible ? [] : [element("div", { className: "danger-box", text: "Nomor WhatsApp belum tersedia / tidak valid." })]),
    element("label", { text: "Draft pesan opsional" }, draft),
    open,
    element("small", { className: "muted", text: "Membuka WhatsApp tidak menandai follow-up selesai." }),
  ]));
}

function setImportState(value) {
  state.importState = value;
  $.importStateBadge.textContent = value;
  $.importStateBadge.className = `state-badge${["REJECTED","ERROR"].includes(value) ? " is-error" : ["ACCEPTED","NO_OP"].includes(value) ? " is-success" : value === "CONFIRMATION_REQUIRED" ? " is-warning" : ""}`;
}

function renderImportPreview(preview) {
  state.preparedImport = preview;
  $.importResult.hidden = false;
  if (preview.candidateStatus === "IDEMPOTENT_NO_OP") {
    setImportState("NO_OP");
    clear($.importResult,
      element("h2", { text: "Tidak ada perubahan" }),
      element("p", { text: "File merepresentasikan business content yang sama dengan snapshot aktif pada tanggal tersebut. Tidak ada snapshot baru dibuat." }),
    );
    return;
  }
  const revised = preview.revisedSnapshotConfirmationRequired;
  const exportRange = preview.exportRangeConfirmationRequired;
  setImportState(revised || exportRange ? "CONFIRMATION_REQUIRED" : "PREPARED");
  const revisedAck = element("input", { type: "checkbox" });
  const exportAck = element("input", { type: "checkbox" });
  const confirm = element("button", { type: "button", className: "button button-primary", text: "Konfirmasi & Aktifkan Snapshot" });
  const refreshDisabled = () => {
    confirm.disabled = confirm.dataset.invalidated === "true" ||
      (revised && !revisedAck.checked) || (exportRange && !exportAck.checked);
  };
  revisedAck.addEventListener("change", refreshDisabled);
  exportAck.addEventListener("change", refreshDisabled);
  confirm.addEventListener("click", async () => {
    setImportState("ACTIVATING");
    setBusy(confirm, true, "Mengaktifkan…");
    try {
      await api.confirmImport(preview.importAttemptId, {
        preparedSnapshotId: preview.preparedSnapshotId,
        revisedSnapshotConfirmed: revisedAck.checked,
        exportRangeConfirmed: exportAck.checked,
      });
      setImportState("ACCEPTED");
      clear($.importResult, element("h2", { text: "Snapshot berhasil diaktifkan" }),
        element("p", { text: "Dashboard akan dimuat ulang dari active snapshot authoritative." }));
      await Promise.all([refreshDashboard(), refreshQueue()]);
      showScreen("dashboard");
      showToast("Snapshot ACCEPTED dan dashboard sudah diperbarui.");
    } catch (error) {
      const confirmationRequired = error instanceof ApiError &&
        ["REVISED_CONFIRMATION_REQUIRED","EXPORT_RANGE_CONFIRMATION_REQUIRED"].includes(error.code);
      const invalidated = error instanceof ApiError &&
        ["STALE_IMPORT_BASELINE","ACTIVATION_CONFLICT","PREPARED_IMPORT_ALREADY_FINALIZED"].includes(error.code);
      if (invalidated) {
        confirm.dataset.invalidated = "true";
        state.preparedImport = null;
      }
      setImportState(confirmationRequired ? "CONFIRMATION_REQUIRED" : invalidated ? "STALE" : "ERROR");
      handleError(error, "import");
    } finally { setBusy(confirm, false); refreshDisabled(); }
  });
  const summary = preview.reconciliationSummary;
  clear($.importResult,
    element("h2", { text: `Preview ${formatClassification(preview.classification)}` }),
    element("div", { className: "result-grid" }, [
      element("div", { className: "result-stat" }, [element("span", { text: "Snapshot Date" }), element("strong", { text: formatDateOnly(preview.snapshotDate) })]),
      element("div", { className: "result-stat" }, [element("span", { text: "Candidate / version" }), element("strong", { text: `${preview.preparedSnapshotId} / v${preview.preparedVersion}` })]),
      element("div", { className: "result-stat" }, [element("span", { text: "Validation" }), element("strong", { text: `${preview.validationSummary.fatalCount} fatal · ${preview.validationSummary.warningCount} warning` })]),
      element("div", { className: "result-stat" }, [element("span", { text: "Reconciliation" }), element("strong", { text: `${summary.findingCount} finding` })]),
    ]),
    element("ul", { className: "issue-list" }, Object.entries(summary.countsByType ?? {}).map(([type,count]) =>
      element("li", { text: `${type}: ${count}` }))),
    ...(revised ? [element("label", { className: "warning-box checkbox-row" }, [revisedAck,
      document.createTextNode(" Saya memahami ini adalah revised snapshot untuk Snapshot Date yang sama.")])] : []),
    ...(exportRange ? [element("label", { className: "warning-box checkbox-row" }, [exportAck,
      document.createTextNode(` Saya mengonfirmasi export range 01 Mei 2025 → ${formatDateOnly(preview.snapshotDate)}.`)])] : []),
    confirm,
  );
  refreshDisabled();
}

function renderImportRejection(error) {
  setImportState("REJECTED");
  const issues = error.details?.issues ?? [];
  $.importResult.hidden = false;
  clear($.importResult,
    element("h2", { text: "Import ditolak" }),
    element("p", { className: "danger-box", text: "Tidak ada data aktif yang berubah." }),
    element("p", { text: error.message }),
    element("ul", { className: "issue-list" }, issues.slice(0, 30).map((issue) =>
      element("li", { text: [issue.code, issue.field, issue.sourceRowNumber ? `row ${issue.sourceRowNumber}` : null].filter(Boolean).join(" · ") }))),
  );
}

function registerEvents() {
  document.querySelectorAll("[data-screen]").forEach((button) => button.addEventListener("click", () => showScreen(button.dataset.screen)));
  document.querySelectorAll("[data-screen-target]").forEach((button) => button.addEventListener("click", () => showScreen(button.dataset.screenTarget)));
  $.retrySession.addEventListener("click", loadSession);
  $.backToDashboard.addEventListener("click", () => showScreen("dashboard"));
  $.clearFollowUpSelection.addEventListener("click", () => { state.selectedFollowUps.clear(); renderQueue(); });
  populateOutcomeSelect($.defaultResultFields.querySelector('[name="outcome"]'));
  configureResultFields($.defaultResultFields);

  $.followUpForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await submitFollowUp(currentRecordPayload(false)); }
    catch (error) { handleError(error, "follow-up"); }
  });
  $.proceedWarningButton.addEventListener("click", async () => {
    const payload = state.pendingWarningPayload;
    $.warningDialog.close();
    if (payload) await submitFollowUp({ ...payload, proceedAfterRecentWarning: true });
  });

  clear($.correctionResultFields, resultFields("correction"));
  $.correctionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.submitter;
    setBusy(button, true, "Menyimpan…");
    try {
      await api.correctFollowUp(state.lastRecorded.activityId, {
        invoiceId: $.correctionForm.elements.invoiceId.value,
        reason: $.correctionForm.elements.reason.value,
        correctedResult: readResult($.correctionResultFields.firstElementChild),
      });
      showToast("Koreksi append-only berhasil disimpan.");
      state.lastRecorded = null;
      await refreshQueue();
    } catch (error) { handleError(error, "correction"); }
    finally { setBusy(button, false); }
  });

  $.importForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData($.importForm);
    const file = form.get("file");
    setImportState("UPLOADING");
    setBusy($.prepareImportButton, true, "Upload & validasi…");
    $.importResult.hidden = true;
    try {
      setImportState("VALIDATING");
      const preview = await api.prepareImport({
        file, snapshotDate: form.get("snapshotDate"), rangeStart: form.get("rangeStart"),
        rangeEnd: form.get("rangeEnd"), rangeVerified: form.get("rangeVerified") === "on",
      });
      renderImportPreview(preview);
    } catch (error) {
      if (error instanceof ApiError && ["XLSX_INGESTION_FAILED","IMPORT_VALIDATION_REJECTED"].includes(error.code)) renderImportRejection(error);
      else { setImportState("ERROR"); handleError(error, "import"); }
    } finally { setBusy($.prepareImportButton, false); }
  });

  $.toggleContactForm.addEventListener("click", () => { $.contactForm.hidden = !$.contactForm.hidden; });
  $.contactForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.submitter;
    const form = new FormData($.contactForm);
    setBusy(button, true, "Menyimpan…");
    try {
      await api.replaceContact(state.customer.customerId, {
        picName: form.get("picName"), phone: form.get("phone"), changeReason: form.get("changeReason"),
      });
      state.customer.contact = await api.contact(state.customer.customerId);
      $.contactForm.hidden = true;
      renderContact();
      showToast("Contact aktif berhasil diperbarui dari server.");
    } catch (error) { handleError(error, "contact"); }
    finally { setBusy(button, false); }
  });
  $.whatsappPreviewButton.addEventListener("click", previewWhatsApp);
}

registerEvents();
loadSession();
