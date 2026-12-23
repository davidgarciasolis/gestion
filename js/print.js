import { displayDate, displayMoney, displayNumber, escapeHtml } from "./utils.js";

const STORE_STREET = "Avenida del Mediterráneo, 27";
const STORE_CITY = "28007 Madrid";
const STORE_EMAIL = "mueblesavenida@hotmail.com";
const STORE_WEBSITE = "www.mueblesavenida.com";

const PRINT_STYLES = `
  @page {
    size: A4 portrait;
    margin: 11mm 12mm;
    @top-left { content: ""; }
    @top-center { content: ""; }
    @top-right { content: ""; }
    @bottom-left { content: ""; }
    @bottom-center { content: ""; }
    @bottom-right { content: ""; }
  }
  * { box-sizing: border-box; }
  body {
    --blue: #164783;
    --border: #7898bc;
    margin: 0;
    color: #172433;
    background: #e9edf2;
    font: 10pt/1.2 Arial, sans-serif;
  }
  .toolbar {
    max-width: 210mm;
    margin: 0 auto;
    padding: 14px 0;
    text-align: right;
  }
  button {
    padding: 9px 16px;
    border: 0;
    border-radius: 5px;
    color: white;
    background: var(--blue);
    font: bold 10pt Arial, sans-serif;
    cursor: pointer;
  }
  .sheet {
    max-width: 210mm;
    min-height: 297mm;
    margin: 0 auto 24px;
    padding: 11mm 12mm;
    background: white;
    box-shadow: 0 2px 12px #17243322;
  }
  .brand {
    display: grid;
    grid-template-columns: 24fr 36fr 40fr;
    align-items: center;
    gap: 3mm;
    min-height: 29mm;
    padding: 2mm 3.5mm;
    border-radius: 1mm;
    background: var(--blue);
    color: white;
    text-align: center;
    break-inside: avoid;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .brand p { margin: 0; font-size: 9pt; font-weight: 700; }
  .brand-specialties { text-align: left; padding-left: 1.5mm; }
  .brand-specialties p { line-height: 1.25; }
  .brand-specialties p + p { margin-top: 1.7mm; padding-top: 1.7mm; border-top: .2mm solid #ffffff80; }
  .brand-logo { display: block; width: 100%; max-width: 62mm; height: auto; margin-inline: auto; }
  .brand-site { display: block; margin-top: 1.2mm; font-size: 9pt; font-weight: 700; }
  .brand-contact {
    align-self: stretch;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: .8mm 0;
    text-align: left;
  }
  .brand-contact address { font-size: 8.5pt; font-style: normal; line-height: 1.32; }
  .brand-contact address span { display: block; }
  .brand-contact .brand-services { border-top: .2mm solid #ffffff80; margin-top: 1mm; padding-top: 1mm; }
  .customer { margin: 4mm 0 2mm; }
  .customer-row {
    display: grid;
    grid-template-columns: 69fr 31fr;
    gap: 2mm;
    margin-bottom: .8mm;
  }
  .customer-row.address { grid-template-columns: 80fr 20fr; }
  .customer-row.contact { grid-template-columns: 42fr 58fr; }
  .customer .field { display: flex; align-items: baseline; gap: 1.3mm; }
  .customer .field-label { flex: none; text-transform: none; }
  .customer .field-value {
    flex: 1;
    min-width: 0;
    min-height: 5.15mm;
    padding-bottom: .4mm;
    border-bottom: .2mm solid var(--border);
  }
  .order-data {
    display: grid;
    grid-template-columns: 27fr 26fr 26fr 19fr;
    gap: 1.2mm;
    margin-bottom: 1.4mm;
  }
  .field { min-width: 0; }
  .order-data .field {
    min-height: 10.5mm;
    padding: 1mm 1.4mm;
    border: .22mm solid var(--border);
    border-radius: 1mm;
  }
  .field-label, .section-label {
    display: block;
    font-size: 7.5pt;
    font-weight: bold;
    color: var(--blue);
    text-transform: uppercase;
  }
  .field-value, .description, .article-reference, .notes-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .field-value { display: block; }
  .order-data .field-value { margin-top: .6mm; }
  .order-number { display: grid; align-content: center; text-align: center; }
  .order-number .field-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .order-number .field-value { color: #a43036; font-size: 16pt; font-weight: 700; }
  .item-section { position: relative; }
  .watermark {
    position: absolute;
    top: min(53%, 71mm);
    left: 47%;
    width: 82mm;
    height: auto;
    transform: translate(-50%, -50%) rotate(-32deg);
    opacity: .18;
    pointer-events: none;
  }
  table {
    width: 100%;
    border: .24mm solid var(--border);
    border-radius: 1mm;
    border-collapse: separate;
    border-spacing: 0;
  }
  .items { position: relative; table-layout: fixed; }
  .quantity-column { width: 13%; }
  .amount-column { width: 20%; }
  .items th, .items td, .totals th, .totals td {
    border-inline-end: .2mm solid var(--border);
    border-bottom: .2mm solid var(--border);
    padding: .8mm 2mm;
  }
  table :is(th, td):last-child { border-inline-end: 0; }
  table tbody tr:last-child > * { border-bottom: 0; }
  .items th { height: 6mm; color: var(--blue); font-size: 8pt; }
  .items td { height: 6.4mm; vertical-align: top; }
  .quantity, .amount { overflow-wrap: anywhere; }
  .quantity { text-align: center; }
  .amount { text-align: right; font-variant-numeric: tabular-nums; }
  .article-reference { color: #384f6a; font-size: 8pt; }
  .confirmation {
    display: grid;
    grid-template-columns: 26fr 31fr 43fr;
    margin-bottom: 2.7mm;
    break-inside: avoid;
  }
  .signature {
    min-height: 24mm;
    margin: 3.2mm 0 1.3mm;
    padding: 1mm 2mm;
    text-align: center;
  }
  .signature:first-child { border-right: .2mm solid var(--border); }
  .signature .section-label { text-transform: none; }
  .totals { margin-top: -.24mm; }
  .totals th { height: 6.4mm; text-align: left; }
  .totals th[scope="row"] { width: 53.5%; }
  .totals .euros { height: 4.5mm; text-align: right; }
  .notes {
    min-height: 32mm;
    border: .22mm solid var(--border);
    border-radius: 1mm;
    padding: 1.8mm 2.3mm;
    box-decoration-break: clone;
  }
  .notes h2 { margin: 0 0 1mm; break-after: avoid; }
  .notes-text { margin: 0; }
  @media print {
    body { background: white; }
    .toolbar { display: none; }
    .sheet { max-width: none; min-height: 0; margin: 0; padding: 0; box-shadow: none; }
    thead { display: table-header-group; }
    .items tr:not(.long-row) { break-inside: avoid; }
    .watermark { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  }
`;

