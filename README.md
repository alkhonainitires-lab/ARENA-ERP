# Accounting Engine Desktop

نظام محاسبي **سطح مكتب** مبنى على **محرك القيود (General Ledger) المبوّر من سورس كود [ERPNext](https://github.com/frappe/erpnext)**.

هذا المشروع هو نقطة البداية اللي طلبتها:
1. **سورس كود المحرك المنظّم كمرجع** (ملفات ERPNext المحاسبية الفعلية) داخل مجلد `reference/`.
2. **محرك محاسبي مُعاد كتابته بـ JavaScript** (متمركز وقابل للاختبار) داخل `app/src/engine/`.
3. **تطبيق سطح مكتب** Electron + SQLite يركّب على هذا المحرك.
4. **اختبارات** تُثبت أن المحرك يعمل (ترحيل، توازن، تقريب، إلغاء، فواتير).

---

## 🧭 البنية

```
accounting-engine-desktop/
├── README.md                     ← هذا الملف
├── LICENSE                       ← MIT
├── .gitignore
├── docs/                         ← التوثيق المنظّم
│   ├── ACCOUNTING_ENGINE_REFERENCE.md   ← شرح محرك ERPNext كما في السورس كود
│   ├── GL_RULES.md                      ← قواعد القيود لكل مستند
│   └── PORTING_NOTES.md                 ← ما تم نقله وما يمكن توسيعه
├── reference/                    ← ✔ جلب سورس كود ERPNext الفعلي (منظم)
│   ├── erpnext-accounts/         ← general_ledger.py, utils.py, compositors, taxes
│   └── erpnext-controllers/      ← accounts_controller, stock_controller, taxes_and_totals
├── app/                          ← ✔ تطبيق سطح المكتب (Electron)
│   ├── package.json
│   ├── main.js                   ← العملية الرئيسية: DB + IPC
│   ├── preload.js                ← واجهة آمنة للـ renderer
│   └── src/
│       ├── db/schema.js          ← جداول (company, account, gl_entry, journal_entry…)
│       ├── db/index.js           ← فتح القاعدة + زرع شجرة الحسابات
│       ├── engine/gl-engine.js   ← 🔥 قلب النظام (ترحيل + دمج + تقريب + إلغاء)
│       ├── engine/gl-dict.js     ← بناء حقول القيد (get_gl_dict)
│       ├── services/journal.js   ← قيود اليومية (إنشاء/ترحيل/إلغاء)
│       ├── services/sales-invoice.js ← قواعد قيود فاتورة المبيعات
│       ├── reports/reports.js    ← ميزان المراجعة / دفتر الأستاذ / الميزانية / P&L
│       └── ui/index.html         ← واجهة المستخدم
└── tests/engine.test.js          ← اختبارات المحرك (node tests/engine.test.js)
```

---

## 🏃 التشغيل

### اختبار المحرك (بدون واجهة)
```bash
cd app
npm install            # يثبّت better-sqlite3
npm run test           # أو: node ../tests/engine.test.js
```

### تشغيل تطبيق سطح المكتب
```bash
cd app
npm install
npm install -g electron   # أو يُثبّت عبر devDependencies
npm start
```
> ⚠️ لأن `better-sqlite3` مكتبة أصليّة (native)، يجب إعادة بنائها لتتوافق مع إصدار Electron:
> `npx electron-rebuild -f -w better-sqlite3` (يتم تلقائياً عبر `postinstall`).

---

## ⚙️ كيف يعمل المحرك (باختصار)

المحرك يعتمد على فكرة **دفتر الأستاذ العام (GL Entry)** — كل مستند (قيد روزنامة، فاتورة، دفعة) ينتج قائمة قيود (GL Map). هذه القائمة تمرّ عبر خطّ معالجة، ثم تُخزَّن:

```
[مستند] → [Composer يبني GL Map] → [process_gl_map] → [تحقق التوازن] → [save_entries]
                        │                                │
                        │   • merge_similar_entries       • process_debit_credit_difference
                        │   • toggle_debit_credit_if_neg  • make_round_off_gle (فرق صغير)
                        ▼                                ▼
                                             [gl_entry] ← جدول غير قابل للتعديل
```

**القواعد الأساسية المستنسخة من ERPNext:**
- **القيد المتوازن:** مجموع المدين = مجموع الدائن، وإلا يُرفض. (`process_debit_credit_difference`)
- **التسامح (السماح):** قيد اليومية يتحمل فارق ±5 سنتات، المستندات الأخرى ±0.5. (`get_debit_credit_allowance`)
- **قيد التقريب (Round Off):** الفرق الصغير يُرحّل على حساب "Round Off" بدلاً من رفض المستند. (`make_round_off_gle`)
- **دمج القيود المتشابهة:** القيود على نفس الحساب + نفس الأبعاد تُدمج. (`merge_similar_entries`)
- **قلب الإشارة:** المبالغ السالبة تُحوَّل إلى الجانب المقابل. (`toggle_debit_credit_if_negative`)
- **الإلغاء:** حذف مستند يُنشئ قيود **معكوسة** (مدين ↔ دائن). (`make_reverse_gl_entries`)

التفاصيل الكاملة في [`docs/ACCOUNTING_ENGINE_REFERENCE.md`](docs/ACCOUNTING_ENGINE_REFERENCE.md).

---

## 🗺️ خارطة الطريق (Roadmap)

النسخة الحالية **محرك مُبسّط**: قيود اليومية + فاتورة مبيعات + تقارير أساسية. لإكمال نظام ERP حقيقي على هذا الأساس، يمكن إضافة:

- [ ] توزيع تكلفة مركز (cost center allocation)
- [ ] الأبعاد المحاسبية (accounting dimensions) وقيود الموازنة التلقائية
- [ ] مُعامِل متعددة العملات (multi-currency + فروق تحويل العملة)
- [ ] الإيرادات/المصروفات المؤجّلة (deferred revenue/expense)
- [ ] المخزون الحقيقي (stock ledger + valuation)
- [ ] فواتير الشراء + أوامر المبيعات/الشراء
- [ ] التقارير المتقدمة (AR/AP aging, cash flow, budgets)

المرجع لكل خطوة: [`docs/PORTING_NOTES.md`](docs/PORTING_NOTES.md).

---

## 📦 النشر على GitHub (وبناء ملف التثبيت)

المشروع مزوّد بـ **GitHub Actions** يولّد ملفات التثبيت تلقائياً عند رفع `Tag`.

### 1) أنشئ مستودعاً وارفع الكود
```bash
cd accounting-engine-desktop
git init
git add .
git commit -m "Accounting engine desktop app ported from ERPNext"
git branch -M main
git remote add origin https://github.com/<YOUR_USER>/accounting-engine-desktop.git
git push -u origin main
```

### 2) ارفع `Tag` ليبدأ البناء التلقائي
```bash
git tag v1.0.0
git push origin v1.0.0
```
> بعدها يفتح GitHub → **Actions** → ترى سير عمل **Build Installers** يبني ثلاثة نُسخ:
> `.exe` (Windows NSIS) · `.AppImage` (Linux) · `.dmg` (macOS).
> ثم يُرفقها تلقائياً كملفات في **Release** اسمه `v1.0.0`.

> تلميح: يمكنك أيضاً تشغيل السير عمل يدوياً من تبويب **Actions → Build Installers → Run workflow**.

### 3) البناء محلياً (اختياري)
```bash
cd app
npm install
npm run dist           # يبني لكل نظام التشغيل الحالي
npm run dist:win       # Windows .exe  (NSIS)
npm run dist:linux     # Linux .AppImage
npm run dist:mac       # macOS .dmg
```
الملفات الناتجة تظهر في `app/release/`.

> ⚠️ **نظام أسماء الملفات والـ icon:** أيقونة التطبيق في `app/resources/icon.png`.
> لتطبيق أيقونة Windows حقيقية، ضع `icon.ico` أو `icon.png` 512×512 في مجلد `resources/`,
> واترك electron-builder يبني الباقي.
> *(مجلد `resources/` جرى اختياره بدلاً من `build/` لأن أسماء مثل `build` و `dist`
> يُستبعد في بعض بيئات التحميل — وهذا يتجنّب فقدان الأيقونة.)*

> ⚠️ **المفاتيح/التوقيع:** بدون مفاتيح توقيع، ملفات macOS/Windows ستُبنى **غير موقَّعة**
> (لن تفتح في ماك دون تعديل). إضافة مفاتيح Apple/Windows لاحقاً من `Secrets` —
> التفاصيل في `docs/PORTING_NOTES.md`.

---

## ⚖️ الترخيص

السورس كود المرجعي (مجلد `reference/`) مأخوذ من ERPNext وهو تحت رخصة **GPLv3**. كود المشروع نفسه (المحرك المبوّر + التطبيق) تحت رخصة **MIT**. راجع `LICENSE` و `reference/README.md`.

> **ملاحظة قانونية/ترخيصية:** بما أن المحرك مترجم (ported) من كود GPLv3، فقد يكون من الأنسب ترخيص المحرك تحت GPLv3 نهائياً. راجع `docs/PORTING_NOTES.md` للحالة القانونية.
