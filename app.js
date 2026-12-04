// ================= منع السحب للتحديث (Pull-to-Refresh) =================
(function() {
    let touchStartY = 0;
    let touchStartX = 0;

    function findScrollable(el) {
        while (el && el !== document.body && el.nodeType === 1) {
            const s = window.getComputedStyle(el);
            if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
                return el;
            }
            el = el.parentElement;
        }
        return null;
    }

    window.addEventListener('touchstart', function(e) {
        if (e.touches.length === 1) {
            touchStartY = e.touches[0].clientY;
            touchStartX = e.touches[0].clientX;
        }
    }, { passive: true });

    window.addEventListener('touchmove', function(e) {
        if (e.touches.length !== 1) return;
        const deltaY = e.touches[0].clientY - touchStartY;
        const deltaX = Math.abs(e.touches[0].clientX - touchStartX);

        if (deltaX > Math.abs(deltaY)) return;
        if (e.target.closest && e.target.closest('input, textarea, select')) return;
        if (deltaY <= 0) return;

        const scrollable = findScrollable(e.target);
        if (!scrollable || scrollable.scrollTop <= 0) {
            if (e.cancelable) e.preventDefault();
        }
    }, { passive: false });
})();

// ================= الثوابت والحالة =================
const DEFAULT_BOOK_ID = 'default-book';
const DEFAULT_USER_NAME = 'مستخدم جديد';
const BANK_FEE_AMOUNT = 1000;
const BANK_FEE_EVERY = 10;
const EDITABLE_TYPES = ['income', 'expense'];

let appState = {
    dataVersion: 2,
    userName: DEFAULT_USER_NAME,
    activeBookId: DEFAULT_BOOK_ID,
    books: [
        { id: DEFAULT_BOOK_ID, name: DEFAULT_USER_NAME, isDefault: true, createdAt: new Date().toISOString() }
    ],
    transactions: [],
    loans: []
};

let uiState = { search: '', dateFilter: '', sortDesc: true };
// الفلاتر المتقدمة: تُحفظ في الذاكرة فقط وترجع للافتراضي (التاريخ / الجميع) عند فتح التطبيق من جديد
const FILTER_GROUPS = [
    { key: 'date', label: 'التاريخ', icon: 'fa-regular fa-calendar' },
    { key: 'type', label: 'نوع السجلات', icon: 'fa-solid fa-pen-to-square' },
    { key: 'payment', label: 'طريقة الدفع', icon: 'fa-regular fa-credit-card' },
    { key: 'name', label: 'اسم', icon: 'fa-regular fa-user' },
    { key: 'category', label: 'فئة', icon: 'fa-solid fa-tag' },
    { key: 'attachment', label: 'مرفق', icon: 'fa-solid fa-paperclip' }
];
const DEFAULT_FILTER_GROUP = 'date';
function freshFilters() {
    return { date: 'all', type: 'all', payment: 'all', name: 'all', category: 'all', attachment: 'all' };
}
let activeFilterGroup = DEFAULT_FILTER_GROUP;
let advancedFilters = freshFilters();

const PAYMENT_METHODS = [
    { value: 'cash', ar: 'نقداً', en: 'Cash', icon: 'fa-solid fa-money-bill-wave' },
    { value: 'cheque', ar: 'شيك', en: 'Cheque', icon: 'fa-solid fa-money-check-dollar' },
    { value: 'debit', ar: 'بطاقة', en: 'Debit Card', icon: 'fa-regular fa-credit-card' },
    { value: 'online', ar: 'إلكتروني', en: 'Online', icon: 'fa-solid fa-globe' }
];

let pendingIsEdit = false;
let appConfirmAction = null;
let editingLoanId = null;

let isMultiSelectMode = false;
let selectedTxIds = new Set();

function toggleMultiSelectMode() {
    isMultiSelectMode = !isMultiSelectMode;
    if (!isMultiSelectMode) {
        selectedTxIds.clear();
    }
    renderTransactions();
    openToast(isMultiSelectMode ? 'تم تفعيل وضع التحديد المتعدد' : 'تم إيقاف وضع التحديد المتعدد');
}

function exitMultiSelectMode() {
    isMultiSelectMode = false;
    selectedTxIds.clear();
    renderTransactions();
}

function selectAllVisibleTransactions() {
    const visible = getVisibleTransactions();
    const allSelected = visible.every(t => selectedTxIds.has(t.id));
    if (allSelected) {
        visible.forEach(t => selectedTxIds.delete(t.id));
    } else {
        visible.forEach(t => selectedTxIds.add(t.id));
    }
    renderTransactions();
}

function toggleSelectTransaction(id) {
    if (selectedTxIds.has(id)) {
        selectedTxIds.delete(id);
    } else {
        selectedTxIds.add(id);
    }
    renderTransactions();
}

function deleteSelectedTransactions() {
    if (selectedTxIds.size === 0) {
        openToast('الرجاء تحديد معاملة واحدة على الأقل للحذف');
        return;
    }

    askConfirm({
        title: 'حذف المعاملات المحددة',
        html: `هل أنت متأكد من رغبتك في حذف <span class="font-bold text-red-400">${selectedTxIds.size}</span> معاملة محددة؟ <br><span class="text-[11px] text-amber-400 mt-1 block">ملاحظة: سيتم حذف معاملات الديون والسداد المرتبطة بها أيضاً لتجنب أي تعارض.</span>`,
        okText: 'نعم، احذف المعاملات'
    }, () => {
        const bookId = appState.activeBookId;
        const txIdsToDelete = Array.from(selectedTxIds);

        txIdsToDelete.forEach(txId => {
            const tx = appState.transactions.find(t => t.id === txId);
            if (!tx) return;

            if (tx.loanId) {
                const loan = appState.loans.find(l => l.id === tx.loanId);
                if (loan) {
                    appState.loans = appState.loans.filter(l => l.id !== loan.id);
                    appState.transactions = appState.transactions.filter(t => t.loanId !== loan.id && t.repayOf !== txId);
                }
            }

            appState.transactions = appState.transactions.filter(t => t.id !== txId);
        });

        const feeMsg = reconcileBankFees(bookId);
        saveData();
        isMultiSelectMode = false;
        selectedTxIds.clear();
        render();
        openToast(feeMsg || 'تم حذف المعاملات المحددة بنجاح');
    });
}

function promptClearBookTransactions() {
    const book = appState.books.find(b => b.id === appState.activeBookId);
    if (!book) return;
    document.getElementById('clearBookTargetName').innerText = `"${book.name}"`;
    document.getElementById('clearBookConfirmModal').classList.remove('hidden');
}

function closeClearBookModal() {
    document.getElementById('clearBookConfirmModal').classList.add('hidden');
}

function confirmClearBookTransactions() {
    const bookId = appState.activeBookId;
    closeClearBookModal();

    const loansToRemove = appState.loans.filter(l => l.fromBookId === bookId || l.toBookId === bookId);
    const loanIdsToRemove = new Set(loansToRemove.map(l => l.id));

    appState.loans = appState.loans.filter(l => !loanIdsToRemove.has(l.id));

    appState.transactions = appState.transactions.filter(t => {
        if (t.bookId === bookId) return false;
        if (t.loanId && loanIdsToRemove.has(t.loanId)) return false;
        return true;
    });

    saveData();
    isMultiSelectMode = false;
    selectedTxIds.clear();
    render();
    openToast('تم حذف جميع معاملات الدفتر والبدء من جديد بنجاح');
}
let loansManagerHighlight = null;

let editingTxId = null;
let currentModalType = 'expense';
let pendingExpenseData = null;
let selectedLenderBookId = null;
let activeSmartLoan = null;
let bookIdPendingDeletion = null;
let bookIdPendingRename = null;
let toastTimer = null;

