import {
  compactAlnum,
  decimalText,
  digitsOnly,
  foldForSearch,
  isoDate,
  normalizeOrderNumberKey,
  parseJsonData,
  wordsKey,
} from "./utils.js";

export const DEFAULT_ORDER_STATUS = "Pedido";
export const RECEIVED_ORDER_STATUS = "Recibido";
export const ACTIVE_ORDER_STATUSES = [DEFAULT_ORDER_STATUS, RECEIVED_ORDER_STATUS];
export const ORDER_STATUSES = ["Pedido", "Recibido", "Entregado", "Cancelado"];
export const LEGACY_ORDER_STATUSES = {
  pendiente: DEFAULT_ORDER_STATUS,
  "en curso": RECEIVED_ORDER_STATUS,
};

export const DELIVERY_TYPES = ["Albarán", "Nota provisional"];

export const SUPPLIER_FIELDS = [
  ["name", "Nombre del proveedor"],
  ["tax_id", "CIF/NIF"],
  ["contact", "Persona de contacto"],
  ["phone", "Teléfono"],
  ["email", "Correo electrónico"],
  ["website", "Sitio web"],
  ["address", "Dirección"],
  ["payment", "Forma de pago habitual"],
  ["notes", "Observaciones"],
];

export const CUSTOMER_FIELDS = [
  ["customer", "Nombre"],
  ["tax_id", "CIF/NIF"],
  ["address", "Dirección"],
  ["postal_code", "C. P."],
  ["phone", "Teléfono"],
  ["email", "Correo electrónico"],
];

export const DELIVERY_MONEY_FIELDS = [
  ["base", "Base imponible"],
  ["vat", "Importe IVA"],
  ["surcharge", "Recargo de equivalencia"],
  ["freight", "Portes"],
  ["discount", "Descuento"],
  ["total", "Total del documento"],
];

export function hasTablePermission(user, table, action) {
  if (!user) return false;
  if (user.es_admin) return true;
  const permisos = Array.isArray(user.permisos) ? user.permisos : [];
  const entry = permisos.find((p) => String(p.tabla).toLowerCase() === table.toLowerCase());
  if (!entry) return false;
  return action === "write" ? Boolean(entry.puede_escribir) : Boolean(entry.puede_leer);
}

export function normalizeOrderStatus(value) {
  const status = String(value ?? "").trim() || DEFAULT_ORDER_STATUS;
  const key = status.toLowerCase();
  const match = ORDER_STATUSES.find((s) => s.toLowerCase() === key);
  return match || LEGACY_ORDER_STATUSES[key] || status;
}

export function hydrateSupplier(row) {
  const data = parseJsonData(row.data);
  const hydrated = { id: Number(row.id) };
  for (const [key] of SUPPLIER_FIELDS) {
    hydrated[key] = String(data[key] ?? "").trim();
  }
  hydrated._nameKey = String(row.name_key ?? foldForSearch(hydrated.name));
  hydrated._searchText = String(row.search_text ?? "");
  return hydrated;
}

export function buildSupplierPayload(supplier) {
  const data = {};
  for (const [key] of SUPPLIER_FIELDS) {
    data[key] = String(supplier[key] ?? "").trim();
  }
  const nameKey = foldForSearch(data.name).trim();
  if (!nameKey) {
    throw new Error("Indica el nombre del proveedor.");
  }
  const searchText = Object.values(data).map(foldForSearch).join(" ");
  return {
    name_key: nameKey,
    search_text: searchText,
    data: JSON.stringify(data),
    _parsed: data,
  };
}

export function hydrateOrder(row) {
  const data = parseJsonData(row.data);
  const items = Array.isArray(data.items)
    ? data.items.filter((i) => i && typeof i === "object").map((i) => ({ ...i }))
    : [];
  return {
    ...data,
    id: Number(row.id),
    order_number: String(data.order_number ?? "").trim(),
    order_date: String(data.order_date ?? row.order_date ?? "").trim(),
    status: normalizeOrderStatus(data.status),
    items,
    _orderNumberKey: normalizeOrderNumberKey(row.order_number_key || data.order_number),
    _searchText: String(row.search_text ?? ""),
  };
}

