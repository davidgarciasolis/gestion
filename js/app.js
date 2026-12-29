import {
  ApiError,
  createRow,
  deleteRow,
  fetchAllRows,
  fetchMe,
  getApiBaseUrl,
  getStoredToken,
  loginWithPassword,
  logoutSession,
  setApiBaseUrl,
  setStoredToken,
  updateRow,
} from "./api.js";
import {
  ACTIVE_ORDER_STATUSES,
  CUSTOMER_FIELDS,
  DEFAULT_ORDER_STATUS,
  DELIVERY_MONEY_FIELDS,
  DELIVERY_TYPES,
  ORDER_STATUSES,
  RECEIVED_ORDER_STATUS,
  SUPPLIER_FIELDS,
  buildDeliveryPayload,
  buildOrderPayload,
  buildSupplierPayload,
  customerMatches,
  customersFromOrders,
  findDuplicateOrder,
  hasTablePermission,
  hydrateDeliveryNote,
  hydrateOrder,
  hydrateSupplier,
  matchesSearchTerms,
  normalizeOrderStatus,
  orderReceipt,
} from "./domain.js";
import { openPrintableOrderSheet } from "./print.js";
import {
  countLabel,
  decimalText,
  deliveryNumber,
  displayDate,
  displayMoney,
  displayNumber,
  escapeHtml,
  foldForSearch,
  formatMoneyFixed,
  isoDate,
  showToast,
  statusClass,
  todayIso,
} from "./utils.js";

const state = {
  user: null,
  activeTab: "orders",
  orders: [],
  suppliers: [],
  deliveryNotes: [],
  customers: [],
  selectedOrderId: null,
  selectedDeliveryId: null,
  selectedSupplierId: null,
  selectedCustomerKey: null,
  selectedCustomerOrderId: null,
  deliveryOrderFilterId: null,
  modalStack: [],
};

const $ = (id) => document.getElementById(id);

function setFeedback(text) {
  $("status-feedback").textContent = text;
}

function supplierNameMap() {
  const map = new Map();
  for (const s of state.suppliers) {
    map.set(s.id, s.name);
  }
  return map;
}

function supplierIdByNameKey() {
  const map = new Map();
  for (const s of state.suppliers) {
    map.set(s._nameKey, s.id);
  }
  return map;
}

function canRead(table) {
  return hasTablePermission(state.user, table, "read");
}

function canWrite(table) {
  return hasTablePermission(state.user, table, "write");
}

function sortOrdersList(orders) {
  return [...orders].sort((a, b) => {
    const dateCmp = String(b.order_date || "").localeCompare(String(a.order_date || ""));
    if (dateCmp !== 0) return dateCmp;
    return b.id - a.id;
  });
}

function sortDeliveriesList(notes) {
  return [...notes].sort((a, b) => {
    const aDate = a.issue_date || a.received_date || "";
    const bDate = b.issue_date || b.received_date || "";
    const dateCmp = bDate.localeCompare(aDate);
    if (dateCmp !== 0) return dateCmp;
    return b.id - a.id;
  });
}

function sortSuppliersList(suppliers) {
  return [...suppliers].sort((a, b) => a._nameKey.localeCompare(b._nameKey, "es"));
}

function refreshDerivedData() {
  const orderNumbers = new Map(state.orders.map((o) => [o.id, o.order_number]));
  state.deliveryNotes = sortDeliveriesList(
    state.deliveryNotes.map((n) => ({
      ...n,
      order_number: n.order_id ? (orderNumbers.get(n.order_id) || "") : "",
    }))
  );
  state.orders = sortOrdersList(state.orders);
  state.suppliers = sortSuppliersList(state.suppliers);
  state.customers = customersFromOrders(state.orders);
}

function deliveriesWithSupplierIds(orderId, excludeNoteId = null) {
  const idByKey = supplierIdByNameKey();
  return state.deliveryNotes
    .filter((n) => n.order_id === orderId && n.id !== excludeNoteId)
    .map((note) => ({
      supplierId: idByKey.get(note._supplierKey) ?? null,
      note,
    }));
}

function pendingItemsForOrder(order, excludeNoteId = null) {
  return orderReceipt(order, deliveriesWithSupplierIds(order.id, excludeNoteId));
}

async function syncOrderReceipt(orderId) {
  if (!orderId || !canWrite("orders")) return;
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;
  if (!ACTIVE_ORDER_STATUSES.includes(order.status)) return;

  const { complete } = pendingItemsForOrder(order);
  const updated = { ...order };
  let changed = false;

  if (complete && order.status === DEFAULT_ORDER_STATUS) {
    updated.status = RECEIVED_ORDER_STATUS;
    updated.received_from_delivery_notes = true;
    changed = true;
  } else if (!complete && order.received_from_delivery_notes) {
    delete updated.received_from_delivery_notes;
    updated.status = DEFAULT_ORDER_STATUS;
    changed = true;
  }

  if (!changed) return;
  const payload = buildOrderPayload(updated);
  const { _parsed, ...body } = payload;
  const savedRow = await updateRow("orders", order.id, body);
  if (savedRow) {
    const hydrated = hydrateOrder(savedRow);
    const idx = state.orders.findIndex((o) => o.id === order.id);
    if (idx >= 0) state.orders[idx] = hydrated;
  }
}

async function ensureSupplierRegistered(supplierName) {
  const clean = String(supplierName ?? "").trim();
  const key = foldForSearch(clean).trim();
  if (!key) throw new Error("Indica el proveedor.");
  const existing = state.suppliers.find((s) => s._nameKey === key);
  if (existing) return existing;
  if (!canWrite("suppliers")) {
    throw new Error("El proveedor no existe y tu usuario no tiene permiso para crear proveedores.");
  }
  const payload = buildSupplierPayload({ name: clean });
  const { _parsed, ...body } = payload;
  const createdRow = await createRow("suppliers", body);
  if (createdRow) {
    const hydrated = hydrateSupplier(createdRow);
    state.suppliers.push(hydrated);
    state.suppliers = sortSuppliersList(state.suppliers);
    return hydrated;
  }
  return { name: clean };
}

function updatePermissionBanner() {
  const banner = $("permission-banner");
  const missingRead = ["orders", "delivery_notes", "suppliers"].filter((t) => !canRead(t));
  const missingWrite = ["orders", "delivery_notes", "suppliers"].filter((t) => canRead(t) && !canWrite(t));
  const parts = [];
  if (missingRead.length) {
    parts.push(`Sin permiso de lectura en: ${missingRead.join(", ")}.`);
  }
  if (missingWrite.length) {
    parts.push(`Solo lectura en: ${missingWrite.join(", ")}.`);
  }
  if (parts.length) {
    banner.textContent = parts.join(" ");
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }

  $("new-order-btn").disabled = !canWrite("orders");
  $("new-delivery-btn").disabled = !canWrite("delivery_notes");
  $("new-supplier-btn").disabled = !canWrite("suppliers");
}

async function loadAllData({ silent = false } = {}) {
  if (!silent) setFeedback("Cargando datos desde la API…");
  try {
    const [supplierRows, orderRows, deliveryRows] = await Promise.all([
      canRead("suppliers") ? fetchAllRows("suppliers", "name_key") : Promise.resolve([]),
      canRead("orders") ? fetchAllRows("orders", "-order_date,-id") : Promise.resolve([]),
      canRead("delivery_notes") ? fetchAllRows("delivery_notes", "-issue_date,-id") : Promise.resolve([]),
    ]);

    state.suppliers = sortSuppliersList(supplierRows.map(hydrateSupplier));
    state.orders = sortOrdersList(orderRows.map(hydrateOrder));
    const orderNumbers = new Map(state.orders.map((o) => [o.id, o.order_number]));
    state.deliveryNotes = sortDeliveriesList(deliveryRows.map((r) => hydrateDeliveryNote(r, orderNumbers)));
    refreshDerivedData();
    renderAll();
    setFeedback(`Sincronizado (${state.orders.length} pedidos · ${state.deliveryNotes.length} albaranes · ${state.suppliers.length} proveedores)`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      await handleLogout(true);
      showLoginError("Tu sesión ha expirado. Vuelve a iniciar sesión.");
      return;
    }
    setFeedback("Error al sincronizar con la API");
    showToast(err.message || "Error al cargar los datos", "error");
  }
}

function showLoginView() {
  $("login-view").hidden = false;
  $("app-view").hidden = true;
  $("login-api-url").value = getApiBaseUrl();
  $("login-username").focus();
}

function showAppView() {
  $("login-view").hidden = true;
  $("app-view").hidden = false;
  const role = state.user?.es_admin ? "Admin" : "Usuario";
  $("current-user-badge").textContent = `${state.user?.nombre || ""} (${role})`;
  $("api-url-display").textContent = getApiBaseUrl();
  updatePermissionBanner();
}

