import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

const PROJECT_URL = String(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
if (!PROJECT_URL) throw new Error("SUPABASE_URL is missing");
const PUBLIC_SITE_URL = String(Deno.env.get("AZIM_PUBLIC_SITE_URL") ?? "").replace(/\/+$/, "");
const ADMIN_IDS = new Set(
  (Deno.env.get("TELEGRAM_ADMIN_CHAT_IDS") ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
);

function secretKey() {
  try {
    const raw = Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}";
    const keys = JSON.parse(raw);
    if (keys.default) return keys.default as string;
  } catch (error) {
    console.error("SUPABASE_SECRET_KEYS parse error:", error);
  }

  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

const ADMIN_KEY = secretKey();
let supabasePromise: Promise<any> | null = null;

async function getSupabase() {
  if (!supabasePromise) {
    supabasePromise = import("npm:@supabase/supabase-js@2.117.2").then(({ createClient }) =>
      createClient(PROJECT_URL, ADMIN_KEY)
    );
  }
  return supabasePromise;
}

async function telegram(method: string, body: Record<string, unknown>) {
  const res = await fetch("https://api.telegram.org/bot" + BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.description ?? "Telegram API error");
  return data.result;
}

async function tokenDigestHex() {
  const bytes = new TextEncoder().encode(BOT_TOKEN);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    difference |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return difference === 0;
}

function isAdmin(chatId: number | string) {
  return ADMIN_IDS.has(String(chatId));
}

const SENSITIVE_SITE_CONTENT_KEYS = new Set(["checkout_payment", "ai_settings", "checkout_rules"]);

function isSensitiveSiteContentKey(key: string) {
  return SENSITIVE_SITE_CONTENT_KEYS.has(String(key || "").trim());
}

function normalizeDigits(value: unknown) {
  return String(value ?? "")
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}

function normalizeCode(value: unknown) {
  return normalizeDigits(value).trim().toUpperCase();
}

function normalizePriceText(value: unknown) {
  return normalizeDigits(value).replace(/[٬,،_\s]/g, "");
}

function escapeIlike(value: string) {
  return value.replace(/[\\%_,]/g, " ").trim();
}

function truncateTelegram(text: string, max = 3800) {
  const s = String(text ?? "");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function safeCallbackData(prefix: string, raw: string) {
  const enc = new TextEncoder();
  const full = prefix + String(raw ?? "");
  if (enc.encode(full).length <= 64) return full;
  let out = prefix;
  for (const ch of String(raw ?? "")) {
    if (enc.encode(out + ch).length > 64) break;
    out += ch;
  }
  return out;
}

async function recordTelegramAudit(
  action: string,
  entity: string,
  entityId: string | null,
  metadata: Record<string, unknown> = {},
) {
  try {
    const supabase = await getSupabase();
    await supabase.from("audit_logs").insert({
      actor_id: null,
      action,
      entity,
      entity_id: entityId,
      metadata,
    });
  } catch (error) {
    console.error("telegram audit log error:", error);
  }
}

function money(n: unknown) {
  return new Intl.NumberFormat("fa-IR").format(Number(n ?? 0)) + " تومان";
}

async function sendText(
  chatId: number | string,
  text: string,
  extra: Record<string, unknown> = {},
) {
  return telegram("sendMessage", { chat_id: chatId, text, ...extra });
}


function mainMenuMarkup() {
  return {
    inline_keyboard: [
      [
        { text: "📦 سفارش‌های جاری", callback_data: "orders" },
        { text: "🗂 آرشیو سفارش‌ها", callback_data: "order_archive" },
      ],
      [
        { text: "📊 گزارش فروش", callback_data: "report" },
      ],
      [
        { text: "🔄 لغو / مرجوعی", callback_data: "service_requests" },
      ],
      [
        { text: "⭐ نظرات محصولات", callback_data: "reviews" },
      ],
      [
        { text: "🔎 محصولات", callback_data: "products_menu" },
        { text: "🗂 دسته‌بندی‌ها", callback_data: "categories" },
      ],
      [
        { text: "🛑 غیرفعال‌ها", callback_data: "inactive" },
        { text: "⚙️ تنظیمات سایت", callback_data: "site_content" },
      ],
      [
        { text: "🏪 حالت سایت (فروش / استعلام)", callback_data: "site_mode_menu" },
      ],
      [
        { text: "🛠 وضعیت دیتابیس", callback_data: "pingdb" },
        { text: "ℹ️ راهنما", callback_data: "help" },
      ],
    ],
  };
}

function backMenuMarkup() {
  return {
    inline_keyboard: [
      [{ text: "⬅️ برگشت به منوی اصلی", callback_data: "menu" }],
    ],
  };
}

function orderActionsMarkup(code: string, status: string, payment: string, shipping: string, paymentMethod = "") {
  const rows: any[] = [];

  if (status === "pending") {
    rows.push([
      { text: "✅ تأیید", callback_data: "order_status:" + code + ":confirmed" },
      { text: "❌ لغو", callback_data: "order_status:" + code + ":cancelled" },
    ]);
  } else if (status === "confirmed") {
    rows.push([
      { text: "⚙️ شروع پردازش", callback_data: "order_status:" + code + ":processing" },
      { text: "❌ لغو", callback_data: "order_status:" + code + ":cancelled" },
    ]);
  } else if (status === "processing") {
    // تغییر وضعیت ارسال از بخش shipping کنترل می‌شود تا کد/لینک/شرکت ارسال اجباری بماند.
    rows.push([{ text: "❌ لغو", callback_data: "order_status:" + code + ":cancelled" }]);
  } else if (status === "cancelled") {
    rows.push([{ text: "🔄 بازگرداندن سفارش به جاری", callback_data: "restore_cancelled:" + code }]);
  }

  if (paymentMethod === "online") {
    if (payment === "paid" || payment === "partially_refunded") {
      rows.push([{ text: payment === "paid" ? "💰 درخواست عودت وجه" : "💰 درخواست عودت وجه تکمیلی", callback_data: "online_refund:" + code }]);
    } else if (payment === "pending" || payment === "unpaid") {
      rows.push([{ text: "⏳ منتظر تأیید خودکار درگاه", callback_data: "noop" }]);
    } else if (payment === "failed" || payment === "cancelled") {
      rows.push([{ text: "🔎 پرداخت تأیید نشده", callback_data: "noop" }]);
    } else if (payment === "review_required") {
      rows.push([{ text: "⚠️ پرداخت نیازمند بررسی", callback_data: "noop" }]);
    }
  } else if (payment === "unpaid") {
    rows.push([
      { text: "⏳ در انتظار پرداخت", callback_data: "order_payment:" + code + ":pending" },
      { text: "💳 تأیید دریافت وجه", callback_data: "order_payment:" + code + ":paid" },
    ]);
  } else if (payment === "pending") {
    rows.push([
      { text: "💳 تأیید دریافت وجه", callback_data: "order_payment:" + code + ":paid" },
      { text: "↩️ برگشت به پرداخت‌نشده", callback_data: "order_payment:" + code + ":unpaid" },
    ]);
  } else if (payment === "paid") {
    rows.push([{ text: "↩️ ثبت عودت وجه دستی", callback_data: "order_payment:" + code + ":refunded" }]);
  }

  if (shipping === "pending" && status === "processing") {
    rows.push([{ text: "📦 بسته‌بندی شد", callback_data: "order_shipping:" + code + ":packed" }]);
  } else if (shipping === "pending" && status !== "processing") {
    rows.push([{ text: "⏳ ابتدا سفارش را وارد «در حال آماده‌سازی» کن", callback_data: "noop" }]);
  } else if (shipping === "packed" && status === "processing") {
    // «تحویل به شرکت ارسال» فقط بعد از ثبت کامل اطلاعات مرسوله انجام می‌شود.
    rows.push([{ text: "🚚 تحویل به شرکت ارسال", callback_data: "order_tracking:" + code }]);
  } else if (shipping === "packed" && status !== "processing") {
    rows.push([{ text: "⏳ ابتدا سفارش باید «در حال آماده‌سازی» باشد", callback_data: "noop" }]);
  } else if (shipping === "shipped") {
    rows.push([{ text: "✅ تحویل شد", callback_data: "order_shipping:" + code + ":delivered" }]);
    rows.push([{ text: "✏️ ویرایش اطلاعات مرسوله", callback_data: "order_tracking:" + code }]);
  }

  rows.push([{ text: "⬅️ سفارش‌ها", callback_data: "orders" }]);
  return { inline_keyboard: rows };
}

function orderStatusLabel(status: string) {
  const labels: Record<string,string> = {
    pending: "در انتظار تأیید",
    confirmed: "تأیید شده",
    processing: "در حال آماده‌سازی",
    shipped: "ارسال شده",
    delivered: "تحویل شده",
    cancelled: "لغو شده",
  };
  return labels[status] ?? status ?? "نامشخص";
}

function paymentStatusLabel(status: string) {
  const labels: Record<string,string> = {
    unpaid: "پرداخت نشده",
    pending: "در انتظار پرداخت",
    paid: "پرداخت شده",
    partially_refunded: "بخشی از وجه مسترد شده",
    refunded: "مسترد شده",
    failed: "پرداخت ناموفق",
    cancelled: "پرداخت لغو شده",
    review_required: "نیازمند بررسی",
  };
  return labels[status] ?? status ?? "نامشخص";
}

function paymentMethodLabel(method: string) {
  const labels: Record<string,string> = {
    phone: "تماس تلفنی",
    message: "پیام",
    online: "پرداخت آنلاین",
  };
  return labels[method] ?? method ?? "نامشخص";
}

function shippingStatusLabel(status: string) {
  const labels: Record<string,string> = {
    pending: "در انتظار ارسال",
    packed: "بسته‌بندی شده",
    shipped: "تحویل به شرکت ارسال",
    delivered: "تحویل شده",
  };
  return labels[status] ?? status ?? "نامشخص";
}

function orderDate(value: unknown) {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(String(value)));
  } catch {
    return "—";
  }
}

async function getOrdersMessage() {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("orders")
    .select("order_code,status,payment_status,payment_method,shipping_status,total,created_at")
    .in("status", ["pending","confirmed","processing","shipped"])
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) throw error;
  if (!data?.length) {
    return {
      text: "📦 سفارش جاری نداریم.\n\nبرای مشاهده سفارش‌های تحویل‌شده یا لغوشده، «آرشیو سفارش‌ها» را باز کن.",
      markup: { inline_keyboard: [
        [{ text: "🗂 آرشیو سفارش‌ها", callback_data: "order_archive" }],
        [{ text: "⬅️ منوی اصلی", callback_data: "menu" }]
      ]}
    };
  }

  const rows = (data as any[]).map((o) => ([
    {
      text:
        "📦 " + String(o.order_code).replace(/^AZ-/, "") +
        " • " + orderStatusLabel(o.status) +
        " • " + paymentStatusLabel(o.payment_status),
      callback_data: "order:" + o.order_code,
    },
  ]));

  rows.push([{ text: "🗂 آرشیو سفارش‌ها", callback_data: "order_archive" }]);
  rows.push([{ text: "⬅️ منوی اصلی", callback_data: "menu" }]);

  return {
    text:
      "📦 سفارش‌های جاری\n\n" +
      "تعداد نمایش: " + String(data.length) + "\n" +
      "برای دیدن جزئیات هر سفارش روی همان سفارش بزن.",
    markup: { inline_keyboard: rows },
  };
}

async function showOrderArchive(chatId: number | string) {
  const supabase = await getSupabase();

  const { count: completedCount, error: completedCountError } = await supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("status", "delivered");
  if (completedCountError) throw completedCountError;

  const { count: cancelledCount, error: cancelledCountError } = await supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("status", "cancelled");
  if (cancelledCountError) throw cancelledCountError;

  await sendText(
    chatId,
    "🗂 آرشیو سفارش‌ها\n\n" +
    "✅ تکمیل‌شده: " + String(completedCount ?? 0) + "\n" +
    "❌ لغوشده: " + String(cancelledCount ?? 0) + "\n\n" +
    "جزئیات هر سفارش فقط بعد از انتخاب آن نمایش داده می‌شود.",
    {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✅ تکمیل‌شده", callback_data: "completed_orders" },
            { text: "❌ لغوشده", callback_data: "cancelled_orders" },
          ],
          [{ text: "⬅️ سفارش‌های جاری", callback_data: "orders" }],
          [{ text: "⬅️ منوی اصلی", callback_data: "menu" }],
        ],
      },
    }
  );
}

