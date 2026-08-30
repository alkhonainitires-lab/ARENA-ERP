# مرجع المحرك المحاسبي (من سورس كود ERPNext)

شرح تفصيلي لآلية عمل المحرك كما هي في `reference/erpnext-accounts/general_ledger.py`.
هذا المرجع هو الأساس الذي بُني عليه `app/src/engine/gl-engine.js`.

---

## 1) تدفّق الترحيل الكامل

أهم دالة هي `make_gl_entries`. تسمى عند اعتماد أي مستند محاسبي (قيد روزنامة،
فاتورة، دفعة، إيصال شراء…). تدفّقها:

```
make_gl_entries(gl_map, cancel, adv_adj, merge_entries, update_outstanding)
   │
   ├─ إذا لم يكن إلغاء:
   │   • التحقق من الميزانية (BudgetValidation.validate)
   │   • make_acc_dimensions_offsetting_entry  ← قيود موازنة للأبعاد المحاسبية
   │   • validate_accounting_period / validate_disabled_accounts
   │   • gl_map = process_gl_map(gl_map, merge_entries)
   │        ├─ distribute_gl_based_on_cost_center_allocation
   │        ├─ merge_similar_entries
   │        └─ toggle_debit_credit_if_negative
   │   • create_payment_ledger_entry   ← تحديث "الاستحقاق" لكل الأطراف (outstanding)
   │   • save_entries(gl_map)
   │        ├─ validate_cwip_accounts
   │        ├─ process_debit_credit_difference  ← تحقق التوازن + قيد التقريب
   │        ├─ check_freezing_date / validate_against_pcv
   │        └─ make_entry  → يُنشئ سجل GL Entry ويُحفظه
   │
   └─ إذا كان إلغاء: make_reverse_gl_entries  ← قيود معكوسة
```

---

## 2) `process_gl_map` (في `gl-engine.js`: `processGLMap`)

بعد بناء الخريطة الخام، تُعالج:

#### `merge_similar_entries` — دمج القيود المتشابهة
- تُحدد خصائص الدمج: `account, cost_center, party, party_type, voucher_detail_no,
  against_voucher, against_voucher_type, project, finance_book, voucher_no` + الأبعاد.
- أي قيدين لهما نفس المفتاح يُجمعان بجمع المدين والدائن.
- بعد ذلك تُحذف القيود الصفرية.

#### `toggle_debit_credit_if_negative` — قلب الإشارة
- إذا كان المدين والدائن سالبين ومتساويين ← تُقلب إشارة الاثنين.
- إذا كان المدين سالباً ← يُنقل إلى الدائن.
- إذا كان الدائن سالباً ← يُنقل إلى المدين.
- إذا كان `post_net_value` وكلاهما <= صفر ← يُعرض صافي.

---

## 3) التحقق من التوازن `process_debit_credit_difference`

الخطوة الأهم: التأكد أن `المدين − الدائن ≈ 0`.

```
precision = 2    (عدد خانات الأرقام)
allowance = الفرق المسموح قبل الرفض
   • Journal Entry / Payment Entry → ±5 / 10^precision = ±0.05
   • غير ذلك                        → ±0.5

diff = Σ( debit − credit )

if |diff| > allowance      → ارفض: "Debit and Credit not equal"
else if |diff| ≥ 1/10^precision  → أنشئ قيد Round Off لامتصاص الفرق
أعد التحقق بعد قيد التقريب
```

**قيد التقريب `make_round_off_gle`:**
- يُترحّل الفرق على حساب الشركة `round_off_account` ومركز التكلفة `round_off_cost_center`.
- إذا كان الفرق موجهاً (دائن أكثر) ← يُضاف مدين على Round Off، والعكس.

---

## 4) الحفظ `save_entries` → `make_entry`

لكل قيد في الخريطة يُنشأ سجل `GL Entry`:
- الحقول الموروثة من المستند: `company, posting_date, fiscal_year, voucher_type,
  voucher_no, remarks, is_opening, party_type, party, project, against_voucher…`.
- الحقول الخاصة: `account, cost_center, debit, credit, debit_in_account_currency,
  credit_in_account_currency, transaction_currency, transaction_exchange_rate,
  debit_in_transaction_currency, credit_in_transaction_currency`.

---

## 5) الإلغاء `make_reverse_gl_entries` / `set_as_cancel`

عند إلغاء مستند:
1. تُجلب كل قيوده غير الملغاة.
2. تُعلَّم كملغاة (`is_cancelled = 1`).
3. تُنشأ قيود **معكوسة**: `debit ↔ credit` (وعملهما بالعملة أيضاً) مع remark
   `"On cancellation of <voucher>"`.

في النسخة المبوّرة: `reverseGLEntries` في `gl-engine.js`.

---

## 6) بناء القيد `get_gl_dict` (في `gl-dict.js`)

كل قيد يحمل حقول المستند المشتركة ثم تُكتب فوقها حقول السطر. من
`base_gl_composer.py`:
- `posting_date`, `fiscal_year` (يُحسب من التاريخ)، `voucher_type`, `voucher_no`,
  `remarks`, `is_opening`.
- `account_currency`, `transaction_currency`, `transaction_exchange_rate`,
  `debit_in_account_currency`, `credit_in_account_currency`.

---

## 7) قواعد قيود المستندات (Compositors)

كل مستند له **منسّق (Composer)** يبني خريطة قيوده:

| مستند | القيود | الملف |
|---|---|---|
| Journal Entry | إسقاط مباشر لصفوف `accounts` | `journal_entry_gl_composer.py` |
| Sales Invoice | Dr Receivable / Cr Sales / Cr Tax / (Dr COGS − Cr Stock) | `sales_invoice_gl_composer.py` |
| Payment Entry | Dr Payable/Expense / Cr Bank | `payment_entry.py` |

التفاصيل في [`GL_RULES.md`](GL_RULES.md).