function showLoginError(message) {
  const el = $("login-error");
  if (message) {
    el.textContent = message;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  showLoginError("");
  const submitBtn = $("login-submit");
  const apiUrl = $("login-api-url").value.trim() || getApiBaseUrl();
  setApiBaseUrl(apiUrl);

  submitBtn.disabled = true;
  submitBtn.textContent = "Conectando…";

  try {
    const username = $("login-username").value.trim();
    const password = $("login-password").value;
    if (!username || !password) {
      throw new Error("Introduce tu usuario y contraseña.");
    }
    const res = await loginWithPassword(username, password, getApiBaseUrl());

    setStoredToken(res.token);
    state.user = res.data;
    $("login-password").value = "";
    showAppView();
    await loadAllData();
  } catch (err) {
    showLoginError(err.message || "No se pudo iniciar sesión.");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Entrar";
  }
}

async function handleLogout(skipRemote = false) {
  const token = getStoredToken();
  setStoredToken("");
  state.user = null;
  state.orders = [];
  state.suppliers = [];
  state.deliveryNotes = [];
  state.customers = [];
  state.selectedOrderId = null;
  state.selectedDeliveryId = null;
  state.selectedSupplierId = null;
  state.selectedCustomerKey = null;
  state.selectedCustomerOrderId = null;
  state.deliveryOrderFilterId = null;
  closeAllModals();
  if (!skipRemote) {
    await logoutSession(token);
  }
  showLoginView();
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".section-tab").forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  ["orders", "deliveries", "suppliers", "customers"].forEach((name) => {
    $(`tab-${name}`).hidden = name !== tab;
  });
  renderAll();
}

/* ==================== DETAIL HTML HELPERS ==================== */

function gridCell(label, value, { accent = false, head = false } = {}) {
  return `<div class="sheet-cell${head ? " sheet-cell-head" : ""}">` +
    `<span class="sheet-label">${escapeHtml(label)}</span>` +
    `<span class="sheet-value${accent ? " sheet-value-accent" : ""}">${escapeHtml(value)}</span>` +
    `</div>`;
}

function renderOrderDetailsHtml(order) {
  if (!order) {
    return '<p class="muted">Selecciona un pedido de la lista para ver su ficha.</p>';
  }
  const names = supplierNameMap();
  const status = order.status || DEFAULT_ORDER_STATUS;
  const items = Array.isArray(order.items) ? order.items : [];

  const itemsHtml = items.length === 0
    ? '<p class="sheet-empty-items">No hay artículos registrados.</p>'
    : `<table class="sheet-table">
        <thead><tr><th class="col-qty">Cantidad</th><th>Género</th><th class="col-money">Importe</th></tr></thead>
        <tbody>${items.map((item) => {
          const refHtml = item.reference ? `<span class="sheet-item-meta">Ref. ${escapeHtml(item.reference)}</span>` : "";
          const supName = item.supplier_id != null ? names.get(Number(item.supplier_id)) : "";
          const supHtml = supName ? `<span class="sheet-item-meta">Proveedor: ${escapeHtml(supName)}</span>` : "";
          return `<tr>
            <td class="text-center">${escapeHtml(displayNumber(item.quantity))}</td>
            <td class="sheet-item-desc">${escapeHtml(item.description)}${refHtml}${supHtml}</td>
            <td class="text-right">${escapeHtml(displayMoney(item.amount))}</td>
          </tr>`;
        }).join("")}</tbody>
      </table>`;

  const extraPayment = [
    ["Anticipo (%)", displayNumber(order.deposit_percentage)],
    ["Titular", order.payment_holder],
    ["Cuenta bancaria", order.payment_account],
    ["Concepto del pago", order.payment_reference],
  ].filter(([, val]) => val !== null && val !== undefined && String(val).trim() !== "");

  const extraPaymentHtml = extraPayment.length
    ? `<div class="sheet-grid sheet-grid-1">${extraPayment.map(([cap, val]) => gridCell(cap, val)).join("")}</div>`
    : "";

  return `
    <div class="sheet-status"><span class="status-badge ${statusClass(status)}">${escapeHtml(status)}</span></div>
    <div class="sheet-grid sheet-grid-2">
      ${gridCell("Cliente", order.customer)}
      ${gridCell("CIF/NIF", order.tax_id)}
      ${gridCell("Dirección", order.address)}
      ${gridCell("C. P.", order.postal_code)}
      ${gridCell("Teléfono", order.phone)}
      ${gridCell("E-mail", order.email)}
    </div>
    <div class="sheet-grid sheet-grid-4">
      ${gridCell("Fecha", displayDate(order.order_date))}
      ${gridCell("Vendedor", order.salesperson)}
      ${gridCell("Montador", order.installer)}
      ${gridCell("N.º pedido", order.order_number, { accent: true })}
    </div>
    ${itemsHtml}
    <div class="sheet-grid sheet-grid-totals">
      <div class="sheet-cell sheet-cell-head"><span class="sheet-label">Importe total</span></div>
      <div class="sheet-cell text-right"><span class="sheet-value">${escapeHtml(displayMoney(order.total))}</span></div>
      <div class="sheet-cell sheet-cell-head"><span class="sheet-label">Entrega a/c</span></div>
      <div class="sheet-cell text-right"><span class="sheet-value">${escapeHtml(displayMoney(order.deposit))}</span></div>
      <div class="sheet-cell sheet-cell-head"><span class="sheet-label">Importe pendiente</span></div>
      <div class="sheet-cell text-right"><span class="sheet-value">${escapeHtml(displayMoney(order.balance))}</span></div>
    </div>
    <div class="sheet-grid sheet-grid-1">
      ${gridCell("Observaciones", order.notes)}
    </div>
    ${extraPaymentHtml}
  `;
}

function renderDeliveryDetailsHtml(note) {
  if (!note) {
    return '<p class="muted">Selecciona un albarán de la lista para ver su ficha.</p>';
  }
  const items = Array.isArray(note.items) ? note.items : [];
  const itemsHtml = items.length === 0
    ? '<p class="sheet-empty-items">No hay artículos registrados.</p>'
    : `<table class="sheet-table">
        <thead><tr><th class="col-qty">Cantidad</th><th>Género</th></tr></thead>
        <tbody>${items.map((item) => `<tr>
          <td class="text-center">${escapeHtml(displayNumber(item.quantity))}</td>
          <td class="sheet-item-desc">${escapeHtml(item.description)}</td>
        </tr>`).join("")}</tbody>
      </table>`;

  return `
    <div class="sheet-grid sheet-grid-2">
      ${gridCell("Proveedor", note.supplier)}
      ${gridCell("N.º de albarán", deliveryNumber(note), { accent: true })}
      ${gridCell("Fecha de emisión", displayDate(note.issue_date))}
      ${gridCell("Fecha de recepción", displayDate(note.received_date))}
      ${gridCell("Pedido vinculado", note.order_number)}
      ${gridCell("Ref. interna", note.reference)}
    </div>
    ${itemsHtml}
    <div class="sheet-grid sheet-grid-totals">
      ${DELIVERY_MONEY_FIELDS.map(([key, caption]) => `
        <div class="sheet-cell sheet-cell-head"><span class="sheet-label">${escapeHtml(caption)}</span></div>
        <div class="sheet-cell text-right"><span class="sheet-value">${escapeHtml(displayMoney(note[key]))}</span></div>
      `).join("")}
    </div>
    <div class="sheet-grid sheet-grid-1">
      ${gridCell("Observaciones", note.notes)}
    </div>
    <div class="sheet-grid sheet-grid-2">
      ${gridCell("Tipo de documento", note.kind)}
      ${gridCell("Ejercicio", note.year)}
      ${gridCell("Pedido del proveedor", note.supplier_order)}
      ${gridCell("Forma de pago", note.payment)}
      ${gridCell("Agencia o transportista", note.carrier)}
      ${gridCell("Bultos", note.packages)}
    </div>
  `;
}

/* ==================== LIST RENDERING ==================== */

function renderAll() {
  renderOrders();
  renderDeliveries();
  renderSuppliers();
  renderCustomers();
}

function renderOrders() {
  const query = $("orders-search").value.trim();
  const statusFilter = $("orders-status-filter").value;

  const visible = state.orders.filter((order) => {
    if (statusFilter && order.status !== statusFilter) return false;
    if (!query) return true;
    const text = [
      order.order_number,
      order.customer,
      order.phone,
      order.address,
      order.model,
      order.status,
      order._searchText,
      ...(order.items || []).flatMap((i) => [i.description, i.reference]),
    ].join(" ");
    return matchesSearchTerms(text, query);
  });

  if (!visible.some((o) => o.id === state.selectedOrderId)) {
    state.selectedOrderId = visible[0]?.id ?? null;
  }

  const tbody = $("orders-tbody");
  tbody.innerHTML = visible.map((order) => `
    <tr data-order-id="${order.id}" class="${order.id === state.selectedOrderId ? "is-selected" : ""}">
      <td title="${escapeHtml(order.order_number)}">${escapeHtml(order.order_number)}</td>
      <td title="${escapeHtml(order.customer)}">${escapeHtml(order.customer)}</td>
      <td>${escapeHtml(displayDate(order.order_date))}</td>
      <td><span class="status-badge ${statusClass(order.status)}">${escapeHtml(order.status)}</span></td>
    </tr>
  `).join("");

  const emptyEl = $("orders-empty");
  if (visible.length === 0) {
    emptyEl.textContent = query || statusFilter ? "No se encontraron pedidos." : "Todavía no hay pedidos.";
    emptyEl.hidden = false;
  } else {
    emptyEl.hidden = true;
  }
  $("orders-count").textContent = countLabel(visible.length, "pedido", "pedidos");

  const selected = visible.find((o) => o.id === state.selectedOrderId) || null;
  $("order-detail-body").innerHTML = renderOrderDetailsHtml(selected);
  $("edit-order-btn").disabled = !selected || !canWrite("orders");
  $("delete-order-btn").disabled = !selected || !canWrite("orders");
  $("print-order-btn").disabled = !selected;
  $("order-deliveries-btn").disabled = !selected;
}

