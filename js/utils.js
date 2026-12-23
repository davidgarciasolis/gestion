export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function foldForSearch(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function normalizeOrderNumberKey(value) {
  return String(value ?? "")
    .trim()
    .normalize("NFKC")
    .toLowerCase();
}

export function wordsKey(value) {
  return foldForSearch(value).trim().split(/\s+/).filter(Boolean).join(" ");
}

export function compactAlnum(value) {
  return foldForSearch(value).replace(/[^a-z0-9]/g, "");
}

export function digitsOnly(value) {
  return String(value ?? "").replace(/\D+/g, "");
}

export function displayDate(value) {
  const str = String(value ?? "").trim();
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return str;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function isoDate(value) {
  const str = String(value ?? "").trim();
  if (!str) return "";

  let year, month, day;
  const esMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (esMatch) {
    day = Number(esMatch[1]);
    month = Number(esMatch[2]);
    year = Number(esMatch[3]);
  } else if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    throw new Error("Introduce una fecha válida en formato DD/MM/AAAA.");
  }

  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    throw new Error("Introduce una fecha válida en formato DD/MM/AAAA.");
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function displayNumber(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(".", ",");
}

export function displayMoney(value) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return "";
  }
  const num = Number(String(value).replace(",", "."));
  if (!Number.isFinite(num)) return String(value);
  return `${num.toLocaleString("es-ES", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

/**
 * Port de order_form.py:decimal_text().
 * Acepta formatos españoles e internacionales (1.234,56 / 1,234.56 / 123,45).
 */
export function decimalText(rawValue, caption, places = 2) {
  let value = String(rawValue ?? "").trim();
  if (!value) return "";

  let sign = "";
  if (value.startsWith("+") || value.startsWith("-")) {
    sign = value[0];
    value = value.slice(1);
  }

  let decSep = ".";
  let grpSep = ",";
  if (value.includes(",")) {
    decSep = value.lastIndexOf(".") > value.lastIndexOf(",") ? "." : ",";
    grpSep = decSep === "." ? "," : ".";
  } else if (
    (value.match(/\./g) || []).length > 1 ||
    (places < 3 && /^\d{1,3}\.\d{3}$/.test(value))
  ) {
    decSep = ",";
    grpSep = ".";
  }

  const sepIdx = value.indexOf(decSep);
  let intPart = sepIdx >= 0 ? value.slice(0, sepIdx) : value;
  const fracPart = sepIdx >= 0 ? value.slice(sepIdx + 1) : "";

  const escapedGrp = grpSep.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const grpRegex = new RegExp(`^\\d{1,3}(?:${escapedGrp}\\d{3})+$`);
  if (grpRegex.test(intPart)) {
    intPart = intPart.replaceAll(grpSep, "");
  }

  const fracRegex = new RegExp(`^[0-9]{0,${places}}$`);
  if (!/^[0-9]+$/.test(intPart) || !fracRegex.test(fracPart)) {
    throw new Error(`${caption} debe ser un número con hasta ${places} decimales.`);
  }

  const canonical = fracPart ? `${sign}${intPart}.${fracPart}` : `${sign}${intPart}`;
  const num = Number(canonical);
  if (!Number.isFinite(num)) {
    throw new Error(`${caption} debe ser un número con hasta ${places} decimales.`);
  }

  if (num === 0) return "0";
  return canonical.replace(/^(\+|-)?0+(?=\d)/, "$1").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

export function formatMoneyFixed(value) {
  const num = Number(String(value ?? "0").replace(",", "."));
  if (!Number.isFinite(num)) return "0.00";
  return num.toFixed(2);
}

export function deliveryNumber(note) {
  return [note?.series, note?.number].filter((p) => p && String(p).trim()).join(" / ");
}

export function statusClass(status) {
  switch (String(status || "").toLowerCase()) {
    case "pedido":
      return "status-pedido";
    case "recibido":
      return "status-recibido";
    case "entregado":
      return "status-entregado";
    case "cancelado":
      return "status-cancelado";
    default:
      return "status-pedido";
  }
}

export function parseJsonData(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { ...raw };
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Fallback below
    }
  }
  return {};
}

export function countLabel(count, singular, plural) {
  return count === 1 ? `1 ${singular}` : `${count} ${plural}`;
}

export function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast ${type === "error" ? "toast-error" : type === "success" ? "toast-success" : ""}`;
  el.textContent = message;
  container.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, type === "error" ? 5200 : 3200);
}