function fieldHtml(label, value, style = "") {
  return `<div class="field ${style}"><span class="field-label">${escapeHtml(label)}</span><span class="field-value">${escapeHtml(value)}</span></div>`;
}

function estimateLines(text, width = 67) {
  return String(text ?? "")
    .split("\n")
    .reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / width)), 0);
}

function renderItemRows(items = []) {
  const rows = [];
  let linesUsed = 0;
  for (const item of items) {
    const description = item.description == null ? "" : String(item.description);
    const reference = item.reference;
    let refHtml = "";
    let fullText = description;
    if (reference !== null && reference !== undefined && String(reference) !== "") {
      refHtml = `<div class="article-reference">Ref. ${escapeHtml(reference)}</div>`;
      fullText += `\nRef. ${reference}`;
    }
    const lineCount = Math.max(1, estimateLines(fullText));
    linesUsed += lineCount;
    const rowClass = lineCount >= 25 ? ' class="long-row"' : "";
    rows.push(
      `<tr${rowClass}>` +
        `<td class="quantity">${escapeHtml(displayNumber(item.quantity))}</td>` +
        `<td><div class="description">${escapeHtml(description)}</div>${refHtml}</td>` +
        `<td class="amount">${escapeHtml(displayMoney(item.amount))}</td>` +
      `</tr>`
    );
  }
  const emptyCount = Math.max(0, 21 - linesUsed);
  for (let i = 0; i < emptyCount; i += 1) {
    rows.push('<tr aria-hidden="true"><td></td><td></td><td></td></tr>');
  }
  return rows.join("\n");
}