// ================= دوال مساعدة =================
let lastTs = 0;
function nextTs() {
    const n = Date.now();
    lastTs = n > lastTs ? n : lastTs + 1;
    return lastTs;
}
function uid(prefix) {
    return prefix + '_' + nextTs();
}
function pad2(n) { return String(n).padStart(2, '0'); }
function localDateStr(d) {
    d = d || new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function localTimeStr(d) {
    d = d || new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}
function numberFormat(num) {
    let n = Number(num) || 0;
    if (Math.abs(n) < 0.005) n = 0;
    return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
function getBookName(bookId, fallback) {
    const b = appState.books.find(x => x.id === bookId);
    return b ? b.name : (fallback || 'دفتر آخر');
}
function compareTxAsc(a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if ((a.time || '') !== (b.time || '')) return (a.time || '') < (b.time || '') ? -1 : 1;
    return (a.ts || 0) - (b.ts || 0);
}

function formatDateArabic(dateStr) {
    if (!dateStr) return '';
    const p = dateStr.split('-').map(Number);
    if (p.length !== 3 || p.some(isNaN)) return dateStr;
    const d = new Date(p[0], p[1] - 1, p[2]);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('ar-EG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

function formatTime12Hour(timeStr) {
    if (!timeStr) return '';
    const parts = timeStr.split(':');
    if (parts.length < 2) return timeStr;
    let hours = parseInt(parts[0], 10);
    const minutes = parts[1];
    const ampm = hours >= 12 ? 'م' : 'ص';
    hours = hours % 12;
    hours = hours ? hours : 12;
    return `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
}

function openToast(message) {
    const toast = document.getElementById('toast');
    toast.innerText = message;
    toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toast.classList.add('hidden');
    }, 3000);
}

// ================= التحميل والحفظ =================
function loadData() {
    const saved = localStorage.getItem('cashbook_clean_app_state');
    if (saved) {
        try {
            const parsed = JSON.parse(saved);
            if (parsed && Array.isArray(parsed.books) && parsed.books.length) {
                appState = parsed;
            }
        } catch (e) {
            console.error('Error loading data', e);
        }
    }
    normalizeState();
}

function saveData() {
    localStorage.setItem('cashbook_clean_app_state', JSON.stringify(appState));
}

// الدفتر الافتراضي: اسمه هو اسم المستخدم، مثبّت أولاً، ولا يُحذف
function ensureDefaultBook() {
    let def = appState.books.find(b => b.id === DEFAULT_BOOK_ID);
    if (!def) {
        def = { id: DEFAULT_BOOK_ID, name: appState.userName, createdAt: new Date().toISOString() };
    }
    def.isDefault = true;
    def.name = appState.userName;

    const others = appState.books.filter(b => b !== def);
    others.forEach(b => {
        if (b.name.trim().toLowerCase() === def.name.trim().toLowerCase()) {
            b.name = b.name + ' (2)';
        }
        b.isDefault = false;
    });
    appState.books = [def, ...others];
}

function normalizeState() {
    if (!appState.userName || !String(appState.userName).trim()) appState.userName = DEFAULT_USER_NAME;
    if (!Array.isArray(appState.books)) appState.books = [];
    if (!Array.isArray(appState.transactions)) appState.transactions = [];
    if (!Array.isArray(appState.loans)) appState.loans = [];
    delete appState.filter;

    ensureDefaultBook();

    if (!appState.books.some(b => b.id === appState.activeBookId)) {
        appState.activeBookId = DEFAULT_BOOK_ID;
    }
    appState.transactions.forEach((t, i) => {
        if (!t.ts) {
            const m = String(t.id || '').match(/\d{12,}/);
            t.ts = m ? Number(m[0]) : i;
        }
    });
    migrateLoansToV2();
}

// ترحيل البيانات القديمة: السلفة تُخصم فعلياً من الدفتر المُسلِف
function migrateLoansToV2() {
    if ((appState.dataVersion || 1) >= 2) return;

    [...appState.loans].forEach(loan => {
        if (!appState.books.some(b => b.id === loan.fromBookId)) return;
        const hasLent = appState.transactions.some(t => t.loanId === loan.id && t.type === 'lent');
        if (!hasLent) {
            appState.transactions.push({
                id: uid('t_lent'),
                ts: nextTs(),
                bookId: loan.fromBookId,
                type: 'lent',
                amount: loan.amount,
                date: loan.date || localDateStr(),
                time: loan.time || '00:00',
                name: `سلفة إلى ${getBookName(loan.toBookId)}`,
                category: 'سلفة',
                note: '',
                loanId: loan.id
            });
        }
    });

    [...appState.transactions].filter(t => t.type === 'repay' && t.loanId).forEach(rep => {
        const loan = appState.loans.find(l => l.id === rep.loanId);
        if (!loan || !appState.books.some(b => b.id === loan.fromBookId)) return;
        const hasCollect = appState.transactions.some(t => t.type === 'collect' && t.repayOf === rep.id);
        if (!hasCollect) {
            appState.transactions.push({
                id: uid('t_col'),
                ts: nextTs(),
                bookId: loan.fromBookId,
                type: 'collect',
                amount: rep.amount,
                date: rep.date,
                time: rep.time,
                name: `استرداد سلفة من ${getBookName(loan.toBookId)}`,
                category: 'استرداد سلفة',
                note: '',
                loanId: loan.id,
                repayOf: rep.id
            });
        }
    });

    appState.dataVersion = 2;
    saveData();
}

// ================= الحسابات المالية =================
function getBookStats(bookId) {
    let income = 0, expense = 0, loanIn = 0, loanOut = 0, count = 0;
    appState.transactions.forEach(t => {
        if (t.bookId !== bookId) return;
        count++;
        const a = Number(t.amount) || 0;
        switch (t.type) {
            case 'income': income += a; break;
            case 'advance':
            case 'collect': loanIn += a; break;
            case 'lent':
            case 'repay': loanOut += a; break;
            default: expense += a;
        }
    });
    const lentOut = appState.loans
        .filter(l => l.fromBookId === bookId && l.remainingAmount > 0)
        .reduce((s, l) => s + l.remainingAmount, 0);
    const borrowed = appState.loans
        .filter(l => l.toBookId === bookId && l.remainingAmount > 0)
        .reduce((s, l) => s + l.remainingAmount, 0);
    const balance = round2(income + loanIn - expense - loanOut);
    return {
        income: round2(income),
        expense: round2(expense),
        loanIn: round2(loanIn),
        loanOut: round2(loanOut),
        balance: balance,
        lentOut: round2(lentOut),
        borrowed: round2(borrowed),
        full: round2(balance + lentOut),
        count: count
    };
}

function getBookAvailableAmount(bookId) {
    return getBookStats(bookId).balance;
}

// ================= رسوم البنك =================
function getRegularExpenseCount(bookId) {
    return appState.transactions.filter(t => t.bookId === bookId && t.type === 'expense' && !t.isAutoBankFee).length;
}

function updateBankFeeCounter() {
    const count = getRegularExpenseCount(appState.activeBookId);
    const currentCount = count % BANK_FEE_EVERY;
    const remaining = BANK_FEE_EVERY - currentCount;
    const percentage = (currentCount / BANK_FEE_EVERY) * 100;

    document.getElementById('bankFeeCountText').innerText = `${currentCount} / ${BANK_FEE_EVERY}`;
    document.getElementById('bankFeeRemainingText').innerText = `متبقي ${remaining} مصروفات لخصم ${numberFormat(BANK_FEE_AMOUNT)} ج.س`;
    document.getElementById('bankFeeProgressBar').style.width = `${percentage}%`;
}

function reconcileBankFees(bookId) {
    const owed = Math.floor(getRegularExpenseCount(bookId) / BANK_FEE_EVERY);
    const fees = appState.transactions
        .filter(t => t.bookId === bookId && t.isAutoBankFee)
        .sort(compareTxAsc);

    if (fees.length === owed) return '';

    if (fees.length < owed) {
        const toAdd = owed - fees.length;
        for (let i = 0; i < toAdd; i++) {
            appState.transactions.unshift({
                id: uid('t_bankfee'),
                ts: nextTs(),
                bookId: bookId,
                type: 'expense',
                amount: BANK_FEE_AMOUNT,
                date: localDateStr(),
                time: localTimeStr(),
                name: 'رسوم بنكية (عن 10 مصروفات)',
                category: 'رسوم بنكية',
                note: 'خصم تلقائي للرسوم البنكية بعد إتمام 10 مصروفات',
                isAutoBankFee: true
            });
        }
        let msg = `🏦 تم خصم ${numberFormat(toAdd * BANK_FEE_AMOUNT)} ج.س رسوم بنكية تلقائياً`;
        if (getBookStats(bookId).balance < 0) msg += ' (الرصيد أصبح سالباً)';
        return msg;
    }

    const toRemove = fees.length - owed;
    const removeIds = new Set(fees.slice(-toRemove).map(f => f.id));
    appState.transactions = appState.transactions.filter(t => !removeIds.has(t.id));
    return `تم إلغاء رسوم بنكية بقيمة ${numberFormat(toRemove * BANK_FEE_AMOUNT)} ج.س لانخفاض عدد المصروفات`;
}

// ================= الرسم الرئيسي =================
function render() {
    document.getElementById('modalOwnerName').innerText = appState.userName;
    document.getElementById('headerUserName').innerText = appState.userName;

    let activeBook = appState.books.find(b => b.id === appState.activeBookId);
    if (!activeBook && appState.books.length > 0) {
        appState.activeBookId = appState.books[0].id;
        activeBook = appState.books[0];
    }
    if (activeBook) {
        document.getElementById('activeBookName').innerText = activeBook.name;
    }

    refreshFilterUi();
    renderTransactions();
    updateSummary();
    updateBankFeeCounter();
    renderBooksList();
    renderAllBooksView();
}

// ================= الفلاتر والبحث والفرز =================
function toggleSearchBar() {
    const bar = document.getElementById('searchBar');
    const willShow = bar.classList.contains('hidden');
    bar.classList.toggle('hidden');
    if (willShow) {
        document.getElementById('searchInput').focus();
    } else {
        clearSearch();
    }
}

function onSearchInput(value) {
    uiState.search = (value || '').trim().toLowerCase();
    renderTransactions();
}

function clearSearch() {
    uiState.search = '';
    document.getElementById('searchInput').value = '';
    renderTransactions();
}

function openDateFilter() {
    const el = document.getElementById('dateFilterInput');
    el.value = uiState.dateFilter || '';
    try {
        if (el.showPicker) el.showPicker();
        else { el.focus(); el.click(); }
    } catch (e) {
        el.focus();
        el.click();
    }
}

function onDateFilterChanged(value) {
    uiState.dateFilter = value || '';
    updateDateChip();
    renderTransactions();
}

function clearDateFilter() {
    uiState.dateFilter = '';
    document.getElementById('dateFilterInput').value = '';
    updateDateChip();
    renderTransactions();
}

function updateDateChip() {
    const chip = document.getElementById('dateFilterChip');
    if (uiState.dateFilter) {
        document.getElementById('dateFilterLabel').innerText = formatDateArabic(uiState.dateFilter);
        chip.classList.remove('hidden');
    } else {
        chip.classList.add('hidden');
    }
}

function toggleSort() {
    uiState.sortDesc = !uiState.sortDesc;
    renderTransactions();
    openToast(uiState.sortDesc ? 'الترتيب: الأحدث أولاً' : 'الترتيب: الأقدم أولاً');
}

function getTxDisplayName(t) {
    const loan = t.loanId ? appState.loans.find(l => l.id === t.loanId) : null;
    if (loan) {
        const lender = appState.books.find(b => b.id === loan.fromBookId);
        const borrower = appState.books.find(b => b.id === loan.toBookId);
        if (t.type === 'advance' && lender) return `سلفة من ${lender.name}`;
        if (t.type === 'repay' && lender) return `سداد سلفة لـ ${lender.name}`;
        if (t.type === 'lent' && borrower) return `سلفة إلى ${borrower.name}`;
        if (t.type === 'collect' && borrower) return `استرداد سلفة من ${borrower.name}`;
    }
    return t.name || '-';
}

function getVisibleTransactions() {
    let list = appState.transactions.filter(t => t.bookId === appState.activeBookId);

    if (uiState.dateFilter) {
        list = list.filter(t => t.date === uiState.dateFilter);
    }

    if (uiState.search) {
        const q = uiState.search;
        list = list.filter(t => {
            const hay = [getTxDisplayName(t), t.category, t.note, String(t.amount)].join(' ').toLowerCase();
            return hay.includes(q);
        });
    }

    const f = advancedFilters;
    if (f.type !== 'all') list = list.filter(t => t.type === f.type);
    if (f.date !== 'all') {
        const n = new Date(), today = localDateStr(n);
        if (f.date === 'daily') list = list.filter(t => t.date === today);
        if (f.date === 'weekly') {
            const from = localDateStr(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 6));
            list = list.filter(t => t.date >= from && t.date <= today);
        }
        if (f.date === 'monthly') list = list.filter(t => (t.date || '').slice(0, 7) === today.slice(0, 7));
    }
    if (f.payment !== 'all') list = list.filter(t => (t.paymentMethod || '').toLowerCase() === f.payment);
    if (f.name !== 'all') {
        const q = f.name.toLowerCase();
        list = list.filter(t => getTxDisplayName(t).toLowerCase().includes(q));
    }
    if (f.category !== 'all') list = list.filter(t => (t.category || '') === f.category);
    if (f.attachment !== 'all') {
        list = list.filter(t => f.attachment === 'with' ? !!(t.attachment || t.note) : !(t.attachment || t.note));
    }
    list.sort(compareTxAsc);
    if (uiState.sortDesc) list.reverse();
    return list;
}

const TX_STYLES = {
    income:  { color: 'text-emerald-400', badge: 'دخل', sign: '+ ', badgeClass: 'text-gray-300' },
    expense: { color: 'text-red-400', badge: 'مصروف', sign: '- ', badgeClass: 'text-gray-300' },
    advance: { color: 'text-sky-400', badge: 'سلفة مستلمة', sign: '+ ', badgeClass: 'text-sky-400 font-bold' },
    collect: { color: 'text-teal-400', badge: 'استرداد سلفة', sign: '+ ', badgeClass: 'text-teal-400 font-bold' },
    repay:   { color: 'text-amber-400', badge: 'سداد سلفة', sign: '- ', badgeClass: 'text-amber-400 font-bold' },
    lent:    { color: 'text-orange-400', badge: 'سلفة مُعطاة', sign: '- ', badgeClass: 'text-orange-400 font-bold' },
    fee:     { color: 'text-amber-400', badge: '🏦 رسوم بنك', sign: '- ', badgeClass: 'text-amber-400 font-bold' }
};

function countActiveFilters() {
    return Object.values(advancedFilters).filter(v => v !== 'all').length;
}

function toggleFilterMenu(event) {
    if (event) event.stopPropagation();
    document.getElementById('filterDropdown').classList.toggle('hidden');
}

function closeFilterMenu() {
    document.getElementById('filterDropdown').classList.add('hidden');
}

document.addEventListener('click', e => {
    const menu = document.getElementById('filterDropdown');
    const button = document.getElementById('filterMenuButton');
    if (menu && button && !menu.contains(e.target) && !button.contains(e.target)) menu.classList.add('hidden');
});

function distinctTxValues(field) {
    const out = [];
    appState.transactions.forEach(t => {
        if (t.bookId !== appState.activeBookId) return;
        const v = field === 'name' ? getTxDisplayName(t) : t.category;
        if (v && v !== '-' && !out.includes(v)) out.push(v);
    });
    return out;
}

function getFilterOptions(group) {
    switch (group) {
        case 'date': return [['all', 'الجميع'], ['daily', 'يومياً'], ['weekly', 'أسبوعياً'], ['monthly', 'شهرياً']];
        case 'type': return [['all', 'الجميع'], ['income', 'المدخلات'], ['expense', 'المنصرفات']];
        case 'payment': return [['all', 'الجميع'], ...PAYMENT_METHODS.map(m => [m.value, m.en])];
        case 'attachment': return [['all', 'الجميع'], ['with', 'مع مرفق/ملاحظة'], ['without', 'بدون مرفق/ملاحظة']];
        case 'category': return [['all', 'الجميع'], ...distinctTxValues('category').map(v => [v, v])];
        case 'name': return [['all', 'الجميع'], ...distinctTxValues('name').map(v => [v, v])];
        default: return [['all', 'الجميع']];
    }
}

function refreshFilterUi() {
    if (advancedFilters.category !== 'all' && !distinctTxValues('category').includes(advancedFilters.category)) {
        advancedFilters.category = 'all';
    }
    renderFilterMenu();
    renderFilterPills();
    updateFilterBadge();
}

function renderFilterMenu() {
    const menu = document.getElementById('filterDropdown');
    if (!menu) return;
    menu.innerHTML = '';
    FILTER_GROUPS.forEach(g => {
        const isCurrent = g.key === activeFilterGroup;
        const hasValue = advancedFilters[g.key] !== 'all';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'menuitem');
        btn.className = 'filter-menu-item' + (isCurrent ? ' active' : '');
        btn.innerHTML = `<i class="${g.icon}"></i><span class="flex-1 text-right">${g.label}</span>`
            + (hasValue ? '<span class="filter-dot" title="فلتر مفعّل"></span>' : '')
            + (isCurrent ? '<i class="fa-solid fa-check text-[10px] !text-blue-400"></i>' : '');
        btn.addEventListener('click', () => showFilterOptions(g.key));
        menu.appendChild(btn);
    });
    if (countActiveFilters() > 0) {
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.setAttribute('role', 'menuitem');
        reset.className = 'filter-menu-item filter-menu-reset';
        reset.innerHTML = '<i class="fa-solid fa-filter-circle-xmark"></i><span class="flex-1 text-right">إزالة كل الفلاتر</span>';
        reset.addEventListener('click', () => resetAdvancedFilters());
        menu.appendChild(reset);
    }
}

function renderFilterPills() {
    const container = document.getElementById('filterOptionsButtons');
    const nameInput = document.getElementById('filterNameValue');
    if (!container || !nameInput) return;
    container.innerHTML = '';

    const group = activeFilterGroup;
    const current = advancedFilters[group];           
    getFilterOptions(group).forEach(([value, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'filter-option' + (current === value ? ' active' : '');
        btn.textContent = label;
        btn.addEventListener('click', () => selectFilterValue(group, value));
        container.appendChild(btn);
    });

    nameInput.classList.toggle('hidden', group !== 'name');
    if (group === 'name' && document.activeElement !== nameInput) {
        nameInput.value = current === 'all' ? '' : current;
    }
}

function updateFilterBadge() {
    const badge = document.getElementById('advancedFilterCount');
    if (!badge) return;
    const n = countActiveFilters();
    badge.textContent = n ? String(n) : '';
    badge.classList.toggle('hidden', !n);
    badge.classList.toggle('flex', n > 0);
}

function showFilterOptions(group) {
    activeFilterGroup = group;
    closeFilterMenu();
    renderFilterMenu();
    renderFilterPills();
}

function selectFilterValue(group, value) {
    advancedFilters[group] = value;
    if (group === 'name') document.getElementById('filterNameValue').value = value === 'all' ? '' : value;
    afterFilterChange();
}

function applyNamedFilter() {
    const v = document.getElementById('filterNameValue').value.trim();
    advancedFilters.name = v || 'all';
    afterFilterChange();
}

function afterFilterChange() {
    renderFilterMenu();
    renderFilterPills();
    updateFilterBadge();
    renderTransactions();
}

function resetAdvancedFilters() {
    advancedFilters = freshFilters();
    document.getElementById('filterNameValue').value = '';
    closeFilterMenu();
    afterFilterChange();
}

function resetBookScopedFilters() {
    advancedFilters.name = 'all';
    advancedFilters.category = 'all';
    const input = document.getElementById('filterNameValue');
    if (input) input.value = '';
}

function setActiveBook(bookId) {
    if (appState.activeBookId !== bookId) resetBookScopedFilters();
    appState.activeBookId = bookId;
    saveData();
}

function renderTransactions() {
    const container = document.getElementById('transactionsContainer');
    container.innerHTML = '';
    updateMultiSelectBar();

    const filtered = getVisibleTransactions();

    if (filtered.length === 0) {
        const hasAny = appState.transactions.some(t => t.bookId === appState.activeBookId);
        const hasFilters = uiState.search || uiState.dateFilter || countActiveFilters() > 0;

        if (hasAny && hasFilters) {
            container.innerHTML = `
                <div class="flex flex-col items-center justify-center h-64 text-gray-500 text-center">
                    <i class="fa-solid fa-filter-circle-xmark text-4xl mb-3 opacity-30"></i>
                    <p class="text-xs font-medium text-gray-400">لا توجد نتائج مطابقة للتصفية الحالية</p>
                </div>
            `;
            return;
        }

        const avail = getBookAvailableAmount(appState.activeBookId);
        container.innerHTML = `
            <div class="flex flex-col items-center justify-center h-64 text-gray-500 text-center">
                <i class="fa-solid fa-receipt text-4xl mb-3 opacity-30"></i>
                <p class="text-xs font-medium text-gray-400">لا توجد سجلات في هذا الدفتر</p>
                <p class="text-[10px] text-gray-600 mt-1">إضغط على زر "+ دخل" أو "- المصروفات" لإضافة سجل جديد</p>
                ${avail <= 0 ? `
                    <button id="emptyBorrowBtn" class="mt-4 text-xs font-bold bg-[#131b2e] hover:bg-[#1a253c] text-blue-400 px-3.5 py-2 rounded-xl border border-[#1f293d] flex items-center gap-2 shadow-sm transition">
                        <i class="fa-solid fa-hand-holding-dollar"></i>
                        <span>استلاف رصيد من دفتر آخر</span>
                    </button>
                ` : ''}
            </div>
        `;
        const btn = document.getElementById('emptyBorrowBtn');
        if (btn) btn.addEventListener('click', () => openBorrowModal());
        return;
    }

    const groups = [];
    const groupIndex = {};
    filtered.forEach(t => {
        if (groupIndex[t.date] === undefined) {
            groupIndex[t.date] = groups.length;
            groups.push({ date: t.date, txs: [] });
        }
        groups[groupIndex[t.date]].txs.push(t);
    });

    groups.forEach(group => {
        const dateHeader = document.createElement('div');
        dateHeader.className = 'text-xs font-medium text-gray-400 mb-2 mt-3';
        dateHeader.innerText = formatDateArabic(group.date);
        container.appendChild(dateHeader);

        group.txs.forEach(t => {
            const style = t.isAutoBankFee ? TX_STYLES.fee : (TX_STYLES[t.type] || TX_STYLES.expense);
            const isSelected = selectedTxIds.has(t.id);

            const card = document.createElement('div');
            card.className = `bg-[#121926] hover:bg-[#161f31] border rounded-2xl p-3.5 mb-2.5 transition cursor-pointer flex items-center justify-between ${isMultiSelectMode && isSelected ? 'bg-[#1b263e] border-blue-500 shadow-lg shadow-blue-500/10' : 'border-[#1a2338]'}`;

            card.style.userSelect = 'none';
            card.style.webkitUserSelect = 'none';
            card.style.webkitTouchCallout = 'none';
            card.addEventListener('contextmenu', e => e.preventDefault());

            // الضغط المطوّل: يفعّل التحديد المتعدد ويحدد هذه المعاملة
            let pressTimer = null, pressX = 0, pressY = 0, longPressed = false;
            const cancelPress = () => { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } };
            card.addEventListener('pointerdown', e => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                longPressed = false;
                pressX = e.clientX; pressY = e.clientY;
                cancelPress();
                pressTimer = setTimeout(() => {
                    pressTimer = null;
                    longPressed = true;
                    if (navigator.vibrate) { try { navigator.vibrate(30); } catch (err) {} }
                    if (!isMultiSelectMode) {
                        isMultiSelectMode = true;
                        selectedTxIds.clear();
                        selectedTxIds.add(t.id);
                        renderTransactions();
                    } else {
                        toggleSelectTransaction(t.id);
                    }
                }, 500);
            });
            card.addEventListener('pointermove', e => {
                if (pressTimer && (Math.abs(e.clientX - pressX) > 10 || Math.abs(e.clientY - pressY) > 10)) cancelPress();
            });
            ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => card.addEventListener(ev, cancelPress));

            card.addEventListener('click', e => {
                if (longPressed) { longPressed = false; e.stopPropagation(); return; }
                if (isMultiSelectMode) {
                    toggleSelectTransaction(t.id);
                } else {
                    openEditTransactionModal(t.id);
                }
            });

            let leftContent = '';
            if (isMultiSelectMode) {
                leftContent = `
                    <div class="flex items-center gap-3">
                        <div class="w-5 h-5 rounded-lg border ${isSelected ? 'bg-blue-600 border-blue-500 text-white flex items-center justify-center text-xs' : 'border-[#2e3b55] bg-[#131b2e]'}">
                            ${isSelected ? '<i class="fa-solid fa-check text-[10px]"></i>' : ''}
                        </div>
                        <div class="flex flex-col">
                            <span class="text-xs text-gray-400 mb-0.5">${escapeHtml(formatTime12Hour(t.time))}</span>
                            <span class="text-[11px] font-medium ${style.badgeClass}">${style.badge}</span>
                        </div>
                    </div>
                `;
            } else {
                leftContent = `
                    <div class="flex flex-col">
                        <span class="text-xs text-gray-400 mb-0.5">${escapeHtml(formatTime12Hour(t.time))}</span>
                        <span class="text-[11px] font-medium ${style.badgeClass}">${style.badge}</span>
                    </div>
                `;
            }

            card.innerHTML = `
                ${leftContent}
                <div class="flex flex-col items-end min-w-0">
                    <span class="text-sm font-bold ${style.color} dir-ltr">${style.sign}${numberFormat(t.amount)} ج.س</span>
                    <span class="text-[11px] text-gray-400 mt-0.5 max-w-[190px] truncate">${escapeHtml(getTxDisplayName(t))}</span>
                </div>
            `;
            container.appendChild(card);
        });
    });

}

