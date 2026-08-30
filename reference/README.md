# Reference Source (from ERPNext)

هذا المجلد يحتوي على **السورس كود الفعلي** لملفات المحاسبة في
[ERPNext](https://github.com/frappe/erpnext) (رخصة GPLv3)، منسوخة كما هي كمرجع
يبني عليه هذا المشروع. التنسيق في رمز `#` (comments) في أعلى كل ملف منسوخ كما هو.

الملفات وصلت من نسخة **develop** لـ `frappe/erpnext` عبر `git clone --depth 1`.

```
erpnext-accounts/            ← وحدات الحسابات
├── general_ledger.py            🔥 المحرك الرئيسي: make_gl_entries, process_gl_map,
│                                   merge_similar_entries, toggle_debit_credit_if_negative,
│                                   process_debit_credit_difference, make_round_off_gle,
│                                   make_reverse_gl_entries, set_as_cancel
├── base_gl_composer.py          بناء حقول القيد المشتركة (get_gl_dict, add_gl_entry)
├── journal_entry_gl_composer.py منسّق قيود قيد اليومية (JournalEntryGLComposer)
├── sales_invoice.py             مستند فاتورة المبيعات
├── sales_invoice_gl_composer.py منسّق قيود فاتورة المبيعات (SalesInvoiceGLComposer)
├── payment_entry.py             مستند الدفعات
├── taxes.py                     Service حساب الضرائب (set_balance_in_account_currency…)
└── utils.py                     أدوات: fiscal year, balances, outstanding, get_coa…

erpnext-controllers/          ← وحدات التحكم المشتركة
├── accounts_controller.py       AccountsController (وريث كل المستندات المحاسبية)
├── stock_controller.py          StockController
├── stock_ledger.py              سجل المخزون (Stock Ledger)
└── taxes_and_totals.py          حساب الإجماليات والضرائب
```

## خريطة الملف المهم → أين يُستخدم في هذا المشروع

| ملف ERPNext | الدور | نظيره في `app/src` |
|---|---|---|
| `general_ledger.py` | ترحيل القيود وتوازنها وتقريبها وإلغاؤها | `engine/gl-engine.js` |
| `base_gl_composer.py` | `get_gl_dict` | `engine/gl-dict.js` |
| `journal_entry_gl_composer.py` | بناء خريطة قيد اليومية | `services/journal.js` |
| `sales_invoice_gl_composer.py` | بناء خريطة قيود الفاتورة | `services/sales-invoice.js` |
| `utils.py` | السنة المالية والموازين | `engine/gl-engine.js` + `reports/reports.js` |
| `accounts_controller.py` | القواعد العامة للمستندات | (مرجع) |
| `stock_ledger.py` | مخزون تكلفة فعلي | (مرجع — للخطوات القادمة) |

> **الترخيص:** هذه الملفات الأصيلة تبقى تحت **GPLv3** كما هي من ERPNext. فلا تُعدّل رخصتها.
> المحرك المبوّر (في `app/src`) هو إعادة كتابة بالـ JavaScript، وراجع `docs/PORTING_NOTES.md`.