function renderDeliveries() {
  const query = $("deliveries-search").value.trim();
  const filterOrderId = state.deliveryOrderFilterId;

  const chipWrap = $("deliveries-order-filter-wrap");
  if (filterOrderId !== null) {
    const order = state.orders.find((o) => o.id === filterOrderId);
    let ref = order?.order_number || String(filterOrderId);
    if (ref.length > 24) ref = `${ref.slice(0, 21)}…`;
    $("clear-delivery-order-filter").textContent = `Quitar filtro · Pedido ${ref}`;
    chipWrap.hidden = false;
  } else {
    chipWrap.hidden = true;
  }

  const visible = state.deliveryNotes.filter((note) => {
    if (filterOrderId !== null && note.order_id !== filterOrderId) return false;
    if (!query) return true;
    const text = [
      note._searchText,
      note.supplier,
      note.number,
      note.series,
      note.order_number,
      ...(note.items || []).map((i) => i.description),
    ].join(" ");
    return matchesSearchTerms(text, query);
  });

  if (!visible.some((n) => n.id === state.selectedDeliveryId)) {
    state.selectedDeliveryId = visible[0]?.id ?? null;
  }

  $("deliveries-tbody").innerHTML = visible.map((note) => `
    <tr data-delivery-id="${note.id}" class="${note.id === state.selectedDeliveryId ? "is-selected" : ""}">
      <td title="${escapeHtml(deliveryNumber(note))}">${escapeHtml(deliveryNumber(note))}</td>
      <td title="${escapeHtml(note.supplier)}">${escapeHtml(note.supplier)}</td>
      <td>${escapeHtml(displayDate(note.issue_date || note.received_date))}</td>
    </tr>
  `).join("");

  const emptyEl = $("deliveries-empty");
  if (visible.length === 0) {
    emptyEl.textContent = query || filterOrderId !== null ? "No se encontraron albaranes." : "Todavía no hay albaranes.";
    emptyEl.hidden = false;
  } else {
    emptyEl.hidden = true;
  }
  $("deliveries-count").textContent = countLabel(visible.length, "albarán", "albaranes");

  const selected = visible.find((n) => n.id === state.selectedDeliveryId) || null;
  $("delivery-detail-body").innerHTML = renderDeliveryDetailsHtml(selected);
  $("edit-delivery-btn").disabled = !selected || !canWrite("delivery_notes");
  $("delete-delivery-btn").disabled = !selected || !canWrite("delivery_notes");
}

function renderSuppliers() {
  const query = $("suppliers-search").value.trim();
  const visible = state.suppliers.filter((s) => {
    if (!query) return true;
    return matchesSearchTerms(`${s._searchText} ${Object.values(s).join(" ")}`, query);
  });

  if (!visible.some((s) => s.id === state.selectedSupplierId)) {
    state.selectedSupplierId = visible[0]?.id ?? null;
  }

  $("suppliers-tbody").innerHTML = visible.map((s) => `
    <tr data-supplier-id="${s.id}" class="${s.id === state.selectedSupplierId ? "is-selected" : ""}">
      <td title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</td>
      <td>${escapeHtml(s.tax_id)}</td>
      <td title="${escapeHtml(s.contact)}">${escapeHtml(s.contact)}</td>
      <td>${escapeHtml(s.phone)}</td>
      <td title="${escapeHtml(s.email)}">${escapeHtml(s.email)}</td>
    </tr>
  `).join("");

  const emptyEl = $("suppliers-empty");
  if (visible.length === 0) {
    emptyEl.textContent = query ? "No se encontraron proveedores." : "Todavía no hay proveedores.";
    emptyEl.hidden = false;
  } else {
    emptyEl.hidden = true;
  }
  $("suppliers-count").textContent = countLabel(visible.length, "proveedor", "proveedores");
  const selected = visible.find((s) => s.id === state.selectedSupplierId) || null;
  $("edit-supplier-btn").disabled = !selected;
  $("delete-supplier-btn").disabled = !selected || !canWrite("suppliers");
}

function renderCustomers() {
  const query = $("customers-search").value.trim();
  const visible = state.customers.filter((c) => customerMatches(c, query));

  if (!visible.some((c) => c.key === state.selectedCustomerKey)) {
    state.selectedCustomerKey = visible[0]?.key ?? null;
  }

  $("customers-tbody").innerHTML = visible.map((c) => `
    <tr data-customer-key="${escapeHtml(c.key)}" class="${c.key === state.selectedCustomerKey ? "is-selected" : ""}">
      <td title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</td>
      <td>${escapeHtml(c.fields.tax_id)}</td>
      <td>${escapeHtml(c.fields.phone)}</td>
      <td class="text-center">${c.orders.length}</td>
    </tr>
  `).join("");

  const emptyEl = $("customers-empty");
  if (visible.length === 0) {
    emptyEl.textContent = query ? "No se encontraron clientes." : "Todavía no hay clientes en los pedidos.";
    emptyEl.hidden = false;
  } else {
    emptyEl.hidden = true;
  }
  $("customers-count").textContent = countLabel(visible.length, "cliente", "clientes");

  const customer = visible.find((c) => c.key === state.selectedCustomerKey) || null;
  if (!customer) {
    $("customer-detail-body").innerHTML = '<p class="muted">Selecciona un cliente para consultar sus pedidos.</p>';
    $("customer-history-wrap").hidden = true;
    state.selectedCustomerOrderId = null;
    return;
  }

  $("customer-detail-body").innerHTML = `
    <div class="sheet-grid sheet-grid-2">
      ${CUSTOMER_FIELDS.map(([key, caption]) => gridCell(caption, customer.fields[key] || "—")).join("")}
    </div>
  `;
  $("customer-history-wrap").hidden = false;
  $("customer-orders-count").textContent = countLabel(customer.orders.length, "pedido", "pedidos");

  if (!customer.orders.some((o) => o.id === state.selectedCustomerOrderId)) {
    state.selectedCustomerOrderId = customer.orders[0]?.id ?? null;
  }
  $("customer-orders-tbody").innerHTML = customer.orders.map((o) => `
    <tr data-customer-order-id="${o.id}" class="${o.id === state.selectedCustomerOrderId ? "is-selected" : ""}">
      <td>${escapeHtml(o.order_number)}</td>
      <td>${escapeHtml(displayDate(o.order_date))}</td>
      <td><span class="status-badge ${statusClass(o.status)}">${escapeHtml(o.status)}</span></td>
      <td class="text-right">${escapeHtml(displayMoney(o.total))}</td>
    </tr>
  `).join("");
  $("customer-open-order-btn").disabled = state.selectedCustomerOrderId === null;
}

/* ==================== MODAL SYSTEM ==================== */

function openModal({ title, size = "", tabs = null, bodyHtml, footerLeftHtml = "", footerRightHtml = "", onClose = null }) {
  const root = $("modal-root");
  const modal = document.createElement("div");
  modal.className = `modal ${size}`;
  const tabsHtml = tabs
    ? `<div class="modal-tabs" role="tablist">${tabs.map((t, idx) =>
        `<button type="button" class="modal-tab${idx === 0 ? " is-active" : ""}" data-modal-tab="${t.id}" role="tab">${escapeHtml(t.label)}</button>`
      ).join("")}</div>`
    : "";

  modal.innerHTML = `
    <div class="modal-header">
      <img src="./assets/logo-muebles-avenida.png" alt="Muebles Avenida" class="modal-header-logo">
      <h3>${escapeHtml(title)}</h3>
      <button type="button" class="modal-close" aria-label="Cerrar">&times;</button>
    </div>
    ${tabsHtml}
    <div class="modal-body">${bodyHtml}</div>
    <div class="modal-footer">
      <div class="modal-footer-left">${footerLeftHtml}</div>
      <div class="modal-footer-right">${footerRightHtml}</div>
    </div>
  `;

  // Hide underlying modal when stacking
  if (state.modalStack.length > 0) {
    state.modalStack[state.modalStack.length - 1].el.hidden = true;
  }

  root.appendChild(modal);
  root.hidden = false;

  const entry = { el: modal, onClose };
  state.modalStack.push(entry);

  const close = () => {
    const idx = state.modalStack.indexOf(entry);
    if (idx === -1) return;
    state.modalStack.splice(idx, 1);
    modal.remove();
    if (state.modalStack.length > 0) {
      state.modalStack[state.modalStack.length - 1].el.hidden = false;
    } else {
      root.hidden = true;
    }
    if (onClose) onClose();
  };

  modal.querySelector(".modal-close").addEventListener("click", close);

  if (tabs) {
    modal.querySelectorAll(".modal-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.modalTab;
        modal.querySelectorAll(".modal-tab").forEach((b) => b.classList.toggle("is-active", b === btn));
        modal.querySelectorAll("[data-modal-panel]").forEach((p) => {
          p.hidden = p.dataset.modalPanel !== target;
        });
      });
    });
  }

  return { modal, close };
}

function closeTopModal() {
  if (state.modalStack.length === 0) return;
  const top = state.modalStack[state.modalStack.length - 1];
  top.el.querySelector(".modal-close")?.click();
}

function closeAllModals() {
  while (state.modalStack.length > 0) {
    const top = state.modalStack.pop();
    top.el.remove();
  }
  $("modal-root").hidden = true;
}