async function showArchivedOrders(chatId: number | string, kind: "completed" | "cancelled", requestedPage = 0) {
  const supabase = await getSupabase();
  const status = kind === "completed" ? "delivered" : "cancelled";
  const title = kind === "completed" ? "✅ سفارش‌های تکمیل‌شده" : "❌ سفارش‌های لغوشده";
  const pageSize = 10;
  const page = Number.isSafeInteger(requestedPage) ? Math.max(0, requestedPage) : 0;
  const offset = page * pageSize;

  const { data, count, error } = await supabase
    .from("orders")
    .select("order_code,status,payment_status,payment_method,shipping_status,total,created_at", { count: "exact" })
    .eq("status", status)
    .order("created_at", { ascending: false })
    .range(offset, offset + pageSize - 1);

  if (error) throw error;

  const totalCount = Number(count || 0);
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
  if (totalCount > 0 && page >= pageCount) {
    await showArchivedOrders(chatId, kind, pageCount - 1);
    return;
  }

  if (!data?.length) {
    await sendText(chatId, title + "\n\nموردی ثبت نشده است.", {
      reply_markup: { inline_keyboard: [
        [{ text: "🗂 آرشیو سفارش‌ها", callback_data: "order_archive" }],
        [{ text: "⬅️ منوی اصلی", callback_data: "menu" }],
      ]},
    });
    return;
  }

  const rows = (data as any[]).map((o) => {
    const orderButton = {
      text:
        (kind === "completed" ? "✅ " : "❌ ") +
        String(o.order_code).replace(/^AZ-/, "") +
        " • " + paymentStatusLabel(o.payment_status),
      callback_data: "order:" + o.order_code,
    };
    if (kind === "cancelled") {
      return [
        orderButton,
        { text: "🔄 بازگردانی", callback_data: "restore_cancelled:" + o.order_code },
      ];
    }
    return [orderButton];
  });

  if (page > 0 || page + 1 < pageCount) {
    const pageNav: Array<{ text: string; callback_data: string }> = [];
    if (page > 0) pageNav.push({
      text: "⬅️ قبلی",
      callback_data: (kind === "completed" ? "completed_orders:" : "cancelled_orders:") + String(page - 1),
    });
    if (page + 1 < pageCount) pageNav.push({
      text: "بعدی ➡️",
      callback_data: (kind === "completed" ? "completed_orders:" : "cancelled_orders:") + String(page + 1),
    });
    rows.push(pageNav);
  }
  rows.push([
    { text: "🗂 آرشیو", callback_data: "order_archive" },
    { text: "📦 جاری", callback_data: "orders" },
  ]);
  rows.push([{ text: "⬅️ منوی اصلی", callback_data: "menu" }]);

  await sendText(
    chatId,
    title + "\n\n" +
    "نمایش " + String(offset + 1) + " تا " + String(Math.min(offset + data.length, totalCount)) +
    " از " + String(totalCount) + " سفارش · صفحه " + String(page + 1) + "/" + String(pageCount) + "\n" +
    "برای جزئیات روی سفارش بزن.",
    { reply_markup: { inline_keyboard: rows } }
  );
}

async function showOrder(chatId: number | string, code: string) {
  const supabase = await getSupabase();
  const { data: order, error } = await supabase
    .from("orders")
    .select("*")
    .eq("order_code", code)
    .maybeSingle();

  if (error) throw error;
  if (!order) {
    await sendText(chatId, "سفارش پیدا نشد: " + code, { reply_markup: backMenuMarkup() });
    return;
  }

  const { data: customer } = await supabase
    .from("customers")
    .select("full_name,mobile,email,city,address")
    .eq("id", order.customer_id)
    .maybeSingle();

  const { data: items } = await supabase
    .from("order_items")
    .select("product_name,sku,quantity,unit_price,line_total,variant")
    .eq("order_id", order.id)
    .order("id");

  const itemLines = (items ?? []).map((i: any) =>
    "• " + i.product_name + " × " + i.quantity + " — " + money(i.line_total)
  );

  await sendText(
    chatId,
    "سفارش " + order.order_code + "\n\n" +
    "مشتری: " + (customer?.full_name ?? "-") + "\n" +
    "موبایل: " + (customer?.mobile ?? "-") + "\n" +
    "شهر: " + (customer?.city ?? "-") + "\n" +
    "وضعیت: " + (order.status ?? "-") + "\n" +
    "پرداخت: " + paymentStatusLabel(order.payment_status) + "\n" +
    "روش پرداخت: " + paymentMethodLabel(order.payment_method) + "\n" +
    "ارسال: " + shippingStatusLabel(order.shipping_status) + "\n" +
    "مبلغ: " + money(order.total) + "\n" +
    "کد پیگیری: " + (order.tracking_code ?? "-") + "\n" +
    "شرکت ارسال: " + (order.shipping_carrier ?? "-") + "\n" +
    "لینک پیگیری: " + (order.tracking_url ?? "-") + "\n\n" +
    "اقلام:\n" + (itemLines.join("\n") || "—"),
    { reply_markup: orderActionsMarkup(order.order_code, order.status, order.payment_status, order.shipping_status, order.payment_method) }
  );
}

async function showReport(chatId: number | string) {
  const supabase = await getSupabase();
  const rows: any[] = [];
  const pageSize = 1000;
  for (let page = 0; page < 25; page++) {
    const from = page * pageSize;
    const { data, error } = await supabase
      .from("orders")
      .select("id,total,status,payment_status,shipping_status")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
  }
  let registeredSales = 0;
  let paidSales = 0;
  let paidCount = 0;
  let pending = 0;
  let cancelled = 0;
  let delivered = 0;

  for (const o of rows as any[]) {
    const total = Number(o.total ?? 0);
    if (o.status === "cancelled") {
      cancelled++;
      continue;
    }
    registeredSales += total;
    if (["paid", "partially_refunded", "refunded"].includes(String(o.payment_status ?? ""))) {
      paidSales += total;
      paidCount++;
    }
    if (o.status === "pending") pending++;
    if (o.status === "delivered") delivered++;
  }

  await sendText(
    chatId,
    "📊 گزارش فروش\n\n" +
    "سفارش‌های غیرلغوشده: " + (rows as any[]).filter((o) => o.status !== "cancelled").length + "\n" +
    "فروش ثبت‌شده: " + money(registeredSales) + "\n" +
    "پرداخت قطعی/عودت‌شده: " + money(paidSales) + "\n" +
    "تعداد پرداخت‌های قطعی/عودت‌شده: " + paidCount + "\n" +
    "در انتظار: " + pending + "\n" +
    "تحویل‌شده: " + delivered + "\n" +
    "لغوشده: " + cancelled,
    { reply_markup: backMenuMarkup() }
  );
}

async function showServiceRequests(chatId: number | string) {
  const supabase = await getSupabase();
  const { data: cancels, error: cancelError } = await supabase
    .from("order_action_requests")
    .select("id,order_id,reason,status,refund_status,created_at")
    .eq("request_type","cancel")
    .in("status",["pending","approved"])
    .order("created_at",{ascending:false})
    .limit(50);
  if (cancelError) throw cancelError;

  const { data: returns, error: returnError } = await supabase
    .from("order_return_requests")
    .select("id,order_id,order_item_id,quantity,reason,details,status,refund_status,refund_amount,created_at")
    .in("status",["pending","approved","received"])
    .order("created_at",{ascending:false})
    .limit(10);
  if (returnError) throw returnError;

  const cancelRows:any[] = (cancels ?? []).filter((r:any) => r.status==="pending" || (r.status==="approved" && r.refund_status==="pending"));
  const returnRows:any[] = returns ?? [];

  if (!cancelRows.length && !returnRows.length) {
    await sendText(chatId,"🔄 درخواست باز لغو یا مرجوعی وجود ندارد.",{reply_markup:backMenuMarkup()});
    return;
  }

  await sendText(chatId,
    "🔄 درخواست‌های مشتری\n\n" +
    "❌ لغوهای در انتظار: " + cancelRows.length + "\n" +
    "↩️ مرجوعی‌های باز: " + returnRows.length,
    {reply_markup:backMenuMarkup()}
  );

  for (const r of cancelRows) {
    const { data: order, error } = await supabase.from("orders")
      .select("order_code,status,payment_status,payment_method,total,shipping_status")
      .eq("id",r.order_id).maybeSingle();
    if (error) throw error;

    const cancelButtons:any[]=[];
    if (r.status==="pending") {
      cancelButtons.push([
        {text:"✅ تأیید لغو",callback_data:"cancel_request:"+r.id+":approve"},
        {text:"❌ رد درخواست",callback_data:"cancel_request:"+r.id+":reject"}
      ]);
    } else if (r.status==="approved" && r.refund_status==="pending" && order?.payment_method!=="online") {
      cancelButtons.push([{text:"💰 ثبت عودت وجه دستی",callback_data:"cancel_request:"+r.id+":refund"}]);
    } else if (r.status==="approved" && r.refund_status==="pending" && order?.payment_method==="online") {
      cancelButtons.push([{text:"⏳ عودت آنلاین در حال پردازش",callback_data:"noop"}]);
    }

    await sendText(chatId,
      "❌ درخواست لغو\n\n" +
      "سفارش: " + (order?.order_code ?? r.order_id) + "\n" +
      "وضعیت درخواست: " + (r.status==="approved" ? "تأیید شده" : "در انتظار بررسی") + "\n" +
      "وضعیت سفارش: " + orderStatusLabel(order?.status) + "\n" +
      "پرداخت: " + paymentStatusLabel(order?.payment_status) + "\n" +
      "روش پرداخت: " + paymentMethodLabel(order?.payment_method) + "\n" +
      "مبلغ: " + money(order?.total) + "\n" +
      "وضعیت عودت: " + (r.refund_status==="pending" ? "در انتظار عودت" : "—") + "\n" +
      "دلیل: " + r.reason,
      {reply_markup:cancelButtons.length ? {inline_keyboard:cancelButtons} : backMenuMarkup()}
    );
  }

  for (const r of returnRows) {
    const { data: order, error: orderError } = await supabase.from("orders")
      .select("order_code,status,payment_status,payment_method,shipping_status,total")
      .eq("id",r.order_id).maybeSingle();
    if (orderError) throw orderError;
    const { data: item, error: itemError } = await supabase.from("order_items")
      .select("product_name,sku,quantity,unit_price,line_total,variant")
      .eq("id",r.order_item_id).maybeSingle();
    if (itemError) throw itemError;

    const buttons:any[]=[];
    if (r.status==="pending") {
      buttons.push([
        {text:"✅ تأیید مرجوعی",callback_data:"return_request:"+r.id+":approve"},
        {text:"❌ رد",callback_data:"return_request:"+r.id+":reject"}
      ]);
    } else if (r.status==="approved") {
      buttons.push([{text:"📦 کالا دریافت شد",callback_data:"return_request:"+r.id+":received"}]);
    } else if (r.status==="received" && r.refund_status==="pending") {
      buttons.push([{text:"💰 ثبت عودت وجه",callback_data:"return_request:"+r.id+":refund"}]);
    }

    await sendText(chatId,
      "↩️ درخواست مرجوعی\n\n" +
      "سفارش: " + (order?.order_code ?? r.order_id) + "\n" +
      "محصول: " + (item?.product_name ?? r.order_item_id) + "\n" +
      "تعداد: " + r.quantity + "\n" +
      "وضعیت درخواست: " + r.status + "\n" +
      "پرداخت: " + paymentStatusLabel(order?.payment_status) + "\n" +
      "روش پرداخت: " + paymentMethodLabel(order?.payment_method) + "\n" +
      "مبلغ عودت محاسبه‌شده: " + money(r.refund_amount) + "\n" +
      "دلیل: " + r.reason +
      (r.details ? "\nتوضیحات: " + r.details : ""),
      {reply_markup: buttons.length ? {inline_keyboard:buttons} : backMenuMarkup()}
    );
  }
}

async function showInactiveProducts(chatId: number | string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("products")
    .select("code,name,price")
    .eq("is_active", false)
    .order("name")
    .limit(20);

  if (error) throw error;

  if (!data?.length) {
    await sendText(chatId, "✅ محصول غیرفعالی وجود ندارد.", { reply_markup: backMenuMarkup() });
    return;
  }

  const rows = (data as any[]).map((p: any) => [{
    text: "✅ فعال‌سازی " + p.code + " — " + String(p.name).slice(0, 28),
    callback_data: "product_toggle:" + p.code + ":1",
  }]);
  rows.push([{ text: "⬅️ مدیریت محصولات", callback_data: "products_menu" }]);
  rows.push([{ text: "⬅️ منوی اصلی", callback_data: "menu" }]);

  await sendText(
    chatId,
    "🛑 محصولات غیرفعال:\n\n" +
    (data as any[]).map((p: any) => "• " + p.code + " — " + p.name + " — " + money(p.price)).join("\n") +
    "\n\nبرای فعال‌سازی، روی محصول بزن.",
    { reply_markup: { inline_keyboard: rows } }
  );
}