function updateMultiSelectBar() {
    const actionBar = document.getElementById('multiSelectActionBar');
    if (!actionBar) return;
    if (isMultiSelectMode) {
        actionBar.classList.remove('hidden');
        document.getElementById('selectedCountText').innerText = selectedTxIds.size;
    } else {
        actionBar.classList.add('hidden');
    }
}

// ================= الملخص وشرائط السلفيات =================
function updateSummary() {
    const st = getBookStats(appState.activeBookId);

    document.getElementById('summaryIncome').innerText = numberFormat(st.income + st.loanIn) + ' ج.س';
    document.getElementById('summaryExpense').innerText = numberFormat(st.expense + st.loanOut) + ' ج.س';
    document.getElementById('summaryTotal').innerText = numberFormat(st.balance) + ' ج.س';

    updateLoansStrips();
}

function updateLoansStrips() {
    const currentBookId = appState.activeBookId;

    const loansGiven = appState.loans.filter(l => l.fromBookId === currentBookId && l.remainingAmount > 0);
    const lenderStrip = document.getElementById('lenderStrip');
    if (loansGiven.length > 0) {
        const st = getBookStats(currentBookId);
        document.getElementById('lenderLentAmount').innerText = numberFormat(st.lentOut) + ' ج.س';
        document.getElementById('lenderFullBalance').innerText = numberFormat(st.full) + ' ج.س';
        document.getElementById('debtorsCount').innerText = loansGiven.length;
        lenderStrip.classList.remove('hidden');
    } else {
        lenderStrip.classList.add('hidden');
    }

    const debtsOwed = appState.loans.filter(l => l.toBookId === currentBookId && l.remainingAmount > 0);
    const borrowerStrip = document.getElementById('borrowerStrip');
    if (debtsOwed.length > 0) {
        const totalDebt = debtsOwed.reduce((s, l) => s + l.remainingAmount, 0);
        const lenderNames = [...new Set(debtsOwed.map(l => getBookName(l.fromBookId)))].join(' و ');

        document.getElementById('borrowerLenderName').innerText = lenderNames;
        document.getElementById('borrowerDebtAmount').innerText = numberFormat(totalDebt) + ' ج.س';
        borrowerStrip.classList.remove('hidden');
    } else {
        borrowerStrip.classList.add('hidden');
    }
}