function switchModalTab(modal, tabId) {
  modal.querySelectorAll(".modal-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.modalTab === tabId));
  modal.querySelectorAll("[data-modal-panel]").forEach((p) => {
    p.hidden = p.dataset.modalPanel !== tabId;
  });
}

/* ==================== ITEM EDITOR MODAL ==================== */

function openItemModal({ item = {}, simple = false, pendingItems = [], onSave }) {
  const isEdit = Boolean(item.description || item.reference || item.quantity || item.amount);
  const title = isEdit ? "Editar artículo" : "Añadir artículo";

  const pendingPickerHtml = simple && pendingItems.length > 0
    ? `<div class="form-group">
         <label for="mi-pending">Artículos pendientes del pedido</label>
         <select id="mi-pending">
           <option value="">Selecciona un artículo pendiente…</option>
           ${pendingItems.map((p, idx) =>
             `<option value="${idx}">${escapeHtml(displayNumber(p.quantity || "1"))} × ${escapeHtml(String(p.description).replace(/\s+/g, " "))}</option>`
           ).join("")}
         </select>
       </div>`
    : "";

  const supplierOptionsHtml = !simple
    ? `<div class="form-group span-2">
         <label for="mi-supplier">Proveedor</label>
         <select id="mi-supplier">
           <option value="">Sin asignar</option>
           ${state.suppliers.map((s) =>
             `<option value="${s.id}" ${Number(item.supplier_id) === s.id ? "selected" : ""}>${escapeHtml(s.name)}</option>`
           ).join("")}
         </select>
       </div>`
    : "";

  const fieldsHtml = simple
    ? `${pendingPickerHtml}
       <div class="form-group">
         <label for="mi-qty">Cantidad</label>
         <input id="mi-qty" type="text" value="${escapeHtml(displayNumber(item.quantity ?? ""))}" style="max-width:180px">
       </div>
       <div class="form-group">
         <label for="mi-desc">Género</label>
         <textarea id="mi-desc" rows="5">${escapeHtml(item.description ?? "")}</textarea>
       </div>`
    : `<div class="form-grid form-grid-2">
         ${supplierOptionsHtml}
         <div class="form-group">
           <label for="mi-qty">Cantidad</label>
           <input id="mi-qty" type="text" value="${escapeHtml(displayNumber(item.quantity ?? ""))}">
         </div>
         <div class="form-group">
           <label for="mi-amount">Importe (€)</label>
           <input id="mi-amount" type="text" value="${escapeHtml(displayNumber(item.amount ?? ""))}">
         </div>
         <div class="form-group span-2">
           <label for="mi-desc">Descripción</label>
           <textarea id="mi-desc" rows="5">${escapeHtml(item.description ?? "")}</textarea>
         </div>
       </div>`;

  const { modal, close } = openModal({
    title,
    size: "modal-sm",
    bodyHtml: `${fieldsHtml}<div id="mi-error" class="alert alert-danger" style="margin-top:10px" hidden></div>`,
    footerRightHtml: `
      <button type="button" class="btn" data-action="cancel">Cancelar</button>
      <button type="button" class="btn btn-primary" data-action="save">Guardar artículo</button>
    `,
  });

  const errorEl = modal.querySelector("#mi-error");
  const showErr = (msg) => {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  };

  const pendingSelect = modal.querySelector("#mi-pending");
  if (pendingSelect) {
    pendingSelect.addEventListener("change", () => {
      const idx = pendingSelect.value;
      if (idx === "") return;
      const chosen = pendingItems[Number(idx)];
      if (!chosen) return;
      modal.querySelector("#mi-qty").value = displayNumber(chosen.quantity || "1");
      modal.querySelector("#mi-desc").value = chosen.description || "";
      modal.querySelector("#mi-qty").focus();
    });
  }

  modal.querySelector('[data-action="cancel"]').addEventListener("click", close);
  modal.querySelector('[data-action="save"]').addEventListener("click", () => {
    errorEl.hidden = true;
    const description = modal.querySelector("#mi-desc").value.trim();
    const rawQty = modal.querySelector("#mi-qty").value;
    try {
      const quantity = decimalText(rawQty, "Cantidad", 4);
      if (quantity && Number(quantity) < 0) {
        throw new Error("La cantidad debe ser igual o mayor que cero.");
      }
      if (simple) {
        if (!description) throw new Error("Indica el género del artículo.");
        onSave({ quantity, description });
        close();
        return;
      }
      if (!description && !String(item.reference ?? "").trim()) {
        throw new Error("Indica la descripción del artículo.");
      }
      const amount = decimalText(modal.querySelector("#mi-amount").value, "Importe", 2);
      const supplierVal = modal.querySelector("#mi-supplier").value;
      const supplierId = supplierVal ? Number(supplierVal) : null;
      onSave({
        ...item,
        supplier_id: supplierId,
        description,
        quantity,
        amount,
      });
      close();
    } catch (err) {
      showErr(err.message);
    }
  });

  (pendingSelect || modal.querySelector("#mi-desc")).focus();
}

/* ==================== ORDER FORM MODAL ==================== */

function openOrderModal(existingOrder = null) {
  const isEdit = Boolean(existingOrder?.id);
  const order = existingOrder
    ? { ...existingOrder }
    : { order_date: todayIso(), status: DEFAULT_ORDER_STATUS, items: [] };
  const items = (order.items || []).map((i) => ({ ...i }));
  let selectedItemIdx = items.length ? 0 : -1;

  const { modal, close } = openModal({
    title: isEdit ? "Editar pedido" : "Nuevo pedido",
    tabs: [
      { id: "data", label: "Datos del pedido" },
      { id: "items", label: "Artículos" },
      { id: "payment", label: "Importes y pago" },
    ],
    bodyHtml: `
      <div data-modal-panel="data">
        <div class="form-grid form-grid-4">
          <div class="form-group span-3">
            <label for="of-customer">Cliente</label>
            <input id="of-customer" type="text" value="${escapeHtml(order.customer ?? "")}">
          </div>
          <div class="form-group">
            <label for="of-tax-id">CIF/NIF</label>
            <input id="of-tax-id" type="text" value="${escapeHtml(order.tax_id ?? "")}">
          </div>
          <div class="form-group span-3">
            <label for="of-address">Dirección</label>
            <textarea id="of-address" rows="2">${escapeHtml(order.address ?? "")}</textarea>
          </div>
          <div class="form-group">
            <label for="of-postal-code">C. P.</label>
            <input id="of-postal-code" type="text" value="${escapeHtml(order.postal_code ?? "")}">
          </div>
          <div class="form-group span-2">
            <label for="of-phone">Teléfono</label>
            <input id="of-phone" type="text" value="${escapeHtml(order.phone ?? "")}">
          </div>
          <div class="form-group span-2">
            <label for="of-email">E-mail</label>
            <input id="of-email" type="email" value="${escapeHtml(order.email ?? "")}">
          </div>
          <div class="form-group">
            <label for="of-date">Fecha</label>
            <input id="of-date" type="text" placeholder="DD/MM/AAAA" value="${escapeHtml(displayDate(order.order_date ?? ""))}">
          </div>
          <div class="form-group">
            <label for="of-salesperson">Vendedor</label>
            <input id="of-salesperson" type="text" value="${escapeHtml(order.salesperson ?? "")}">
          </div>
          <div class="form-group">
            <label for="of-installer">Montador</label>
            <input id="of-installer" type="text" value="${escapeHtml(order.installer ?? "")}">
          </div>
          <div class="form-group">
            <label for="of-number">N.º de pedido *</label>
            <input id="of-number" type="text" value="${escapeHtml(order.order_number ?? "")}">
          </div>
          <div class="form-group span-4">
            <label for="of-notes">Observaciones</label>
            <textarea id="of-notes" rows="3">${escapeHtml(order.notes ?? "")}</textarea>
          </div>
        </div>
      </div>

      <div data-modal-panel="items" hidden>
        <div class="modal-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th class="col-qty">Cantidad</th>
                <th>Descripción</th>
                <th class="col-supplier">Proveedor</th>
                <th class="col-money">Importe</th>
              </tr>
            </thead>
            <tbody id="of-items-tbody"></tbody>
          </table>
        </div>
        <div class="modal-items-actions">
          <button type="button" class="btn" id="of-add-item">Añadir artículo</button>
          <button type="button" class="btn" id="of-edit-item" disabled>Editar artículo</button>
          <button type="button" class="btn" id="of-remove-item" disabled>Quitar artículo</button>
        </div>
      </div>

      <div data-modal-panel="payment" hidden>
        <div class="form-grid form-grid-2">
          <div class="form-group">
            <label for="of-total">Importe total (€)</label>
            <input id="of-total" type="text" readonly>
          </div>
          <div class="form-group">
            <label for="of-deposit">Entrega (€)</label>
            <input id="of-deposit" type="text" value="${escapeHtml(displayNumber(order.deposit ?? ""))}">
          </div>
          <div class="form-group">
            <label for="of-balance">Importe pendiente (€)</label>
            <input id="of-balance" type="text" readonly>
          </div>
        </div>
      </div>

      <div id="of-error" class="alert alert-danger" style="margin-top:12px" hidden></div>
    `,
    footerLeftHtml: `
      <label for="of-status">Estado</label>
      <select id="of-status">
        ${ORDER_STATUSES.map((s) =>
          `<option value="${s}" ${normalizeOrderStatus(order.status) === s ? "selected" : ""}>${s}</option>`
        ).join("")}
      </select>
    `,
    footerRightHtml: `
      <button type="button" class="btn" data-action="cancel">Cancelar</button>
      <button type="button" class="btn btn-primary" data-action="save">Guardar pedido</button>
    `,
  });

  const errorEl = modal.querySelector("#of-error");
  const names = supplierNameMap();

  function updatePayment() {
    const totalNum = items.reduce((acc, item) => {
      const n = Number(String(item.amount ?? "0").replace(",", "."));
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0);
    const totalFixed = formatMoneyFixed(totalNum);
    modal.querySelector("#of-total").value = displayNumber(totalFixed);
    try {
      const dep = decimalText(modal.querySelector("#of-deposit").value, "Entrega", 2);
      const balanceNum = Number(totalFixed) - Number(dep || "0");
      modal.querySelector("#of-balance").value = displayNumber(formatMoneyFixed(balanceNum));
    } catch {
      modal.querySelector("#of-balance").value = "";
    }
  }

  function renderOrderItems() {
    const tbody = modal.querySelector("#of-items-tbody");
    tbody.innerHTML = items.map((item, idx) => {
      const desc = String(item.description ?? "").split("\n").join(" · ");
      const sup = item.supplier_id != null ? (names.get(Number(item.supplier_id)) || "") : "";
      return `<tr data-item-idx="${idx}" class="${idx === selectedItemIdx ? "is-selected" : ""}">
        <td class="text-center">${escapeHtml(displayNumber(item.quantity))}</td>
        <td title="${escapeHtml(desc)}">${escapeHtml(desc)}</td>
        <td title="${escapeHtml(sup)}">${escapeHtml(sup)}</td>
        <td class="text-right">${escapeHtml(displayMoney(item.amount))}</td>
      </tr>`;
    }).join("");
    const hasSel = selectedItemIdx >= 0 && selectedItemIdx < items.length;
    modal.querySelector("#of-edit-item").disabled = !hasSel;
    modal.querySelector("#of-remove-item").disabled = !hasSel;
    updatePayment();
  }

  modal.querySelector("#of-items-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-item-idx]");
    if (!row) return;
    selectedItemIdx = Number(row.dataset.itemIdx);
    renderOrderItems();
  });

  modal.querySelector("#of-items-tbody").addEventListener("dblclick", (e) => {
    const row = e.target.closest("tr[data-item-idx]");
    if (!row) return;
    selectedItemIdx = Number(row.dataset.itemIdx);
    modal.querySelector("#of-edit-item").click();
  });

  modal.querySelector("#of-add-item").addEventListener("click", () => {
    openItemModal({
      item: {},
      simple: false,
      onSave: (newItem) => {
        items.push(newItem);
        selectedItemIdx = items.length - 1;
        renderOrderItems();
      },
    });
  });

  modal.querySelector("#of-edit-item").addEventListener("click", () => {
    if (selectedItemIdx < 0 || !items[selectedItemIdx]) return;
    openItemModal({
      item: items[selectedItemIdx],
      simple: false,
      onSave: (updatedItem) => {
        items[selectedItemIdx] = updatedItem;
        renderOrderItems();
      },
    });
  });

  modal.querySelector("#of-remove-item").addEventListener("click", () => {
    if (selectedItemIdx < 0 || !items[selectedItemIdx]) return;
    items.splice(selectedItemIdx, 1);
    selectedItemIdx = Math.min(selectedItemIdx, items.length - 1);
    renderOrderItems();
  });

  modal.querySelector("#of-deposit").addEventListener("input", updatePayment);
  modal.querySelector('[data-action="cancel"]').addEventListener("click", close);

  modal.querySelector('[data-action="save"]').addEventListener("click", async () => {
    errorEl.hidden = true;
    const saveBtn = modal.querySelector('[data-action="save"]');
    const draft = {
      ...order,
      customer: modal.querySelector("#of-customer").value.trim(),
      tax_id: modal.querySelector("#of-tax-id").value.trim(),
      address: modal.querySelector("#of-address").value.trim(),
      postal_code: modal.querySelector("#of-postal-code").value.trim(),
      phone: modal.querySelector("#of-phone").value.trim(),
      email: modal.querySelector("#of-email").value.trim(),
      order_date: modal.querySelector("#of-date").value.trim(),
      salesperson: modal.querySelector("#of-salesperson").value.trim(),
      installer: modal.querySelector("#of-installer").value.trim(),
      order_number: modal.querySelector("#of-number").value.trim(),
      notes: modal.querySelector("#of-notes").value.trim(),
      status: modal.querySelector("#of-status").value,
      deposit: modal.querySelector("#of-deposit").value.trim(),
      items,
    };

    try {
      if (!draft.order_number) {
        switchModalTab(modal, "data");
        modal.querySelector("#of-number").focus();
        throw new Error("Introduce la referencia del pedido.");
      }
      const duplicate = findDuplicateOrder(
        state.orders,
        draft.order_number,
        isEdit ? existingOrder.id : null
      );
      if (duplicate) {
        switchModalTab(modal, "data");
        const numberInput = modal.querySelector("#of-number");
        numberInput.focus();
        numberInput.select();
        throw new Error(
          `Ya existe un pedido con el número ${duplicate.order_number || draft.order_number}. No se puede duplicar el número de pedido.`
        );
      }
      draft.order_date = isoDate(draft.order_date);
      draft.deposit = decimalText(draft.deposit, "Entrega", 2);
      draft.total = modal.querySelector("#of-total").value.replace(",", ".");
      draft.balance = modal.querySelector("#of-balance").value.replace(",", ".");

      // Preservar marca automática solo si sigue en Recibido
      if (!isEdit || draft.status !== RECEIVED_ORDER_STATUS || !existingOrder.received_from_delivery_notes) {
        delete draft.received_from_delivery_notes;
      }

      const payload = buildOrderPayload(draft);
      const { _parsed, ...body } = payload;

      saveBtn.disabled = true;
      saveBtn.textContent = "Guardando…";

      let savedId;
      if (isEdit) {
        const updatedRow = await updateRow("orders", existingOrder.id, body);
        if (!updatedRow || typeof updatedRow !== "object" || !Number.isFinite(Number(updatedRow.id)) || Number(updatedRow.id) <= 0) {
          throw new Error("La API no confirmó el guardado del pedido. Comprueba si el número de pedido ya existe.");
        }
        const hydrated = hydrateOrder(updatedRow);
        const idx = state.orders.findIndex((o) => o.id === existingOrder.id);
        if (idx >= 0) state.orders[idx] = hydrated;
        savedId = hydrated.id;
        await syncOrderReceipt(savedId);
      } else {
        const createdRow = await createRow("orders", body);
        if (!createdRow || typeof createdRow !== "object" || !Number.isFinite(Number(createdRow.id)) || Number(createdRow.id) <= 0 || state.orders.some((o) => o.id === Number(createdRow.id))) {
          throw new Error("La API no confirmó el guardado del pedido. Comprueba si el número de pedido ya existe.");
        }
        const hydrated = hydrateOrder(createdRow);
        state.orders.push(hydrated);
        savedId = hydrated.id;
      }

      state.selectedOrderId = savedId;
      refreshDerivedData();
      renderAll();
      close();
      showToast(`Pedido ${draft.order_number} guardado.`, "success");
      setFeedback(`Pedido ${draft.order_number} guardado.`);
    } catch (err) {
      errorEl.textContent = err.message || "No se pudo guardar el pedido.";
      errorEl.hidden = false;
      errorEl.scrollIntoView({ block: "nearest" });
      saveBtn.disabled = false;
      saveBtn.textContent = "Guardar pedido";
    }
  });

  renderOrderItems();
  modal.querySelector("#of-customer").focus();
}

