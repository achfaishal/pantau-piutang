const MAX_IMPORT_ROWS = 20_000;
const MAX_CONTACT_ROWS = 2_000;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const BATCH_SIZE = 50;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}

function cleanText(value, limit = 255) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
}

function customerKey(value) {
  return cleanText(value, 255)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function chunks(items, size = BATCH_SIZE) {
  const result = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

async function runBatches(db, statements) {
  for (const group of chunks(statements)) await db.batch(group);
}

function normalizePhone(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith("8")) digits = `62${digits}`;
  return /^628\d{7,12}$/.test(digits) ? digits : "";
}

function validateContact(contact, index) {
  const customerName = cleanText(contact?.customer_name ?? contact?.customerName, 255);
  const key = customerKey(contact?.customer_key ?? customerName);
  const phones = [...new Set((Array.isArray(contact?.phones) ? contact.phones : []).map(normalizePhone).filter(Boolean))];
  let preferredPhone = normalizePhone(contact?.preferred_phone ?? contact?.preferredPhone);
  const needsReview = Boolean(contact?.needs_review ?? contact?.needsReview) || phones.length !== 1;
  if (!customerName || !key) throw new Error(`Kontak ${index + 1}: nama customer kosong.`);
  if (!phones.length) throw new Error(`Kontak ${index + 1}: tidak punya nomor valid.`);
  if (!phones.includes(preferredPhone)) preferredPhone = needsReview ? "" : phones[0];
  return { customerName, customerKey: key, phones, preferredPhone, needsReview };
}

async function importContacts(db, payload) {
  if (!Array.isArray(payload?.contacts) || payload.contacts.length === 0) throw new Error("Tidak ada kontak untuk disimpan.");
  if (payload.contacts.length > MAX_CONTACT_ROWS) throw new Error(`Maksimal ${MAX_CONTACT_ROWS.toLocaleString("id-ID")} customer per import kontak.`);
  const contacts = payload.contacts.map(validateContact);
  const seedVersion = cleanText(payload.seedVersion, 100) || `manual-${new Date().toISOString()}`;
  const now = new Date().toISOString();
  const customerStatements = contacts.map((contact) => db.prepare(`
    INSERT INTO customers (customer_key, customer_name, needs_review, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(customer_key) DO UPDATE SET
      customer_name = excluded.customer_name,
      needs_review = excluded.needs_review,
      updated_at = excluded.updated_at
  `).bind(contact.customerKey, contact.customerName, contact.needsReview ? 1 : 0, now, now));
  await runBatches(db, customerStatements);

  const allCustomers = await db.prepare("SELECT id, customer_key FROM customers").all();
  const customerIds = new Map((allCustomers.results ?? []).map((row) => [row.customer_key, row.id]));
  const contactStatements = [];
  for (const contact of contacts) {
    const customerId = customerIds.get(contact.customerKey);
    if (!customerId) continue;
    for (const phone of contact.phones) {
      contactStatements.push(db.prepare(`
        INSERT INTO customer_contacts
          (customer_id, phone_e164, is_preferred, is_active, source, created_at, updated_at)
        VALUES (?, ?, ?, 1, 'monitoring_po', ?, ?)
        ON CONFLICT(customer_id, phone_e164) DO UPDATE SET
          is_preferred = excluded.is_preferred,
          is_active = 1,
          updated_at = excluded.updated_at
      `).bind(customerId, phone, phone === contact.preferredPhone ? 1 : 0, now, now));
    }
  }
  await runBatches(db, contactStatements);
  await db.prepare(`
    INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).bind("contact_seed_version", seedVersion, now).run();
  return {
    customers: contacts.length,
    phoneNumbers: contacts.reduce((sum, contact) => sum + contact.phones.length, 0),
    needsReview: contacts.filter((contact) => contact.needsReview).length,
    seedVersion,
  };
}

function validateImportRow(row, index) {
  const invoice = cleanText(row?.invoice, 200);
  const customer = cleanText(row?.customer, 255);
  const customerCode = cleanText(row?.customerCode, 100) || null;
  const key = customerKey(customer);
  const balance = Math.round(Number(row?.balance));
  const rawDate = cleanText(row?.dueDate, 32);
  const dueDate = rawDate ? rawDate.slice(0, 10) : null;

  if (!invoice) throw new Error(`Baris ${index + 1}: nomor invoice kosong.`);
  if (!customer || !key) throw new Error(`Baris ${index + 1}: customer kosong.`);
  if (!Number.isSafeInteger(balance) || balance <= 0) throw new Error(`Baris ${index + 1}: saldo tidak valid.`);
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new Error(`Baris ${index + 1}: tanggal jatuh tempo tidak valid.`);
  return { invoice, customer, customerCode, customerKey: key, balance, dueDate, sourceRow: index + 1 };
}

async function latestSnapshot(db) {
  const meta = await db.prepare(`
    SELECT id, file_name, imported_at, row_count, total_balance
    FROM import_batches
    WHERE status = 'completed'
    ORDER BY imported_at DESC
    LIMIT 1
  `).first();

  if (!meta) return { rows: [], meta: null };
  const result = await db.prepare(`
    SELECT
      i.invoice_number AS invoice,
      i.customer_code AS customerCode,
      i.customer_name AS customer,
      i.due_date AS dueDate,
      i.balance AS balance,
      preferred.phone_e164 AS phone,
      c.needs_review AS needsReview,
      (SELECT COUNT(*) FROM customer_contacts counted
        WHERE counted.customer_id = c.id AND counted.is_active = 1) AS contactCount
    FROM invoices i
    JOIN customers c ON c.id = i.customer_id
    LEFT JOIN customer_contacts preferred
      ON preferred.customer_id = c.id
      AND preferred.is_preferred = 1
      AND preferred.is_active = 1
    WHERE i.batch_id = ?
    ORDER BY i.source_row ASC
  `).bind(meta.id).all();

  return {
    rows: result.results ?? [],
    meta: {
      id: meta.id,
      fileName: meta.file_name,
      importedAt: meta.imported_at,
      rowCount: meta.row_count,
      totalBalance: meta.total_balance,
    },
  };
}

async function importSnapshot(db, payload) {
  if (!Array.isArray(payload?.rows) || payload.rows.length === 0) throw new Error("Tidak ada invoice untuk disimpan.");
  if (payload.rows.length > MAX_IMPORT_ROWS) throw new Error(`Maksimal ${MAX_IMPORT_ROWS.toLocaleString("id-ID")} baris per upload.`);

  const rows = payload.rows.map(validateImportRow);
  const fileName = cleanText(payload.fileName, 255) || "upload.xlsx";
  const importedAt = new Date().toISOString();
  const batchId = crypto.randomUUID();
  const totalBalance = rows.reduce((sum, row) => sum + row.balance, 0);

  await db.prepare(`
    INSERT INTO import_batches (id, file_name, imported_at, row_count, total_balance, status)
    VALUES (?, ?, ?, ?, ?, 'processing')
  `).bind(batchId, fileName, importedAt, rows.length, totalBalance).run();

  try {
    const uniqueCustomers = [...new Map(rows.map((row) => [row.customerKey, row])).values()];
    const customerStatements = uniqueCustomers.map((row) => db.prepare(`
      INSERT INTO customers (customer_key, customer_code, customer_name, needs_review, created_at, updated_at)
      VALUES (?, ?, ?, 0, ?, ?)
      ON CONFLICT(customer_key) DO UPDATE SET
        customer_code = COALESCE(excluded.customer_code, customers.customer_code),
        customer_name = excluded.customer_name,
        updated_at = excluded.updated_at
    `).bind(row.customerKey, row.customerCode, row.customer, importedAt, importedAt));
    await runBatches(db, customerStatements);

    const customerResult = await db.prepare("SELECT id, customer_key FROM customers").all();
    const customerIds = new Map((customerResult.results ?? []).map((row) => [row.customer_key, row.id]));
    const invoiceStatements = rows.map((row) => db.prepare(`
      INSERT INTO invoices
        (batch_id, source_row, invoice_number, customer_id, customer_code, customer_name, due_date, balance)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      batchId,
      row.sourceRow,
      row.invoice,
      customerIds.get(row.customerKey),
      row.customerCode,
      row.customer,
      row.dueDate,
      row.balance,
    ));
    await runBatches(db, invoiceStatements);
    await db.prepare("UPDATE import_batches SET status = 'completed' WHERE id = ?").bind(batchId).run();
  } catch (error) {
    await db.prepare("UPDATE import_batches SET status = 'failed', error_message = ? WHERE id = ?")
      .bind(cleanText(error?.message || "Import gagal", 500), batchId).run();
    throw error;
  }

  return latestSnapshot(db);
}