// ================= قائمة الدفاتر =================
function getBookDeleteCheck(bookId) {
    if (bookId === DEFAULT_BOOK_ID) {
        return { ok: false, reason: 'الدفتر الافتراضي مثبّت ولا يمكن حذفه' };
    }
    const st = getBookStats(bookId);
    if (st.borrowed > 0) {
        const names = [...new Set(appState.loans
            .filter(l => l.toBookId === bookId && l.remainingAmount > 0)
            .map(l => getBookName(l.fromBookId)))].join(' و ');
        return { ok: false, reason: `على هذا الدفتر دين ${numberFormat(st.borrowed)} ج.س لدفتر ${names}، سدّده أولاً` };
    }
    if (st.lentOut > 0) {
        return { ok: false, reason: `لهذا الدفتر سلفيات عند دفاتر أخرى (${numberFormat(st.lentOut)} ج.س)، استرجعها أولاً` };
    }
    if (Math.abs(st.balance) >= 0.005) {
        return { ok: false, reason: `رصيد الدفتر ${numberFormat(st.balance)} ج.س، يجب أن يكون صفراً قبل الحذف` };
    }
    return { ok: true, reason: '' };
}

function buildBookActionButtons(book) {
    if (book.id === DEFAULT_BOOK_ID) {
        return `
            <button type="button" class="book-action rename-book-btn p-2 hover:bg-blue-500/20 rounded-xl text-blue-400 hover:text-blue-300 transition cursor-pointer" title="تعديل اسم المستخدم (هو اسم الدفتر الافتراضي)">
                <i class="fa-solid fa-pen text-sm pointer-events-none"></i>
            </button>
            <span class="p-2 text-amber-400" title="دفتر افتراضي مثبّت لا يُحذف">
                <i class="fa-solid fa-thumbtack text-sm"></i>
            </span>
        `;
    }
    const del = getBookDeleteCheck(book.id);
    return `
        <button type="button" class="book-action rename-book-btn p-2 hover:bg-blue-500/20 rounded-xl text-blue-400 hover:text-blue-300 transition cursor-pointer" title="تعديل اسم الدفتر">
            <i class="fa-solid fa-pen text-sm pointer-events-none"></i>
        </button>
        <button type="button" class="book-action delete-book-btn p-2 hover:bg-red-500/20 rounded-xl text-red-500 hover:text-red-400 transition cursor-pointer ${del.ok ? '' : 'opacity-40'}" title="${del.ok ? 'حذف الدفتر' : escapeHtml(del.reason)}">
            <i class="fa-solid fa-trash-can text-sm pointer-events-none"></i>
        </button>
    `;
}

function buildBalanceBlock(st) {
    return `
        <div class="text-left ml-1">
            <div class="text-xs font-bold ${st.balance >= 0 ? 'text-emerald-400' : 'text-red-400'} dir-ltr">${numberFormat(st.balance)} ج.س</div>
            ${st.lentOut > 0 ? `<div class="text-[10px] text-amber-400 dir-ltr mt-0.5">الرصيد الكامل: ${numberFormat(st.full)} ج.س</div>` : ''}
        </div>
    `;
}

function bindBookActions(root, book) {
    const renameBtn = root.querySelector('.rename-book-btn');
    const deleteBtn = root.querySelector('.delete-book-btn');
    if (renameBtn) renameBtn.addEventListener('click', e => { e.stopPropagation(); openRenameBookModal(book.id); });
    if (deleteBtn) deleteBtn.addEventListener('click', e => { e.stopPropagation(); promptDeleteBook(book.id); });
}

function renderBooksList() {
    const listContainer = document.getElementById('booksListContainer');
    listContainer.innerHTML = '';

    appState.books.forEach(book => {
        const st = getBookStats(book.id);
        const isSelected = book.id === appState.activeBookId;
        const isDefault = book.id === DEFAULT_BOOK_ID;

        const item = document.createElement('div');
        item.className = `p-3.5 rounded-2xl border flex items-center justify-between gap-2 cursor-pointer transition ${isSelected ? 'bg-[#1b263e] border-[#3b82f6]' : 'bg-[#121926] border-[#1a2338] hover:bg-[#161f31]'}`;

        item.addEventListener('click', (e) => {
            if (e.target.closest('.book-action')) return;
            setActiveBook(book.id);
            toggleBooksModal();
            render();
        });

        item.innerHTML = `
            <div class="flex items-center gap-3 min-w-0">
                <div class="w-9 h-9 rounded-xl bg-[#1d2a44] flex items-center justify-center ${isDefault ? 'text-amber-400' : 'text-blue-400'} shrink-0">
                    <i class="fa-solid ${isDefault ? 'fa-user' : 'fa-book'}"></i>
                </div>
                <div class="min-w-0">
                    <div class="text-sm font-bold text-white truncate">${escapeHtml(book.name)}</div>
                    ${isDefault ? '<div class="text-[10px] text-amber-400 mt-0.5">الدفتر الافتراضي (مثبّت)</div>' : ''}
                </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
                ${buildBalanceBlock(st)}
                ${buildBookActionButtons(book)}
                ${isSelected ? '<i class="fa-solid fa-circle-check text-blue-500 text-base mr-1"></i>' : ''}
            </div>
        `;
        bindBookActions(item, book);
        listContainer.appendChild(item);
    });
}

function renderAllBooksView() {
    const container = document.getElementById('allBooksContainer');
    if (!container) return;
    container.innerHTML = '';

    appState.books.forEach(book => {
        const st = getBookStats(book.id);
        const isSelected = book.id === appState.activeBookId;
        const isDefault = book.id === DEFAULT_BOOK_ID;

        const card = document.createElement('div');
        card.className = `p-4 rounded-2xl border flex items-center justify-between gap-2 ${isSelected ? 'bg-[#1b263e] border-[#3b82f6]' : 'bg-[#121926] border-[#1a2338]'}`;

        card.innerHTML = `
            <div class="flex items-center gap-3 min-w-0">
                <div class="w-10 h-10 rounded-xl bg-[#1d2a44] flex items-center justify-center ${isDefault ? 'text-amber-400' : 'text-blue-400'} shrink-0">
                    <i class="fa-solid ${isDefault ? 'fa-user' : 'fa-book-open'} text-base"></i>
                </div>
                <div class="min-w-0">
                    <div class="text-sm font-bold text-white truncate">${escapeHtml(book.name)}</div>
                    <div class="text-[10px] text-gray-400 mt-0.5">${st.count} معاملة مسجلة${isDefault ? ' • مثبّت' : ''}</div>
                </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
                ${buildBalanceBlock(st)}
                ${buildBookActionButtons(book)}
                <button type="button" class="open-book-btn px-3 py-1.5 rounded-lg text-xs font-bold ${isSelected ? 'bg-blue-600 text-white' : 'bg-[#1a2338] text-gray-300 hover:bg-[#222e4a]'}">
                    ${isSelected ? 'مفعل' : 'فتح'}
                </button>
            </div>
        `;
        bindBookActions(card, book);
        card.querySelector('.open-book-btn').addEventListener('click', () => selectBookFromAll(book.id));
        container.appendChild(card);
    });
}

function selectBookFromAll(bookId) {
    setActiveBook(bookId);
    toggleAllBooksView();
    render();
}

function promptDeleteBook(bookId) {
    const bookToDelete = appState.books.find(b => b.id === bookId);
    if (!bookToDelete) return;

    const check = getBookDeleteCheck(bookId);
    if (!check.ok) {
        openToast(check.reason);
        return;
    }

    bookIdPendingDeletion = bookId;
    document.getElementById('deleteBookTargetName').innerText = `"${bookToDelete.name}"`;
    document.getElementById('deleteBookConfirmModal').classList.remove('hidden');
}

function closeDeleteBookModal() {
    bookIdPendingDeletion = null;
    document.getElementById('deleteBookConfirmModal').classList.add('hidden');
}

function confirmExecuteDeleteBook() {
    if (!bookIdPendingDeletion) return;
    const bookId = bookIdPendingDeletion;
    const bookToDelete = appState.books.find(b => b.id === bookId);
    const bookName = bookToDelete ? bookToDelete.name : '';

    const check = getBookDeleteCheck(bookId);
    if (!check.ok) {
        closeDeleteBookModal();
        openToast(check.reason);
        return;
    }

    appState.books = appState.books.filter(b => b.id !== bookId);
    appState.transactions = appState.transactions.filter(t => t.bookId !== bookId);
    appState.loans = appState.loans.filter(l => l.fromBookId !== bookId && l.toBookId !== bookId);

    if (appState.activeBookId === bookId) {
        setActiveBook(DEFAULT_BOOK_ID);
    }

    saveData();
    closeDeleteBookModal();
    render();
    openToast(`تم حذف الدفتر "${bookName}" بنجاح`);
}

function isBookNameTaken(name, exceptBookId) {
    const n = name.trim().toLowerCase();
    return appState.books.some(b => b.id !== exceptBookId && b.name.trim().toLowerCase() === n);
}

function openRenameBookModal(bookId) {
    const book = appState.books.find(b => b.id === bookId);
    if (!book) return;

    if (bookId === DEFAULT_BOOK_ID) {
        openEditProfileModal();
        return;
    }

    bookIdPendingRename = bookId;
    const input = document.getElementById('renameBookInput');
    input.value = book.name;
    document.getElementById('renameBookModal').classList.remove('hidden');
    input.focus();
    input.select();
}

function closeRenameBookModal() {
    bookIdPendingRename = null;
    document.getElementById('renameBookModal').classList.add('hidden');
}

function confirmRenameBook() {
    if (!bookIdPendingRename || bookIdPendingRename === DEFAULT_BOOK_ID) return;
    const newName = document.getElementById('renameBookInput').value.trim();
    if (!newName) {
        openToast('الرجاء إدخال اسم الدفتر');
        return;
    }
    if (isBookNameTaken(newName, bookIdPendingRename)) {
        openToast('يوجد دفتر آخر بنفس الاسم');
        return;
    }
    const book = appState.books.find(b => b.id === bookIdPendingRename);
    if (!book) return;
    book.name = newName;
    saveData();
    closeRenameBookModal();
    render();
    openToast('تم تعديل اسم الدفتر');
}

function toggleBooksModal() {
    document.getElementById('booksModal').classList.toggle('hidden');
}

function toggleAllBooksView() {
    const allBooksModal = document.getElementById('allBooksModal');
    if (allBooksModal.classList.contains('hidden')) {
        renderAllBooksView();
        allBooksModal.classList.remove('hidden');
    } else {
        allBooksModal.classList.add('hidden');
    }
}

function toggleOptionsMenu() {
    document.getElementById('optionsMenu').classList.toggle('hidden');
}

function openAddBookModal() {
    document.getElementById('newBookNameInput').value = '';
    document.getElementById('addBookModal').classList.remove('hidden');
    document.getElementById('newBookNameInput').focus();
}

function closeAddBookModal() {
    document.getElementById('addBookModal').classList.add('hidden');
}