/* ==================== DELIVERY NOTE FORM MODAL ==================== */

function openDeliveryModal(existingNote = null) {
  const isEdit = Boolean(existingNote?.id);
  const note = existingNote
    ? { ...existingNote }
    : {
        order_id: state.deliveryOrderFilterId ?? null,
        received_date: todayIso(),
        kind: DELIVERY_TYPES[0],
        items: [],
      };
  const items = (note.items || []).map((i) => ({ ...i }));
  let selectedItemIdx = items.length ? 0 : -1;
  let loadedOrderSnapshot = items.length ? null : [];
  let currentLinkKey = "";

  const activeOrderMap = new Map(
    state.orders.filter((o) => ACTIVE_ORDER_STATUSES.includes(o.status)).map((o) => [o.id, o])
  );
  const initialOrder = note.order_id ? state.orders.find((o) => o.id === note.order_id) || null : null;

  const supplierChoicesDatalist = state.suppliers
    .map((s) => `<option value="${escapeHtml(s.name)}"></option>`)
    .join("");

  const { modal, close } = openModal({
    title: isEdit ? "Editar albarán" : "Nuevo albarán",
    tabs: [
      { id: "data", label: "Datos del albarán" },
      { id: "items", label: "Artículos" },
      { id: "amounts", label: "Importes y observaciones" },
    ],
    bodyHtml: `
      <div data-modal-panel="data">
        <div class="form-grid form-grid-2">
          <div class="form-group">
            <label for="df-supplier">Proveedor *</label>
            <input id="df-supplier" type="text" list="df-supplier-list" value="${escapeHtml(note.supplier ?? "")}">
            <datalist id="df-supplier-list">${supplierChoicesDatalist}</datalist>
          </div>
          <div class="form-group">
            <label for="df-number">N.º de albarán *</label>
            <input id="df-number" type="text" value="${escapeHtml(note.number ?? "")}">
          </div>
          <div class="form-group">
            <label for="df-series">Serie</label>
            <input id="df-series" type="text" value="${escapeHtml(note.series ?? "")}">
          </div>
          <div class="form-group">
            <label for="df-year">Ejercicio</label>
            <input id="df-year" type="text" maxlength="4" placeholder="AAAA" value="${escapeHtml(note.year ?? "")}">
          </div>
          <div class="form-group">
            <label for="df-issue-date">Fecha de emisión</label>
            <input id="df-issue-date" type="text" placeholder="DD/MM/AAAA" value="${escapeHtml(displayDate(note.issue_date ?? ""))}">
          </div>
          <div class="form-group">
            <label for="df-received-date">Fecha de recepción</label>
            <input id="df-received-date" type="text" placeholder="DD/MM/AAAA" value="${escapeHtml(displayDate(note.received_date ?? ""))}">
          </div>
          <div class="form-group">
            <label for="df-supplier-order">Pedido del proveedor</label>
            <input id="df-supplier-order" type="text" value="${escapeHtml(note.supplier_order ?? "")}">
          </div>
          <div class="form-group">
            <label for="df-order-id">Pedido vinculado</label>
            <select id="df-order-id"></select>
          </div>
          <div class="form-group">
            <label for="df-reference">Referencia interna</label>
            <input id="df-reference" type="text" value="${escapeHtml(note.reference ?? "")}">
          </div>
          <div class="form-group">
            <label for="df-kind">Tipo de documento</label>
            <select id="df-kind">
              ${DELIVERY_TYPES.map((t) => `<option value="${t}" ${(note.kind || DELIVERY_TYPES[0]) === t ? "selected" : ""}>${t}</option>`).join("")}
            </select>
          </div>
          <div class="form-group">
            <label for="df-payment">Forma de pago</label>
            <input id="df-payment" type="text" value="${escapeHtml(note.payment ?? "")}">
          </div>
          <div class="form-group">
            <label for="df-carrier">Agencia o transportista</label>
            <input id="df-carrier" type="text" value="${escapeHtml(note.carrier ?? "")}">
          </div>
          <div class="form-group">
            <label for="df-packages">Bultos</label>
            <input id="df-packages" type="text" value="${escapeHtml(note.packages ?? "")}">
          </div>
        </div>
      </div>

      <div data-modal-panel="items" hidden>
        <div class="modal-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th class="col-qty">Cantidad</th>
                <th>Género</th>
              </tr>
            </thead>
            <tbody id="df-items-tbody"></tbody>
          </table>
        </div>
        <div class="modal-items-actions">
          <button type="button" class="btn" id="df-add-item">Añadir artículo</button>
          <button type="button" class="btn" id="df-edit-item" disabled>Editar artículo</button>
          <button type="button" class="btn" id="df-remove-item" disabled>Quitar artículo</button>
          <span class="spacer"></span>
          <button type="button" class="btn" id="df-load-order" disabled>Cargar del pedido</button>
        </div>
      </div>

      <div data-modal-panel="amounts" hidden>
        <div class="form-grid form-grid-2">
          ${DELIVERY_MONEY_FIELDS.map(([key, caption]) => `
            <div class="form-group">
              <label for="df-money-${key}">${escapeHtml(caption)} (€)</label>
              <input id="df-money-${key}" type="text" value="${escapeHtml(displayNumber(note[key] ?? ""))}">
            </div>
          `).join("")}
          <div class="form-group span-2">
            <label for="df-notes">Observaciones</label>
            <textarea id="df-notes" rows="4">${escapeHtml(note.notes ?? "")}</textarea>
          </div>
        </div>
      </div>

      <div id="df-error" class="alert alert-danger" style="margin-top:12px" hidden></div>
    `,
    footerRightHtml: `
      <button type="button" class="btn" data-action="cancel">Cancelar</button>
      <button type="button" class="btn btn-primary" data-action="save">Guardar albarán</button>
    `,
  });

  const errorEl = modal.querySelector("#df-error");
  const supplierInput = modal.querySelector("#df-supplier");
  const orderSelect = modal.querySelector("#df-order-id");

  function selectedSupplierId() {
    const key = foldForSearch(supplierInput.value).trim();
    return supplierIdByNameKey().get(key) ?? null;
  }

  function selectedOrderId() {
    return orderSelect.value ? Number(orderSelect.value) : null;
  }

  function itemsFromOrder(orderId, missingOnly = false) {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return [];
    const supplierText = supplierInput.value.trim();
    const supId = selectedSupplierId();
    let { pending } = pendingItemsForOrder(order, note.id ?? null);
    if (missingOnly) {
      if (!supplierText) {
        pending = pending.map((i) => ({ ...i, supplier_id: null }));
      }
      pending = orderReceipt({ items: pending }, [{ supplierId: supId, note: { items } }]).pending;
    }
    return pending
      .filter((i) => !supplierText || i.supplier_id == null || i.supplier_id === supId)
      .map((i) => ({ quantity: i.quantity || "", description: i.description || "" }));
  }

  function refreshOrderChoices(preferredOrderId) {
    const available = new Map();
    for (const [id, order] of activeOrderMap.entries()) {
      if (itemsFromOrder(id).length > 0) available.set(id, order);
    }
    if (initialOrder && preferredOrderId === initialOrder.id) {
      available.set(initialOrder.id, initialOrder);
    }
    const opts = ['<option value="">Sin vincular</option>'];
    for (const order of available.values()) {
      const ref = order.order_number || `Pedido (${order.id})`;
      const label = order.customer ? `${ref} · ${order.customer}` : ref;
      opts.push(`<option value="${order.id}" ${preferredOrderId === order.id ? "selected" : ""}>${escapeHtml(label)}</option>`);
    }
    orderSelect.innerHTML = opts.join("");
    if (preferredOrderId && !available.has(preferredOrderId)) {
      orderSelect.value = "";
    }
  }

  function sameItems(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function setOrderItems(newItems) {
    items.length = 0;
    newItems.forEach((i) => items.push({ ...i }));
    loadedOrderSnapshot = newItems.map((i) => ({ ...i }));
    selectedItemIdx = items.length ? 0 : -1;
    renderDeliveryItems();
  }

  function applyLinkedOrder(allowPrompt = true) {
    const orderId = selectedOrderId();
    const supId = selectedSupplierId();
    const linkKey = `${orderId ?? ""}::${supId ?? ""}`;
    if (linkKey === currentLinkKey) return;

    const prevOrderId = currentLinkKey.split("::")[0];
    if (orderId !== null && !supplierInput.value.trim()) {
      const order = state.orders.find((o) => o.id === orderId);
      if (order) {
        const supIds = new Set(pendingItemsForOrder(order, note.id ?? null).pending.map((i) => i.supplier_id));
        if (supIds.size === 1) {
          const [onlyId] = supIds;
          const supName = onlyId != null ? supplierNameMap().get(onlyId) : "";
          if (supName) {
            supplierInput.value = supName;
            refreshOrderChoices(orderId);
          }
        }
      }
    }

    const canReplaceSilently =
      items.length === 0 || (loadedOrderSnapshot !== null && sameItems(items, loadedOrderSnapshot));

    if (orderId === null) {
      if (loadedOrderSnapshot !== null && sameItems(items, loadedOrderSnapshot)) {
        setOrderItems([]);
      }
    } else {
      const newItems = itemsFromOrder(orderId);
      if (canReplaceSilently) {
        setOrderItems(newItems);
      } else if (
        newItems.length > 0 &&
        allowPrompt &&
        String(orderId) !== prevOrderId &&
        !sameItems(items, newItems)
      ) {
        if (window.confirm("¿Quieres sustituir los artículos actuales por los del pedido seleccionado?")) {
          setOrderItems(newItems);
        }
      }
    }

    currentLinkKey = `${selectedOrderId() ?? ""}::${selectedSupplierId() ?? ""}`;
    modal.querySelector("#df-load-order").disabled = selectedOrderId() === null;
  }

  function renderDeliveryItems() {
    const tbody = modal.querySelector("#df-items-tbody");
    tbody.innerHTML = items.map((item, idx) => {
      const desc = String(item.description ?? "").split("\n").filter((l) => l.trim()).join(" · ");
      return `<tr data-item-idx="${idx}" class="${idx === selectedItemIdx ? "is-selected" : ""}">
        <td class="text-center">${escapeHtml(displayNumber(item.quantity))}</td>
        <td title="${escapeHtml(desc)}">${escapeHtml(desc)}</td>
      </tr>`;
    }).join("");
    const hasSel = selectedItemIdx >= 0 && selectedItemIdx < items.length;
    modal.querySelector("#df-edit-item").disabled = !hasSel;
    modal.querySelector("#df-remove-item").disabled = !hasSel;
    modal.querySelector("#df-load-order").disabled = selectedOrderId() === null;
  }

  modal.querySelector("#df-items-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-item-idx]");
    if (!row) return;
    selectedItemIdx = Number(row.dataset.itemIdx);
    renderDeliveryItems();
  });

  modal.querySelector("#df-items-tbody").addEventListener("dblclick", (e) => {
    const row = e.target.closest("tr[data-item-idx]");
    if (!row) return;
    selectedItemIdx = Number(row.dataset.itemIdx);
    modal.querySelector("#df-edit-item").click();
  });

  modal.querySelector("#df-add-item").addEventListener("click", () => {
    const orderId = selectedOrderId();
    const pendingItems = orderId !== null
      ? itemsFromOrder(orderId, true).filter((i) => i.description)
      : [];
    openItemModal({
      item: {},
      simple: true,
      pendingItems,
      onSave: (newItem) => {
        items.push(newItem);
        selectedItemIdx = items.length - 1;
        renderDeliveryItems();
      },
    });
  });

  modal.querySelector("#df-edit-item").addEventListener("click", () => {
    if (selectedItemIdx < 0 || !items[selectedItemIdx]) return;
    openItemModal({
      item: items[selectedItemIdx],
      simple: true,
      onSave: (updatedItem) => {
        items[selectedItemIdx] = updatedItem;
        renderDeliveryItems();
      },
    });
  });

  modal.querySelector("#df-remove-item").addEventListener("click", () => {
    if (selectedItemIdx < 0 || !items[selectedItemIdx]) return;
    items.splice(selectedItemIdx, 1);
    selectedItemIdx = Math.min(selectedItemIdx, items.length - 1);
    renderDeliveryItems();
  });

  modal.querySelector("#df-load-order").addEventListener("click", () => {
    const orderId = selectedOrderId();
    if (orderId === null) return;
    const newItems = itemsFromOrder(orderId);
    if (!newItems.length) {
      showToast("No hay artículos pendientes de recepción para esta selección.");
      return;
    }
    if (items.length && !sameItems(items, newItems)) {
      if (!window.confirm("¿Quieres sustituir los artículos actuales por los del pedido seleccionado?")) {
        return;
      }
    }
    setOrderItems(newItems);
  });

  supplierInput.addEventListener("change", () => {
    refreshOrderChoices(selectedOrderId());
    applyLinkedOrder(false);
  });
  supplierInput.addEventListener("blur", () => {
    refreshOrderChoices(selectedOrderId());
    applyLinkedOrder(false);
  });
  orderSelect.addEventListener("change", () => applyLinkedOrder(true));

  refreshOrderChoices(note.order_id);
  renderDeliveryItems();
  if (isEdit && items.length) {
    currentLinkKey = `${selectedOrderId() ?? ""}::${selectedSupplierId() ?? ""}`;
  } else {
    applyLinkedOrder(false);
  }

  modal.querySelector('[data-action="cancel"]').addEventListener("click", close);
  modal.querySelector('[data-action="save"]').addEventListener("click", async () => {
    errorEl.hidden = true;
    const saveBtn = modal.querySelector('[data-action="save"]');
    const draft = {
      ...note,
      supplier: supplierInput.value.trim(),
      number: modal.querySelector("#df-number").value.trim(),
      series: modal.querySelector("#df-series").value.trim(),
      year: modal.querySelector("#df-year").value.trim(),
      issue_date: modal.querySelector("#df-issue-date").value.trim(),
      received_date: modal.querySelector("#df-received-date").value.trim(),
      supplier_order: modal.querySelector("#df-supplier-order").value.trim(),
      order_id: selectedOrderId(),
      reference: modal.querySelector("#df-reference").value.trim(),
      kind: modal.querySelector("#df-kind").value,
      payment: modal.querySelector("#df-payment").value.trim(),
      carrier: modal.querySelector("#df-carrier").value.trim(),
      packages: modal.querySelector("#df-packages").value.trim(),
      notes: modal.querySelector("#df-notes").value.trim(),
      items,
    };
    for (const [key] of DELIVERY_MONEY_FIELDS) {
      draft[key] = modal.querySelector(`#df-money-${key}`).value.trim();
    }

    try {
      const payload = buildDeliveryPayload(draft);
      const supplier = await ensureSupplierRegistered(draft.supplier);
      const normalized = buildDeliveryPayload({ ...draft, supplier: supplier.name });
      const { _parsed, ...body } = normalized;

      saveBtn.disabled = true;
      saveBtn.textContent = "Guardando…";

      const affectedOrderIds = new Set();
      if (draft.order_id) affectedOrderIds.add(draft.order_id);
      if (isEdit && existingNote.order_id) affectedOrderIds.add(existingNote.order_id);

      let savedId;
      if (isEdit) {
        const updatedRow = await updateRow("delivery_notes", existingNote.id, body);
        const hydrated = hydrateDeliveryNote(updatedRow);
        const idx = state.deliveryNotes.findIndex((n) => n.id === existingNote.id);
        if (idx >= 0) state.deliveryNotes[idx] = hydrated;
        savedId = hydrated.id;
      } else {
        const createdRow = await createRow("delivery_notes", body);
        const hydrated = hydrateDeliveryNote(createdRow);
        state.deliveryNotes.push(hydrated);
        savedId = hydrated.id;
      }

      for (const oid of affectedOrderIds) {
        await syncOrderReceipt(oid);
      }

      if (state.deliveryOrderFilterId !== null && draft.order_id !== state.deliveryOrderFilterId) {
        state.deliveryOrderFilterId = null;
      }
      state.selectedDeliveryId = savedId;
      refreshDerivedData();
      renderAll();
      close();
      showToast(`Albarán ${draft.number} guardado.`, "success");
      setFeedback(`Albarán ${draft.number} guardado.`);
    } catch (err) {
      errorEl.textContent = err.message || "No se pudo guardar el albarán.";
      errorEl.hidden = false;
      saveBtn.disabled = false;
      saveBtn.textContent = "Guardar albarán";
    }
  });

  supplierInput.focus();
}