export function buildOrderPayload(order) {
  const data = { ...order };
  delete data.id;
  delete data._orderNumberKey;
  delete data._searchText;

  data.order_number = String(data.order_number ?? "").trim();
  if (!data.order_number) {
    throw new Error("Introduce la referencia del pedido.");
  }
  data.order_date = String(data.order_date ?? "").trim();
  data.status = normalizeOrderStatus(data.status);
  data.items = Array.isArray(data.items) ? data.items : [];

  const searchableFields = ["order_number", "customer", "phone", "address", "model", "status"];
  const parts = searchableFields.map((f) => data[f] ?? "");
  parts.push(digitsOnly(data.phone));
  for (const item of data.items) {
    parts.push(item.description ?? "", item.reference ?? "");
  }
  const searchText = parts.map(foldForSearch).join(" ");
  const orderNumberKey = normalizeOrderNumberKey(data.order_number);

  return {
    order_number_key: orderNumberKey,
    order_date: data.order_date,
    search_text: searchText,
    data: JSON.stringify(data),
    _parsed: data,
  };
}

export function findDuplicateOrder(orders, orderNumber, excludeOrderId = null) {
  const key = normalizeOrderNumberKey(orderNumber);
  if (!key) return null;
  return (
    orders.find((order) => {
      if (excludeOrderId != null && Number(order.id) === Number(excludeOrderId)) {
        return false;
      }
      const keyFromField = normalizeOrderNumberKey(order.order_number);
      const keyFromRow = normalizeOrderNumberKey(order._orderNumberKey);
      return keyFromField === key || keyFromRow === key;
    }) || null
  );
}

export function hydrateDeliveryNote(row, orderNumbersById = new Map()) {
  const data = parseJsonData(row.data);
  const orderId = row.order_id !== null && row.order_id !== undefined && row.order_id !== ""
    ? Number(row.order_id)
    : null;
  return {
    ...data,
    id: Number(row.id),
    order_id: Number.isFinite(orderId) ? orderId : null,
    order_number: orderId ? (orderNumbersById.get(orderId) || "") : "",
    items: Array.isArray(data.items)
      ? data.items.map((item) => ({
          quantity: String(item?.quantity ?? "").trim(),
          description: String(item?.description ?? "").trim(),
        }))
      : [],
    _supplierKey: String(row.supplier_key ?? foldForSearch(data.supplier)),
    _searchText: String(row.search_text ?? ""),
  };
}

export function normalizeDeliveryNoteData(note) {
  const headerKeys = [
    "supplier", "number", "series", "year", "issue_date", "received_date",
    "supplier_order", "reference", "payment", "carrier", "packages",
  ];
  const moneyKeys = DELIVERY_MONEY_FIELDS.map(([k]) => k);
  const data = {};
  for (const key of [...headerKeys, ...moneyKeys, "notes", "kind"]) {
    data[key] = String(note[key] ?? "").trim();
  }
  if (!data.supplier || !data.number) {
    throw new Error("Indica el proveedor y el número de albarán.");
  }
  for (const key of ["issue_date", "received_date"]) {
    if (data[key]) {
      data[key] = isoDate(data[key]);
    }
  }
  if (!data.year && data.issue_date) {
    data.year = data.issue_date.slice(0, 4);
  }
  if (data.year && (!/^\d{4}$/.test(data.year) || data.year === "0000")) {
    throw new Error("Introduce un ejercicio de cuatro cifras.");
  }
  data.kind = data.kind || DELIVERY_TYPES[0];
  if (!DELIVERY_TYPES.includes(data.kind)) {
    throw new Error("Selecciona un tipo de documento válido.");
  }
  if (data.packages && !/^[0-9]+$/.test(data.packages)) {
    throw new Error("Indica un número entero de bultos.");
  }
  for (const [key, caption] of DELIVERY_MONEY_FIELDS) {
    data[key] = decimalText(data[key], caption, 2);
  }

  const rawItems = Array.isArray(note.items) ? note.items : [];
  data.items = rawItems.map((item) => ({
    quantity: decimalText(item?.quantity, "Cantidad", 4),
    description: String(item?.description ?? "").trim(),
  }));
  return data;
}