function confirmAddBook() {
    const nameInput = document.getElementById('newBookNameInput').value.trim();
    if (!nameInput) {
        openToast('الرجاء إدخال اسم الدفتر');
        return;
    }
    if (isBookNameTaken(nameInput, null)) {
        openToast('يوجد دفتر بنفس الاسم');
        return;
    }

    const newBook = {
        id: uid('book'),
        name: nameInput,
        createdAt: new Date().toISOString()
    };

    appState.books.push(newBook);
    setActiveBook(newBook.id);

    closeAddBookModal();
    if (!document.getElementById('booksModal').classList.contains('hidden')) {
        toggleBooksModal();
    }
    render();
    openToast('تم إنشاء الدفتر وتفعيله بنجاح');
}

function openEditProfileModal() {
    const input = document.getElementById('profileNameInput');
    input.value = appState.userName === DEFAULT_USER_NAME ? '' : appState.userName;
    document.getElementById('editProfileModal').classList.remove('hidden');
    input.focus();
}

function closeEditProfileModal() {
    document.getElementById('editProfileModal').classList.add('hidden');
}

function saveProfileName() {
    const newName = document.getElementById('profileNameInput').value.trim();
    if (!newName) {
        openToast('الرجاء إدخال الاسم');
        return;
    }
    if (isBookNameTaken(newName, DEFAULT_BOOK_ID)) {
        openToast('يوجد دفتر آخر بنفس هذا الاسم، اختر اسماً مختلفاً');
        return;
    }
    appState.userName = newName;
    const def = appState.books.find(b => b.id === DEFAULT_BOOK_ID);
    if (def) def.name = newName;
    saveData();
    render();
    closeEditProfileModal();
    openToast('تم حفظ اسم المستخدم واسم الدفتر الافتراضي');
}

function openTransactionModal(type) {
    editingTxId = null;
    setModalType(type);
    document.getElementById('modalTitle').innerText = type === 'income' ? 'إضافة دخل جديد' : 'إضافة مصروف جديد';
    document.getElementById('deleteTxBtn').classList.add('hidden');

    document.getElementById('txDate').value = localDateStr();
    document.getElementById('txTime').value = localTimeStr();
    document.getElementById('txAmount').value = '';
    document.getElementById('txName').value = '';
    document.getElementById('txCategory').value = '';
    setPaymentMethod('');
    document.getElementById('txNote').value = '';

    document.getElementById('transactionModal').classList.remove('hidden');
}

function openEditTransactionModal(id) {
    const tx = appState.transactions.find(t => t.id === id);
    if (!tx) return;

    if (tx.isAutoBankFee) {
        openToast('الرسوم البنكية تلقائية وتتغير حسب عدد المصروفات');
        return;
    }
    if (!EDITABLE_TYPES.includes(tx.type)) {
        const loan = tx.loanId ? appState.loans.find(l => l.id === tx.loanId) : null;
        if (loan) {
            openLoansManager(loan.id);
        } else {
            openToast('هذه معاملة سلفة قديمة مرتبطة بدفتر محذوف ولا يمكن تعديلها');
        }
        return;
    }

    editingTxId = id;
    setModalType(tx.type);
    document.getElementById('modalTitle').innerText = 'تعديل المعاملة';
    document.getElementById('deleteTxBtn').classList.remove('hidden');

    document.getElementById('txDate').value = tx.date;
    document.getElementById('txTime').value = tx.time;
    document.getElementById('txAmount').value = tx.amount;
    document.getElementById('txName').value = tx.name === '-' ? '' : tx.name;
    document.getElementById('txCategory').value = tx.category === '-' ? '' : tx.category;
    setPaymentMethod(tx.paymentMethod || '');
    document.getElementById('txNote').value = tx.note || '';

    document.getElementById('transactionModal').classList.remove('hidden');
}

function closeTransactionModal() {
    document.getElementById('transactionModal').classList.add('hidden');
}

function setModalType(type) {
    currentModalType = type;
    const expBtn = document.getElementById('typeExpenseBtn');
    const incBtn = document.getElementById('typeIncomeBtn');
    if (type === 'expense') {
        expBtn.className = "flex-1 py-2 rounded-lg text-xs font-bold bg-[#ef4444] text-white transition";
        incBtn.className = "flex-1 py-2 rounded-lg text-xs font-bold text-gray-400 transition";
    } else {
        incBtn.className = "flex-1 py-2 rounded-lg text-xs font-bold bg-[#10b981] text-white transition";
        expBtn.className = "flex-1 py-2 rounded-lg text-xs font-bold text-gray-400 transition";
    }
}

function readTransactionForm() {
    const amount = round2(parseFloat(document.getElementById('txAmount').value));
    if (!amount || isNaN(amount) || amount <= 0) {
        openToast('الرجاء إدخال مبلغ صحيح');
        return null;
    }
    return {
        type: currentModalType,
        amount: amount,
        date: document.getElementById('txDate').value || localDateStr(),
        time: document.getElementById('txTime').value || localTimeStr(),
        name: document.getElementById('txName').value.trim() || '-',
        category: document.getElementById('txCategory').value.trim() || '-',
        paymentMethod: document.getElementById('txPayment').value || '',
        note: document.getElementById('txNote').value.trim() || ''
    };
}

function txBalanceEffect(type, amount) {
    return type === 'income' ? amount : -amount;
}

function saveTransaction() {
    const data = readTransactionForm();
    if (!data) return;

    const balance = getBookAvailableAmount(appState.activeBookId);

    if (!editingTxId) {
        if (data.type === 'expense' && data.amount > balance) {
            const deficit = round2(data.amount - Math.max(0, balance));
            pendingExpenseData = data;
            pendingIsEdit = false;
            showInsufficientModal({
                title: 'الرصيد المتاح لا يكفي!',
                html: `المصروف المراد تسجيله (<span class="font-bold text-red-400 dir-ltr">${numberFormat(data.amount)}</span> ج.س) يتجاوز الرصيد المتاح للصرف (<span class="font-bold text-white dir-ltr">${numberFormat(balance)}</span> ج.س).`,
                label: 'المبلغ الناقص لتغطية المصروف:',
                amount: deficit,
                allowBorrow: true,
                forceText: 'تسجيل المصروف على أي حال (رصيد سالب)'
            });
            return;
        }
    } else {
        const old = appState.transactions.find(t => t.id === editingTxId);
        if (old) {
            const newBalance = round2(balance - txBalanceEffect(old.type, old.amount) + txBalanceEffect(data.type, data.amount));
            if (newBalance < 0 && newBalance < balance) {
                pendingExpenseData = data;
                pendingIsEdit = true;
                showInsufficientModal({
                    title: 'التعديل سيجعل الرصيد سالباً',
                    html: `هذا التعديل سيخفض رصيد الدفتر من <span class="font-bold text-white dir-ltr">${numberFormat(balance)}</span> إلى <span class="font-bold text-red-400 dir-ltr">${numberFormat(newBalance)}</span> ج.س.`,
                    label: 'الرصيد بعد التعديل:',
                    amount: newBalance,
                    allowBorrow: false,
                    forceText: 'حفظ التعديل على أي حال (رصيد سالب)'
                });
                return;
            }
        }
    }

    commitTransaction(data);
}

function showInsufficientModal(opts) {
    document.getElementById('insufficientTitle').textContent = opts.title;
    document.getElementById('insufficientText').innerHTML = opts.html;
    document.getElementById('insufficientDeficitLabel').textContent = opts.label;
    document.getElementById('insufficientDeficitAmount').textContent = numberFormat(opts.amount);
    document.getElementById('insufficientBorrowBtn').classList.toggle('hidden', !opts.allowBorrow);
    document.getElementById('insufficientForceBtn').textContent = opts.forceText;
    document.getElementById('insufficientBalanceModal').classList.remove('hidden');
}

function hideInsufficientBalanceModal() {
    document.getElementById('insufficientBalanceModal').classList.add('hidden');
}

function cancelInsufficientBalance() {
    pendingExpenseData = null;
    pendingIsEdit = false;
    hideInsufficientBalanceModal();
}

function proceedToBorrowDeficit() {
    if (!pendingExpenseData || pendingIsEdit) return;
    const deficit = round2(pendingExpenseData.amount - Math.max(0, getBookAvailableAmount(appState.activeBookId)));
    hideInsufficientBalanceModal();
    openBorrowModal(deficit);
}

function saveTransactionForced() {
    if (!pendingExpenseData) return;
    const data = pendingExpenseData;
    const isEdit = pendingIsEdit;
    pendingExpenseData = null;
    pendingIsEdit = false;
    hideInsufficientBalanceModal();
    commitTransaction(data, isEdit ? 'تم تحديث السجل (رصيد سالب)' : 'تم إضافة السجل بنجاح (رصيد سالب)');
}

function commitTransaction(data, successMsg) {
    const bookId = appState.activeBookId;
    let isNew = false;

    if (editingTxId) {
        const tx = appState.transactions.find(t => t.id === editingTxId);
        if (!tx || tx.isAutoBankFee || !EDITABLE_TYPES.includes(tx.type)) {
            closeTransactionModal();
            return;
        }
        tx.type = data.type;
        tx.amount = data.amount;
        tx.date = data.date;
        tx.time = data.time;
        tx.name = data.name;
        tx.category = data.category;
        tx.paymentMethod = data.paymentMethod;
        tx.note = data.note;
        successMsg = successMsg || 'تم تحديث السجل بنجاح';
    } else {
        appState.transactions.unshift({
            id: uid('t'),
            ts: nextTs(),
            bookId: bookId,
            type: data.type,
            amount: data.amount,
            date: data.date,
            time: data.time,
            name: data.name,
            category: data.category,
            paymentMethod: data.paymentMethod,
            note: data.note
        });
        isNew = true;
        successMsg = successMsg || 'تم إضافة السجل بنجاح';
    }

    const feeMsg = reconcileBankFees(bookId);
    saveData();
    closeTransactionModal();
    render();
    openToast(feeMsg || successMsg);

    if (isNew && data.type === 'income') {
        const activeDebts = appState.loans.filter(l => l.toBookId === bookId && l.remainingAmount > 0);
        if (activeDebts.length > 0) {
            setTimeout(() => {
                openSmartRepayModal(activeDebts[0], data.amount);
            }, 350);
        }
    }
}

function deleteCurrentTransaction() {
    if (!editingTxId) return;
    const tx = appState.transactions.find(t => t.id === editingTxId);
    if (!tx || tx.isAutoBankFee || !EDITABLE_TYPES.includes(tx.type)) return;

    const balance = getBookAvailableAmount(tx.bookId);
    const after = round2(balance - txBalanceEffect(tx.type, tx.amount));
    if (after < 0 && after < balance) {
        const txId = tx.id;
        askConfirm({
            title: 'الحذف سيجعل الرصيد سالباً',
            html: `حذف هذا السجل سيخفض رصيد الدفتر من <span class="font-bold text-white dir-ltr">${numberFormat(balance)}</span> إلى <span class="font-bold text-red-400 dir-ltr">${numberFormat(after)}</span> ج.س. هل تريد المتابعة؟`,
            okText: 'نعم، احذف السجل'
        }, () => executeDeleteTransaction(txId));
        return;
    }
    executeDeleteTransaction(tx.id);
}

function executeDeleteTransaction(txId) {
    const tx = appState.transactions.find(t => t.id === txId);
    if (!tx || tx.isAutoBankFee || !EDITABLE_TYPES.includes(tx.type)) return;

    const bookId = tx.bookId;
    appState.transactions = appState.transactions.filter(t => t.id !== txId);
    editingTxId = null;

    const feeMsg = reconcileBankFees(bookId);
    saveData();
    closeTransactionModal();
    render();
    openToast(feeMsg || 'تم حذف السجل');
}

function toggleLoansMenu() {
    document.getElementById('loansMenuModal').classList.toggle('hidden');
}

function openBorrowModal(presetAmount) {
    selectedLenderBookId = null;
    const input = document.getElementById('borrowAmountInput');
    input.value = (typeof presetAmount === 'number' && presetAmount > 0) ? presetAmount : '';
    document.getElementById('confirmBorrowBtn').disabled = true;
    document.getElementById('borrowPendingNote').classList.toggle('hidden', !pendingExpenseData);
    onBorrowAmountChanged();
    document.getElementById('borrowModal').classList.remove('hidden');
}