/* ==================== SUPPLIER FORM MODAL ==================== */

function openSupplierModal(existingSupplier = null) {
  const isEdit = Boolean(existingSupplier?.id);
  const supplier = existingSupplier || {};
  const readOnly = !canWrite("suppliers");

  const { modal, close } = openModal({
    title: isEdit ? "Ficha de proveedor" : "Nuevo proveedor",
    size: "modal-md",
    bodyHtml: `
      <div class="form-grid form-grid-2">
        ${SUPPLIER_FIELDS.map(([key, caption]) => {
          if (key === "notes") {
            return `<div class="form-group span-2">
              <label for="sf-${key}">${escapeHtml(caption)}</label>
              <textarea id="sf-${key}" rows="4" ${readOnly ? "readonly" : ""}>${escapeHtml(supplier[key] ?? "")}</textarea>
            </div>`;
          }
          return `<div class="form-group">
            <label for="sf-${key}">${escapeHtml(caption)}${key === "name" ? " *" : ""}</label>
            <input id="sf-${key}" type="text" value="${escapeHtml(supplier[key] ?? "")}" ${readOnly ? "readonly" : ""}>
          </div>`;
        }).join("")}
      </div>
      <div id="sf-error" class="alert alert-danger" style="margin-top:12px" hidden></div>
    `,
    footerRightHtml: `
      <button type="button" class="btn" data-action="cancel">${readOnly ? "Cerrar" : "Cancelar"}</button>
      ${readOnly ? "" : '<button type="button" class="btn btn-primary" data-action="save">Guardar proveedor</button>'}
    `,
  });

  modal.querySelector('[data-action="cancel"]').addEventListener("click", close);
  const saveBtn = modal.querySelector('[data-action="save"]');
  if (saveBtn) {
    saveBtn.addEventListener("click", async () => {
      const errorEl = modal.querySelector("#sf-error");
      errorEl.hidden = true;
      const draft = {};
      for (const [key] of SUPPLIER_FIELDS) {
        draft[key] = modal.querySelector(`#sf-${key}`).value.trim();
      }

      try {
        const payload = buildSupplierPayload(draft);
        const { _parsed, ...body } = payload;

        saveBtn.disabled = true;
        saveBtn.textContent = "Guardando…";

        let savedId;
        if (isEdit) {
          const oldName = existingSupplier.name;
          const oldKey = existingSupplier._nameKey;
          const updatedRow = await updateRow("suppliers", existingSupplier.id, body);
          const hydrated = hydrateSupplier(updatedRow);
          const idx = state.suppliers.findIndex((s) => s.id === existingSupplier.id);
          if (idx >= 0) state.suppliers[idx] = hydrated;
          savedId = hydrated.id;

          // Si cambia el nombre, actualizar albaranes vinculados igual que en database.py
          if (hydrated.name !== oldName && canWrite("delivery_notes")) {
            const linked = state.deliveryNotes.filter((n) => n._supplierKey === oldKey);
            for (const note of linked) {
              const updatedNotePayload = buildDeliveryPayload({ ...note, supplier: hydrated.name });
              const { _parsed: _p, ...noteBody } = updatedNotePayload;
              const updatedNoteRow = await updateRow("delivery_notes", note.id, noteBody);
              const nIdx = state.deliveryNotes.findIndex((n) => n.id === note.id);
              if (nIdx >= 0 && updatedNoteRow) {
                state.deliveryNotes[nIdx] = hydrateDeliveryNote(updatedNoteRow);
              }
            }
          }
        } else {
          const createdRow = await createRow("suppliers", body);
          const hydrated = hydrateSupplier(createdRow);
          state.suppliers.push(hydrated);
          savedId = hydrated.id;
        }

        state.selectedSupplierId = savedId;
        refreshDerivedData();
        renderAll();
        close();
        showToast(`Proveedor «${draft.name}» guardado.`, "success");
      } catch (err) {
        errorEl.textContent = err.message || "No se pudo guardar el proveedor.";
        errorEl.hidden = false;
        saveBtn.disabled = false;
        saveBtn.textContent = "Guardar proveedor";
      }
    });
  }

  modal.querySelector("#sf-name").focus();
}