function forceReplyMarkup() {
  return { force_reply: true, input_field_placeholder: "اینجا وارد کنید" };
}

function reviewActionsMarkup(review: any, backFilter = "pending") {
  const rows: any[] = [];

  if (review.approved) {
    rows.push([{ text: "⛔ برداشتن تأیید", callback_data: "review_unapprove:" + review.id }]);
  } else {
    rows.push([{ text: "✅ تأیید انتشار", callback_data: "review_approve:" + review.id }]);
  }

  rows.push([{ text: "🗑 رد / حذف نظر", callback_data: "review_delete:" + review.id }]);
  rows.push([{ text: "⬅️ نظرات", callback_data: "reviews:" + backFilter }]);

  return { inline_keyboard: rows };
}

function reviewFilterMarkup(active = "pending") {
  return {
    inline_keyboard: [
      [
        { text: active === "pending" ? "🕐 در انتظار ✅" : "🕐 در انتظار", callback_data: "reviews:pending" },
        { text: active === "approved" ? "✅ تأییدشده ✅" : "✅ تأییدشده", callback_data: "reviews:approved" },
      ],
      [
        { text: active === "all" ? "📋 همه ✅" : "📋 همه", callback_data: "reviews:all" },
      ],
      [{ text: "🔄 تازه‌سازی", callback_data: "reviews:" + active }],
      [{ text: "⬅️ منوی اصلی", callback_data: "menu" }],
    ],
  };
}

async function showReviews(chatId: number | string, filter: "pending" | "approved" | "all" = "pending") {
  const supabase = await getSupabase();

  const counts = await Promise.all([
    supabase.from("product_reviews").select("id", { count: "exact", head: true }),
    supabase.from("product_reviews").select("id", { count: "exact", head: true }).eq("approved", false),
    supabase.from("product_reviews").select("id", { count: "exact", head: true }).eq("approved", true),
  ]);
  for (const result of counts) {
    if (result.error) throw result.error;
  }

  let query = supabase
    .from("product_reviews")
    .select("id,product_id,author_name,rating,comment,approved,created_at,updated_at")
    .order("created_at", { ascending: false })
    .limit(30);

  if (filter === "pending") query = query.eq("approved", false);
  if (filter === "approved") query = query.eq("approved", true);

  const { data, error } = await query;
  if (error) throw error;

  const reviews = data ?? [];
  const productIds = Array.from(new Set(reviews.map((r: any) => r.product_id).filter(Boolean)));
  const productMap = new Map<string, any>();

  if (productIds.length) {
    const { data: products, error: productsError } = await supabase
      .from("products")
      .select("id,code,name")
      .in("id", productIds);
    if (productsError) throw productsError;
    for (const p of products ?? []) productMap.set(String(p.id), p);
  }

  const title =
    filter === "pending" ? "🕐 نظرات در انتظار تأیید" :
    filter === "approved" ? "✅ نظرات تأییدشده" :
    "📋 همه نظرات";

  if (!reviews.length) {
    await sendText(
      chatId,
      "⭐ مدیریت نظرات محصولات\n\n" +
      "کل: " + String(counts[0].count ?? 0) + "\n" +
      "در انتظار: " + String(counts[1].count ?? 0) + "\n" +
      "تأییدشده: " + String(counts[2].count ?? 0) + "\n\n" +
      title + "\nموردی برای نمایش نیست.",
      { reply_markup: reviewFilterMarkup(filter) }
    );
    return;
  }

  const rows = reviews.map((r: any) => {
    const p = productMap.get(String(r.product_id));
    const mark = r.approved ? "✅" : "🕐";
    const productLabel = p
      ? String(p.code) + " — " + String(p.name).slice(0, 28)
      : "محصول حذف‌شده";
    const author = String(r.author_name ?? "مشتری").slice(0, 20);
    return [{
      text: mark + " " + productLabel + " • " + author,
      callback_data: "review:" + r.id + ":" + filter,
    }];
  });

  await sendText(
    chatId,
    "⭐ مدیریت نظرات محصولات\n\n" +
    "کل: " + String(counts[0].count ?? 0) + "\n" +
    "در انتظار: " + String(counts[1].count ?? 0) + "\n" +
    "تأییدشده: " + String(counts[2].count ?? 0) + "\n\n" +
    title + "\n" +
    "۳۰ مورد آخر نمایش داده می‌شود. برای باز کردن نظر روی آن بزن.",
    {
      reply_markup: {
        inline_keyboard: [
          ...rows,
          ...reviewFilterMarkup(filter).inline_keyboard,
        ],
      },
    }
  );
}

async function showReview(chatId: number | string, reviewId: string, backFilter = "pending") {
  const supabase = await getSupabase();

  const { data: review, error } = await supabase
    .from("product_reviews")
    .select("id,product_id,author_name,rating,comment,approved,created_at,updated_at")
    .eq("id", reviewId)
    .maybeSingle();
  if (error) throw error;

  if (!review) {
    await sendText(chatId, "این نظر دیگر وجود ندارد.", {
      reply_markup: { inline_keyboard: [[{ text: "⬅️ نظرات", callback_data: "reviews:" + backFilter }]] }
    });
    return;
  }

  const { data: product, error: productError } = await supabase
    .from("products")
    .select("code,name")
    .eq("id", review.product_id)
    .maybeSingle();
  if (productError) throw productError;

  const rating = Math.max(0, Math.min(5, Number(review.rating)));
  const stars = "★".repeat(rating) + "☆".repeat(5 - rating);

  await sendText(
    chatId,
    "⭐ جزئیات نظر\n\n" +
    "محصول: " + (product?.code ?? "—") + " — " + (product?.name ?? "محصول حذف‌شده") + "\n" +
    "نام: " + (review.author_name ?? "مشتری") + "\n" +
    "امتیاز: " + stars + " (" + String(review.rating) + "/5)\n" +
    "وضعیت: " + (review.approved ? "تأییدشده ✅" : "در انتظار تأیید 🕐") + "\n" +
    "تاریخ: " + orderDate(review.created_at) + "\n\n" +
    "متن نظر:\n" + String(review.comment ?? "—").slice(0, 3500),
    { reply_markup: reviewActionsMarkup(review, backFilter) }
  );
}

function productActionsMarkup(code: string, isActive: boolean) {
  return {
    inline_keyboard: [
      [
        { text: isActive ? "⛔ غیرفعال کردن" : "✅ فعال کردن", callback_data: "product_toggle:" + code + ":" + (isActive ? "0" : "1") },
        { text: "💰 تغییر قیمت", callback_data: "product_price:" + code },
      ],
      [{ text: "🔎 جستجوی دوباره", callback_data: "product_search" }],
      [{ text: "⬅️ منوی اصلی", callback_data: "menu" }],
    ],
  };
}

async function showProductsMenu(chatId: number | string) {
  await sendText(chatId, "🧰 مدیریت محصولات\n\nیکی را انتخاب کن:", {
    reply_markup: {
      inline_keyboard: [
        [{ text: "🔎 جستجوی محصول", callback_data: "product_search" }],
        [{ text: "💰 تغییر قیمت", callback_data: "price_help" }],
        [{ text: "✅/❌ تغییر وضعیت", callback_data: "status_help" }],
        [{ text: "🛑 محصولات غیرفعال", callback_data: "inactive" }],
        [{ text: "⬅️ منوی اصلی", callback_data: "menu" }],
      ],
    },
  });
}

async function searchProducts(chatId: number | string, query: string) {
  const q = query.trim();
  if (!q) {
    await sendText(chatId, "عبارت جستجو خالی است.", { reply_markup: mainMenuMarkup() });
    return;
  }

  const supabase = await getSupabase();
  const qNorm = escapeIlike(q.replace(/[يى]/g, "ی").replace(/ك/g, "ک"));
  const qCode = normalizeCode(q);
  const exact = await supabase.from("products")
    .select("name,code,brand,category_name,price,is_active")
    .eq("code", qCode).maybeSingle();
  if (exact.error) throw exact.error;

  let data: any[] = exact.data ? [exact.data] : [];
  if (!data.length && qNorm) {
    const byName = await supabase.from("products")
      .select("name,code,brand,category_name,price,is_active")
      .ilike("name", "%" + qNorm + "%")
      .order("name")
      .limit(10);
    if (byName.error) throw byName.error;
    data = byName.data ?? [];
  }
  if (!data.length && qNorm) {
    const byBrand = await supabase.from("products")
      .select("name,code,brand,category_name,price,is_active")
      .ilike("brand", "%" + qNorm + "%")
      .order("name")
      .limit(10);
    if (byBrand.error) throw byBrand.error;
    data = byBrand.data ?? [];
  }

  if (!data.length) {
    await sendText(chatId, "محصولی برای «" + q + "» پیدا نشد.", {
      reply_markup: { inline_keyboard: [
        [{ text: "🔎 جستجوی دوباره", callback_data: "product_search" }],
        [{ text: "⬅️ منوی اصلی", callback_data: "menu" }],
      ] },
    });
    return;
  }

  const rows = data.map((p: any) => [{
    text: (p.is_active ? "✅ " : "⛔ ") + p.code + " — " + String(p.name).slice(0, 35),
    callback_data: safeCallbackData("product:", p.code),
  }]);
  rows.push([{ text: "⬅️ مدیریت محصولات", callback_data: "products_menu" }]);

  await sendText(chatId, "🔎 نتایج «" + q + "»\nتعداد: " + data.length, {
    reply_markup: { inline_keyboard: rows },
  });
}

async function showProduct(chatId: number | string, rawCode: string) {
  const code = normalizeCode(rawCode);
  const supabase = await getSupabase();
  const { data, error } = await supabase.from("products")
    .select("name,code,brand,category_name,price,base_price,is_active,variants")
    .eq("code", code).maybeSingle();
  if (error) throw error;

  if (!data) {
    await sendText(chatId, "محصول پیدا نشد: " + code, {
      reply_markup: { inline_keyboard: [[{ text: "⬅️ محصولات", callback_data: "products_menu" }]] },
    });
    return;
  }

  const variantsPreview = data.variants ? JSON.stringify(data.variants).slice(0, 1200) : "—";
  await sendText(chatId,
    truncateTelegram(
      "🧰 محصول\n\n" +
      "نام: " + data.name + "\n" +
      "کد: " + data.code + "\n" +
      "برند: " + (data.brand ?? "-") + "\n" +
      "دسته: " + (data.category_name ?? "-") + "\n" +
      "قیمت: " + money(data.price) + "\n" +
      "قیمت پایه: " + money(data.base_price) + "\n" +
      "وضعیت: " + (data.is_active ? "فعال ✅" : "غیرفعال ⛔") + "\n" +
      "تنوع: " + variantsPreview
    ),
    { reply_markup: productActionsMarkup(data.code, Boolean(data.is_active)) }
  );
}

async function showCategories(chatId: number | string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.from("categories")
    .select("name,slug,is_active,sort_order")
    .order("sort_order").order("name");
  if (error) throw error;

  const rows: any[] = [];
  for (const c of (data ?? []).filter((x: any) => x.is_active)) {
    const result = await supabase.from("products")
      .select("id", { count: "exact", head: true })
      .eq("category_name", c.name).eq("is_active", true);
    if (result.error) throw result.error;
    rows.push([{ text: "🗂 " + c.name + " (" + String(result.count ?? 0) + ")", callback_data: safeCallbackData("category:", c.slug) }]);
  }
  rows.push([{ text: "⬅️ منوی اصلی", callback_data: "menu" }]);

  await sendText(chatId, "🗂 دسته‌بندی‌های فعال", { reply_markup: { inline_keyboard: rows } });
}