export function buildDeliveryPayload(note) {
  const data = normalizeDeliveryNoteData(note);
  const supplierKey = foldForSearch(data.supplier);
  const seriesKey = foldForSearch(data.series);
  const issueYear = foldForSearch(data.year);
  const numberKey = foldForSearch(data.number);
  const searchable = [];
  for (const [key, value] of Object.entries(data)) {
    if (key !== "items") searchable.push(value);
  }
  for (const item of data.items) {
    searchable.push(item.quantity, item.description);
  }
  const orderId = note.order_id !== null && note.order_id !== undefined && note.order_id !== ""
    ? Number(note.order_id)
    : null;

  return {
    order_id: Number.isFinite(orderId) ? orderId : null,
    supplier_key: supplierKey,
    series_key: seriesKey,
    issue_year: issueYear,
    number_key: numberKey,
    issue_date: data.issue_date,
    search_text: searchable.map(foldForSearch).join(" "),
    data: JSON.stringify(data),
    _parsed: data,
  };
}

function productKey(description) {
  return String(description ?? "")
    .normalize("NFC")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

function parseQuantity(value) {
  const str = String(value ?? "").trim().replace(",", ".");
  const effective = str || "1";
  const num = Number(effective);
  return Number.isFinite(num) ? num : null;
}

/**
 * Port exacto de delivery_notes.py:order_receipt().
 * Devuelve { pending, complete }.
 */
export function orderReceipt(order, deliveriesWithSupplierId) {
  const received = new Map();
  const receivedBySupplier = new Map();

  for (const { supplierId, note } of deliveriesWithSupplierId) {
    for (const item of note.items || []) {
      const key = productKey(item.description);
      const qty = parseQuantity(item.quantity);
      if (key && qty !== null && qty > 0) {
        received.set(key, (received.get(key) || 0) + qty);
        const sKey = `${supplierId ?? "null"}::${key}`;
        receivedBySupplier.set(sKey, (receivedBySupplier.get(sKey) || 0) + qty);
      }
    }
  }

  const items = Array.isArray(order.items) ? order.items : [];
  const indexed = items.map((item, index) => ({ index, item }));
  // Cubrir primero los artículos asignados a proveedor
  indexed.sort((a, b) => Number(a.item.supplier_id == null) - Number(b.item.supplier_id == null));

  const pendingByIndex = new Map();
  let hasUnits = false;

  for (const { index, item } of indexed) {
    const supplierId = item.supplier_id ?? null;
    const description = String(item.description ?? "").trim() || String(item.reference ?? "").trim();
    const key = productKey(description);
    const ordered = parseQuantity(item.quantity);
    if (ordered === 0) continue;
    if (ordered === null || ordered < 0 || !key) {
      pendingByIndex.set(index, {
        description,
        quantity: String(item.quantity ?? "").trim(),
        supplier_id: supplierId,
      });
      continue;
    }

    hasUnits = true;
    const sKey = `${supplierId ?? "null"}::${key}`;
    let covered = 0;
    if (supplierId == null) {
      covered = Math.min(ordered, received.get(key) || 0);
    } else {
      const availableForSupplier = receivedBySupplier.get(sKey) || 0;
      covered = Math.min(ordered, availableForSupplier);
      receivedBySupplier.set(sKey, Math.max(0, availableForSupplier - covered));
    }
    received.set(key, Math.max(0, (received.get(key) || 0) - covered));

    if (covered < ordered - 1e-9) {
      const remaining = ordered - covered;
      const qtyStr = covered > 0
        ? Number(remaining.toFixed(4)).toString()
        : String(item.quantity ?? "").trim();
      pendingByIndex.set(index, {
        description,
        quantity: qtyStr,
        supplier_id: supplierId,
      });
    }
  }

  const pending = [...pendingByIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, val]) => val);

  return { pending, complete: hasUnits && pending.length === 0 };
}