/* ==================== CUSTOMER ORDER PREVIEW MODAL ==================== */

function openCustomerOrderPreview(orderId) {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) {
    showToast("El pedido ya no está en la base de datos.", "error");
    return;
  }
  const { modal, close } = openModal({
    title: `Nota de pedido ${order.order_number || ""}`.trim(),
    size: "modal-md",
    bodyHtml: renderOrderDetailsHtml(order),
    footerRightHtml: `
      <button type="button" class="btn" data-action="print">Imprimir hoja</button>
      <button type="button" class="btn btn-primary" data-action="close">Cerrar</button>
    `,
  });
  modal.querySelector('[data-action="close"]').addEventListener("click", close);
  modal.querySelector('[data-action="print"]').addEventListener("click", () => {
    try {
      openPrintableOrderSheet(order);
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

/* ==================== DELETE ACTIONS ==================== */

async function deleteSelectedOrder() {
  const order = state.orders.find((o) => o.id === state.selectedOrderId);
  if (!order) return;
  if (!window.confirm(`¿Quieres eliminar el pedido ${order.order_number || "seleccionado"}?`)) return;
  try {
    await deleteRow("orders", order.id);
    state.orders = state.orders.filter((o) => o.id !== order.id);
    state.deliveryNotes = state.deliveryNotes.map((n) =>
      n.order_id === order.id ? { ...n, order_id: null, order_number: "" } : n
    );
    if (state.deliveryOrderFilterId === order.id) {
      state.deliveryOrderFilterId = null;
    }
    refreshDerivedData();
    renderAll();
    showToast(`Pedido ${order.order_number} eliminado.`, "success");
  } catch (err) {
    showToast(err.message || "No se pudo eliminar el pedido.", "error");
  }
}

async function deleteSelectedDelivery() {
  const note = state.deliveryNotes.find((n) => n.id === state.selectedDeliveryId);
  if (!note) return;
  if (!window.confirm(`¿Quieres eliminar el albarán ${note.number} de ${note.supplier}?`)) return;
  try {
    await deleteRow("delivery_notes", note.id);
    state.deliveryNotes = state.deliveryNotes.filter((n) => n.id !== note.id);
    if (note.order_id) {
      await syncOrderReceipt(note.order_id);
    }
    refreshDerivedData();
    renderAll();
    showToast(`Albarán ${note.number} eliminado.`, "success");
  } catch (err) {
    showToast(err.message || "No se pudo eliminar el albarán.", "error");
  }
}

async function deleteSelectedSupplier() {
  const supplier = state.suppliers.find((s) => s.id === state.selectedSupplierId);
  if (!supplier) return;

  if (state.deliveryNotes.some((n) => n._supplierKey === supplier._nameKey)) {
    showToast("Este proveedor tiene albaranes asociados. Cambia su proveedor antes de eliminar la ficha.", "error");
    return;
  }
  const blockingOrder = state.orders.find((o) =>
    (o.items || []).some((i) => Number(i.supplier_id) === supplier.id)
  );
  if (blockingOrder) {
    const ref = blockingOrder.order_number || `#${blockingOrder.id}`;
    showToast(
      `Este proveedor está asignado a artículos del pedido ${ref}. Cambia o quita esa asignación antes de eliminar la ficha.`,
      "error"
    );
    return;
  }

  if (!window.confirm(`¿Quieres eliminar el proveedor «${supplier.name}»?`)) return;
  try {
    await deleteRow("suppliers", supplier.id);
    state.suppliers = state.suppliers.filter((s) => s.id !== supplier.id);
    refreshDerivedData();
    renderAll();
    showToast(`Proveedor «${supplier.name}» eliminado.`, "success");
  } catch (err) {
    showToast(err.message || "No se pudo eliminar el proveedor.", "error");
  }
}

/* ==================== EVENT BINDINGS ==================== */

function bindEvents() {
  $("login-form").addEventListener("submit", handleLoginSubmit);
  $("logout-btn").addEventListener("click", () => handleLogout(false));
  $("refresh-all-btn").addEventListener("click", () => loadAllData());

  document.querySelectorAll(".section-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Orders
  $("orders-search").addEventListener("input", renderOrders);
  $("orders-status-filter").addEventListener("change", renderOrders);
  $("orders-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-order-id]");
    if (!row) return;
    state.selectedOrderId = Number(row.dataset.orderId);
    renderOrders();
  });
  $("orders-tbody").addEventListener("dblclick", (e) => {
    if (!canWrite("orders")) return;
    const row = e.target.closest("tr[data-order-id]");
    if (!row) return;
    const order = state.orders.find((o) => o.id === Number(row.dataset.orderId));
    if (order) openOrderModal(order);
  });
  $("new-order-btn").addEventListener("click", () => openOrderModal(null));
  $("edit-order-btn").addEventListener("click", () => {
    const order = state.orders.find((o) => o.id === state.selectedOrderId);
    if (order) openOrderModal(order);
  });
  $("delete-order-btn").addEventListener("click", deleteSelectedOrder);
  $("order-deliveries-btn").addEventListener("click", () => {
    if (!state.selectedOrderId) return;
    state.deliveryOrderFilterId = state.selectedOrderId;
    $("deliveries-search").value = "";
    switchTab("deliveries");
  });
  $("print-order-btn").addEventListener("click", () => {
    const order = state.orders.find((o) => o.id === state.selectedOrderId);
    if (!order) return;
    try {
      openPrintableOrderSheet(order);
      setFeedback(`Hoja del pedido ${order.order_number} abierta en una pestaña nueva.`);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Deliveries
  $("deliveries-search").addEventListener("input", renderDeliveries);
  $("clear-delivery-order-filter").addEventListener("click", () => {
    state.deliveryOrderFilterId = null;
    renderDeliveries();
  });
  $("deliveries-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-delivery-id]");
    if (!row) return;
    state.selectedDeliveryId = Number(row.dataset.deliveryId);
    renderDeliveries();
  });
  $("deliveries-tbody").addEventListener("dblclick", (e) => {
    if (!canWrite("delivery_notes")) return;
    const row = e.target.closest("tr[data-delivery-id]");
    if (!row) return;
    const note = state.deliveryNotes.find((n) => n.id === Number(row.dataset.deliveryId));
    if (note) openDeliveryModal(note);
  });
  $("new-delivery-btn").addEventListener("click", () => openDeliveryModal(null));
  $("edit-delivery-btn").addEventListener("click", () => {
    const note = state.deliveryNotes.find((n) => n.id === state.selectedDeliveryId);
    if (note) openDeliveryModal(note);
  });
  $("delete-delivery-btn").addEventListener("click", deleteSelectedDelivery);

  // Suppliers
  $("suppliers-search").addEventListener("input", renderSuppliers);
  $("suppliers-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-supplier-id]");
    if (!row) return;
    state.selectedSupplierId = Number(row.dataset.supplierId);
    renderSuppliers();
  });
  $("suppliers-tbody").addEventListener("dblclick", (e) => {
    const row = e.target.closest("tr[data-supplier-id]");
    if (!row) return;
    const s = state.suppliers.find((x) => x.id === Number(row.dataset.supplierId));
    if (s) openSupplierModal(s);
  });
  $("new-supplier-btn").addEventListener("click", () => openSupplierModal(null));
  $("edit-supplier-btn").addEventListener("click", () => {
    const s = state.suppliers.find((x) => x.id === state.selectedSupplierId);
    if (s) openSupplierModal(s);
  });
  $("delete-supplier-btn").addEventListener("click", deleteSelectedSupplier);

  // Customers
  $("customers-search").addEventListener("input", renderCustomers);
  $("customers-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-customer-key]");
    if (!row) return;
    state.selectedCustomerKey = row.dataset.customerKey;
    state.selectedCustomerOrderId = null;
    renderCustomers();
  });
  $("customer-orders-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-customer-order-id]");
    if (!row) return;
    state.selectedCustomerOrderId = Number(row.dataset.customerOrderId);
    renderCustomers();
  });
  $("customer-orders-tbody").addEventListener("dblclick", (e) => {
    const row = e.target.closest("tr[data-customer-order-id]");
    if (!row) return;
    openCustomerOrderPreview(Number(row.dataset.customerOrderId));
  });
  $("customer-open-order-btn").addEventListener("click", () => {
    if (state.selectedCustomerOrderId !== null) {
      openCustomerOrderPreview(state.selectedCustomerOrderId);
    }
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.modalStack.length > 0) {
      e.preventDefault();
      closeTopModal();
      return;
    }
    if (!state.user || state.modalStack.length > 0) return;

    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "f") {
      e.preventDefault();
      const map = {
        orders: "orders-search",
        deliveries: "deliveries-search",
        suppliers: "suppliers-search",
        customers: "customers-search",
      };
      const input = $(map[state.activeTab]);
      if (input) {
        input.focus();
        input.select();
      }
    } else if (mod && e.key.toLowerCase() === "n") {
      if (state.activeTab === "orders" && canWrite("orders")) {
        e.preventDefault();
        openOrderModal(null);
      } else if (state.activeTab === "deliveries" && canWrite("delivery_notes")) {
        e.preventDefault();
        openDeliveryModal(null);
      } else if (state.activeTab === "suppliers" && canWrite("suppliers")) {
        e.preventDefault();
        openSupplierModal(null);
      }
    }
  });
}

async function init() {
  bindEvents();
  const token = getStoredToken();
  if (!token) {
    showLoginView();
    return;
  }
  try {
    const res = await fetchMe(token);
    state.user = res.data;
    showAppView();
    await loadAllData();
  } catch {
    setStoredToken("");
    showLoginView();
  }
}

init();