function closeBorrowModal(clearPending) {
    if (clearPending === undefined) clearPending = true;
    document.getElementById('borrowModal').classList.add('hidden');
    if (clearPending) pendingExpenseData = null;
}

function onBorrowAmountChanged() {
    const input = document.getElementById('borrowAmountInput');
    const amount = parseFloat(input.value) || 0;
    const container = document.getElementById('eligibleLendersContainer');
    const confirmBtn = document.getElementById('confirmBorrowBtn');
    container.innerHTML = '';
    selectedLenderBookId = null;
    confirmBtn.disabled = true;

    if (amount <= 0) {
        container.innerHTML = `<div class="text-center text-gray-500 py-4 text-xs">أدخل المبلغ المطلوب أولاً لعرض الدفاتر المتاحة</div>`;
        return;
    }

    const currentBookId = appState.activeBookId;
    const eligibleBooks = appState.books.filter(b => {
        if (b.id === currentBookId) return false;
        return getBookAvailableAmount(b.id) >= amount;
    });

    if (eligibleBooks.length === 0) {
        container.innerHTML = `
            <div class="bg-red-950/20 border border-red-500/20 rounded-xl p-3 text-center">
                <i class="fa-solid fa-circle-exclamation text-red-400 text-lg mb-1"></i>
                <p class="text-xs text-red-300 font-medium">لا يوجد أي دفتر يحتوي على رصيد متاح يكفي لهذا المبلغ (${numberFormat(amount)} ج.س)</p>
                <p class="text-[10px] text-gray-400 mt-1">جرب إدخال مبلغ أقل أو إضافة دخل في أحد الدفاتر</p>
            </div>
        `;
        return;
    }

    const optClass = 'lender-option bg-[#131b2e] hover:bg-[#1a253c] border border-[#1f293d] p-3 rounded-xl flex items-center justify-between cursor-pointer transition';

    eligibleBooks.forEach(b => {
        const avail = getBookAvailableAmount(b.id);
        const opt = document.createElement('div');
        opt.className = optClass;
        opt.addEventListener('click', () => {
            document.querySelectorAll('.lender-option').forEach(el => { el.className = optClass; });
            opt.className = 'lender-option bg-[#1d2a44] border-2 border-blue-500 p-3 rounded-xl flex items-center justify-between cursor-pointer transition';
            selectedLenderBookId = b.id;
            confirmBtn.disabled = false;
        });

        opt.innerHTML = `
            <div class="flex items-center gap-2.5 min-w-0">
                <div class="w-8 h-8 rounded-lg bg-blue-500/20 text-blue-400 flex items-center justify-center text-sm shrink-0">
                    <i class="fa-solid ${b.id === DEFAULT_BOOK_ID ? 'fa-user' : 'fa-book'}"></i>
                </div>
                <div class="min-w-0">
                    <div class="text-xs font-bold text-white truncate">${escapeHtml(b.name)}</div>
                    <div class="text-[10px] text-gray-400 mt-0.5">المتاح للصرف: ${numberFormat(avail)} ج.س</div>
                </div>
            </div>
            <i class="fa-solid fa-circle-check text-blue-400 text-base"></i>
        `;
        container.appendChild(opt);
    });
}

function confirmBorrow() {
    const input = document.getElementById('borrowAmountInput');
    const amount = round2(parseFloat(input.value) || 0);
    if (amount <= 0 || !selectedLenderBookId) {
        openToast('الرجاء إدخال مبلغ صحيح واختيار الدفتر');
        return;
    }

    const lenderBook = appState.books.find(b => b.id === selectedLenderBookId);
    const borrowerBook = appState.books.find(b => b.id === appState.activeBookId);
    if (!lenderBook || !borrowerBook) return;

    if (getBookAvailableAmount(lenderBook.id) < amount) {
        openToast('عذراً، الرصيد المتاح في الدفتر المُسلِف تغير ولا يكفي الآن');
        onBorrowAmountChanged();
        return;
    }

    const dateStr = localDateStr();
    const timeStr = localTimeStr();
    const loanId = uid('loan');

    appState.loans.push({
        id: loanId,
        fromBookId: lenderBook.id,
        toBookId: borrowerBook.id,
        amount: amount,
        remainingAmount: amount,
        date: dateStr,
        time: timeStr,
        status: 'active'
    });

    appState.transactions.unshift({
        id: uid('t_lent'),
        ts: nextTs(),
        bookId: lenderBook.id,
        type: 'lent',
        amount: amount,
        date: dateStr,
        time: timeStr,
        name: `سلفة إلى ${borrowerBook.name}`,
        category: 'سلفة',
        note: `تم إقراض المبلغ لدفتر "${borrowerBook.name}"`,
        loanId: loanId
    });

    appState.transactions.unshift({
        id: uid('t_adv'),
        ts: nextTs(),
        bookId: borrowerBook.id,
        type: 'advance',
        amount: amount,
        date: dateStr,
        time: timeStr,
        name: `سلفة من ${lenderBook.name}`,
        category: 'سلفة',
        note: `تم استلاف المبلغ من دفتر "${lenderBook.name}"`,
        loanId: loanId
    });

    let expenseRecorded = false;
    let feeMsg = '';
    if (pendingExpenseData) {
        const d = pendingExpenseData;
        pendingExpenseData = null;
        appState.transactions.unshift({
            id: uid('t'),
            ts: nextTs(),
            bookId: borrowerBook.id,
            type: 'expense',
            amount: d.amount,
            date: d.date,
            time: d.time,
            name: d.name,
            category: d.category,
            paymentMethod: d.paymentMethod,
            note: d.note
        });
        expenseRecorded = true;
        feeMsg = reconcileBankFees(borrowerBook.id);
        closeTransactionModal();
    }

    saveData();
    closeBorrowModal(false);
    render();

    if (feeMsg) {
        openToast(feeMsg);
    } else if (expenseRecorded) {
        openToast(`تم استلاف ${numberFormat(amount)} ج.س من "${lenderBook.name}" وتسجيل المصروف تلقائياً`);
    } else {
        openToast(`تم استلاف ${numberFormat(amount)} ج.س من "${lenderBook.name}" بنجاح`);
    }
}

function openSmartRepayModal(loan, newIncomeAmount) {
    activeSmartLoan = loan;
    document.getElementById('smartRepayLenderName').innerText = getBookName(loan.fromBookId, 'الدفتر المُسلِف');
    document.getElementById('smartRepayTotalDebt').innerText = numberFormat(loan.remainingAmount);

    const suggested = Math.min(loan.remainingAmount, newIncomeAmount);
    document.getElementById('smartRepayCustomAmount').value = suggested;

    document.getElementById('smartRepayFullBtn').innerText = `إرجاع الدين بالكامل (${numberFormat(loan.remainingAmount)} ج.س)`;
    document.getElementById('smartRepayModal').classList.remove('hidden');
}

function closeSmartRepayModal() {
    activeSmartLoan = null;
    document.getElementById('smartRepayModal').classList.add('hidden');
}

function executeSmartRepay(mode) {
    if (!activeSmartLoan) return;
    const loan = activeSmartLoan;
    let repayAmount = 0;

    if (mode === 'full') {
        repayAmount = loan.remainingAmount;
    } else {
        repayAmount = round2(parseFloat(document.getElementById('smartRepayCustomAmount').value) || 0);
    }

    if (repayAmount <= 0) {
        openToast('الرجاء إدخال مبلغ سداد صحيح');
        return;
    }
    if (repayAmount > loan.remainingAmount) {
        repayAmount = loan.remainingAmount;
    }

    const borrowerAvail = getBookAvailableAmount(loan.toBookId);
    if (borrowerAvail < repayAmount) {
        openToast(`الرصيد المتاح في الدفتر (${numberFormat(borrowerAvail)} ج.س) لا يكفي لسداد ${numberFormat(repayAmount)} ج.س`);
        return;
    }

    processLoanRepayment(loan.id, repayAmount);
    closeSmartRepayModal();
}

function processLoanRepayment(loanId, repayAmount) {
    const loan = appState.loans.find(l => l.id === loanId);
    if (!loan) return;

    repayAmount = round2(repayAmount);
    const lenderBook = appState.books.find(b => b.id === loan.fromBookId);
    const borrowerBook = appState.books.find(b => b.id === loan.toBookId);
    const lenderName = lenderBook ? lenderBook.name : 'الدفتر المُسلِف';
    const borrowerName = borrowerBook ? borrowerBook.name : 'دفتر آخر';

    loan.remainingAmount = round2(loan.remainingAmount - repayAmount);
    if (loan.remainingAmount <= 0) {
        loan.remainingAmount = 0;
        loan.status = 'settled';
    }

    const dateStr = localDateStr();
    const timeStr = localTimeStr();
    const repayId = uid('t_rep');

    appState.transactions.unshift({
        id: repayId,
        ts: nextTs(),
        bookId: loan.toBookId,
        type: 'repay',
        amount: repayAmount,
        date: dateStr,
        time: timeStr,
        name: `سداد سلفة لـ ${lenderName}`,
        category: 'سداد سلفة',
        note: `سداد دين لدفتر "${lenderName}"`,
        loanId: loan.id
    });

    if (lenderBook) {
        appState.transactions.unshift({
            id: uid('t_col'),
            ts: nextTs(),
            bookId: loan.fromBookId,
            type: 'collect',
            amount: repayAmount,
            date: dateStr,
            time: timeStr,
            name: `استرداد سلفة من ${borrowerName}`,
            category: 'استرداد سلفة',
            note: `استرداد من دفتر "${borrowerName}"`,
            loanId: loan.id,
            repayOf: repayId
        });
    }

    saveData();
    render();
    openToast(`تم سداد ${numberFormat(repayAmount)} ج.س لدفتر "${lenderName}" بنجاح`);
}

function openManualRepayModal() {
    const currentBookId = appState.activeBookId;
    const debts = appState.loans.filter(l => l.toBookId === currentBookId && l.remainingAmount > 0);
    const container = document.getElementById('manualRepayContent');
    container.innerHTML = '';

    if (debts.length === 0) {
        container.innerHTML = `
            <div class="text-center text-gray-400 py-6 text-xs">
                <i class="fa-solid fa-circle-check text-emerald-400 text-2xl mb-2"></i>
                <p class="font-bold text-white">لا توجد ديون مستحقة على هذا الدفتر</p>
                <p class="text-[10px] text-gray-500 mt-1">جميع السلفيات تم تسديدها بالكامل</p>
            </div>
        `;
    } else {
        const avail = getBookAvailableAmount(currentBookId);
        const infoBanner = document.createElement('div');
        infoBanner.className = 'bg-[#131b2e] border border-[#1f293d] p-2.5 rounded-xl text-xs mb-3 flex items-center justify-between';
        infoBanner.innerHTML = `
            <span class="text-gray-400 text-[11px]">الرصيد المتاح في هذا الدفتر:</span>
            <span class="font-bold ${avail >= 0 ? 'text-emerald-400' : 'text-red-400'} dir-ltr">${numberFormat(avail)} ج.س</span>
        `;
        container.appendChild(infoBanner);

        debts.forEach(loan => {
            const defaultRepay = Math.max(0, Math.min(avail, loan.remainingAmount));

            const card = document.createElement('div');
            card.className = 'bg-[#131b2e] border border-[#1f293d] p-3 rounded-xl space-y-2';
            card.innerHTML = `
                <div class="flex items-center justify-between pb-2 border-b border-[#1f293d]">
                    <div class="text-xs font-bold text-white truncate">مستحق لدفتر: ${escapeHtml(getBookName(loan.fromBookId))}</div>
                    <div class="text-xs font-bold text-red-400 dir-ltr shrink-0">${numberFormat(loan.remainingAmount)} ج.س</div>
                </div>
                <div class="flex items-center gap-2 pt-1">
                    <input type="number" inputmode="decimal" class="manual-repay-input bg-[#0b0f19] border border-[#1f293d] rounded-lg p-2 text-xs font-bold text-white flex-1 outline-none text-right dir-ltr" value="${defaultRepay}" max="${loan.remainingAmount}" placeholder="مبلغ السداد">
                    <button type="button" class="manual-repay-btn bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-2 rounded-lg text-xs font-bold shadow transition shrink-0">
                        تسديد
                    </button>
                </div>
            `;
            const inputEl = card.querySelector('.manual-repay-input');
            card.querySelector('.manual-repay-btn').addEventListener('click', () => confirmManualRepay(loan.id, inputEl));
            container.appendChild(card);
        });
    }

    document.getElementById('manualRepayModal').classList.remove('hidden');
}