async function showCategory(chatId: number | string, slug: string) {
  const supabase = await getSupabase();
  const { data: cat, error: catError } = await supabase.from("categories")
    .select("name").eq("slug", slug).maybeSingle();
  if (catError) throw catError;
  if (!cat) throw new Error("دسته‌بندی پیدا نشد.");

  const { data, error } = await supabase.from("products")
    .select("code,name,price,is_active").eq("category_name", cat.name).eq("is_active", true)
    .order("name").limit(20);
  if (error) throw error;

  const rows = (data ?? []).map((p: any) => [{
    text: (p.is_active ? "✅ " : "⛔ ") + p.code + " — " + String(p.name).slice(0, 32),
    callback_data: safeCallbackData("product:", p.code),
  }]);
  rows.push([{ text: "⬅️ دسته‌بندی‌ها", callback_data: "categories" }]);

  await sendText(chatId, "🗂 " + cat.name + "\nمحصولات: " + (data?.length ?? 0) + " مورد", {
    reply_markup: { inline_keyboard: rows },
  });
}

function siteContentMarkup(rows: any[]) {
  const out: any[] = [];
  for (const x of rows) {
    if (isSensitiveSiteContentKey(x.section_key)) continue;
    out.push([{ text: (x.is_active ? "✅ " : "⛔ ") + (x.title || x.section_key), callback_data: safeCallbackData("site_view:", x.section_key) }]);
  }
  out.push([{ text: "⬅️ منوی اصلی", callback_data: "menu" }]);
  return { inline_keyboard: out };
}

async function showSiteContent(chatId: number | string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.from("site_content")
    .select("section_key,title,is_active,updated_at").order("section_key");
  if (error) throw error;
  if (!data?.length) {
    await sendText(chatId, "⚙️ هیچ تنظیم محتوایی برای سایت ثبت نشده است.", { reply_markup: backMenuMarkup() });
    return;
  }

  const text =
    "⚙️ تنظیمات سایت\n\n" +
    "از اینجا بخش‌های محتوایی قابل مدیریت را انتخاب کن. بخش‌های حساس مثل پرداخت و AI فقط از مسیرهای امن پنل ادمین مدیریت می‌شوند.";
  await sendText(chatId, text, { reply_markup: siteContentMarkup(data) });
}

async function showSiteContentItem(chatId: number | string, key: string) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.from("site_content")
    .select("section_key,title,is_active,payload,updated_at")
    .eq("section_key", key)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    await sendText(chatId, "بخش پیدا نشد: " + key, { reply_markup: backMenuMarkup() });
    return;
  }

  const payloadKeys = data.payload && typeof data.payload === "object"
    ? Object.keys(data.payload).slice(0, 12)
    : [];

  const preview = payloadKeys.length
    ? "\nفیلدهای اصلی: " + payloadKeys.join("، ")
    : "";

  await sendText(
    chatId,
    "⚙️ " + (data.title || data.section_key) + "\n\n" +
    "کلید: " + data.section_key + "\n" +
    "وضعیت: " + (data.is_active ? "فعال ✅" : "غیرفعال ⛔") +
    "\nآخرین تغییر: " + orderDate(data.updated_at) + preview,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "✏️ تغییر عنوان", callback_data: "site_title:" + data.section_key }],
          [{ text: data.is_active ? "⛔ غیرفعال کردن" : "✅ فعال کردن", callback_data: "site_toggle:" + data.section_key }],
          [{ text: "⬅️ تنظیمات سایت", callback_data: "site_content" }]
        ]
      }
    }
  );
}

async function handleReplyMessage(msg: any) {
  // Reply-driven admin actions must be authorized before parsing or mutating any state.
  if (!isAdmin(msg.chat?.id)) return false;

  const replyText = String(msg.reply_to_message?.text ?? "");
  const text = String(msg.text ?? "").trim();
  if (!replyText || !text) return false;

  if (replyText.startsWith("🔎 جستجوی محصول")) {
    await searchProducts(msg.chat.id, text);
    return true;
  }

  if (replyText.startsWith("✏️ تغییر عنوان سایت")) {
    const lines = replyText.split("\n");
    const key = (lines.find((line) => line.startsWith("بخش:")) || "").replace("بخش:", "").trim();
    const title = text.trim();
    if (!key || !title) {
      await sendText(msg.chat.id, "عنوان معتبر وارد کن.");
      return true;
    }
    if (isSensitiveSiteContentKey(key)) {
      await sendText(msg.chat.id, "⛔ این بخش حساس است و از طریق ربات قابل ویرایش نیست.");
      return true;
    }
    if (title.length > 160) {
      await sendText(msg.chat.id, "عنوان خیلی طولانی است؛ حداکثر ۱۶۰ کاراکتر.");
      return true;
    }
    const supabase = await getSupabase();
    const { data, error } = await supabase.from("site_content")
      .update({ title, updated_at: new Date().toISOString() })
      .eq("section_key", key)
      .select("section_key,title,is_active")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      await sendText(msg.chat.id, "بخش پیدا نشد: " + key);
      return true;
    }
    await recordTelegramAudit("telegram_site_title_update", "site_content", data.section_key, {
      section_key: data.section_key, title_after: data.title, actor_ref: String(msg.chat.id),
    });
    await sendText(
      msg.chat.id,
      "✅ عنوان «" + data.section_key + "» به‌روزرسانی شد.\nعنوان جدید: " + data.title,
      { reply_markup: { inline_keyboard: [[{ text: "⚙️ مشاهده بخش", callback_data: "site_view:" + data.section_key }],[{ text: "⬅️ تنظیمات سایت", callback_data: "site_content" }]] } }
    );
    return true;
  }

  if (replyText.startsWith("📦 ثبت کد مرسوله")) {
    const match = replyText.match(/سفارش:\s*([^\n]+)/);
    const orderCode = match?.[1]?.trim();
    const trackingCode = text.trim();
    if (!orderCode) {
      await sendText(msg.chat.id, "سفارش مشخص نشد.");
      return true;
    }
    if (!trackingCode) {
      await sendText(msg.chat.id, "کد مرسوله خالی است؛ دوباره بفرست.", { reply_markup: forceReplyMarkup() });
      return true;
    }
    if (trackingCode.length > 120) {
      await sendText(msg.chat.id, "کد مرسوله بیش از حد طولانی است؛ حداکثر ۱۲۰ کاراکتر.");
      return true;
    }
    await sendText(msg.chat.id,
      "🔗 لینک پیگیری\nسفارش: " + orderCode + "\nکد مرسوله: " + trackingCode +
      "\n\nلینک کامل پیگیری مرسوله را بفرست (الزامی است):",
      { reply_markup: forceReplyMarkup() });
    return true;
  }

  if (replyText.startsWith("🔗 لینک پیگیری")) {
    const lines = replyText.split("\n");
    const orderCode = (lines.find((line) => line.startsWith("سفارش:")) || "").replace("سفارش:", "").trim();
    const trackingCode = (lines.find((line) => line.startsWith("کد مرسوله:")) || "").replace("کد مرسوله:", "").trim();
    const trackingUrl = text.trim();
    if (!orderCode || !trackingCode) {
      await sendText(msg.chat.id, "اطلاعات مرحله قبل پیدا نشد. دوباره از «ثبت کد مرسوله» شروع کن.");
      return true;
    }
    if (!trackingUrl) {
      await sendText(msg.chat.id, "لینک پیگیری نمی‌تواند خالی باشد؛ لینک کامل مرسوله را بفرست.", { reply_markup: forceReplyMarkup() });
      return true;
    }
    if (!/^https?:\/\//i.test(trackingUrl)) {
      await sendText(msg.chat.id, "لینک باید با http:// یا https:// شروع شود. دوباره بفرست.", { reply_markup: forceReplyMarkup() });
      return true;
    }
    if (trackingUrl.length > 500) {
      await sendText(msg.chat.id, "لینک پیگیری بیش از حد طولانی است؛ حداکثر ۵۰۰ کاراکتر.");
      return true;
    }
    await sendText(msg.chat.id,
      "🚚 شرکت ارسال\nسفارش: " + orderCode + "\nکد مرسوله: " + trackingCode +
      "\nلینک: " + trackingUrl +
      "\n\nنام شرکت ارسال را بفرست (مثلاً پست، تیپاکس، چاپار). این مورد الزامی است:",
      { reply_markup: forceReplyMarkup() });
    return true;
  }

  if (replyText.startsWith("🚚 شرکت ارسال")) {
    const lines = replyText.split("\n");
    const orderCode = (lines.find((line) => line.startsWith("سفارش:")) || "").replace("سفارش:", "").trim();
    const trackingCode = (lines.find((line) => line.startsWith("کد مرسوله:")) || "").replace("کد مرسوله:", "").trim();
    const trackingUrl = (lines.find((line) => line.startsWith("لینک:")) || "").replace("لینک:", "").trim();
    const carrier = text.trim();
    if (!carrier) {
      await sendText(msg.chat.id, "نام شرکت ارسال نمی‌تواند خالی باشد؛ مثلاً پست، تیپاکس یا چاپار را بفرست.", { reply_markup: forceReplyMarkup() });
      return true;
    }
    if (carrier.length > 80) {
      await sendText(msg.chat.id, "نام شرکت ارسال بیش از حد طولانی است؛ حداکثر ۸۰ کاراکتر.");
      return true;
    }

    if (!orderCode || !trackingCode) {
      await sendText(msg.chat.id, "اطلاعات مرحله قبل پیدا نشد. دوباره از «ثبت کد مرسوله» شروع کن.");
      return true;
    }

    const supabase = await getSupabase();
    const { data: saved, error } = await supabase.rpc("azim_telegram_set_tracking", {
      p_order_code: orderCode,
      p_tracking_code: trackingCode,
      p_tracking_url: trackingUrl || null,
      p_shipping_carrier: carrier || null,
      p_actor_ref: String(msg.chat.id),
    });

    if (error) throw error;

    await sendText(msg.chat.id,
      "✅ اطلاعات مرسوله ثبت شد.\n\n" +
      "سفارش: " + saved.order_code + "\n" +
      "وضعیت سفارش: " + saved.status + "\n" +
      "وضعیت ارسال: " + saved.shipping_status + "\n" +
      "شرکت ارسال: " + (saved.shipping_carrier || "—") + "\n" +
      "کد مرسوله: " + (saved.tracking_code || "—") + "\n" +
      "لینک پیگیری: " + (saved.tracking_url || "—") + "\n\n" +
      "اطلاعات مرسوله در صفحه پیگیری سفارش مشتری ثبت شد.\n" +
      "🔗 لینک پیگیری مشتری:\n" +
      PUBLIC_SITE_URL + "/order-status.html?code=" + encodeURIComponent(saved.order_code),
      { reply_markup: orderActionsMarkup(
        saved.order_code,
        saved.status,
        saved.payment_status,
        saved.shipping_status,
        saved.payment_method
      ) }
    );
    return true;
  }

  if (replyText.startsWith("💰 قیمت جدید محصول")) {
    const match = replyText.match(/کد:\s*(\S+)/);
    const raw = normalizePriceText(text);
    if (!match) return false;
    const code = normalizeCode(match[1]);
    if (!/^\d+$/.test(raw)) {
      await sendText(msg.chat.id, "قیمت باید فقط عدد باشد.");
      return true;
    }
    const supabase = await getSupabase();
    const { data, error } = await supabase.from("products")
      .update({ price: Number(raw), updated_at: new Date().toISOString() })
      .eq("code", code).select("name,code,price,is_active").maybeSingle();
    if (error) throw error;
    if (!data) {
      await sendText(msg.chat.id, "محصول پیدا نشد: " + code);
      return true;
    }
    await recordTelegramAudit("telegram_product_price_update", "products", String(data.code), {
      code: data.code, name: data.name, price: data.price, actor_ref: String(msg.chat.id),
    });
    await sendText(msg.chat.id, "✅ قیمت «" + data.name + "» به " + money(data.price) + " تغییر کرد.", {
      reply_markup: productActionsMarkup(data.code, Boolean(data.is_active)),
    });
    return true;
  }

  if (replyText.startsWith("✅ تغییر وضعیت محصول")) {
    const parts = text.split(/\s+/);
    if (parts.length !== 2 || !["فعال","غیرفعال","فعال‌سازی","غیرفعال‌سازی"].includes(parts[1])) {
      await sendText(msg.chat.id, "فرمت درست: CODE فعال یا CODE غیرفعال");
      return true;
    }
    const code = normalizeCode(parts[0]);
    const active = parts[1] === "فعال" || parts[1] === "فعال‌سازی";
    const supabase = await getSupabase();
    const { data, error } = await supabase.from("products")
      .update({ is_active: active, updated_at: new Date().toISOString() })
      .eq("code", code).select("name,code,price,is_active").maybeSingle();
    if (error) throw error;
    if (!data) {
      await sendText(msg.chat.id, "محصول پیدا نشد: " + code);
      return true;
    }
    await recordTelegramAudit("telegram_product_status_update", "products", String(data.code), {
      code: data.code, name: data.name, is_active: data.is_active, actor_ref: String(msg.chat.id),
    });
    await sendText(msg.chat.id, "✅ محصول «" + data.name + "» " + (active ? "فعال" : "غیرفعال") + " شد.", {
      reply_markup: productActionsMarkup(data.code, Boolean(data.is_active)),
    });
    return true;
  }

  if (replyText.startsWith("💰 تغییر قیمت")) {
    const parts = normalizeDigits(text).replace(/[٬,،]/g, "").trim().split(/\s+/);
    if (parts.length !== 2 || !/^\d+$/.test(parts[1])) {
      await sendText(msg.chat.id, "فرمت درست: CODE AMOUNT");
      return true;
    }
    const code = normalizeCode(parts[0]);
    const supabase = await getSupabase();
    const { data, error } = await supabase.from("products")
      .update({ price: Number(parts[1]), updated_at: new Date().toISOString() })
      .eq("code", code).select("name,code,price,is_active").maybeSingle();
    if (error) throw error;
    if (!data) {
      await sendText(msg.chat.id, "محصول پیدا نشد: " + code);
      return true;
    }
    await recordTelegramAudit("telegram_product_price_update", "products", String(data.code), {
      code: data.code, name: data.name, price: data.price, actor_ref: String(msg.chat.id),
    });
    await sendText(msg.chat.id, "✅ قیمت «" + data.name + "» به " + money(data.price) + " تغییر کرد.", {
      reply_markup: productActionsMarkup(data.code, Boolean(data.is_active)),
    });
    return true;
  }

  if (replyText.startsWith("🛠 ویرایش تنظیمات استعلام:")) {
    const fieldMatch = replyText.match(/فیلد:\s*(inquiry_phone|inquiry_landline|inquiry_whatsapp|inquiry_telegram)/);
    if (!fieldMatch) return false;
    const field = fieldMatch[1] as "inquiry_phone" | "inquiry_landline" | "inquiry_whatsapp" | "inquiry_telegram";
    const result = await updateSiteModeField(field, text, msg.chat.id);
    if (!result.ok) {
      await sendText(msg.chat.id, "❌ " + result.error);
      return true;
    }
    await showSiteModeMenu(msg.chat.id, result.message);
    return true;
  }

  return false;
}