function contactSet(order) {
  const result = new Set();
  const phone = compactAlnum(order.phone);
  const email = wordsKey(order.email);
  if (phone) result.add(`phone:${phone}`);
  if (email) result.add(`email:${email}`);
  return result;
}

/**
 * Port exacto de customers.py:customers_from_orders().
 * Recibe los pedidos ordenados del más reciente al más antiguo.
 */
export function customersFromOrders(orders) {
  const taxIdsByName = new Map();
  const contactsByTaxId = new Map();

  for (const order of orders) {
    const taxId = compactAlnum(order.tax_id);
    if (taxId) {
      const name = wordsKey(order.customer);
      if (name) {
        if (!taxIdsByName.has(name)) taxIdsByName.set(name, new Set());
        taxIdsByName.get(name).add(taxId);
      }
      if (!contactsByTaxId.has(taxId)) contactsByTaxId.set(taxId, new Set());
      for (const c of contactSet(order)) contactsByTaxId.get(taxId).add(c);
    }
  }

  const customersMap = new Map();

  for (const order of orders) {
    const fields = {};
    let anyValue = false;
    for (const [key] of CUSTOMER_FIELDS) {
      const val = String(order[key] ?? "").trim();
      fields[key] = val;
      if (val) anyValue = true;
    }
    if (!anyValue) continue;

    let taxId = compactAlnum(fields.tax_id);
    const name = wordsKey(fields.customer);
    const knownTaxIds = taxIdsByName.get(name) || new Set();

    if (!taxId && knownTaxIds.size > 0) {
      let candidates = [...knownTaxIds];
      if (candidates.length > 1) {
        const orderContacts = contactSet(order);
        candidates = candidates.filter((cand) => {
          const knownContacts = contactsByTaxId.get(cand) || new Set();
          return [...orderContacts].some((c) => knownContacts.has(c));
        });
      }
      if (candidates.length === 1) {
        [taxId] = candidates;
      }
    }

    let key;
    if (taxId) {
      key = `tax_id:${taxId}`;
    } else if (name && knownTaxIds.size === 0) {
      key = `name:${name}`;
    } else {
      key = `order:${order.id}`;
    }

    let customer = customersMap.get(key);
    if (!customer) {
      customer = {
        key,
        name: fields.customer || "Sin nombre",
        fields: { ...fields },
        orders: [],
        searchValues: new Set(),
        identifiers: new Set(),
      };
      customersMap.set(key, customer);
    }

    customer.orders.push(order);
    for (const [field, value] of Object.entries(fields)) {
      if (value) {
        if (!customer.fields[field]) customer.fields[field] = value;
        customer.searchValues.add(wordsKey(value));
      }
    }
    customer.name = customer.fields.customer || "Sin nombre";
    const idTax = compactAlnum(fields.tax_id);
    const idPhone = compactAlnum(fields.phone);
    if (idTax) customer.identifiers.add(idTax);
    if (idPhone) customer.identifiers.add(idPhone);
  }

  return [...customersMap.values()].sort((a, b) =>
    wordsKey(a.fields.customer).localeCompare(wordsKey(b.fields.customer), "es")
  );
}

export function customerMatches(customer, query) {
  const terms = foldForSearch(query).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const compactQuery = compactAlnum(query);
  if (compactQuery && [...customer.identifiers].some((id) => id.includes(compactQuery))) {
    return true;
  }
  const allValues = [...customer.searchValues, ...customer.identifiers];
  return terms.every((term) => allValues.some((val) => val.includes(term)));
}

export function matchesSearchTerms(text, query) {
  const terms = foldForSearch(query).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = foldForSearch(text);
  return terms.every((term) => haystack.includes(term));
}
