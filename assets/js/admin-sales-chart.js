// POP-3 MART | Admin sales chart (verified orders only).
// Read-only: no database changes, no external chart library.
import { supabase } from "./supabase.js";
import { requireRole, escapeHTML, rupiah } from "./common.js";

const chart = document.querySelector("#sales-chart");
const periodPicker = document.querySelector("#sales-period");
const salesNote = document.querySelector("#sales-chart-caption");
const countOrders = document.querySelector("#sales-order-count");
const countUnits = document.querySelector("#sales-units-count");
const totalSales = document.querySelector("#sales-revenue");
const MAX_ROWS = 10000;
const PAGE_SIZE = 500;
const numberID = new Intl.NumberFormat("id-ID");

function showError(message) {
  if (!chart) return;
  chart.setAttribute("aria-busy", "false");
  chart.innerHTML = `<p class="sales-empty sales-error"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i> ${escapeHTML(message)}</p>`;
  countOrders.textContent = countUnits.textContent = totalSales.textContent = "–";
}

function getItems(order) {
  // Multi-item cart orders use order_line_items. A legacy Buy Now order
  // keeps its product snapshot directly on the orders row.
  if (Array.isArray(order.order_line_items) && order.order_line_items.length) {
    return order.order_line_items;
  }
  return order.product_name ? [order] : [];
}

function render(orders, truncated = false) {
  const value = periodPicker?.value || "30";
  const days = value === "all" ? null : Number(value);
  const threshold = days === null ? null : Date.now() - days * 86400000;
  const filtered = orders.filter(order => {
    if (threshold === null) return true;
    const time = new Date(order.paid_at || order.created_at).getTime();
    return Number.isFinite(time) && time >= threshold;
  });
  const productTotals = new Map();
  let units = 0;
  let revenue = 0;
  for (const order of filtered) {
    for (const line of getItems(order)) {
      const qty = Number(line.quantity);
      const price = Number(line.unit_price);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const name = String(line.product_name || "Produk tanpa nama");
      const productKey = line.product_id == null ? `name:${name.toLocaleLowerCase("id-ID")}` : `product:${line.product_id}`;
      const amount = Number.isFinite(price) && price >= 0 ? qty * price : 0;
      const item = productTotals.get(productKey) || { name, qty: 0, revenue: 0 };
      item.qty += qty;
      item.revenue += amount;
      productTotals.set(productKey, item);
      units += qty;
      revenue += amount;
    }
  }
  countOrders.textContent = numberID.format(filtered.length);
  countUnits.textContent = numberID.format(units);
  totalSales.textContent = rupiah(revenue);
  const ranked = [...productTotals.values()]
    .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue || a.name.localeCompare(b.name, "id-ID"));
  if (!ranked.length) {
    chart.innerHTML = '<p class="sales-empty"><i class="bi bi-graph-up-arrow" aria-hidden="true"></i> Belum ada penjualan terverifikasi pada periode ini. Grafik akan muncul setelah Admin menyetujui pembayaran.</p>';
  } else {
    const maxQty = ranked[0].qty;
    chart.innerHTML = ranked.slice(0, 7).map((p, i) => {
      const percent = Math.max(3, Math.round((p.qty / maxQty) * 100));
      return `<div class="sales-chart-row">
        <div class="sales-item-title"><span class="sales-rank">${i + 1}</span><span title="${escapeHTML(p.name)}">${escapeHTML(p.name)}</span></div>
        <div class="sales-bar-track" role="meter" aria-label="${escapeHTML(p.name)} terjual ${numberID.format(p.qty)} unit" aria-valuemin="0" aria-valuemax="${maxQty}" aria-valuenow="${p.qty}">
          <div class="sales-bar-fill" style="width:${percent}%"></div>
        </div>
        <div class="sales-chart-amount"><strong>${numberID.format(p.qty)} unit</strong><small>${rupiah(p.revenue)}</small></div>
      </div>`;
    }).join("");
  }
  salesNote.textContent = `Top 7 figure berdasarkan unit terjual. Hanya pembayaran yang sudah diverifikasi Admin; omzet produk tidak termasuk ongkir.${truncated ? " Catatan: statistik dibatasi ke 10.000 pesanan terbayar terbaru." : ""}`;
  chart.setAttribute("aria-busy", "false");
}

async function loadSales() {
  const auth = await requireRole("admin");
  if (!auth || !chart) return;
  try {
    const orders = [];
    let truncated = false;
    for (let start = 0; start < MAX_ROWS; start += PAGE_SIZE) {
      // The relationship is defined by order_line_items.order_id -> orders.id.
      // Supabase RLS allows admin to view both sets of rows.
      const { data, error } = await supabase
        .from("orders")
        .select("id,product_id,product_name,quantity,unit_price,paid_at,created_at,order_line_items(product_id,product_name,quantity,unit_price)")
        .eq("payment_status", "verified")
        .neq("order_status", "cancelled")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(start, start + PAGE_SIZE - 1);
      if (error) throw error;
      orders.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
      if (start + PAGE_SIZE >= MAX_ROWS) truncated = true;
    }
    render(orders, truncated);
    periodPicker?.addEventListener("change", () => render(orders, truncated));
  } catch (error) {
    console.error("POP-3 MART sales chart:", error);
    showError("Grafik belum dapat dimuat. Periksa akses tabel orders dan order_line_items di Supabase serta koneksi internet.");
  }
}
loadSales();