export function openPrintableOrderSheet(order) {
  const logoUrl = new URL("./assets/logo-muebles-avenida.png", window.location.href).href;
  const watermarkUrl = new URL("./assets/marca-agua-avenida.png", window.location.href).href;

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Nota de pedido ${escapeHtml(order.order_number)} · Muebles Avenida</title>
  <style>${PRINT_STYLES}</style>
</head>
<body>
  <div class="toolbar"><button type="button" onclick="window.print()">Imprimir o guardar como PDF</button></div>
  <main class="sheet">
    <header class="brand">
      <div class="brand-specialties">
        <p>Mobiliario y diseño</p>
        <p>Proyectos y decoración</p>
      </div>
      <div>
        <img class="brand-logo" src="${escapeHtml(logoUrl)}" alt="Muebles Avenida">
        <span class="brand-site">${STORE_WEBSITE}</span>
      </div>
      <div class="brand-contact">
        <address>
          <span>${STORE_STREET}</span>
          <span>${STORE_CITY}</span>
          <span>E-mail: ${STORE_EMAIL}</span>
        </address>
        <p class="brand-services">INSTALACIONES INTEGRALES</p>
      </div>
    </header>
    <div class="customer">
      <div class="customer-row">
        ${fieldHtml("Cliente", order.customer)}
        ${fieldHtml("CIF/NIF", order.tax_id)}
      </div>
      <div class="customer-row address">
        ${fieldHtml("Dirección", order.address)}
        ${fieldHtml("C. P.", order.postal_code)}
      </div>
      <div class="customer-row contact">
        ${fieldHtml("Teléfono", order.phone)}
        ${fieldHtml("E-mail", order.email)}
      </div>
    </div>
    <div class="order-data">
      ${fieldHtml("Fecha", displayDate(order.order_date))}
      ${fieldHtml("Vendedor", order.salesperson)}
      ${fieldHtml("Montador", order.installer)}
      ${fieldHtml("N.º de pedido", order.order_number, "order-number")}
    </div>
    <div class="item-section">
      <img class="watermark" src="${escapeHtml(watermarkUrl)}" alt="">
      <table class="items" aria-label="Artículos del pedido">
        <colgroup><col class="quantity-column"><col><col class="amount-column"></colgroup>
        <thead><tr><th scope="col">CANTIDAD</th><th scope="col">GÉNERO</th><th scope="col">IMPORTE</th></tr></thead>
        <tbody>${renderItemRows(order.items)}</tbody>
      </table>
    </div>
    <section class="confirmation" aria-label="Conformidades e importes">
      <div class="signature"><span class="section-label">Conformidad pedido</span></div>
      <div class="signature"><span class="section-label">Conformidad entrega</span></div>
      <table class="totals" aria-label="Importes del pedido en euros">
        <tbody>
          <tr><td></td><th scope="col" class="euros"><span class="section-label">EUROS</span></th></tr>
          <tr><th scope="row"><span class="section-label">Importe total</span></th><td class="amount">${escapeHtml(displayMoney(order.total))}</td></tr>
          <tr><th scope="row"><span class="section-label">Entrega a/c</span></th><td class="amount">${escapeHtml(displayMoney(order.deposit))}</td></tr>
          <tr><th scope="row"><span class="section-label">Importe pendiente</span></th><td class="amount">${escapeHtml(displayMoney(order.balance))}</td></tr>
        </tbody>
      </table>
    </section>
    <section class="notes" aria-labelledby="notes-label">
      <h2 class="section-label" id="notes-label">Observaciones</h2>
      <p class="notes-text">${escapeHtml(order.notes)}</p>
    </section>
  </main>
</body>
</html>`;

  const win = window.open("", "_blank");
  if (!win) {
    throw new Error("El navegador bloqueó la ventana de impresión. Permite ventanas emergentes e inténtalo de nuevo.");
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}
