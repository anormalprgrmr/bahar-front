import { useEffect, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useCart } from "@/contexts/CartContext";
import {
  createOrderFromCart,
  getOrderById,
  startDigiPayPayment,
  startZarinpalPayment,
  trackOrder,
} from "@/services/orders/orderService";
import { getProductById } from "@/services/products/productService";
import { resolveMediaUrl } from "@/services/api/client";
import { formatPrice } from "@/utils/formatPrice";
import {
  getOrderStatusLabel,
  getShippingMethodLabel,
} from "@/utils/productHelpers";
import formStyles from "@/styles/forms.module.css";
import styles from "./CheckoutPage.module.css";

const GUEST_ORDER_KEY = "bahar_guest_order";

function saveGuestOrderAccess(order) {
  if (!order?.id || !order?.tracking_code) return;
  sessionStorage.setItem(
    GUEST_ORDER_KEY,
    JSON.stringify({ id: order.id, tracking_code: order.tracking_code }),
  );
}

function isMashhadCity(value) {
  const normalized = value
    .trim()
    .toLocaleLowerCase()
    .replaceAll("ي", "ی")
    .replaceAll("ك", "ک");
  return normalized === "مشهد" || normalized === "mashhad";
}

function readGuestOrderAccess() {
  try {
    const raw = sessionStorage.getItem(GUEST_ORDER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function CheckoutPage() {
  const { orderId } = useParams();
  const [searchParams] = useSearchParams();
  const { user, isAuthenticated, updateProfile } = useAuth();
  const { cart, total, refresh } = useCart();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [address, setAddress] = useState(user?.address ?? "");
  const [city, setCity] = useState("");
  const [shippingMethod, setShippingMethod] = useState(
    /** @type {import('@/types/order').ShippingMethod | ''} */ (""),
  );
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [paying, setPaying] = useState(false);
  const [order, setOrder] = useState(
    /** @type {import('@/types/order').Order | null} */ (null),
  );
  const [loadingOrder, setLoadingOrder] = useState(Boolean(orderId));
  const [orderProductNames, setOrderProductNames] = useState(
    /** @type {Record<string, string>} */ ({}),
  );
  const [orderProductsReady, setOrderProductsReady] = useState(false);
  const [snapPayMessage, setSnapPayMessage] = useState("");
  const [snapPayNotice, setSnapPayNotice] = useState("");

  useEffect(() => {
    if (user?.name) setName(user.name);
    if (user?.phone) setPhone(user.phone);
    if (user?.email) setEmail(user.email);
    if (user?.address) setAddress(user.address);
  }, [user?.name, user?.phone, user?.email, user?.address]);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;

    async function load() {
      setLoadingOrder(true);
      setError("");
      try {
        const trackingFromQuery = searchParams.get("tracking");
        const guestAccess = readGuestOrderAccess();
        let result = null;

        if (isAuthenticated) {
          result = await getOrderById(orderId);
        }

        if (!result) {
          const code =
            trackingFromQuery ||
            (guestAccess?.id === orderId ? guestAccess.tracking_code : null);
          if (code) {
            result = await trackOrder(code);
            if (result && result.id !== orderId) result = null;
          }
        }

        if (!cancelled) {
          if (!result) setError("سفارش یافت نشد.");
          else {
            setOrder(result);
            saveGuestOrderAccess(result);
          }
        }
      } finally {
        if (!cancelled) setLoadingOrder(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [orderId, isAuthenticated, searchParams]);

  useEffect(() => {
    if (!order?.items?.length) {
      setOrderProductNames({});
      setOrderProductsReady(true);
      return;
    }

    const itemsWithoutNames = order.items.filter((item) => !item.product_name);
    if (itemsWithoutNames.length === 0) {
      setOrderProductNames({});
      setOrderProductsReady(true);
      return;
    }

    let cancelled = false;
    setOrderProductsReady(false);
    Promise.all(
      itemsWithoutNames.map(async (item) => {
        const product = await getProductById(item.product_id);
        return [item.product_id, product?.name ?? `محصول ${item.product_id}`];
      }),
    ).then((entries) => {
      if (!cancelled) {
        setOrderProductNames(Object.fromEntries(entries));
        setOrderProductsReady(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [order]);

  async function handleSnapPayRequest() {
    if (!order) return;

    const itemLines = (order.items ?? []).map((item) => {
      const name =
        item.product_name ||
        orderProductNames[item.product_id] ||
        `محصول ${item.product_id}`;
      return `- ${name} | تعداد: ${new Intl.NumberFormat("fa-IR").format(item.quantity)} | قیمت واحد: ${formatPrice(item.unit_price)} | جمع: ${formatPrice(item.unit_price * item.quantity)}`;
    });
    const message = [
      "درخواست خرید بدون قسط اول اسنپ پی",
      `شناسه سفارش: ${order.id}`,
      `کد پیگیری: ${order.tracking_code}`,
      `وضعیت سفارش: ${getOrderStatusLabel(order.status)}`,
      `روش ارسال: ${getShippingMethodLabel(order.shipping_method)}`,
      `نام مشتری: ${order.guest_name ?? user?.name ?? "-"}`,
      `شماره تماس: ${order.guest_phone ?? user?.phone ?? "-"}`,
      `ایمیل: ${order.guest_email ?? user?.email ?? "-"}`,
      `آدرس: ${order.guest_address ?? user?.address ?? "-"}`,
      "",
      "اقلام سفارش:",
      ...itemLines,
      "",
      `مبلغ کل: ${formatPrice(order.total_amount)}`,
    ].join("\n");

    setSnapPayMessage(message);
    try {
      await navigator.clipboard.writeText(message);
      setSnapPayNotice(
        "متن فاکتور کپی شد؛ آن را در دایرکت اینستاگرام ارسال کنید.",
      );
    } catch {
      setSnapPayNotice(
        "متن فاکتور آماده است؛ آن را کپی کرده و در دایرکت اینستاگرام ارسال کنید.",
      );
    }
  }

  async function handleCreateOrder() {
    setError("");
    setSubmitting(true);

    try {
      const trimmedName = name.trim();
      const trimmedPhone = phone.trim();
      const trimmedEmail = email.trim();
      const trimmedAddress = address.trim();
      const trimmedCity = city.trim();

      if (!trimmedName) throw new Error("نام الزامی است.");
      if (!trimmedPhone) throw new Error("شماره موبایل الزامی است.");
      if (!trimmedCity) throw new Error("شهر الزامی است.");
      if (!trimmedAddress) throw new Error("آدرس تحویل الزامی است.");
      if (!shippingMethod) throw new Error("روش ارسال را انتخاب کنید.");

      if (isAuthenticated && user) {
        const profilePatch = {};
        if (trimmedAddress !== (user.address ?? "").trim()) {
          profilePatch.address = trimmedAddress;
        }
        if (trimmedName !== (user.name ?? "").trim()) {
          profilePatch.name = trimmedName;
        }
        if (trimmedPhone !== (user.phone ?? "").trim()) {
          profilePatch.phone = trimmedPhone;
        }
        if (Object.keys(profilePatch).length > 0) {
          await updateProfile(profilePatch);
        }
      }

      const created = await createOrderFromCart(cart.items, user?.id ?? null, {
        name: trimmedName,
        phone: trimmedPhone,
        email: trimmedEmail,
        address: trimmedAddress,
        city: trimmedCity,
        shippingMethod,
        authenticated: isAuthenticated,
      });
      await refresh();
      setOrder(created);
      saveGuestOrderAccess(created);
      navigate(
        `/checkout/${created.id}?tracking=${encodeURIComponent(created.tracking_code)}`,
        { replace: true },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "ثبت سفارش ناموفق بود.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePay(startPayment) {
    if (!order) return;
    setError("");
    setPaying(true);

    try {
      const payment = await startPayment(order);
      window.location.assign(payment.payment_url);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "اتصال به درگاه پرداخت ناموفق بود.",
      );
      setPaying(false);
    }
  }

  const zarinpalPaymentAmount = order
    ? Math.round((order.total_amount * 90) / 100)
    : 0;
  const zarinpalDiscountAmount = order
    ? Math.max(0, order.total_amount - zarinpalPaymentAmount)
    : 0;
  const paidDiscountAmount = Number(searchParams.get("discount_amount"));
  const hasPaidZarinpalDiscount =
    order?.status === "paid" &&
    searchParams.get("provider") === "zarinpal" &&
    Number.isSafeInteger(paidDiscountAmount) &&
    paidDiscountAmount > 0 &&
    paidDiscountAmount === zarinpalDiscountAmount;

  if (loadingOrder) {
    return (
      <div className={`container ${styles.page}`}>
        <p className={styles.muted}>در حال بارگذاری سفارش...</p>
      </div>
    );
  }

  if (order && order.status === "paid") {
    return (
      <div className={`container ${styles.page}`}>
        <div className={styles.successCard}>
          <h1 className={styles.successTitle}>پرداخت با موفقیت انجام شد</h1>
          <p className={styles.muted}>پرداخت سفارش شما تأیید شد.</p>
          {(searchParams.get("ref_id") || searchParams.get("transaction")) && (
            <p className={styles.ref}>
              شماره تراکنش:{" "}
              <strong>
                {searchParams.get("ref_id") ?? searchParams.get("transaction")}
              </strong>
            </p>
          )}
          <p className={styles.ref}>
            کد پیگیری سفارش: <strong>{order.tracking_code}</strong>
          </p>
          <p className={styles.muted}>
            این کد را نگه دارید؛ با آن می‌توانید وضعیت سفارش را پیگیری کنید.
          </p>
          <p className={styles.ref}>
            وضعیت فعلی: {getOrderStatusLabel(order.status)}
          </p>
          {hasPaidZarinpalDiscount ? (
            <>
              <p className={styles.ref}>
                مبلغ سفارش: {formatPrice(order.total_amount)}
              </p>
              <p className={styles.ref}>
                تخفیف زرین‌پال (۱۰٪): −{formatPrice(paidDiscountAmount)}
              </p>
              <p className={styles.total}>
                مبلغ پرداخت‌شده:{" "}
                {formatPrice(order.total_amount - paidDiscountAmount)}
              </p>
            </>
          ) : (
            <p className={styles.total}>{formatPrice(order.total_amount)}</p>
          )}
          <div className={styles.successActions}>
            <Link
              to={`/track?code=${encodeURIComponent(order.tracking_code)}`}
              className={styles.secondaryBtn}
            >
              پیگیری سفارش
            </Link>
            {!isAuthenticated && (
              <Link to="/register" className={styles.secondaryBtn}>
                ساخت حساب کاربری (اختیاری)
              </Link>
            )}
            {isAuthenticated && (
              <Link to="/profile" className={styles.secondaryBtn}>
                مشاهده سفارش‌ها
              </Link>
            )}
            <Link to="/" className={styles.primaryBtn}>
              بازگشت به فروشگاه
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (order) {
    return (
      <div className={`container ${styles.page}`}>
        <h1 className={styles.title}>پرداخت سفارش</h1>
        <div className={styles.layout}>
          <section className={styles.card}>
            <h2 className={styles.sectionTitle}>جزئیات سفارش</h2>
            <p className={styles.trackingBanner}>
              کد پیگیری: <strong>{order.tracking_code}</strong>
            </p>
            <p className={styles.muted}>
              وضعیت: {getOrderStatusLabel(order.status)}
            </p>
            <p className={styles.muted}>
              روش ارسال: {getShippingMethodLabel(order.shipping_method)}
            </p>
            <ul className={styles.orderItems}>
              {(order.items ?? []).map((item) => {
                const productName =
                  item.product_name ||
                  orderProductNames[item.product_id] ||
                  `محصول ${item.product_id.slice(0, 8)}`;
                const productImage = resolveMediaUrl(item.product_image);

                return (
                  <li
                    key={`${item.product_id}-${item.quantity}`}
                    className={styles.orderItem}
                  >
                    <div className={styles.orderItemProduct}>
                      {productImage ? (
                        <img
                          src={productImage}
                          alt={productName}
                          className={styles.orderItemImage}
                          loading="lazy"
                        />
                      ) : (
                        <span
                          className={styles.orderItemFallback}
                          aria-hidden="true"
                        >
                          بدون تصویر
                        </span>
                      )}
                      <div className={styles.orderItemInfo}>
                        <strong className={styles.orderItemName}>
                          {productName}
                        </strong>
                        <span className={styles.orderItemMeta}>
                          تعداد:{" "}
                          {new Intl.NumberFormat("fa-IR").format(item.quantity)}
                          <span aria-hidden="true"> · </span>
                          قیمت واحد: {formatPrice(item.unit_price)}
                        </span>
                      </div>
                    </div>
                    <strong className={styles.orderItemTotal}>
                      {formatPrice(item.unit_price * item.quantity)}
                    </strong>
                  </li>
                );
              })}
            </ul>
            <div className={styles.totalRow}>
              <span>جمع سفارش (قبل از تخفیف)</span>
              <strong>{formatPrice(order.total_amount)}</strong>
            </div>
            {order.status === "pending" && (
              <>
                <div className={styles.totalRow}>
                  <span>تخفیف پرداخت با زرین‌پال (۱۰٪)</span>
                  <strong>−{formatPrice(zarinpalDiscountAmount)}</strong>
                </div>
                <div className={styles.totalRow}>
                  <span>پرداخت نهایی با زرین‌پال</span>
                  <strong>{formatPrice(zarinpalPaymentAmount)}</strong>
                </div>
                <p className={styles.muted}>
                  این تخفیف فقط برای زرین‌پال است؛ پرداخت با دیجی‌پی شامل تخفیف
                  نمی‌شود.
                </p>
              </>
            )}

            {order.status === "pending" && (
              <div className={styles.snapPaySection}>
                <a
                  className={styles.snapPayBox}
                  href="https://ig.me/m/bahar_arayeshi__"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    if (!orderProductsReady) {
                      event.preventDefault();
                      setSnapPayNotice(
                        "در حال آماده‌سازی فاکتور هستیم؛ لطفاً چند لحظه دیگر دوباره انتخاب کنید.",
                      );
                      return;
                    }
                    handleSnapPayRequest();
                  }}
                >
                  <img
                    src="https://pejvakshop.ir/user/assets/icons/snapppay.webp"
                    alt=""
                    className={styles.snapPayLogo}
                  />
                  <span className={styles.snapPayCopy}>
                    <strong>خرید بدون قسط اول اسنپ پی</strong>
                    <span>
                      ١. روی دکمه خرید با اسنپ‌پی بزن.
                      <br />
                      ٢. وارد دایرکت اینستاگرام بهار آرایشی شو.
                      <br />
                      ٣. متن آماده فاکتور رو با گزینه Paste ارسال کن.
                      <br />
                      ٤. سفارش شما توسط ادمین ثبت و هماهنگ می‌شه.
                      <br />
                      نیازی به ثبت مجدد سفارش نیست؛ فقط فاکتور آماده یا
                      اسکرین‌شات سبد خریدت رو ارسال کن.
                    </span>
                  </span>
                  <span className={styles.snapPayArrow} aria-hidden="true">
                    ↗
                  </span>
                </a>
                {snapPayNotice && (
                  <p className={styles.snapPayNotice}>{snapPayNotice}</p>
                )}
                {snapPayMessage && (
                  <textarea
                    className={styles.snapPayMessage}
                    value={snapPayMessage}
                    readOnly
                    aria-label="متن فاکتور آماده برای ارسال در دایرکت اینستاگرام"
                    onFocus={(event) => event.target.select()}
                  />
                )}
              </div>
            )}

            {searchParams.get("payment") === "failed" &&
              order.status === "pending" && (
                <p className={formStyles.error}>
                  {searchParams.get("code")
                    ? `درگاه پرداخت، تراکنش را تأیید نکرد (کد خطا: ${searchParams.get("code")}). برای بررسی علت، این کد را به پشتیبانی اعلام کنید.`
                    : "پرداخت تأیید نشد یا توسط شما لغو شد. می‌توانید دوباره تلاش کنید."}
                </p>
              )}
            {error && <p className={formStyles.error}>{error}</p>}

            {order.status === "pending" && (
              <div className={styles.paymentChoices}>
                <button
                  type="button"
                  className={`${styles.payBtn} ${styles.digiPayBtn}`}
                  onClick={() => handlePay(startDigiPayPayment)}
                  disabled={paying}
                >
                  {paying
                    ? "در حال اتصال به درگاه..."
                    : "پرداخت با دیجی‌پی (انتخاب روش پرداخت)"}
                </button>
                <button
                  type="button"
                  className={styles.payBtn}
                  onClick={() => handlePay(startZarinpalPayment)}
                  disabled={paying}
                >
                  {paying
                    ? "در حال اتصال به درگاه..."
                    : "پرداخت آنلاین با زرین‌پال (۱۰٪ تخفیف)"}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  if (cart.items.length === 0) {
    return (
      <div className={`container ${styles.page}`}>
        <div className={styles.empty}>
          <h1 className={styles.title}>ثبت سفارش</h1>
          <p className={styles.muted}>سبد خرید شما خالی است.</p>
          <Link to="/cart" className={styles.primaryBtn}>
            بازگشت به سبد خرید
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className={`container ${styles.page}`}>
      <h1 className={styles.title}>ثبت سفارش</h1>
      <div className={styles.layout}>
        <section className={styles.card}>
          <h2 className={styles.sectionTitle}>اطلاعات تحویل</h2>
          <p className={styles.muted}>
            بدون ثبت‌نام هم می‌توانید سفارش دهید. در صورت تمایل بعداً حساب
            بسازید.
          </p>

          <div className={formStyles.field}>
            <label className={formStyles.label} htmlFor="checkout-name">
              نام و نام خانوادگی
            </label>
            <input
              id="checkout-name"
              className={formStyles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoComplete="name"
            />
          </div>

          <div className={formStyles.field}>
            <label className={formStyles.label} htmlFor="checkout-phone">
              موبایل
            </label>
            <input
              id="checkout-phone"
              className={formStyles.input}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              inputMode="tel"
              autoComplete="tel"
              placeholder="09xxxxxxxxx"
            />
          </div>

          <div className={formStyles.field}>
            <label className={formStyles.label} htmlFor="checkout-email">
              ایمیل (اختیاری)
            </label>
            <input
              id="checkout-email"
              type="email"
              className={formStyles.input}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </div>

          <div className={formStyles.field}>
            <label className={formStyles.label} htmlFor="checkout-city">
              شهر (الزامی)
            </label>
            <input
              id="checkout-city"
              className={formStyles.input}
              value={city}
              onChange={(event) => {
                const value = event.target.value;
                setCity(value);
                if (!isMashhadCity(value)) {
                  setShippingMethod((current) =>
                    current === "mashhad_courier" ? "" : current,
                  );
                }
              }}
              required
              aria-required="true"
              autoComplete="address-level2"
            />
          </div>

          <fieldset className={styles.shippingChoices}>
            <legend className={formStyles.label}>روش ارسال سفارش</legend>
            <label
              className={`${styles.shippingChoice} ${shippingMethod === "post" ? styles.shippingChoiceSelected : ""}`}
            >
              <input
                type="radio"
                name="shipping-method"
                value="post"
                checked={shippingMethod === "post"}
                onChange={() => setShippingMethod("post")}
                required
              />
              <span>پست</span>
            </label>
            <label
              className={`${styles.shippingChoice} ${shippingMethod === "tipax" ? styles.shippingChoiceSelected : ""}`}
            >
              <input
                type="radio"
                name="shipping-method"
                value="tipax"
                checked={shippingMethod === "tipax"}
                onChange={() => setShippingMethod("tipax")}
                required
              />
              <span>تیپاکس</span>
            </label>
            {isMashhadCity(city) && (
              <label
                className={`${styles.shippingChoice} ${shippingMethod === "mashhad_courier" ? styles.shippingChoiceSelected : ""}`}
              >
                <input
                  type="radio"
                  name="shipping-method"
                  value="mashhad_courier"
                  checked={shippingMethod === "mashhad_courier"}
                  onChange={() => setShippingMethod("mashhad_courier")}
                  required
                />
                <span>ارسال با پیک مخصوص شهر مشهد</span>
              </label>
            )}
          </fieldset>

          <div className={formStyles.field}>
            <label className={formStyles.label} htmlFor="checkout-address">
              آدرس تحویل (الزامی)
            </label>
            <textarea
              id="checkout-address"
              className={formStyles.textarea}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              rows={4}
              required
              aria-required="true"
              placeholder="شهر، خیابان، پلاک، واحد..."
            />
          </div>

          {!isAuthenticated && (
            <p className={styles.accountHint}>
              حساب دارید؟{" "}
              <Link to="/login" state={{ from: "/checkout" }}>
                وارد شوید
              </Link>{" "}
              یا{" "}
              <Link to="/register" state={{ from: "/checkout" }}>
                ثبت‌نام کنید
              </Link>
              — اختیاری است.
            </p>
          )}

          {error && <p className={formStyles.error}>{error}</p>}
          <button
            type="button"
            className={styles.payBtn}
            onClick={handleCreateOrder}
            disabled={submitting}
          >
            {submitting ? "در حال ثبت..." : "ثبت سفارش و رفتن به پرداخت"}
          </button>
        </section>

        <aside className={styles.card}>
          <h2 className={styles.sectionTitle}>خلاصه سبد</h2>
          <ul className={styles.orderItems}>
            {cart.items.map((item) => (
              <li key={item.productId}>
                <span>
                  {item.name} ×{" "}
                  {new Intl.NumberFormat("fa-IR").format(item.quantity)}
                </span>
                <strong>{formatPrice(item.price * item.quantity)}</strong>
              </li>
            ))}
          </ul>
          <div className={styles.totalRow}>
            <span>جمع کل</span>
            <strong>{formatPrice(total)}</strong>
          </div>
        </aside>
      </div>
    </div>
  );
}