async function handleCallbackQuery(query: any) {
  const chatId = query.message?.chat?.id;
  if (chatId === undefined) return;
  const authorized = isAdmin(chatId);

  try {
    await telegram("answerCallbackQuery", { callback_query_id: query.id });
  } catch (error) {
    console.error("callback acknowledgement error:", error);
  }

  if (!authorized) {
    await sendText(chatId, "دسترسی مدیریتی برای این چت فعال نشده است.");
    return;
  }

  const data = String(query.data ?? "");

  if (data === "menu" || data === "help") {
    await sendText(chatId, "پنل مدیریت عظیم ابزار", { reply_markup: mainMenuMarkup() });
    return;
  }

  if (data === "products_menu") {
    await showProductsMenu(chatId);
    return;
  }

  if (data === "product_search") {
    await sendText(chatId, "🔎 جستجوی محصول\nکد یا نام محصول را بفرست:", { reply_markup: forceReplyMarkup() });
    return;
  }

  if (data === "categories") {
    await showCategories(chatId);
    return;
  }

  if (data.startsWith("category:")) {
    await showCategory(chatId, data.slice(9));
    return;
  }

  if (data === "site_content") {
    await showSiteContent(chatId);
    return;
  }

  if (data === "site_mode_menu") {
    await showSiteModeMenu(chatId);
    return;
  }

  if (data === "site_mode_set:shop" || data === "site_mode_set:inquiry") {
    const nextMode = data.endsWith(":inquiry") ? "inquiry" : "shop";
    const current = await getSiteMode();
    await saveSiteMode({ ...current, mode: nextMode }, chatId);
    await showSiteModeMenu(chatId, nextMode === "inquiry"
      ? "✅ سایت روی «حالت استعلامی» قرار گرفت.\nالان به‌جای سبد خرید، دکمه‌های استعلام به مشتری نمایش داده می‌شود."
      : "✅ سایت روی «حالت فروشگاهی» قرار گرفت.\nالان سبد خرید و ثبت سفارش عادی فعال است.");
    return;
  }

  if (data === "site_mode_toggle_prices") {
    const current = await getSiteMode();
    const nextShow = !current.show_prices_in_inquiry;
    await saveSiteMode({ ...current, show_prices_in_inquiry: nextShow }, chatId);
    await showSiteModeMenu(chatId, nextShow
      ? "✅ نمایش قیمت در حالت استعلامی روشن شد."
      : "✅ قیمت‌ها در حالت استعلامی مخفی شدند.");
    return;
  }

  if (data.startsWith("site_mode_edit:")) {
    const field = data.slice("site_mode_edit:".length);
    const meta: Record<string, { label: string; hint: string }> = {
      inquiry_phone: { label: "شماره موبایل فروش", hint: "مثال: 09122394597" },
      inquiry_landline: { label: "تلفن ثابت فروشگاه", hint: "مثال: 02155368240 (یا - برای مخفی کردن)" },
      inquiry_whatsapp: { label: "شماره یا لینک واتساپ", hint: "مثال: 09122394597 یا https://wa.me/989122394597 (یا - برای مخفی کردن)" },
      inquiry_telegram: { label: "آیدی یا لینک تلگرام", hint: "مثال: @azimabzar یا https://t.me/azimabzar (یا - برای مخفی کردن دکمه تلگرام)" },
    };
    const info = meta[field];
    if (!info) {
      await sendText(chatId, "فیلد نامعتبر است.");
      return;
    }
    await sendText(
      chatId,
      "🛠 ویرایش تنظیمات استعلام: " + info.label + "\nفیلد: " + field + "\n" + info.hint + "\n\nمقدار جدید را به همین پیام Reply کن:",
      { reply_markup: forceReplyMarkup() }
    );
    return;
  }

  if (data.startsWith("site_view:")) {
    const key = data.slice("site_view:".length);
    if (isSensitiveSiteContentKey(key)) {
      await sendText(chatId, "🔒 این بخش حساس فقط از مسیر امن پنل ادمین قابل مشاهده و مدیریت است.", { reply_markup: backMenuMarkup() });
      return;
    }
    await showSiteContentItem(chatId, key);
    return;
  }

  if (data.startsWith("site_title:")) {
    const key = data.slice("site_title:".length);
    if (isSensitiveSiteContentKey(key)) {
      await sendText(chatId, "🔒 این بخش حساس فقط از مسیر امن پنل ادمین قابل تغییر است.", { reply_markup: backMenuMarkup() });
      return;
    }
    const supabase = await getSupabase();
    const { data: row, error } = await supabase.from("site_content")
      .select("section_key,title")
      .eq("section_key", key)
      .maybeSingle();
    if (error) throw error;
    if (!row) {
      await sendText(chatId, "بخش پیدا نشد: " + key);
      return;
    }
    await sendText(
      chatId,
      "✏️ تغییر عنوان سایت\nبخش: " + row.section_key +
      "\nعنوان فعلی: " + (row.title || "—") +
      "\n\nعنوان جدید را بفرست:",
      { reply_markup: forceReplyMarkup() }
    );
    return;
  }

  if (data.startsWith("site_toggle:")) {
    const key = data.slice("site_toggle:".length);
    if (isSensitiveSiteContentKey(key)) {
      await sendText(chatId, "🔒 این بخش حساس فقط از مسیر امن پنل ادمین قابل تغییر است.", { reply_markup: backMenuMarkup() });
      return;
    }
    const supabase = await getSupabase();
    const { data: row, error: rowError } = await supabase.from("site_content")
      .select("section_key,title,is_active")
      .eq("section_key", key)
      .maybeSingle();
    if (rowError) throw rowError;
    if (!row) {
      await sendText(chatId, "بخش پیدا نشد: " + key);
      return;
    }
    const next = !Boolean(row.is_active);
    const { data: saved, error } = await supabase.from("site_content")
      .update({ is_active: next, updated_at: new Date().toISOString() })
      .eq("section_key", key)
      .select("section_key,title,is_active")
      .maybeSingle();
    if (error) throw error;

    await recordTelegramAudit("telegram_site_content_toggle", "site_content", saved.section_key, {
      section_key: saved.section_key, is_active: saved.is_active, actor_ref: String(chatId),
    });

    await sendText(
      chatId,
      "✅ وضعیت بخش «" + (saved.title || saved.section_key) + "» به «" +
      (saved.is_active ? "فعال" : "غیرفعال") + "» تغییر کرد.",
      { reply_markup: { inline_keyboard: [[{ text: "⚙️ مشاهده بخش", callback_data: "site_view:" + saved.section_key }],[{ text: "⬅️ تنظیمات سایت", callback_data: "site_content" }]] } }
    );
    return;
  }

  if (data.startsWith("product:")) {
    await showProduct(chatId, data.slice(8));
    return;
  }

  if (data.startsWith("product_toggle:")) {
    const [, rawCode, activeRaw] = data.split(":");
    const code = normalizeCode(rawCode);
    const active = activeRaw === "1";
    const supabase = await getSupabase();
    const { data: product, error } = await supabase.from("products")
      .update({ is_active: active, updated_at: new Date().toISOString() })
      .eq("code", code).select("name,code,price,is_active").maybeSingle();
    if (error) throw error;
    if (!product) throw new Error("محصول پیدا نشد: " + code);
    await recordTelegramAudit("telegram_product_status_update", "products", String(product.code), {
      code: product.code, name: product.name, is_active: product.is_active, actor_ref: String(chatId),
    });
    await sendText(chatId, "✅ محصول «" + product.name + "» " + (active ? "فعال" : "غیرفعال") + " شد.", {
      reply_markup: productActionsMarkup(product.code, Boolean(product.is_active)),
    });
    return;
  }

  if (data.startsWith("product_price:")) {
    const productCode = data.slice("product_price:".length);
    await sendText(chatId, "💰 قیمت جدید محصول\nکد: " + productCode + "\nمبلغ جدید را فقط به تومان بفرست:", {
      reply_markup: forceReplyMarkup(),
    });
    return;
  }

  if (data === "reviews") {
    await showReviews(chatId, "pending");
    return;
  }

  if (data === "reviews:pending" || data === "reviews:approved" || data === "reviews:all") {
    const rawFilter = data.slice("reviews:".length);
    const filter = rawFilter === "approved" ? "approved" : rawFilter === "all" ? "all" : "pending";
    await showReviews(chatId, filter);
    return;
  }

  if (data.startsWith("review:")) {
    const parts = data.split(":");
    const reviewId = parts[1];
    const backFilter = parts[2] === "approved" || parts[2] === "all" ? parts[2] : "pending";
    await showReview(chatId, reviewId, backFilter);
    return;
  }

  if (data.startsWith("review_approve:") || data.startsWith("review_unapprove:")) {
    const approve = data.startsWith("review_approve:");
    const prefix = approve ? "review_approve:" : "review_unapprove:";
    const reviewId = data.slice(prefix.length);
    const supabase = await getSupabase();

    const { data: saved, error } = await supabase
      .from("product_reviews")
      .update({ approved: approve, updated_at: new Date().toISOString() })
      .eq("id", reviewId)
      .select("id,product_id,author_name,rating,comment,approved,created_at,updated_at")
      .maybeSingle();
    if (error) throw error;
    if (!saved) {
      await sendText(chatId, "نظر پیدا نشد.", { reply_markup: { inline_keyboard: [[{ text: "⭐ نظرات", callback_data: "reviews" }]] } });
      return;
    }

    await recordTelegramAudit(
      approve ? "telegram_product_review_approve" : "telegram_product_review_unapprove",
      "product_reviews",
      String(saved.id),
      {
        product_id: saved.product_id,
        author_name: saved.author_name,
        rating: saved.rating,
        approved: saved.approved,
        actor_ref: String(chatId),
      }
    );

    await sendText(
      chatId,
      approve
        ? "✅ نظر «" + (saved.author_name ?? "مشتری") + "» تأیید شد و روی صفحه همان محصول قابل نمایش است."
        : "⛔ تأیید نظر برداشته شد و دیگر روی سایت نمایش داده نمی‌شود.",
      { reply_markup: reviewActionsMarkup(saved, approve ? "approved" : "pending") }
    );
    return;
  }

  if (data.startsWith("review_delete:")) {
    const reviewId = data.slice("review_delete:".length);
    const supabase = await getSupabase();

    const { data: review, error: loadError } = await supabase
      .from("product_reviews")
      .select("id,product_id,author_name,rating,comment")
      .eq("id", reviewId)
      .maybeSingle();
    if (loadError) throw loadError;
    if (!review) {
      await sendText(chatId, "این نظر قبلاً حذف شده است.", { reply_markup: { inline_keyboard: [[{ text: "⭐ نظرات", callback_data: "reviews" }]] } });
      return;
    }

    const { error: deleteError } = await supabase.from("product_reviews").delete().eq("id", reviewId);
    if (deleteError) throw deleteError;

    await recordTelegramAudit("telegram_product_review_delete", "product_reviews", String(review.id), {
      product_id: review.product_id,
      author_name: review.author_name,
      rating: review.rating,
      actor_ref: String(chatId),
    });

    await sendText(chatId, "🗑 نظر «" + (review.author_name ?? "مشتری") + "» حذف شد.", {
      reply_markup: { inline_keyboard: [
        [{ text: "⭐ نظرات در انتظار", callback_data: "reviews:pending" }],
        [{ text: "⬅️ منوی اصلی", callback_data: "menu" }],
      ] }
    });
    return;
  }

  if (data === "orders") {
    const result = await getOrdersMessage();
    await sendText(chatId, result.text, { reply_markup: result.markup });
    return;
  }

  if (data === "order_archive") {
    await showOrderArchive(chatId);
    return;
  }

  if (data === "completed_orders" || data.startsWith("completed_orders:")) {
    const completedPage = data.match(/^completed_orders(?::(\d+))?$/);
    if (completedPage) await showArchivedOrders(chatId, "completed", Number(completedPage[1] || 0));
    return;
  }

  if (data === "cancelled_orders" || data.startsWith("cancelled_orders:")) {
    const cancelledPage = data.match(/^cancelled_orders(?::(\d+))?$/);
    if (cancelledPage) await showArchivedOrders(chatId, "cancelled", Number(cancelledPage[1] || 0));
    return;
  }

  if (data.startsWith("restore_cancelled:")) {
    const orderCode = data.slice("restore_cancelled:".length);
    const supabase = await getSupabase();
    const { data: order, error } = await supabase.from("orders")
      .select("order_code,status,payment_status,payment_method,shipping_status,total")
      .eq("order_code", orderCode)
      .maybeSingle();
    if (error) throw error;
    if (!order) {
      await sendText(chatId, "سفارش پیدا نشد: " + orderCode);
      return;
    }
    if (order.status !== "cancelled") {
      await sendText(chatId, "این سفارش دیگر لغوشده نیست و بازگردانی لازم ندارد.", {
        reply_markup: { inline_keyboard: [[{ text: "📄 سفارش", callback_data: "order:" + order.order_code }]] }
      });
      return;
    }

    await sendText(
      chatId,
      "🔄 بازگردانی سفارش\n\n" +
      "سفارش: " + order.order_code + "\n" +
      "مبلغ: " + money(order.total) + "\n" +
      "پرداخت فعلی: " + paymentStatusLabel(order.payment_status) + "\n" +
      "روش پرداخت: " + paymentMethodLabel(order.payment_method) + "\n\n" +
      "سفارش به «در انتظار تأیید» برمی‌گردد و وضعیت ارسال «در انتظار ارسال» می‌شود.\n" +
      "اطلاعات مرسوله قبلی پاک می‌شود.\n\n" +
      "ادامه می‌دهی؟",
      { reply_markup: { inline_keyboard: [
        [{ text: "✅ تأیید بازگردانی", callback_data: "restore_cancelled_confirm:" + order.order_code }],
        [{ text: "❌ انصراف", callback_data: "order:" + order.order_code }]
      ]}}
    );
    return;
  }

  if (data.startsWith("restore_cancelled_confirm:")) {
    const orderCode = data.slice("restore_cancelled_confirm:".length);
    const supabase = await getSupabase();
    const { data: result, error } = await supabase.rpc("azim_telegram_restore_cancelled_order", {
      p_order_code: orderCode,
      p_actor_ref: String(chatId),
    });
    if (error) throw error;

    await sendText(
      chatId,
      "✅ سفارش بازگردانی شد.\n\n" +
      "سفارش: " + result.order_code + "\n" +
      "وضعیت سفارش: " + orderStatusLabel(result.status) + "\n" +
      "وضعیت ارسال: " + shippingStatusLabel(result.shipping_status) + "\n" +
      "وضعیت پرداخت: " + paymentStatusLabel(result.payment_status) + "\n" +
      "روش پرداخت: " + paymentMethodLabel(result.payment_method) +
      (result.payment_status === "cancelled" && result.payment_method === "online"
        ? "\n\n💳 پرداخت قبلی نهایی/بازگردانده شده است؛ برای پرداخت مجدد از صفحه پیگیری سفارش ادامه دهید."
        : ""),
      { reply_markup: orderActionsMarkup(
        result.order_code,
        result.status,
        result.payment_status,
        result.shipping_status,
        result.payment_method
      )}
    );
    return;
  }

  if (data === "service_requests") {
    await showServiceRequests(chatId);
    return;
  }

  if (data === "report") {
    await showReport(chatId);
    return;
  }

  if (data === "pingdb") {
    const supabase = await getSupabase();
    const { count, error } = await supabase
      .from("orders")
      .select("id", { count: "exact", head: true });
    if (error) throw error;
    await sendText(chatId, "🟢 دیتابیس وصل است. تعداد سفارش‌ها: " + String(count ?? 0), { reply_markup: backMenuMarkup() });
    return;
  }

  if (data === "inactive") {
    await showInactiveProducts(chatId);
    return;
  }

  if (data === "product_help") {
    await sendText(chatId, "🔎 جستجوی محصول\nکد یا نام محصول را بفرست:", { reply_markup: forceReplyMarkup() });
    return;
  }

  if (data === "price_help") {
    await sendText(chatId, "💰 تغییر قیمت\nکد و مبلغ را بفرست:\nCODE AMOUNT", { reply_markup: forceReplyMarkup() });
    return;
  }

  if (data === "status_help") {
    await sendText(chatId, "✅ تغییر وضعیت محصول\nفرمت: CODE فعال یا CODE غیرفعال", { reply_markup: forceReplyMarkup() });
    return;
  }


  if (data.startsWith("cancel_request:")) {
    const [, requestId, action] = data.split(":");
    const supabase = await getSupabase();
    const { data: result, error } = await supabase.rpc("azim_telegram_handle_cancel_request", {
      p_request_id: requestId, p_action: action, p_actor_ref: String(chatId)
    });
    if (error) throw error;

    if (action === "approve") {
      await sendText(
        chatId,
        "✅ لغو سفارش تأیید شد.\n\n" +
        "سفارش: " + result.order_code +
        (result.refund_status === "pending"
          ? "\n💰 درخواست عودت وجه نیز امن ثبت شد و منتظر تأیید واقعی درگاه است."
          : "\n💳 عودت وجه لازم نیست."),
        { reply_markup: { inline_keyboard: [
          [{ text: "⬅️ درخواست‌ها", callback_data: "service_requests" }],
          [{ text: "📄 سفارش", callback_data: "order:" + result.order_code }]
        ]}}
      );
      return;
    }

    if (action === "reject") {
      await sendText(chatId, "❌ درخواست لغو سفارش " + result.order_code + " رد شد.", {
        reply_markup: { inline_keyboard: [[{
          text: "🔄 درخواست‌ها", callback_data: "service_requests"
        }]]}
      });
      return;
    }

    if (action === "refund") {
      await sendText(
        chatId,
        "🟠 درخواست عودت وجه سفارش " + result.order_code + " ثبت/در حال پردازش است.\n\n" +
        "وضعیت «مسترد شده» فقط بعد از تأیید قطعی درگاه ثبت می‌شود.",
        { reply_markup: { inline_keyboard: [
          [{ text: "⬅️ درخواست‌ها", callback_data: "service_requests" }],
          [{ text: "📄 سفارش", callback_data: "order:" + result.order_code }]
        ]}}
      );
      return;
    }
  }

  if (data.startsWith("return_request:")) {
    const [, requestId, action] = data.split(":");
    const supabase = await getSupabase();
    const { data: result, error } = await supabase.rpc("azim_telegram_handle_return_request", {
      p_request_id: requestId, p_action: action, p_actor_ref: String(chatId)
    });
    if (error) throw error;

    if (action === "approve") {
      await sendText(
        chatId,
        "✅ مرجوعی سفارش " + result.order_code + " تأیید شد.\n\n" +
        (result.refund_status === "pending"
          ? "📦 بعد از دریافت کالا، عودت وجه از مسیر امن پرداخت انجام می‌شود."
          : "💳 عودت وجه لازم نیست."),
        { reply_markup: { inline_keyboard: [
          [{ text: "📦 کالا دریافت شد", callback_data: "return_request:" + requestId + ":received" }],
          [{ text: "📄 سفارش", callback_data: "order:" + result.order_code }]
        ]}}
      );
      return;
    }

    if (action === "reject") {
      await sendText(chatId, "❌ درخواست مرجوعی سفارش " + result.order_code + " رد شد.", {
        reply_markup: { inline_keyboard: [[{
          text: "🔄 درخواست‌ها", callback_data: "service_requests"
        }]]}
      });
      return;
    }

    if (action === "received") {
      if (result.refund_status === "pending") {
        await sendText(chatId, "📦 دریافت کالا ثبت شد. عودت وجه آماده ثبت است.", {
          reply_markup: { inline_keyboard: [
            [{ text: "💰 ثبت عودت وجه", callback_data: "return_request:" + requestId + ":refund" }],
            [{ text: "📄 سفارش", callback_data: "order:" + result.order_code }]
          ]}
        });
      } else {
        await sendText(chatId, "✅ دریافت کالا ثبت شد و درخواست بسته شد.", {
          reply_markup: { inline_keyboard: [
            [{ text: "📄 سفارش", callback_data: "order:" + result.order_code }]
          ]}
        });
      }
      return;
    }

    if (action === "refund") {
      await sendText(
        chatId,
        "🟠 عودت وجه مرجوعی سفارش " + result.order_code + " ثبت/در حال پردازش است.\n\n" +
        "وضعیت «مسترد شده» فقط بعد از تأیید قطعی درگاه ثبت می‌شود.",
        { reply_markup: { inline_keyboard: [
          [{ text: "📄 سفارش", callback_data: "order:" + result.order_code }],
          [{ text: "🔄 درخواست‌ها", callback_data: "service_requests" }]
        ]}}
      );
      return;
    }
  }

  if (data.startsWith("order_tracking:")) {
    const orderCode = data.slice("order_tracking:".length);
    const supabase = await getSupabase();
    const { data: order, error } = await supabase.from("orders")
      .select("order_code,status,shipping_status,payment_status,payment_method")
      .eq("order_code", orderCode)
      .maybeSingle();
    if (error) throw error;
    if (!order) {
      await sendText(chatId, "سفارش پیدا نشد: " + orderCode);
      return;
    }
    if (order.status === "cancelled" || order.status === "delivered") {
      await sendText(chatId, "این سفارش دیگر قابل ثبت یا ویرایش اطلاعات مرسوله نیست.");
      return;
    }
    const editableTrackingState =
      (order.status === "processing" && order.shipping_status === "packed") ||
      (order.status === "shipped" && order.shipping_status === "shipped");
    if (!editableTrackingState) {
      await sendText(chatId, "ابتدا سفارش را به «در حال آماده‌سازی» و ارسال را به «بسته‌بندی شده» برسان.");
      return;
    }
    if (order.payment_method === "online" && order.payment_status !== "paid") {
      await sendText(chatId, "⛔ این سفارش آنلاین هنوز پرداخت قطعی ندارد و قابل ثبت/ویرایش اطلاعات مرسوله نیست.");
      return;
    }
    await sendText(chatId,
      (order.status === "shipped" ? "✏️ ویرایش اطلاعات مرسوله" : "📦 ثبت کد مرسوله") +
      "\nسفارش: " + order.order_code +
      "\n\nکد مرسوله شرکت ارسال را بفرست:",
      { reply_markup: forceReplyMarkup() });
    return;
  }

  if (data === "noop") {
    await sendText(chatId, "ℹ️ وضعیت پرداخت آنلاین فقط با تأیید واقعی درگاه تغییر می‌کند؛ تغییر دستی وضعیت مالی مجاز نیست.", { reply_markup: backMenuMarkup() });
    return;
  }

  if (data.startsWith("online_refund:")) {
    const orderCode = data.slice("online_refund:".length);
    const supabase = await getSupabase();
    const { data: result, error } = await supabase.rpc("azim_telegram_request_online_refund", {
      p_order_code: orderCode,
      p_actor_ref: String(chatId),
      p_reason: "درخواست عودت وجه از پنل تلگرام ادمین",
    });
    if (error) throw error;

    await sendText(
      chatId,
      "🟠 درخواست عودت وجه ثبت شد.\n\n" +
      "سفارش: " + result.order_code + "\n" +
      "مبلغ درخواستی: " + money(result.amount) + "\n\n" +
      "تا وقتی خود درگاه عودت وجه را تأیید نکند، وضعیت پرداخت «مسترد شده» نمی‌شود.",
      { reply_markup: { inline_keyboard: [
        [{ text: "📄 سفارش", callback_data: "order:" + result.order_code }],
        [{ text: "🔄 درخواست‌ها", callback_data: "service_requests" }]
      ]}}
    );
    return;
  }

  if (data.startsWith("order:")) {
    await showOrder(chatId, data.slice(6));
    return;
  }

  if (data.startsWith("order_status:")) {
    const [, orderCode, nextStatus] = data.split(":");
    const supabase = await getSupabase();
    const { data: result, error } = await supabase.rpc("azim_telegram_transition_order", {
      p_order_code: orderCode, p_next_status: nextStatus, p_actor_ref: String(chatId)
    });
    if (error) throw error;

    await sendText(
      chatId,
      "✅ وضعیت سفارش " + result.order_code + " به «" + orderStatusLabel(result.status) + "» تغییر کرد." +
      (result.refund_requested ? "\n💰 درخواست عودت وجه نیز ثبت شد و فقط بعد از تأیید واقعی درگاه نهایی می‌شود." : ""),
      { reply_markup: orderActionsMarkup(
        result.order_code, result.status, result.payment_status,
        result.shipping_status, result.payment_method
      )}
    );
    return;
  }

  if (data.startsWith("order_payment:")) {
    const [, orderCode, nextPayment] = data.split(":");
    const supabase = await getSupabase();
    const { data: result, error } = await supabase.rpc("azim_telegram_set_offline_payment", {
      p_order_code: orderCode, p_next_payment: nextPayment, p_actor_ref: String(chatId)
    });
    if (error) throw error;

    await sendText(
      chatId,
      "✅ وضعیت پرداخت " + result.order_code + " به «" + paymentStatusLabel(result.payment_status) + "» تغییر کرد.",
      { reply_markup: orderActionsMarkup(
        result.order_code, result.status, result.payment_status,
        result.shipping_status, result.payment_method
      )}
    );
    return;
  }

  if (data.startsWith("order_shipping:")) {
    const [, orderCode, nextShipping] = data.split(":");

    // «تحویل به شرکت ارسال» نباید بدون اطلاعات مرسوله اجرا شود.
    // دکمه این مرحله به فرم ثبت کد/لینک/شرکت هدایت می‌شود و RPC ثبت مرسوله
    // در پایان، وضعیت سفارش و ارسال را اتمیک به shipped می‌برد.
    if (nextShipping === "shipped") {
      const supabase = await getSupabase();
      const { data: order, error } = await supabase.from("orders")
        .select("order_code,status,shipping_status,payment_status,payment_method")
        .eq("order_code", orderCode)
        .maybeSingle();
      if (error) throw error;
      if (!order) {
        await sendText(chatId, "سفارش پیدا نشد: " + orderCode);
        return;
      }
      if (order.status === "cancelled" || order.status === "delivered") {
        await sendText(chatId, "این سفارش دیگر قابل ارسال نیست.");
        return;
      }
      if (order.shipping_status !== "packed") {
        await sendText(chatId, "برای تحویل به شرکت ارسال، سفارش باید ابتدا «بسته‌بندی شده» باشد.");
        return;
      }
      if (order.payment_method === "online" && order.payment_status !== "paid") {
        await sendText(chatId, "⛔ سفارش آنلاین تا تأیید واقعی پرداخت قابل تحویل به شرکت ارسال نیست.");
        return;
      }
      await sendText(chatId,
        "📦 ثبت کد مرسوله\nسفارش: " + order.order_code +
        "\n\nکد مرسوله شرکت ارسال را بفرست:",
        { reply_markup: forceReplyMarkup() });
      return;
    }

    const supabase = await getSupabase();
    const { data: result, error } = await supabase.rpc("azim_telegram_transition_shipping", {
      p_order_code: orderCode, p_next_shipping: nextShipping, p_actor_ref: String(chatId)
    });
    if (error) throw error;

    await sendText(
      chatId,
      "✅ وضعیت ارسال " + result.order_code + " به «" + shippingStatusLabel(result.shipping_status) + "» تغییر کرد.",
      { reply_markup: orderActionsMarkup(
        result.order_code, result.status, result.payment_status,
        result.shipping_status, result.payment_method
      )}
    );
    return;
  }

  await sendText(chatId, "دکمه شناخته نشد.", { reply_markup: mainMenuMarkup() });
}