function closeManualRepayModal() {
    document.getElementById('manualRepayModal').classList.add('hidden');
}

function confirmManualRepay(loanId, inputEl) {
    const loan = appState.loans.find(l => l.id === loanId);
    if (!loan || !inputEl) return;

    let amount = round2(parseFloat(inputEl.value) || 0);
    if (amount <= 0) {
        openToast('الرجاء إدخال مبلغ سداد صحيح');
        return;
    }
    if (amount > loan.remainingAmount) amount = loan.remainingAmount;

    const avail = getBookAvailableAmount(loan.toBookId);
    if (amount > avail) {
        openToast(`الرصيد المتاح (${numberFormat(avail)} ج.س) لا يكفي لسداد ${numberFormat(amount)} ج.س`);
        return;
    }

    processLoanRepayment(loanId, amount);
    openManualRepayModal();
}

function openDebtorsListModal() {
    const currentBookId = appState.activeBookId;
    const loansGiven = appState.loans.filter(l => l.fromBookId === currentBookId && l.remainingAmount > 0);
    const container = document.getElementById('debtorsListContainer');
    container.innerHTML = '';

    if (loansGiven.length === 0) {
        container.innerHTML = `<div class="text-center text-gray-400 py-6 text-xs">لا توجد دفاتر مدينة لهذا الدفتر حالياً</div>`;
    } else {
        loansGiven.forEach(l => {
            const item = document.createElement('div');
            item.className = 'bg-[#131b2e] border border-[#1f293d] rounded-xl p-3 flex items-center justify-between';
            item.innerHTML = `
                <div class="flex items-center gap-2.5 min-w-0">
                    <div class="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center text-sm shrink-0">
                        <i class="fa-solid fa-book"></i>
                    </div>
                    <div class="min-w-0">
                        <div class="text-xs font-bold text-white truncate">${escapeHtml(getBookName(l.toBookId, 'دفتر غير معروف'))}</div>
                        <div class="text-[10px] text-gray-400 mt-0.5">${escapeHtml(l.date)} ${escapeHtml(formatTime12Hour(l.time))}</div>
                    </div>
                </div>
                <div class="text-left shrink-0">
                    <div class="text-xs font-bold text-red-400 dir-ltr">${numberFormat(l.remainingAmount)} ج.س</div>
                    <div class="text-[9px] text-gray-500 dir-ltr mt-0.5">من أصل ${numberFormat(l.amount)}</div>
                </div>
            `;
            container.appendChild(item);
        });
    }

    document.getElementById('debtorsListModal').classList.remove('hidden');
}

function closeDebtorsListModal() {
    document.getElementById('debtorsListModal').classList.add('hidden');
}

function setPaymentMethod(value) {
    const m = PAYMENT_METHODS.find(x => x.value === value) || null;
    document.getElementById('txPayment').value = m ? m.value : '';
    const label = document.getElementById('txPaymentLabel');
    label.textContent = m ? `${m.ar} • ${m.en}` : 'طريقة الدفع (اختياري)';
    label.className = 'text-sm truncate ' + (m ? 'text-white' : 'text-gray-400');
}

function renderPaymentPicker() {
    const list = document.getElementById('paymentPickerList');
    if (!list) return;
    list.innerHTML = '';
    const selected = document.getElementById('txPayment').value;
    const rows = [{ value: '', ar: 'بدون تحديد', en: '', icon: 'fa-solid fa-ban' }, ...PAYMENT_METHODS];
    rows.forEach(m => {
        const isSel = m.value === selected;
        const row = document.createElement('div');
        row.className = `p-3.5 rounded-2xl border flex items-center justify-between gap-2 cursor-pointer transition ${isSel ? 'bg-[#1b263e] border-[#3b82f6]' : 'bg-[#121926] border-[#1a2338] hover:bg-[#161f31]'}`;
        row.innerHTML = `
            <div class="flex items-center gap-3 min-w-0">
                <div class="w-9 h-9 rounded-xl bg-[#1d2a44] flex items-center justify-center text-blue-400 shrink-0">
                    <i class="${m.icon}"></i>
                </div>
                <div class="min-w-0">
                    <div class="text-sm font-bold text-white truncate">${m.ar}</div>
                    ${m.en ? `<div class="text-[10px] text-gray-400 mt-0.5 dir-ltr text-right">${m.en}</div>` : ''}
                </div>
            </div>
            ${isSel ? '<i class="fa-solid fa-circle-check text-blue-500 text-base"></i>' : ''}
        `;
        row.addEventListener('click', () => choosePaymentMethod(m.value));
        list.appendChild(row);
    });
}

function openPaymentPicker() {
    renderPaymentPicker();
    document.getElementById('paymentPickerModal').classList.remove('hidden');
}

function closePaymentPicker() {
    document.getElementById('paymentPickerModal').classList.add('hidden');
}

function choosePaymentMethod(value) {
    setPaymentMethod(value);
    closePaymentPicker();
}

function askConfirm(opts, onOk) {
    appConfirmAction = onOk;
    document.getElementById('appConfirmTitle').textContent = opts.title;
    document.getElementById('appConfirmBody').innerHTML = opts.html;
    document.getElementById('appConfirmOk').textContent = opts.okText || 'تأكيد';
    document.getElementById('appConfirmModal').classList.remove('hidden');
}

function closeAppConfirm() {
    appConfirmAction = null;
    document.getElementById('appConfirmModal').classList.add('hidden');
}

function runAppConfirm() {
    const fn = appConfirmAction;
    closeAppConfirm();
    if (fn) fn();
}

function loanTxBalanceEffect(loan, bookId) {
    let sum = 0;
    appState.transactions.forEach(t => {
        if (t.loanId !== loan.id || t.bookId !== bookId) return;
        const a = Number(t.amount) || 0;
        if (t.type === 'advance' || t.type === 'collect') sum += a;
        else if (t.type === 'lent' || t.type === 'repay') sum -= a;
    });
    return round2(sum);
}

function openLoansManager(highlightLoanId) {
    loansManagerHighlight = highlightLoanId || null;
    renderLoansManager();
    document.getElementById('loansManageModal').classList.remove('hidden');
    if (loansManagerHighlight) {
        const el = document.querySelector('[data-loan-id="' + loansManagerHighlight + '"]');
        if (el) el.scrollIntoView({ block: 'center' });
    }
}

function closeLoansManager() {
    loansManagerHighlight = null;
    document.getElementById('loansManageModal').classList.add('hidden');
}

