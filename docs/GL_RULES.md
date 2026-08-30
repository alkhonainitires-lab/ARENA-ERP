# قواعد القيود المحاسبية (Posting Rules)

جدول يلخّص **أي حساب يُدوَّن مديناً/دائناً** لكل نوع مستند، كما في ERPNext.
المرجع: `reference/erpnext-accounts/*_gl_composer.py`.

## قيد اليومية (Journal Entry)
- **توازن:** مجموع مدين = مجموع دائن.
- **الإسقاط:** كل صف في `journal_entry_account` يصبح قيداً. لا توجد "قاعدة" مضافة.
- **حساب الفرق:**
  - إذا كانت المبالغ بعملة أجنبية → عمودا `debit_in_account_currency`.
  - يُحسب `debit` (بعملة الشركة) عبر سعر الصرف.

## فاتورة المبيعات (Sales Invoice) — المشهورة
| الحساب | مدين/دائن | المبلغ |
|---|---|---|
| Accounts Receivable | **مدين** | الإجمالي (صافي + ضريبة) |
| Sales (Income) | **دائن** | صافي |
| VAT Payable | **دائن** | الضريبة |
| Cost of Goods Sold | **مدين** | تكلفة البضاعة |
| Stock | **دائن** | تكلفة البضاعة |

> بالإضافة في ERPNext الفعلي: خصومات (discounts)، إيراد مؤجّل (deferred revenue)،
> مصاريف دفع (POS)، استهلاك (loyalty)، إلخ. كلها تُضاف كقيود مدين/دائن على
> حساباتها الخاصة. التفاصيل في `sales_invoice_gl_composer.py`.

## دفعة (Payment Entry)
| الحساب | مدين/دائن | المبلغ |
|---|---|---|
| Accounts Payable / Expense | **مدين** | المدفوع |
| Bank / Cash | **دائن** | المدفوع |

## إيصال/فاتورة شراء (Purchase Invoice)
| الحساب | مدين/دائن | المبلغ |
|---|---|---|
| Stock / Expense | **مدين** | صافي |
| VAT Receivable | **مدين** | ضريبة |
| Accounts Payable | **دائن** | الإجمالي |

## قواعد عامة (من `accounts_controller.py` + `general_ledger.py`)

- **`root_type` دفع/سحب:** حسابات `Receivable` و `Payable` تتطلب `party_type` / `party`.
- **حسابات مراكز التكلفة:** أي حساب من نوع PL يحتاج مركز تكلفة.
- **حسابات الأصول/COGS:** حسابات `Stock` و `Expense` تُتحقق من وجود مركز تكلفة.
- **فارق العملة:** عند التحويل يُنشأ "Exchange Gain Or Loss" تلقائياً.

---

## كيفية إضافة مستند جديد (خطوة بخطوة)

1. أنشئ جدول header + child (مثل `sales_invoice`).
2. اكتب **Composer** يُرجع قائمة `gl_map` (استخدم `getGLDict`).
3. استدعِ `postGL(db, glMap)` — المحرك يتكفّل بالتوازن/الدمج/التقريب/الحفظ.
4. أضف خدمات `post`/`cancel` تستدعي `reverseGLEntries`.

مثال كامل في `app/src/services/sales-invoice.js`.