const DEFAULT_SITE_MODE = {
  mode: "shop",
  inquiry_phone: "09122394597",
  inquiry_landline: "02155368240",
  inquiry_whatsapp: "09122394597",
  inquiry_telegram: "",
  show_prices_in_inquiry: true,
};

function validateTgWhatsapp(raw: string): string | null {
  const v = String(raw || "").trim();
  if (!v || v === "-") return "";
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      if (u.protocol !== "https:") return null;
      const h = u.hostname.toLowerCase();
      if (h !== "wa.me" && h !== "api.whatsapp.com" && h !== "whatsapp.com") return null;
      return u.href;
    } catch { return null; }
  }
  const digits = normalizeDigits(v).replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  return normalizeDigits(v).replace(/[^\d+]/g, "");
}

function validateTgHandle(raw: string): string | null {
  const v = String(raw || "").trim();
  if (!v || v === "-") return "";
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      if (u.protocol !== "https:") return null;
      const h = u.hostname.toLowerCase();
      if (h !== "t.me" && h !== "telegram.me") return null;
      const seg = u.pathname.replace(/^\/+|\/+$/g, "").split("/")[0] || "";
      if (!seg || ["share", "s", "joinchat"].includes(seg.toLowerCase()) || seg.startsWith("+")) return null;
      if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(seg)) return null;
      return "@" + seg;
    } catch { return null; }
  }
  const handle = v.replace(/^@+/, "");
  if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(handle)) return null;
  if (["share", "joinchat"].includes(handle.toLowerCase())) return null;
  return "@" + handle;
}

