# ملاحظات النقل (Porting Notes)

ما تم نقله من ERPNext إلى JavaScript، وما تُرك خارجاً **عمداً** لتقليل التعقيد،
وكيفية توسيعه.

---

## ✅ ما تم نقله فعلياً

| مكوّن ERPNext | تم | في |
|---|---|---|
| `make_gl_entries` | ✔ | `postGL` |
| `process_gl_map` | ✔ | `processGLMap` |
| `merge_similar_entries` | ✔ | `mergeSimilarEntries` |
| `toggle_debit_credit_if_negative` | ✔ | `toggleDebitCreditIfNegative` |
| `process_debit_credit_difference` | ✔ | `processDebitCreditDifference` |
| `get_debit_credit_allowance` | ✔ | `getDebitCreditAllowance` |
| `make_round_off_gle` | ✔ | `makeRoundOffGLE` |
| `make_reverse_gl_entries` / `set_as_cancel` | ✔ | `reverseGLEntries` |
| `get_gl_dict` | ✔ | `getGLDict` |
| Fiscal year resolution | ✔ | `getFiscalYear` |

---

## ⚠️ ما تُرك خارجاً (والسبب)

| مكوّن | السبب | كيف تضيفه |
|---|---|---|
| Cost Center Allocation | توزيع المصروفات على مراكز تكلفة بسيطة جداً بمفرده | أضف جدول `cost_center_allocation` وحلقة داخل `processGLMap`. |
| Accounting Dimensions | أبعاد إضافية (مشروع/مخصص) قابلة للتخصيص | أضف الحقل وتوسيع `getMergeProperties` + `getGLDict`. |
| Offsetting entries | قيود موازنة تلقائية للأبعاد | طبّق `make_acc_dimensions_offsetting_entry`. |
| Multi-currency | صندوق فروق تحويل العملة | اعتمد `transaction_currency` + `get_exchange_rate` + إنشاء `Exchange Gain Or Loss`. |
| Deferred revenue/expense | إيراد/مصروف مؤجّل | أضف منطق زمني في `sales_invoice_gl_composer`. |
| Stock ledger | تقييم المخزون الفعلي (FIFO/moving) | استخدم `reference/erpnext-controllers/stock_ledger.py`. |
| Budget validation | التحقق من الميزانية | أضف `BudgetValidation`-مثل قبل الحفظ. |
| PCV & freezing date | قفل الفترات | إضافات بسيطة في `saveEntries`. |
| Payment Ledger | دفتر "الأستحقاق" (outstanding) لكل طرف | جدول `payment_ledger` + `create_payment_ledger_entry`. |

الهدف من حذف هذه المكونات: إبقاء **المحرك الأساسي** (التوازن/الدمج/التقريب/الإلغاء)
قابلاً للفهم بسرعة، ثم البناء فوقه.

---

## 🧪 لماذا الاختبار مهم

`tests/engine.test.js` يثبت أن ما مسقط هو محرك **حقيقي**:
- قيد متوازن يُنشر ويـتوازن.
- قيد غير متوازن يُرفض.
- فرق صغير ينتج قيد Round Off.
- الإلغاء يعكس القيود (صفري).
- فاتورة مبيعات توزّع القيود صحيحاً.

---

## ⚖️ الترخيص والاهتمام القانوني

- الملفات في `reference/` (ERPNext أصلية) تبقى **GPLv3**.
- المحرك المبوّر (JavaScript) هو **derivative** (مشتق) من كود GPLv3 لأنه ترجمة
  مباشرة للمنطق. لذلك **يُستحسن** ترخيص كامل المشروع تحت **GPLv3** بدلاً من MIT،
  أو الأفضل استشارة مختصّ قانوني.
- رخصة MIT في المشروع مطبّقة على قشرة التطبيق (Electron UI) فقط، وليست على المحرك.

> الخلاصة العملية: **اجعل رخصة المستودع GPLv3** لتفادي أي التباس، فهي متوافقة مع
> أصل ERPNext ومُتسامحة مع النقل.

---

## 🔧 بناء ملفات التثبيت (Packaging)

- **electron-builder** مهيأ في `app/package.json` (مقطع `build`).
- **الهدف:** `nsis` (ويندوز)، `AppImage` (لينكس)، `dmg` (ماك).
- **الأمر المحلي:** `npm run dist` (و `dist:win` / `dist:linux` / `dist:mac`).
- **الناتج:** مجلد `app/release/`.
- **GitHub Actions:** `.github/workflows/build.yml` يبني النُّسخ الثلاث ويرفعها
  كـ **Release** عند دفع `Tag` يبدأ بـ `v` (مثل `v1.0.0`).
- **المكتبة الأصلية:** `better-sqlite3` مبنية تلقائياً عبر
  `postinstall: electron-builder install-app-deps` (وهي `asarUnpack`).

### ملاحظات التوقيع (Signing)
- بدون مفاتيح، ملفات macOS/Windows تُبنى **غير موقَّعة**.
- لإضافة التوقيع: ضع المفاتيح في GitHub Secrets ثم مرّرها في السير عمل
  (مثل `CSC_LINK` لـ Windows، و`APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`CSC_LINK`
  لـ macOS).