function getDb(env) {
  if (!env?.DB) throw new Error("Database D1 belum tersedia.");
  return env.DB;
}

function validWriteOrigin(request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/invoices" && request.method === "GET") {
        return json(await latestSnapshot(getDb(env)));
      }

      if (url.pathname === "/api/import" && request.method === "POST") {
        if (!validWriteOrigin(request)) return json({ error: "Permintaan lintas situs ditolak." }, 403);
        const contentLength = Number(request.headers.get("content-length") || 0);
        if (contentLength > MAX_JSON_BYTES) return json({ error: "Data upload terlalu besar." }, 413);
        if (!request.headers.get("content-type")?.includes("application/json")) return json({ error: "Format permintaan harus JSON." }, 415);
        const payload = await request.json();
        return json(await importSnapshot(getDb(env), payload), 201);
      }

      if (url.pathname === "/api/admin/contacts" && request.method === "POST") {
        if (!validWriteOrigin(request)) return json({ error: "Permintaan lintas situs ditolak." }, 403);
        const contentLength = Number(request.headers.get("content-length") || 0);
        if (contentLength > MAX_JSON_BYTES) return json({ error: "Data kontak terlalu besar." }, 413);
        if (!request.headers.get("content-type")?.includes("application/json")) return json({ error: "Format permintaan harus JSON." }, 415);
        const payload = await request.json();
        return json(await importContacts(getDb(env), payload), 201);
      }

      if (url.pathname === "/api/health" && request.method === "GET") {
        const db = getDb(env);
        await db.prepare("SELECT 1 AS ok").first();
        return json({ ok: true, database: "D1" });
      }

      if (url.pathname.startsWith("/api/")) return json({ error: "Endpoint tidak ditemukan." }, 404);
      if (env?.ASSETS?.fetch) return env.ASSETS.fetch(request);
      return new Response("Not found", { status: 404 });
    } catch (error) {
      console.error("Pantau Piutang request failed", error);
      const expected = error instanceof Error && /^(Baris |Tidak ada|Maksimal|Database D1)/.test(error.message);
      return json({ error: expected ? error.message : "Data belum bisa diproses. Coba lagi." }, expected ? 400 : 500);
    }
  },
};