function validateTgPhone(raw: string, required: boolean): string | null {
  const v = String(raw || "").trim();
  if (!v || v === "-") return required ? null : "";
  const cleaned = normalizeDigits(v).replace(/[^\d+]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return cleaned;
}

async function getSiteMode() {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("site_content")
    .select("payload,is_active")
    .eq("section_key", "site_mode")
    .maybeSingle();
  if (error) throw error;
  const p = (data?.is_active !== false && data?.payload && typeof data.payload === "object")
    ? data.payload
    : {};
  return {
    mode: p.mode === "inquiry" ? "inquiry" : "shop",
    inquiry_phone: String(p.inquiry_phone ?? DEFAULT_SITE_MODE.inquiry_phone).trim() || DEFAULT_SITE_MODE.inquiry_phone,
    inquiry_landline: String(p.inquiry_landline ?? DEFAULT_SITE_MODE.inquiry_landline).trim(),
    inquiry_whatsapp: p.inquiry_whatsapp === undefined ? DEFAULT_SITE_MODE.inquiry_whatsapp : String(p.inquiry_whatsapp).trim(),
    inquiry_telegram: String(p.inquiry_telegram ?? "").trim(),
    show_prices_in_inquiry: p.show_prices_in_inquiry !== false,
  };
}

async function saveSiteMode(next: typeof DEFAULT_SITE_MODE, chatId: number | string) {
  const supabase = await getSupabase();
  const nowIso = new Date().toISOString();
  const payload = {
    mode: next.mode === "inquiry" ? "inquiry" : "shop",
    inquiry_phone: String(next.inquiry_phone || DEFAULT_SITE_MODE.inquiry_phone).trim(),
    inquiry_landline: String(next.inquiry_landline || "").trim(),
    inquiry_whatsapp: String(next.inquiry_whatsapp || "").trim(),
    inquiry_telegram: String(next.inquiry_telegram || "").trim(),
    show_prices_in_inquiry: next.show_prices_in_inquiry !== false,
    updated_at: nowIso,
  };
  const { error } = await supabase.from("site_content").upsert({
    section_key: "site_mode",
    title: "حالت نمایش سایت (فروشگاهی / استعلامی)",
    payload,
    is_active: true,
    updated_at: nowIso,
  }, { onConflict: "section_key" });
  if (error) throw error;
  await recordTelegramAudit("telegram_site_mode_change", "site_content", "site_mode", {
    mode: payload.mode,
    show_prices_in_inquiry: payload.show_prices_in_inquiry,
    actor_ref: String(chatId),
  });
  return payload;
}

async function updateSiteModeField(
  field: "inquiry_phone" | "inquiry_landline" | "inquiry_whatsapp" | "inquiry_telegram",
  rawValue: string,
  chatId: number | string
): Promise<{ ok: boolean; error?: string; message?: string }> {
  let validated: string | null = null;
  let label = "";
  if (field === "inquiry_phone") {
    validated = validateTgPhone(rawValue, true);
    label = "شماره موبایل فروش";
  } else if (field === "inquiry_landline") {
    validated = validateTgPhone(rawValue, false);
    label = "تلفن ثابت فروشگاه";
  } else if (field === "inquiry_whatsapp") {
    validated = validateTgWhatsapp(rawValue);
    label = "واتساپ استعلام";
  } else if (field === "inquiry_telegram") {
    validated = validateTgHandle(rawValue);
    label = "آیدی تلگرام استعلام";
  }
  if (validated === null) {
    return { ok: false, error: "مقدار واردشده برای " + label + " معتبر نیست." };
  }
  const current = await getSiteMode();
  const next = { ...current, [field]: validated };
  await saveSiteMode(next, chatId);
  await recordTelegramAudit("telegram_site_mode_contact_update", "site_content", "site_mode", {
    field,
    value_set: Boolean(validated),
    actor_ref: String(chatId),
  });
  return {
    ok: true,
    message: validated
      ? "✅ " + label + " بروزرسانی شد: " + validated
      : "✅ " + label + " پاک شد.",
  };
}

async function showSiteModeMenu(chatId: number | string, prefix = "") {
  const current = await getSiteMode();
  const isInq = current.mode === "inquiry";
  const text =
    (prefix ? prefix + "\n\n" : "") +
    "🏪 حالت نمایش سایت:\n" +
    "وضعیت فعلی: " + (isInq ? "📋 حالت استعلامی (فقط معرفی محصول + استعلام)" : "🛒 حالت فروشگاهی (سبد خرید و سفارش فعال)") + "\n" +
    "نمایش قیمت در حالت استعلامی: " + (current.show_prices_in_inquiry ? "روشن" : "مخفی") + "\n\n" +
    "📱 موبایل فروش: " + current.inquiry_phone + "\n" +
    "☎️ تلفن ثابت: " + (current.inquiry_landline || "مخفی") + "\n" +
    "💬 واتساپ: " + (current.inquiry_whatsapp || "مخفی") + "\n" +
    "✈️ تلگرام: " + (current.inquiry_telegram || "تنظیم نشده (دکمه مخفی است)") + "\n\n" +
    "دستورات سریع:\n" +
    "/mode shop | /mode inquiry\n" +
    "/mode wa 0912...\n" +
    "/mode tg @yourid\n" +
    "/mode phone 0912... | /mode landline 021...";

  await sendText(chatId, text, {
    reply_markup: {
      inline_keyboard: [
        [
          isInq
            ? { text: "🛒 تغییر به حالت فروشگاهی", callback_data: "site_mode_set:shop" }
            : { text: "📋 تغییر به حالت استعلامی", callback_data: "site_mode_set:inquiry" },
        ],
        [
          { text: "💬 ویرایش واتساپ", callback_data: "site_mode_edit:inquiry_whatsapp" },
          { text: "✈️ ویرایش آیدی تلگرام", callback_data: "site_mode_edit:inquiry_telegram" },
        ],
        [
          { text: "📱 ویرایش موبایل", callback_data: "site_mode_edit:inquiry_phone" },
          { text: "☎️ ویرایش ثابت", callback_data: "site_mode_edit:inquiry_landline" },
        ],
        [
          {
            text: current.show_prices_in_inquiry
              ? "🙈 مخفی کردن قیمت در حالت استعلامی"
              : "👁 نمایش قیمت در حالت استعلامی",
            callback_data: "site_mode_toggle_prices",
          },
        ],
        [{ text: "⬅️ برگشت به منوی اصلی", callback_data: "menu" }],
      ],
    },
  });
}

async function handleMessage(msg: any) {
  const send = (
    chatId: number | string,
    text: string,
    extra: Record<string, unknown> = {},
  ) => sendText(chatId, text, extra);
  const chatId = msg.chat?.id;
  if (chatId === undefined) return;

  const text = String(msg.text ?? "").trim();
  const authorized = isAdmin(chatId);

  // IMPORTANT: reply-based admin actions must never be dispatched before authorization.
  // Non-admin chats may use public commands like /id and /start, but never reply actions.
  if (authorized && msg.reply_to_message && !text.startsWith("/")) {
    try {
      if (await handleReplyMessage(msg)) return;
    } catch (error) {
      console.error("reply handler error:", error);
      await send(chatId, "خطا: " + String(error?.message ?? error));
      return;
    }
  }

  const commandLine = text.split(/\s+/).filter(Boolean);
  const command = (commandLine[0] ?? "").replace(/@[^\s]+$/, "").toLowerCase();
  const args = commandLine.slice(1);
  if (command === "/id") {
    await send(
      chatId,
      "شناسه چت شما:\n" + String(chatId) +
      "\n\nاین عدد را برای Secret مربوط به TELEGRAM_ADMIN_CHAT_IDS استفاده کن."
    );
    return;
  }

  if (command === "/start" || command === "/help" || command === "/menu") {
    await send(
      chatId,
      "ربات مدیریت عظیم ابزار فعال است.\n\nاز دکمه‌های زیر برای مدیریت سایت استفاده کن.\n\n" +
      (isAdmin(chatId)
        ? "دستورات متنی هم فعال هستند."
        : "دسترسی مدیریتی این چت هنوز تنظیم نشده است."),
      isAdmin(chatId) ? { reply_markup: mainMenuMarkup() } : {}
    );
    return;
  }

  if (!isAdmin(chatId)) {
    await send(chatId, "دسترسی مدیریتی برای این چت فعال نشده است.\nبرای گرفتن شناسه چت: /id");
    return;
  }

  if (command === "/pingdb") {
    const supabase = await getSupabase();
    const { count, error } = await supabase
      .from("orders")
      .select("id", { count: "exact", head: true });

    if (error) throw error;

    await send(chatId, "اتصال دیتابیس برقرار است.\nتعداد سفارش‌ها: " + String(count ?? 0));
    return;
  }

  if (command === "/requests") {
    try {
      await showServiceRequests(chatId);
    } catch (error) {
      console.error("requests command error:", error);
      await send(chatId, "خطا در دریافت درخواست‌ها:\n" + String(error?.message ?? error), { reply_markup: mainMenuMarkup() });
    }
    return;
  }

  if (command === "/orders") {
    try {
      await telegram("sendChatAction", { chat_id: chatId, action: "typing" });
      const result = await getOrdersMessage();
      await send(chatId, result.text, { reply_markup: result.markup });
    } catch (error) {
      console.error("orders command error:", error);
      await send(chatId, "خطا در دریافت سفارش‌ها:\n" + String(error?.message ?? error), { reply_markup: mainMenuMarkup() });
    }
    return;
  }

  if (command === "/reviews") {
    try {
      await showReviews(chatId, "pending");
    } catch (error) {
      console.error("reviews command error:", error);
      await send(chatId, "خطا در دریافت نظرات:\n" + String(error?.message ?? error), { reply_markup: mainMenuMarkup() });
    }
    return;
  }

  if (command === "/order") {
    const code = args.join(" ").trim();
    if (!code) {
      await send(chatId, "فرمت درست: /order CODE", { reply_markup: mainMenuMarkup() });
      return;
    }
    await showOrder(chatId, code);
    return;
  }

  if (command === "/product") {
    const code = normalizeCode(args.join(" "));
    if (!code) {
      await send(chatId, "فرمت درست: /product CODE");
      return;
    }

    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("products")
      .select("name,code,brand,category_name,price,base_price,is_active,variants")
      .eq("code", code)
      .maybeSingle();
    if (error) throw error;

    if (!data) {
      await send(chatId, "محصول پیدا نشد: " + code);
      return;
    }

    const variantsPreview = data.variants ? JSON.stringify(data.variants).slice(0, 1200) : "—";
    await send(
      chatId,
      truncateTelegram(
        "محصول: " + data.name + "\n" +
        "کد: " + data.code + "\n" +
        "برند: " + (data.brand ?? "-") + "\n" +
        "دسته: " + (data.category_name ?? "-") + "\n" +
        "قیمت: " + money(data.price) + "\n" +
        "قیمت پایه: " + money(data.base_price) + "\n" +
        "فعال: " + (data.is_active ? "بله" : "خیر") + "\n" +
        "سایز/تنوع: " + variantsPreview
      ),
      { reply_markup: productActionsMarkup(data.code, Boolean(data.is_active)) }
    );
    return;
  }

  if (command === "/price") {
    const code = normalizeCode(args[0] ?? "");
    const rawPrice = normalizePriceText(args.slice(1).join(""));
    const price = Number(rawPrice);

    if (!code || !/^\d+$/.test(rawPrice)) {
      await send(chatId, "فرمت درست: /price CODE AMOUNT");
      return;
    }

    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("products")
      .update({ price, updated_at: new Date().toISOString() })
      .eq("code", code)
      .select("name,code,price,is_active")
      .maybeSingle();
    if (error) throw error;

    if (!data) {
      await send(chatId, "محصول پیدا نشد: " + code);
      return;
    }

    await recordTelegramAudit("telegram_product_price_update", "products", String(data.code), {
      code: data.code, name: data.name, price: data.price, actor_ref: String(chatId),
    });

    await send(chatId, "✅ قیمت «" + data.name + "» به " + money(data.price) + " تغییر کرد.", {
      reply_markup: productActionsMarkup(data.code, Boolean(data.is_active))
    });
    return;
  }

  if (command === "/activate" || command === "/deactivate") {
    const active = command === "/activate";
    const code = normalizeCode(args[0] ?? "");

    if (!code) {
      await send(chatId, "فرمت درست: " + command + " CODE");
      return;
    }

    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("products")
      .update({ is_active: active, updated_at: new Date().toISOString() })
      .eq("code", code)
      .select("name,code,is_active")
      .maybeSingle();
    if (error) throw error;

    if (!data) {
      await send(chatId, "محصول پیدا نشد: " + code);
      return;
    }

    await recordTelegramAudit("telegram_product_status_update", "products", String(data.code), {
      code: data.code, name: data.name, is_active: data.is_active, actor_ref: String(chatId),
    });

    await send(chatId, "✅ محصول «" + data.name + "» " + (active ? "فعال" : "غیرفعال") + " شد.", {
      reply_markup: productActionsMarkup(data.code, Boolean(data.is_active))
    });
    return;
  }

  if (command === "/mode") {
    const requested = (args[0] || "").toLowerCase();
    if (requested === "shop" || requested === "inquiry") {
      const current = await getSiteMode();
      await saveSiteMode({ ...current, mode: requested }, chatId);
      await showSiteModeMenu(chatId, requested === "inquiry"
        ? "✅ سایت روی «حالت استعلامی» قرار گرفت."
        : "✅ سایت روی «حالت فروشگاهی» قرار گرفت.");
      return;
    }
    const fieldMap: Record<string, "inquiry_phone" | "inquiry_landline" | "inquiry_whatsapp" | "inquiry_telegram"> = {
      phone: "inquiry_phone",
      mobile: "inquiry_phone",
      landline: "inquiry_landline",
      tel: "inquiry_landline",
      wa: "inquiry_whatsapp",
      whatsapp: "inquiry_whatsapp",
      tg: "inquiry_telegram",
      telegram: "inquiry_telegram",
    };
    const field = fieldMap[requested];
    if (field && args.length >= 2) {
      const res = await updateSiteModeField(field, args.slice(1).join(" "), chatId);
      if (!res.ok) {
        await send(chatId, "❌ " + res.error);
        return;
      }
      await showSiteModeMenu(chatId, res.message);
      return;
    }
    await showSiteModeMenu(chatId);
    return;
  }

  await send(chatId, "دستور شناخته نشد. /help", { reply_markup: mainMenuMarkup() });
}

const recentUpdateIds = new Set<number>();

async function setupWebhook() {
  if (!BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  const secretToken = (await tokenDigestHex()).slice(0, 64);
  const webhookUrl = PROJECT_URL + "/functions/v1/azim-telegram-admin";

  const result = await telegram("setWebhook", {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });

  const info = await telegram("getWebhookInfo", {});
  return {
    setWebhook: result,
    webhookInfo: {
      url: info.url ?? null,
      has_custom_certificate: Boolean(info.has_custom_certificate),
      pending_update_count: info.pending_update_count ?? 0,
      last_error_date: info.last_error_date ?? null,
      last_error_message: info.last_error_message ?? null,
      max_connections: info.max_connections ?? null,
      ip_address: info.ip_address ?? null,
    },
  };
}

Deno.serve(async (req) => {
  let incomingUpdate: any = null;

  try {
    const url = new URL(req.url);
    if (req.method === "GET") {
      if (url.pathname.endsWith("/setup-webhook")) {
        const supplied = req.headers.get("x-telegram-setup-secret") ?? "";
        const expected = (await tokenDigestHex()).slice(0, 64);
        if (!supplied || !constantTimeEqual(supplied, expected)) {
          return new Response("forbidden", { status: 403 });
        }
        const result = await setupWebhook();

        return new Response(JSON.stringify({ ok: true, webhook: result }), {
          headers: { "content-type": "application/json" },
        });
      }

      return new Response("azim-telegram-admin ok", { status: 200 });
    }

    if (req.method !== "POST") {
      return new Response("method not allowed", { status: 405 });
    }

    if (!BOT_TOKEN) {
      return new Response("service unavailable", { status: 503 });
    }

    const expectedSecret = (await tokenDigestHex()).slice(0, 64);
    const suppliedSecret = req.headers.get("x-telegram-bot-api-secret-token") ?? "";

    if (!constantTimeEqual(suppliedSecret, expectedSecret)) {
      return new Response("forbidden", { status: 403 });
    }

    const update = await req.json();
    incomingUpdate = update;
    const updateId = Number(update?.update_id);

    if (Number.isSafeInteger(updateId)) {
      if (recentUpdateIds.has(updateId)) {
        return new Response("ok", { status: 200 });
      }
      recentUpdateIds.add(updateId);
      if (recentUpdateIds.size > 1000) {
        const first = recentUpdateIds.values().next().value;
        if (first !== undefined) recentUpdateIds.delete(first);
      }
    }

    // Acknowledge Telegram immediately; process the command after the 200 response.
    EdgeRuntime.waitUntil((async () => {
      try {
        if (update?.message) {
          await handleMessage(update.message);
        } else if (update?.callback_query) {
          await handleCallbackQuery(update.callback_query);
        }
      } catch (error) {
        console.error("Webhook command error:", error);
        const chatId = update?.message?.chat?.id ?? update?.callback_query?.message?.chat?.id;
        if (chatId !== undefined && BOT_TOKEN && isAdmin(chatId)) {
          try {
            await sendText(
              chatId,
              "خطای ربات: " + String(error?.message ?? error)
            );
          } catch (notifyError) {
            console.error("Could not send command error:", notifyError);
          }
        }
      }
    })());

    return new Response("ok", {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  } catch (error) {
    console.error(error);

    try {
      const chatId = incomingUpdate?.message?.chat?.id;
      if (chatId !== undefined && BOT_TOKEN && isAdmin(chatId)) {
        await sendText(
          chatId,
          "خطای ربات: " + String(error?.message ?? error) +
          "\n\nدستور /pingdb را برای تست اتصال دیتابیس بزن."
        );
      }
    } catch (notifyError) {
      console.error("Could not send error to Telegram:", notifyError);
    }

    return new Response(
      JSON.stringify({ ok: false, error: String(error?.message ?? error) }),
      { status: 500, headers: { "content-type": "application/json" } }
    );
  }
});