function renderLoansManager() {
    const container = document.getElementById('loansManageContainer');
    if (!container) return;
    container.innerHTML = '';

    const cur = appState.activeBookId;
    const key = l => (l.date || '') + ' ' + (l.time || '');
    const loans = appState.loans
        .filter(l => l.fromBookId === cur || l.toBookId === cur)
        .sort((a, b) => ((a.remainingAmount > 0 ? 0 : 1) - (b.remainingAmount > 0 ? 0 : 1)) || (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : 0));

    if (loans.length === 0) {
        container.innerHTML = `
            <div class="text-center text-gray-400 py-6 text-xs">
                <i class="fa-solid fa-hand-holding-dollar text-2xl mb-2 opacity-40"></i>
                <p class="font-bold text-white">لا توجد سلفيات لهذا الدفتر</p>
            </div>
        `;
        return;
    }

    loans.forEach(loan => {
        const isLender = loan.fromBookId === cur;
        const settled = !(loan.remainingAmount > 0);
        const repaid = round2(loan.amount - loan.remainingAmount);

        const card = document.createElement('div');
        card.dataset.loanId = loan.id;
        card.className = 'bg-[#131b2e] border p-3 rounded-xl ' + (loan.id === loansManagerHighlight ? 'border-purple-500/70' : 'border-[#1f293d]');
        card.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${isLender ? 'bg-amber-500/10 text-amber-400' : 'bg-red-500/10 text-red-400'}">${isLender ? 'سلفة مُعطاة' : 'دين على هذا الدفتر'}</span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${settled ? 'bg-emerald-500/10 text-emerald-400' : 'bg-blue-500/10 text-blue-400'}">${settled ? 'مسددة' : 'قائمة'}</span>
            </div>
            <div class="text-xs text-gray-200 mt-2 leading-relaxed">
                من <span class="font-bold text-white">${escapeHtml(getBookName(loan.fromBookId))}</span>
                إلى <span class="font-bold text-white">${escapeHtml(getBookName(loan.toBookId))}</span>
            </div>
            <div class="grid grid-cols-3 gap-1 mt-2 text-center bg-[#0b0f19] rounded-lg p-2">
                <div>
                    <div class="text-[9px] text-gray-500">الأصل</div>
                    <div class="text-[11px] font-bold text-white dir-ltr">${numberFormat(loan.amount)}</div>
                </div>
                <div class="border-x border-[#1f293d]">
                    <div class="text-[9px] text-gray-500">المسدد</div>
                    <div class="text-[11px] font-bold text-emerald-400 dir-ltr">${numberFormat(repaid)}</div>
                </div>
                <div>
                    <div class="text-[9px] text-gray-500">المتبقي</div>
                    <div class="text-[11px] font-bold ${settled ? 'text-gray-400' : 'text-red-400'} dir-ltr">${numberFormat(loan.remainingAmount)}</div>
                </div>
            </div>
            <div class="text-[10px] text-gray-500 mt-2">${escapeHtml(loan.date || '')} ${escapeHtml(formatTime12Hour(loan.time))}</div>
            <div class="flex gap-2 mt-2.5">
                <button type="button" class="loan-edit-btn flex-1 bg-[#1e2a44] hover:bg-[#27375a] text-blue-400 border border-[#2b3a56] py-2 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5">
                    <i class="fa-solid fa-pen text-[10px]"></i><span>تعديل</span>
                </button>
                <button type="button" class="loan-del-btn flex-1 bg-red-950/40 hover:bg-red-900/40 text-red-400 border border-red-500/30 py-2 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5">
                    <i class="fa-solid fa-trash-can text-[10px]"></i><span>حذف</span>
                </button>
            </div>
        `;
        card.querySelector('.loan-edit-btn').addEventListener('click', () => openLoanEdit(loan.id));
        card.querySelector('.loan-del-btn').addEventListener('click', () => promptDeleteLoan(loan.id));
        container.appendChild(card);
    });
}

function openLoanEdit(loanId) {
    const loan = appState.loans.find(l => l.id === loanId);
    if (!loan) return;
    editingLoanId = loanId;
    const repaid = round2(loan.amount - loan.remainingAmount);
    document.getElementById('loanEditInfo').textContent = `من ${getBookName(loan.fromBookId)} إلى ${getBookName(loan.toBookId)}`;
    document.getElementById('loanEditHint').textContent = repaid > 0
        ? `المسدد حتى الآن ${numberFormat(repaid)} ج.س، ولا يمكن أن يقل المبلغ عنه.`
        : 'لم يُسدَّد شيء من هذه السلفية بعد.';
    document.getElementById('loanEditAmount').value = loan.amount;
    document.getElementById('loanEditDate').value = loan.date || localDateStr();
    document.getElementById('loanEditTime').value = loan.time || '00:00';
    document.getElementById('loanEditModal').classList.remove('hidden');
}

function closeLoanEdit() {
    editingLoanId = null;
    document.getElementById('loanEditModal').classList.add('hidden');
}

function saveLoanEdit() {
    const loan = appState.loans.find(l => l.id === editingLoanId);
    if (!loan) { closeLoanEdit(); return; }

    const newAmount = round2(parseFloat(document.getElementById('loanEditAmount').value));
    const date = document.getElementById('loanEditDate').value || loan.date || localDateStr();
    const time = document.getElementById('loanEditTime').value || loan.time || '00:00';

    if (!newAmount || isNaN(newAmount) || newAmount <= 0) {
        openToast('الرجاء إدخال مبلغ صحيح');
        return;
    }
    const repaid = round2(loan.amount - loan.remainingAmount);
    if (newAmount < repaid) {
        openToast(`لا يمكن أن يقل مبلغ السلفية عن المسدد منها (${numberFormat(repaid)} ج.س)`);
        return;
    }

    const diff = round2(newAmount - loan.amount);
    if (diff > 0) {
        const lenderAvail = getBookAvailableAmount(loan.fromBookId);
        if (lenderAvail < diff) {
            openToast(`رصيد دفتر "${getBookName(loan.fromBookId)}" المتاح (${numberFormat(lenderAvail)} ج.س) لا يكفي لزيادة السلفية بمقدار ${numberFormat(diff)} ج.س`);
            return;
        }
    }
    if (diff < 0) {
        const borrowerAfter = round2(getBookAvailableAmount(loan.toBookId) + diff);
        if (borrowerAfter < 0) {
            const loanId = loan.id;
            askConfirm({
                title: 'التخفيض سيجعل الرصيد سالباً',
                html: `تخفيض السلفية بمقدار <span class="font-bold text-white dir-ltr">${numberFormat(-diff)}</span> ج.س سيجعل رصيد دفتر <span class="font-bold text-white">${escapeHtml(getBookName(loan.toBookId))}</span> سالباً (<span class="font-bold text-red-400 dir-ltr">${numberFormat(borrowerAfter)}</span> ج.س). هل تريد المتابعة؟`,
                okText: 'نعم، خفّض المبلغ'
            }, () => {
                const l = appState.loans.find(x => x.id === loanId);
                if (l) applyLoanEdit(l, newAmount, date, time);
            });
            return;
        }
    }
    applyLoanEdit(loan, newAmount, date, time);
}

function applyLoanEdit(loan, newAmount, date, time) {
    const repaid = round2(loan.amount - loan.remainingAmount);
    loan.amount = newAmount;
    loan.remainingAmount = round2(newAmount - repaid);
    if (loan.remainingAmount <= 0.004) {
        loan.remainingAmount = 0;
        loan.status = 'settled';
    } else {
        loan.status = 'active';
    }
    loan.date = date;
    loan.time = time;

    appState.transactions.forEach(t => {
        if (t.loanId === loan.id && (t.type === 'lent' || t.type === 'advance')) {
            t.amount = newAmount;
            t.date = date;
            t.time = time;
        }
    });

    saveData();
    closeLoanEdit();
    render();
    renderLoansManager();
    openToast('تم تعديل السلفية');
}

function promptDeleteLoan(loanId) {
    const loan = appState.loans.find(l => l.id === loanId);
    if (!loan) return;

    const lenderName = getBookName(loan.fromBookId);
    const borrowerName = getBookName(loan.toBookId);
    const lenderDelta = round2(-loanTxBalanceEffect(loan, loan.fromBookId));
    const borrowerDelta = round2(-loanTxBalanceEffect(loan, loan.toBookId));
    const lenderAfter = round2(getBookAvailableAmount(loan.fromBookId) + lenderDelta);
    const borrowerAfter = round2(getBookAvailableAmount(loan.toBookId) + borrowerDelta);

    const row = (name, delta, after) => `
        <div class="bg-[#131b2e] border border-[#1f293d] rounded-lg px-3 py-2 mt-2 text-right">
            <div class="font-bold text-white truncate">${escapeHtml(name)}</div>
            <div class="text-[11px] text-gray-400 mt-0.5">
                التغيّر: <span class="dir-ltr font-bold ${delta >= 0 ? 'text-emerald-400' : 'text-red-400'}">${delta > 0 ? '+' : ''}${numberFormat(delta)}</span> ج.س
                • الرصيد الجديد: <span class="dir-ltr font-bold ${after < 0 ? 'text-red-400' : 'text-white'}">${numberFormat(after)}</span> ج.س
            </div>
        </div>`;

    let html = `سيتم حذف السلفية <span class="font-bold text-white">من ${escapeHtml(lenderName)} إلى ${escapeHtml(borrowerName)}</span> مع كل معاملاتها (السلفة والسداد والاسترداد) من الدفترين نهائياً.`;
    if (Math.abs(lenderDelta) < 0.005 && Math.abs(borrowerDelta) < 0.005) {
        html += '<div class="text-[11px] text-gray-400 mt-2">السلفية مسددة بالكامل، ولن يتغير رصيد أي دفتر بسبب الحذف.</div>';
    } else {
        html += row(lenderName, lenderDelta, lenderAfter) + row(borrowerName, borrowerDelta, borrowerAfter);
        if (lenderAfter < 0 || borrowerAfter < 0) {
            html += '<div class="text-[11px] text-red-400 mt-2">تنبيه: سيصبح رصيد أحد الدفترين سالباً بعد الحذف.</div>';
        }
    }

    askConfirm({ title: 'تأكيد حذف السلفية', html: html, okText: 'نعم، احذف السلفية' }, () => deleteLoan(loanId));
}

function deleteLoan(loanId) {
    appState.loans = appState.loans.filter(l => l.id !== loanId);
    appState.transactions = appState.transactions.filter(t => t.loanId !== loanId);
    saveData();
    render();
    renderLoansManager();
    openToast('تم حذف السلفية ومعاملاتها');
}

function printBook() {
    const book = appState.books.find(b => b.id === appState.activeBookId);
    const st = getBookStats(appState.activeBookId);
    document.getElementById('printTitle').textContent = 'تقرير دفتر: ' + (book ? book.name : '');
    document.getElementById('printSub').textContent = 'تاريخ الطباعة: ' + formatDateArabic(localDateStr()) + ' - ' + formatTime12Hour(localTimeStr()) + ' | عدد السجلات المعروضة: ' + getVisibleTransactions().length;
    document.getElementById('printSummary').textContent = 'الدخل: ' + numberFormat(st.income + st.loanIn) + ' | النفقات: ' + numberFormat(st.expense + st.loanOut) + ' | الرصيد: ' + numberFormat(st.balance) + ' ج.س';
    document.body.dataset.print = 'book';
    window.print();
}

function printReport() {
    document.body.dataset.print = 'report';
    window.print();
}

function openGlobalReportModal() {
    let grandIncome = 0;
    let grandExpense = 0;
    let grandBalance = 0;

    const repBooksList = document.getElementById('repBooksList');
    repBooksList.innerHTML = '';
    document.getElementById('repBooksCount').innerText = appState.books.length;

    appState.books.forEach(book => {
        const st = getBookStats(book.id);
        grandIncome += st.income;
        grandExpense += st.expense;
        grandBalance += st.balance;

        const loanNet = round2(st.loanIn - st.loanOut);

        const item = document.createElement('div');
        item.className = 'bg-[#121926] border border-[#1a2338] rounded-xl p-3 flex items-center justify-between gap-2';
        item.innerHTML = `
            <div class="flex items-center gap-2.5 min-w-0">
                <i class="fa-solid ${book.id === DEFAULT_BOOK_ID ? 'fa-user text-amber-400' : 'fa-book text-blue-400'} text-sm"></i>
                <div class="min-w-0">
                    <div class="text-xs font-bold text-white truncate">${escapeHtml(book.name)}</div>
                    <div class="text-[10px] text-gray-400">${st.count} معاملة</div>
                </div>
            </div>
            <div class="text-left shrink-0">
                <div class="text-xs font-bold ${st.balance >= 0 ? 'text-emerald-400' : 'text-red-400'} dir-ltr">${numberFormat(st.balance)} ج.س</div>
                ${st.lentOut > 0 ? `<div class="text-[9px] text-amber-400 dir-ltr mt-0.5">الرصيد الكامل: ${numberFormat(st.full)}</div>` : ''}
                <div class="text-[9px] text-gray-400 dir-ltr mt-0.5">دخل: ${numberFormat(st.income)} | نفقات: ${numberFormat(st.expense)}</div>
                ${Math.abs(loanNet) >= 0.005 ? `<div class="text-[9px] text-gray-500 dir-ltr mt-0.5">صافي السلفيات: ${loanNet > 0 ? '+' : ''}${numberFormat(loanNet)}</div>` : ''}
            </div>
        `;
        repBooksList.appendChild(item);
    });

    document.getElementById('repTotalIncome').innerText = numberFormat(grandIncome) + ' ج.س';
    document.getElementById('repTotalExpense').innerText = numberFormat(grandExpense) + ' ج.س';
    document.getElementById('repTotalBalance').innerText = numberFormat(grandBalance) + ' ج.س';

    document.getElementById('repTotalBalance').className =
        `text-xs font-bold ${grandBalance >= 0 ? 'text-emerald-400' : 'text-red-400'} dir-ltr`;

    const totalActiveLoans = appState.loans.reduce((s, l) => s + (l.remainingAmount > 0 ? l.remainingAmount : 0), 0);
    const loansStrip = document.getElementById('repActiveLoansStrip');
    if (totalActiveLoans > 0) {
        document.getElementById('repTotalActiveLoans').innerText = numberFormat(totalActiveLoans) + ' ج.س';
        loansStrip.classList.remove('hidden');
    } else {
        loansStrip.classList.add('hidden');
    }

    document.getElementById('globalReportModal').classList.remove('hidden');
}

function closeGlobalReportModal() {
    document.getElementById('globalReportModal').classList.add('hidden');
}

function exportBackup() {
    try {
        const blob = new Blob([JSON.stringify(appState, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `cashbook-backup-${localDateStr()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        openToast('تم تصدير النسخة الاحتياطية');
    } catch (e) {
        openToast('تعذر تصدير النسخة الاحتياطية');
    }
}

function triggerImport() {
    document.getElementById('importFileInput').click();
}

function handleImportFile(ev) {
    const input = ev.target;
    const file = input.files && input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
        let parsed;
        try {
            parsed = JSON.parse(reader.result);
            if (!parsed || !Array.isArray(parsed.books) || !parsed.books.length || !Array.isArray(parsed.transactions)) {
                throw new Error('invalid');
            }
        } catch (e) {
            openToast('الملف غير صالح كنسخة احتياطية');
            return;
        }
        askConfirm({
            title: 'استعادة نسخة احتياطية',
            html: 'سيتم استبدال كل البيانات الحالية بالنسخة المستوردة. هل تريد المتابعة؟',
            okText: 'نعم، استبدل البيانات'
        }, () => {
            appState = parsed;
            normalizeState();
            saveData();
            advancedFilters = freshFilters();
            render();
            openToast('تمت استعادة النسخة الاحتياطية بنجاح');
        });
    };
    reader.readAsText(file);
    input.value = '';
}

window.onload = function() {
    loadData();
    saveData();
    render();
    setPaymentMethod('');
    renderPaymentPicker();

    document.getElementById('newBookNameInput').addEventListener('keydown', e => { if (e.key === 'Enter') confirmAddBook(); });
    document.getElementById('renameBookInput').addEventListener('keydown', e => { if (e.key === 'Enter') confirmRenameBook(); });
    document.getElementById('profileNameInput').addEventListener('keydown', e => { if (e.key === 'Enter') saveProfileName(); });
};
