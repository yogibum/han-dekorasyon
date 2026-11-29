// ==================== VARSAYILAN BAŞLANGIÇ VERİLERİ ====================
const DEFAULT_DATA = {
    settings: {
        companyMain: "HAN",
        companySub: "DEKORASYON",
        ownerName: "",
        phone: ""
    },
    customers: [], payments: [], extraTransactions: [], staff: [], materials: [], photos: []
};

function escapeHTML(value) {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return String(value ?? "").replace(/[&<>"']/g, character => entities[character]);
}

let appData = {};
let currentCustomerFilter = "ALL";
const REMINDERS_STORAGE_KEY = "han_dekorasyon_seen_reminders_v1";
let seenReminders = new Set();

// ==================== BAŞLATMA & LOCALSTORAGE ====================
function initApp() {
    try {
        const savedReminders = JSON.parse(localStorage.getItem(REMINDERS_STORAGE_KEY));
        seenReminders = new Set(Array.isArray(savedReminders) ? savedReminders : []);
    } catch {
        seenReminders = new Set();
    }
    const saved = localStorage.getItem("han_dekorasyon_crm_v1");
    if (saved) {
        try {
            appData = JSON.parse(saved);
        } catch (e) {
            appData = JSON.parse(JSON.stringify(DEFAULT_DATA));
        }
    } else {
        appData = JSON.parse(JSON.stringify(DEFAULT_DATA));
        saveToStorage();
    }

    migratePayments();
    updateDateDisplay();
    applySettingsUI();
    refreshAllViews();
    window.lucide?.createIcons();
}

function migratePayments() {
    if (Array.isArray(appData.payments)) return;
    appData.payments = [];
    for (const customer of appData.customers) {
        recordPayment(customer, Number(customer.paid) || 0, customer.date);
        delete customer.paid;
    }
    saveToStorage();
}

function recordPayment(customer, amount, date, payments = appData.payments) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    payments.unshift({
        customerId: customer.id,
        title: customer.name + " (" + customer.jobType + " Tahsilat\u0131)",
        amount,
        date
    });
}

function paidFor(customerId) {
    return appData.payments.reduce((sum, payment) => {
        return payment.customerId === customerId ? sum + payment.amount : sum;
    }, 0);
}

function remainingFor(customer, paid = paidFor(customer.id)) {
    return Math.max(0, Math.round((customerTotal(customer) - paid) * 100) / 100);
}

function areaSummary(areas) {
    let planned = 0;
    let done = 0;
    let estimate = 0;
    let earned = 0;
    for (const area of areas) {
        const plannedUnits = Math.round(area.planned * 100);
        const doneUnits = Math.round(area.done * 100);
        const rateCents = Math.round(area.rate * 100);
        planned += plannedUnits;
        done += doneUnits;
        estimate += Math.round(plannedUnits * rateCents / 100);
        earned += Math.round(doneUnits * rateCents / 100);
    }
    const progress = planned ? (done === planned ? 100 : Math.min(99, Math.floor(done / planned * 100))) : 0;
    return { planned: planned / 100, done: done / 100, estimate: estimate / 100, earned: earned / 100, progress };
}

function customerTotal(customer) {
    if (customer.areas?.length) return areaSummary(customer.areas).estimate;
    if (customer.measurement) return measurementTotal(customer.measurement);
    return Number(customer.total || 0);
}

function measurementTotal({ area, rate }) {
    return Math.round(Math.round(area * 100) * Math.round(rate * 100) / 100) / 100;
}

function customerMeasurementInput() {
    if (document.getElementById("cust-measurement").disabled) return null;
    const area = document.getElementById("cust-square-meters");
    const rate = document.getElementById("cust-square-meter-price");
    return area.value || rate.value ? { area: area.valueAsNumber, rate: rate.valueAsNumber } : null;
}

function validMeasurement(measurement) {
    return Number.isFinite(measurement.area) && measurement.area > 0 &&
        Number.isFinite(measurement.rate) && measurement.rate >= 0;
}

function isContractor(customer) {
    return customer.kind === "contractor" || Boolean(customer.areas?.length);
}

let projectCustomerId;
let editingProjectAreaId;

function openCustomerProject(id) {
    if (!appData.customers.some(customer => customer.id === id)) return;
    projectCustomerId = id;
    const form = document.getElementById("project-payment-form");
    form.reset();
    const today = new Date();
    form.elements.date.value = [
        today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")
    ].join("-");
    document.getElementById("project-payment-error").textContent = "";
    document.getElementById("project-payment-status").textContent = "";
    document.getElementById("project-list-error").textContent = "";
    cancelProjectArea();
    renderCustomerProject();
    document.getElementById("customer-project").showModal();
}

function areaProgress(summary, label) {
    return `<div class="project-progress" role="progressbar" aria-label="${label}" aria-valuenow="${summary.progress}">
        <span style="width:${summary.progress}%"></span></div>`;
}

function formatArea(amount) {
    return amount.toLocaleString("tr-TR") + " m²";
}

function renderCustomerProject() {
    const customer = appData.customers.find(item => item.id === projectCustomerId);
    const contractor = isContractor(customer);
    const areas = customer.areas || [];
    const summary = areaSummary(areas);
    const paid = paidFor(customer.id);
    const outstanding = remainingFor(customer, paid);
    const earnedBalance = Math.round((summary.earned - paid) * 100) / 100;
    document.getElementById("project-title").textContent = customer.name;
    document.getElementById("project-subtitle").textContent = contractor ? "Müteahhit · " + customer.jobType : customer.jobType;
    document.getElementById("project-areas").hidden = !contractor;
    document.getElementById("project-summary").innerHTML = `
        <div class="project-hero">
            ${areas.length ? `<div class="project-row"><div><strong>İş ilerlemesi</strong>
                <p class="project-muted">${formatArea(summary.done)} / ${formatArea(summary.planned)}</p></div>
                <span class="project-percent">%${summary.progress}</span></div>
                ${areaProgress(summary, "Toplam iş ilerlemesi")}` : ""}
            <dl class="project-metrics">
                <div><dt>${areas.length ? "Şu an alınacak" : "Kalan ödeme"}</dt><dd>${formatTL(areas.length ? Math.max(0, earnedBalance) : outstanding)}</dd></div>
                <div><dt>Alınan ödeme</dt><dd>${formatTL(paid)}</dd></div>
                <div><dt>${areas.length ? "Planlanan iş bedeli" : "Anlaşılan tutar"}</dt><dd>${formatTL(customerTotal(customer))}</dd></div>
                ${areas.length ? `<div><dt>Yapılan işin bedeli</dt><dd>${formatTL(summary.earned)}</dd></div>` : ""}
                ${paid > customerTotal(customer) ? `<div><dt>Toplam bedeli aşan ödeme</dt><dd>${formatTL(paid - customerTotal(customer))}</dd></div>` :
                    areas.length && earnedBalance < 0 ? `<div><dt>Yapılan işe göre avans</dt><dd>${formatTL(-earnedBalance)}</dd></div>` : ""}
            </dl>
        </div>`;

    const floors = new Map();
    for (const area of areas) {
        const key = area.floor.toLocaleLowerCase("tr-TR");
        if (!floors.has(key)) floors.set(key, []);
        floors.get(key).push(area);
    }
    document.getElementById("project-floors").innerHTML = [...floors.values()].map(rooms => {
        const floor = areaSummary(rooms);
        return `<div class="project-floor">
            <div class="project-row"><h4>${escapeHTML(rooms[0].floor)}</h4><strong>%${floor.progress}</strong></div>
            <p class="project-muted">${formatArea(floor.done)} / ${formatArea(floor.planned)} · ${formatTL(floor.earned)}</p>
            ${areaProgress(floor, "Kat ilerlemesi")}
            ${rooms.map(room => `<div class="project-room">
                <div class="project-row"><div><strong>${escapeHTML(room.room)}</strong>
                    <p class="project-muted">${formatArea(room.done)} / ${formatArea(room.planned)} · ${formatTL(room.rate)}/m²</p></div>
                    <div class="project-room-actions">
                        <button type="button" class="project-secondary" onclick="editProjectArea(${room.id})">Düzenle</button>
                        ${room.done < room.planned ? `<button type="button" class="project-secondary" onclick="completeProjectArea(${room.id})">Bitir</button>` : '<span class="project-status">Bitti</span>'}
                    </div>
                </div>${areaProgress(areaSummary([room]), "Oda ilerlemesi")}
            </div>`).join("")}
        </div>`;
    }).join("") || '<p class="project-muted">İlk odayı ekleyerek başla.</p>';

    const payments = appData.payments.filter(payment => payment.customerId === customer.id);
    document.getElementById("project-payments").innerHTML = payments.map(payment =>
        `<li class="project-row"><span>${escapeHTML(payment.date)}</span><strong>${formatTL(payment.amount)}</strong></li>`
    ).join("") || '<li class="project-muted">Henüz ödeme kaydı yok.</li>';
}

function editProjectArea(id) {
    const customer = appData.customers.find(item => item.id === projectCustomerId);
    if (!customer || !isContractor(customer)) return;
    const area = customer.areas?.find(item => item.id === id);
    editingProjectAreaId = area?.id;
    const form = document.getElementById("project-area-form");
    form.reset();
    if (area) {
        for (const field of ["floor", "room", "planned", "done", "rate"]) form.elements[field].value = area[field];
    } else {
        const last = customer.areas?.at(-1);
        if (last) {
            form.elements.floor.value = last.floor;
            form.elements.rate.value = last.rate;
        }
    }
    document.getElementById("project-done-field").hidden = !area;
    document.getElementById("project-area-delete").hidden = !area;
    document.getElementById("project-area-error").textContent = "";
    form.hidden = false;
    form.elements[area ? "done" : "floor"].focus();
}

function cancelProjectArea() {
    editingProjectAreaId = undefined;
    document.getElementById("project-area-form").hidden = true;
}

function persistProjectChange(nextData, error) {
    try {
        saveToStorage(nextData);
    } catch {
        error.textContent = "Kayıt saklanamadı. Telefonun depolama alanını kontrol edip tekrar dene.";
        return false;
    }
    appData = nextData;
    refreshAllViews();
    renderCustomerProject();
    return true;
}

function saveProjectArea(event) {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const error = document.getElementById("project-area-error");
    const area = {
        floor: fields.floor.value.trim(), room: fields.room.value.trim(),
        planned: fields.planned.valueAsNumber, done: fields.done.valueAsNumber, rate: fields.rate.valueAsNumber
    };
    if (!area.floor || !area.room || ![area.planned, area.done, area.rate].every(Number.isFinite) ||
        area.planned <= 0 || area.done < 0 || area.rate < 0) {
        error.textContent = "Katı, odayı, metrekareleri ve birim fiyatı kontrol et.";
        return;
    }
    if (area.done > area.planned) {
        error.textContent = "Tamamlanan metrekare planlanandan fazla olamaz.";
        return;
    }
    const customer = appData.customers.find(item => item.id === projectCustomerId);
    if (!customer || !isContractor(customer)) return;
    const previous = customer.areas || [];
    const areaKey = (floor, room) => JSON.stringify([floor.toLocaleLowerCase("tr-TR"), room.toLocaleLowerCase("tr-TR")]);
    if (previous.some(item => item.id !== editingProjectAreaId && areaKey(item.floor, item.room) === areaKey(area.floor, area.room))) {
        error.textContent = "Bu katta aynı isimde bir oda zaten var. Mevcut odayı düzenle.";
        return;
    }
    area.id = editingProjectAreaId ?? (previous.reduce((max, item) => Math.max(max, item.id), 0) + 1);
    const areas = editingProjectAreaId === undefined ? [...previous, area] :
        previous.map(item => item.id === area.id ? area : item);
    if (saveProjectAreas(customer, areas, error)) cancelProjectArea();
}

function saveProjectAreas(customer, areas, error) {
    const { progress, done } = areaSummary(areas);
    const status = progress === 100 ? "Tamamlandı" :
        (done > 0 || customer.status === "Tamamlandı" ? "Devam Ediyor" : customer.status);
    const customers = appData.customers.map(item => item.id === customer.id ? { ...item, areas, status } : item);
    return persistProjectChange({ ...appData, customers }, error);
}

function completeProjectArea(id) {
    const customer = appData.customers.find(item => item.id === projectCustomerId);
    const room = customer?.areas?.find(item => item.id === id);
    if (!room || room.done === room.planned) return;
    const error = document.getElementById("project-list-error");
    error.textContent = "";
    const areas = customer.areas.map(item => item.id === id ? { ...item, done: item.planned } : item);
    if (saveProjectAreas(customer, areas, error) && editingProjectAreaId === id) cancelProjectArea();
}

function deleteProjectArea(id = editingProjectAreaId) {
    const customer = appData.customers.find(item => item.id === projectCustomerId);
    const room = customer?.areas?.find(item => item.id === id);
    if (!room || !window.confirm(room.room + " odasını silmek istiyor musun? İş bedeli yeniden hesaplanır.")) return;
    const error = document.getElementById("project-list-error");
    error.textContent = "";
    if (saveProjectAreas(customer, customer.areas.filter(item => item.id !== id), error) &&
        editingProjectAreaId === id) cancelProjectArea();
}

function saveProjectPayment(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const amount = form.elements.amount.valueAsNumber;
    const date = form.elements.date.value;
    const error = document.getElementById("project-payment-error");
    document.getElementById("project-payment-status").textContent = "";
    if (!Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        error.textContent = "Geçerli bir tutar ve ödeme tarihi gir.";
        return;
    }
    const customer = appData.customers.find(item => item.id === projectCustomerId);
    const payments = [...appData.payments];
    recordPayment(customer, Math.round(amount * 100) / 100, date.split("-").reverse().join("."), payments);
    if (persistProjectChange({ ...appData, payments }, error)) {
        form.elements.amount.value = "";
        error.textContent = "";
        document.getElementById("project-payment-status").textContent = "Ödeme kaydedildi ve kasaya işlendi.";
    }
}

function saveToStorage(data = appData) {
    localStorage.setItem("han_dekorasyon_crm_v1", JSON.stringify(data));
}

function updateDateDisplay() {
    const now = new Date();
    const months = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
    const days = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
    document.getElementById("current-date-text").textContent = `${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
    document.getElementById("current-day-text").textContent = days[now.getDay()];
}

function formatTL(num) {
    return "₺" + Number(num || 0).toLocaleString("tr-TR");
}

function showToast(message) {
    const toast = document.getElementById("toast");
    document.getElementById("toast-msg").textContent = message;
    toast.classList.remove("hidden");
    setTimeout(() => {
        toast.classList.add("hidden");
    }, 2500);
}

// ==================== TÜM EKRANLARI GÜNCELLE ====================
function refreshAllViews() {
    calculateDashboardStats();
    renderCustomers();
    renderJobs();
    renderFinance();
    renderStaff();
    renderMaterials();
    renderPhotos();
    renderReports();
    window.lucide?.createIcons();
}

function calculateDashboardStats() {
    // Müşterilerden alınan toplam tahsilat
    const customerPaidTotal = appData.payments.reduce((sum, payment) => sum + payment.amount, 0);
    // Kasaya manuel eklenen tahsilatlar
    const extraIncomeTotal = appData.extraTransactions
        .filter(t => t.type === "income")
        .reduce((sum, t) => sum + Number(t.amount || 0), 0);
    
    const totalIncome = customerPaidTotal + extraIncomeTotal;

    // Toplam giderler
    const totalExpense = appData.extraTransactions
        .filter(t => t.type === "expense")
        .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const balance = totalIncome - totalExpense;
    const activeJobsCount = appData.customers.filter(c => c.status === "Devam Ediyor" || c.status === "Keşif Bekliyor").length;

    document.getElementById("stat-income").textContent = formatTL(totalIncome);
    document.getElementById("stat-expense").textContent = formatTL(totalExpense);
    document.getElementById("stat-active-jobs").textContent = activeJobsCount;
    document.getElementById("stat-balance").textContent = formatTL(balance);

    updateReminderBadge();
}

function paymentReminders() {
    return appData.customers
        .map(customer => ({ customer, balance: remainingFor(customer) }))
        .filter(reminder => reminder.balance > 0)
        .map(reminder => ({ ...reminder, key: reminder.customer.id + ":" + reminder.balance }));
}

function saveSeenReminders(keys) {
    seenReminders = new Set(keys);
    try {
        localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(keys));
    } catch {
        // The current page still remembers which reminders were read.
    }
}

function updateReminderBadge(reminders = paymentReminders()) {
    const read = reminders.filter(reminder => seenReminders.has(reminder.key));
    if (read.length !== seenReminders.size) saveSeenReminders(read.map(reminder => reminder.key));
    const unread = reminders.length - read.length;
    const badge = document.getElementById("notif-badge");
    badge.hidden = unread === 0;
    badge.textContent = unread ? String(unread) : "";
    document.getElementById("notification-button").setAttribute("aria-label",
        unread ? "Ödeme hatırlatmaları, " + unread + " okunmamış" : "Ödeme hatırlatmaları");
}

// ==================== NAVİGASYON YÖNETİMİ ====================
const ALL_VIEWS = ["view-home", "view-customers", "view-jobs", "view-finance", "view-staff", "view-materials", "view-photos", "view-reports", "view-profile"];

function hideAllViews() {
    ALL_VIEWS.forEach(id => document.getElementById(id).classList.add("hidden"));
}

function switchTab(tabName) {
    hideAllViews();
    document.getElementById(`view-${tabName}`).classList.remove("hidden");

    // Alt menü aktiflik stilleri
    document.querySelectorAll(".nav-btn").forEach(btn => {
        btn.classList.remove("text-[#E5C158]");
        btn.classList.add("text-gray-400");
        btn.querySelector(".nav-indicator").classList.add("hidden");
    });

    const activeBtn = document.getElementById(`nav-${tabName}`);
    if (activeBtn) {
        activeBtn.classList.remove("text-gray-400");
        activeBtn.classList.add("text-[#E5C158]");
        activeBtn.querySelector(".nav-indicator").classList.remove("hidden");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.lucide?.createIcons();
}

function switchMenuSection(sectionName) {
    hideAllViews();
    document.getElementById(`view-${sectionName}`).classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.lucide?.createIcons();
}

// ==================== MÜŞTERİLER MODÜLÜ ====================
function setCustomerFilter(status) {
    currentCustomerFilter = status;
    document.querySelectorAll(".filter-chip").forEach(btn => {
        btn.classList.remove("bg-[#D4AF37]", "text-black", "font-bold");
        btn.classList.add("bg-white/10", "text-gray-300", "font-medium");
    });
    const activeChip = document.getElementById(`filter-${status}`);
    if (activeChip) {
        activeChip.classList.remove("bg-white/10", "text-gray-300", "font-medium");
        activeChip.classList.add("bg-[#D4AF37]", "text-black", "font-bold");
    }
    renderCustomers();
}

function renderCustomers() {
    const container = document.getElementById("customers-list");
    const query = (document.getElementById("customer-search")?.value || "").toLowerCase();
    
    const filtered = appData.customers.filter(c => {
        const matchStatus = currentCustomerFilter === "ALL" || c.status === currentCustomerFilter;
        const matchText = c.name.toLowerCase().includes(query) || 
                          c.jobType.toLowerCase().includes(query);
        return matchStatus && matchText;
    });

    document.getElementById("customer-count-label").textContent = `Toplam ${appData.customers.length} kayıtlı müşteri`;

    if (filtered.length === 0) {
        container.innerHTML = `<div class="bg-[#1F1F23] rounded-2xl p-6 text-center text-gray-400 text-xs">Aramanıza uygun müşteri kaydı bulunamadı.</div>`;
        return;
    }

    container.innerHTML = filtered.map(c => {
        const remaining = remainingFor(c);
        let statusBadge = "bg-blue-500/20 text-blue-300 border-blue-500/30";
        if (c.status === "Tamamlandı") statusBadge = "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
        if (c.status === "Keşif Bekliyor") statusBadge = "bg-amber-500/20 text-amber-300 border-amber-500/30";

        return `
        <div class="bg-[#F6EFE4] rounded-2xl p-3.5 shadow-md space-y-2.5">
            <div class="flex justify-between items-start gap-2">
                <div>
                    <h4 class="text-gray-900 font-extrabold text-sm">${escapeHTML(c.name)}</h4>
                </div>
                <span class="text-[10px] font-bold px-2.5 py-1 rounded-full border bg-gray-900 text-white">${isContractor(c) ? "Müteahhit · " : ""}${c.status}</span>
            </div>

            <div class="bg-white/80 rounded-xl p-2.5 flex items-center justify-between text-xs">
                <span class="font-bold text-gray-800">${escapeHTML(c.jobType)}</span>
                <span class="text-gray-500 text-[10px]">${escapeHTML(c.date || "")}</span>
            </div>
            ${c.measurement ? `<p class="text-gray-700 text-xs">${formatArea(c.measurement.area)} · ${formatTL(c.measurement.rate)}/m²</p>` : ""}

            ${c.notes ? `<p class="text-gray-600 text-[11px] italic bg-black/5 px-2.5 py-1.5 rounded-lg">“${escapeHTML(c.notes)}”</p>` : ""}

            <!-- Finansal Özet Satırı -->
            <div class="grid grid-cols-3 gap-1.5 text-center bg-white rounded-xl p-2 border border-[#E5DAC8]">
                <div>
                    <p class="text-[10px] text-gray-500">${c.areas?.length ? "Planlanan" : "Anlaşılan"}</p>
                    <p class="font-extrabold text-gray-900 text-xs">${formatTL(customerTotal(c))}</p>
                </div>
                <div class="border-x border-gray-200">
                    <p class="text-[10px] text-emerald-700">Alınan</p>
                    <p class="font-extrabold text-emerald-700 text-xs">${formatTL(paidFor(c.id))}</p>
                </div>
                <div>
                    <p class="text-[10px] text-red-600">Kalan</p>
                    <p class="font-extrabold text-red-600 text-xs">${formatTL(remaining)}</p>
                </div>
            </div>

            <button type="button" class="project-primary project-entry" onclick="openCustomerProject(${c.id})">${isContractor(c) ? "İş Detayı ve Tahsilat" : "Ödemeler"}</button>
            <!-- Hızlı Aksiyon Butonları -->
            <div class="flex items-center justify-between gap-1.5 pt-1">
                <button onclick="editCustomer(${c.id})" class="p-2 bg-amber-100 text-amber-800 rounded-xl active:scale-95" title="Düzenle">
                    <i data-lucide="edit-3" class="w-4 h-4"></i>
                </button>
                <button onclick="confirmDeleteCustomer(${c.id})" class="p-2 bg-red-100 text-red-700 rounded-xl active:scale-95" title="Sil">
                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                </button>
            </div>
        </div>`;
    }).join("");
    window.lucide?.createIcons();
}

function openNewCustomerModal() {
    document.getElementById("modal-customer-title").textContent = "Yeni Müşteri & İş Kaydı";
    document.getElementById("form-customer").reset();
    document.getElementById("cust-id").value = "";
    document.getElementById("cust-area-list").replaceChildren();
    document.getElementById("cust-save-error").textContent = "";
    document.getElementById("cust-kind").value = "customer";
    document.getElementById("cust-kind").disabled = false;
    updateCustomerKind();
    document.getElementById("cust-paid-field").hidden = false;
    document.getElementById("cust-status").disabled = false;
    document.getElementById("cust-paid-history").textContent = "";
    document.getElementById("cust-remaining-preview").textContent = "₺0";
    document.getElementById("modal-customer").classList.remove("hidden");
}

function editCustomer(id) {
    const c = appData.customers.find(item => item.id === id);
    if (!c) return;
    document.getElementById("modal-customer-title").textContent = "Müşteri Kaydını Düzenle";
    document.getElementById("cust-id").value = c.id;
    document.getElementById("cust-save-error").textContent = "";
    document.getElementById("cust-kind").value = isContractor(c) ? "contractor" : "customer";
    document.getElementById("cust-kind").disabled = Boolean(c.areas?.length);
    updateCustomerKind();
    document.getElementById("cust-name").value = c.name;
    document.getElementById("cust-job-type").value = c.jobType;
    document.getElementById("cust-square-meters").value = c.measurement?.area ?? "";
    document.getElementById("cust-square-meter-price").value = c.measurement?.rate ?? "";
    document.getElementById("cust-status").value = c.status;
    document.getElementById("cust-status").disabled = Boolean(c.areas?.length);
    document.getElementById("cust-total").value = c.total;
    document.getElementById("cust-paid").value = 0;
    document.getElementById("cust-paid-field").hidden = true;
    document.getElementById("cust-paid-history").textContent = "Daha \u00f6nce al\u0131nan: " + formatTL(paidFor(c.id));
    document.getElementById("cust-notes").value = c.notes || "";
    calcRemainingPreview();
    document.getElementById("modal-customer").classList.remove("hidden");
}

function updateCustomerKind() {
    const select = document.getElementById("cust-kind");
    const contractor = select.value === "contractor";
    const hint = document.getElementById("cust-kind-hint");
    const initialAreas = document.getElementById("cust-areas");
    initialAreas.hidden = initialAreas.disabled = !contractor || Boolean(document.getElementById("cust-id").value);
    const measurement = document.getElementById("cust-measurement");
    measurement.hidden = measurement.disabled = contractor;
    hint.hidden = !contractor;
    hint.textContent = initialAreas.hidden ? "Kat ve odaları İşlerim’de düzenleyebilirsin." : "Odaları şimdi ekleyebilir veya daha sonra İşlerim’den girebilirsin.";
    document.getElementById("cust-total-label").textContent = contractor ? "Metrekare girilmediyse anlaşılan tutar (₺)" : "Anlaşılan tutar (₺)";
    calcRemainingPreview();
}

function addCustomerDraftArea() {
    const list = document.getElementById("cust-area-list");
    const row = document.getElementById("cust-area-template").content.firstElementChild.cloneNode(true);
    const last = list.lastElementChild;
    if (last) {
        for (const field of ["floor", "rate"]) {
            const selector = '[data-area-field="' + field + '"]';
            row.querySelector(selector).value = last.querySelector(selector).value;
        }
    }
    list.appendChild(row);
    row.querySelector(last ? '[data-area-field="room"]' : '[data-area-field="floor"]').focus();
    calcRemainingPreview();
}

function customerDraftAreas() {
    if (document.getElementById("cust-areas").disabled) return [];
    return Array.from(document.getElementById("cust-area-list").children, (row, index) => ({
        id: index + 1,
        floor: row.querySelector('[data-area-field="floor"]').value.trim(),
        room: row.querySelector('[data-area-field="room"]').value.trim(),
        planned: row.querySelector('[data-area-field="planned"]').valueAsNumber,
        rate: row.querySelector('[data-area-field="rate"]').valueAsNumber,
        done: 0
    }));
}

function calcRemainingPreview() {
    const total = Number(document.getElementById("cust-total").value || 0);
    const id = Number(document.getElementById("cust-id").value);
    const newPayment = Number(document.getElementById("cust-paid").value || 0);
    const customer = appData.customers.find(item => item.id === id);
    const draft = customerDraftAreas();
    const measurement = customerMeasurementInput();
    const measuredTotal = measurement && validMeasurement(measurement) ? measurementTotal(measurement) : null;
    const measurementPreview = document.getElementById("cust-measurement-total");
    measurementPreview.hidden = measuredTotal === null;
    measurementPreview.textContent = measuredTotal === null ? "" : "Anlaşılan tutar " + formatTL(measuredTotal);
    const validAreas = draft.filter(area => Number.isFinite(area.planned) && Number.isFinite(area.rate));
    const { planned, estimate } = areaSummary(validAreas);
    document.getElementById("cust-area-total").textContent = validAreas.length ? formatArea(planned) + " · Planlanan bedel " + formatTL(estimate) : "";
    const hasAreas = Boolean(draft.length || customer?.areas?.length);
    document.getElementById("cust-total-field").hidden = document.getElementById("cust-total").disabled = hasAreas || Boolean(measurement);
    document.getElementById("cust-status").disabled = hasAreas;
    document.getElementById("cust-remaining-preview").textContent = formatTL(remainingFor({
        total: draft.length ? estimate : (measurement ? measuredTotal ?? 0 : total),
        areas: customer?.areas
    }, paidFor(id) + newPayment));
}

function saveCustomer(e) {
    e.preventDefault();
    const idVal = document.getElementById("cust-id").value;
    const nowStr = new Date().toLocaleDateString("tr-TR");
    const index = appData.customers.findIndex(customer => customer.id === Number(idVal));
    if (idVal && index === -1) return;
    const newPayment = Number(document.getElementById("cust-paid").value || 0);
    if (!Number.isFinite(newPayment) || newPayment < 0) return;
    const existing = appData.customers[index];
    const draft = customerDraftAreas();
    const error = document.getElementById("cust-save-error");
    const measurement = customerMeasurementInput();
    const name = document.getElementById("cust-name").value.trim();
    const jobType = document.getElementById("cust-job-type").value.trim();
    if (!name || !jobType) {
        error.textContent = "Müşteri adını ve yapılan işi yaz.";
        return;
    }
    if (measurement && !validMeasurement(measurement)) {
        error.textContent = "Anlaşılan metrekareyi ve metrekare fiyatını birlikte gir.";
        return;
    }
    if (draft.some(area => !area.floor || !area.room || !Number.isFinite(area.planned) ||
        area.planned <= 0 || !Number.isFinite(area.rate) || area.rate < 0)) {
        error.textContent = "Eklediğin odaların kat, oda, metrekare ve fiyat bilgilerini doldur.";
        return;
    }
    const roomKeys = draft.map(area => JSON.stringify([area.floor.toLocaleLowerCase("tr-TR"), area.room.toLocaleLowerCase("tr-TR")]));
    if (new Set(roomKeys).size !== roomKeys.length) {
        error.textContent = "Aynı kata aynı odanın adını bir kez gir.";
        return;
    }

    const customerObj = {
        ...existing,
        kind: existing?.areas?.length || document.getElementById("cust-kind").value === "contractor" ? "contractor" : "customer",
        areas: existing?.areas || draft,
        id: idVal ? Number(idVal) : Math.max(Date.now(),
            ...appData.customers.map(customer => customer.id + 1),
            ...appData.payments.map(payment => payment.customerId + 1)),
        name,
        jobType,
        measurement,
        status: existing?.areas?.length ? existing.status : draft.length ? "Devam Ediyor" : document.getElementById("cust-status").value,
        total: measurement ? measurementTotal(measurement) : Number(document.getElementById("cust-total").value || 0),
        notes: document.getElementById("cust-notes").value.trim(),
        date: appData.customers[index]?.date || nowStr
    };

    const customers = [...appData.customers];
    if (idVal) customers[index] = customerObj;
    else customers.unshift(customerObj);
    const payments = [...appData.payments];
    recordPayment(customerObj, newPayment, nowStr, payments);
    const nextData = { ...appData, customers, payments };
    try {
        saveToStorage(nextData);
    } catch {
        error.textContent = "Kayıt saklanamadı. Depolama alanını kontrol edip tekrar dene.";
        return;
    }
    appData = nextData;
    showToast(idVal ? "Müşteri bilgileri güncellendi!" : "Yeni müşteri kaydı eklendi!");
    closeModal("modal-customer");
    refreshAllViews();
}

function confirmDeleteCustomer(id) {
    const c = appData.customers.find(item => item.id === id);
    if (!c) return;
    document.getElementById("info-modal-title").textContent = "Kaydı Sil";
    document.getElementById("info-modal-body").innerHTML = `<p><strong>${escapeHTML(c.name)}</strong> adlı müşteriyi silmek istediğinize emin misiniz? Tahsilatlar kasada kalır.</p>`;
    document.getElementById("info-modal-actions").innerHTML = `
        <button onclick="closeModal('modal-info')" class="flex-1 bg-white/10 text-white font-bold text-xs py-2.5 rounded-xl">Vazgeç</button>
        <button onclick="deleteCustomer(${id})" class="flex-1 bg-red-600 text-white font-bold text-xs py-2.5 rounded-xl">Evet, Sil</button>
    `;
    document.getElementById("modal-info").classList.remove("hidden");
}

function deleteCustomer(id) {
    appData.customers = appData.customers.filter(c => c.id !== id);
    saveToStorage();
    closeModal("modal-info");
    refreshAllViews();
    showToast("Müşteri kaydı silindi.");
}

// ==================== İŞ TAKİBİ (İŞLERİM) ====================
function renderJobs() {
    const container = document.getElementById("jobs-list");
    container.innerHTML = appData.customers.map(c => {
        const isDone = c.status === "Tamamlandı";
        const progress = c.areas?.length ? areaSummary(c.areas).progress : (isDone ? 100 : null);
        return `
        <div class="bg-[#1F1F23] rounded-2xl p-3.5 border border-white/10 space-y-2.5">
            <div class="flex justify-between items-start">
                <div>
                    <span class="text-[10px] uppercase tracking-wider font-bold text-[#E5C158]">${escapeHTML(c.jobType)}</span>
                    <h4 class="text-white font-bold text-sm mt-0.5">${escapeHTML(c.name)}</h4>
                    ${c.measurement ? `<p class="text-gray-400 text-xs">${formatArea(c.measurement.area)} · ${formatTL(c.measurement.rate)}/m²</p>` : ""}
                </div>
                <span class="text-[10px] font-bold px-2.5 py-1 rounded-full ${isDone ? 'bg-emerald-500/20 text-emerald-400' : 'bg-blue-500/20 text-blue-300'}">
                    ${c.status}
                </span>
            </div>

            ${isContractor(c) ? `<div class="space-y-1">
                <div class="flex justify-between text-[10px] text-gray-400">
                    <span>İlerleme Durumu</span>
                    <span>${progress === null ? "Metrekare girilmedi" : "%" + progress}</span>
                </div>
                <div class="w-full h-2 bg-black/50 rounded-full overflow-hidden">
                    <div class="h-full ${isDone ? 'bg-emerald-500' : 'gold-gradient'} transition-all" style="width: ${progress ?? 0}%"></div>
                </div>
            </div>` : ""}

            <div class="flex justify-between items-center pt-1">
                <span class="text-xs text-gray-300 font-semibold">Tutar: <strong class="text-white">${formatTL(customerTotal(c))}</strong></span>
                ${!isDone && !c.areas?.length ? `
                <button onclick="markJobCompleted(${c.id})" class="bg-emerald-600 text-white text-[11px] font-bold px-3 py-1.5 rounded-xl flex items-center space-x-1 active:scale-95">
                    <i data-lucide="check-circle-2" class="w-3.5 h-3.5"></i>
                    <span>İşi Tamamla</span>
                </button>` : isDone ? `<span class="text-emerald-400 text-[11px] font-bold flex items-center gap-1"><i data-lucide="check" class="w-3.5 h-3.5"></i> Tamamlandı</span>` : ""}
            </div>
            <button type="button" class="project-primary project-entry" onclick="openCustomerProject(${c.id})">${isContractor(c) ? "İş Detayı ve Tahsilat" : "Ödemeler"}</button>
        </div>`;
    }).join("");
}

function markJobCompleted(id) {
    const c = appData.customers.find(item => item.id === id);
    if (c) {
        c.status = "Tamamlandı";
        saveToStorage();
        refreshAllViews();
        showToast(`${c.name} işi tamamlandı olarak işaretlendi!`);
    }
}

// ==================== KASA & HESAPLAR ====================
function renderFinance() {
    const customerIncomes = appData.payments.map(payment => ({
        ...payment,
        type: "income",
        isAuto: true
    }));

    const allRecords = [...customerIncomes, ...appData.extraTransactions];

    const totalIn = allRecords.filter(r => r.type === "income").reduce((s, r) => s + r.amount, 0);
    const totalOut = allRecords.filter(r => r.type === "expense").reduce((s, r) => s + r.amount, 0);

    document.getElementById("fin-summary-in").textContent = formatTL(totalIn);
    document.getElementById("fin-summary-out").textContent = formatTL(totalOut);
    document.getElementById("fin-summary-net").textContent = formatTL(totalIn - totalOut);

    const container = document.getElementById("finance-list");
    container.innerHTML = allRecords.map(r => {
        const isInc = r.type === "income";
        return `
        <div class="bg-[#1F1F23] rounded-2xl p-3 border border-white/5 flex items-center justify-between gap-2">
            <div class="flex items-center space-x-2.5 min-w-0">
                <div class="w-9 h-9 rounded-xl ${isInc ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'} flex items-center justify-center shrink-0">
                    <i data-lucide="${isInc ? 'arrow-down-left' : 'arrow-up-right'}" class="w-4 h-4"></i>
                </div>
                <div class="min-w-0">
                    <p class="text-white text-xs font-bold truncate">${escapeHTML(r.title)}</p>
                    <p class="text-gray-400 text-[10px]">${escapeHTML(r.date)} ${r.isAuto ? '• Müşteri Kaydı' : ''}</p>
                </div>
            </div>
            <div class="flex items-center space-x-2 shrink-0">
                <span class="font-extrabold text-xs ${isInc ? 'text-emerald-400' : 'text-red-400'}">
                    ${isInc ? '+' : '-'}${formatTL(r.amount)}
                </span>
                ${!r.isAuto ? `<button onclick="deleteFinanceRecord(${r.id})" class="text-gray-500 hover:text-red-400 p-1"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>` : ''}
            </div>
        </div>`;
    }).join("");
}

function openFinanceModal() {
    document.getElementById("fin-title").value = "";
    document.getElementById("fin-amount").value = "";
    document.getElementById("modal-finance").classList.remove("hidden");
}

function saveFinanceRecord(e) {
    e.preventDefault();
    const type = document.querySelector('input[name="fin-type"]:checked').value;
    const title = document.getElementById("fin-title").value.trim();
    const amount = Number(document.getElementById("fin-amount").value || 0);

    appData.extraTransactions.unshift({
        id: Date.now(),
        type,
        title,
        amount,
        date: new Date().toLocaleDateString("tr-TR")
    });

    saveToStorage();
    closeModal("modal-finance");
    refreshAllViews();
    showToast(type === "income" ? "Tahsilat kasaya eklendi!" : "Gider kaydı eklendi!");
}

function deleteFinanceRecord(id) {
    appData.extraTransactions = appData.extraTransactions.filter(t => t.id !== id);
    saveToStorage();
    refreshAllViews();
    showToast("Kasa kaydı silindi.");
}

// ==================== PERSONEL & MALZEME & FOTOĞRAFLAR ====================
function renderStaff() {
    const container = document.getElementById("staff-list");
    container.innerHTML = appData.staff.map(s => `
        <div class="bg-[#F6EFE4] rounded-2xl p-3 flex items-center justify-between">
            <div class="flex items-center space-x-3">
                <div class="w-10 h-10 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
                    <i data-lucide="hard-hat" class="w-5 h-5"></i>
                </div>
                <div>
                    <h4 class="text-gray-900 font-bold text-xs">${escapeHTML(s.name)}</h4>
                    <p class="text-gray-600 text-[11px]">${escapeHTML(s.role)}</p>
                </div>
            </div>
            <a href="tel:${s.phone.replace(/\D/g, '')}" class="gold-gradient text-white p-2.5 rounded-xl shadow">
                <i data-lucide="phone" class="w-4 h-4"></i>
            </a>
        </div>
    `).join("");
}

function openStaffModal() {
    document.getElementById("modal-staff").classList.remove("hidden");
}

function saveStaffRecord(e) {
    e.preventDefault();
    appData.staff.push({
        id: Date.now(),
        name: document.getElementById("staff-name").value.trim(),
        role: document.getElementById("staff-role").value.trim(),
        phone: document.getElementById("staff-phone").value.trim()
    });
    saveToStorage();
    closeModal("modal-staff");
    renderStaff();
    window.lucide?.createIcons();
    showToast("Yeni usta ekibe eklendi!");
}

function renderMaterials() {
    const container = document.getElementById("materials-list");
    container.innerHTML = appData.materials.map(m => `
        <div class="bg-[#1F1F23] rounded-2xl p-3 border border-white/5 flex items-center justify-between">
            <div>
                <h4 class="text-white font-bold text-xs">${escapeHTML(m.name)}</h4>
                <p class="text-[#E5C158] text-[11px] font-semibold mt-0.5">Stok: ${m.qty} ${escapeHTML(m.unit)}</p>
            </div>
            <div class="flex items-center space-x-1.5">
                <button onclick="updateMaterialQty(${m.id}, -1)" class="w-7 h-7 rounded-lg bg-white/10 text-white font-bold">-</button>
                <button onclick="updateMaterialQty(${m.id}, 1)" class="w-7 h-7 rounded-lg bg-[#D4AF37] text-black font-bold">+</button>
            </div>
        </div>
    `).join("");
}

function updateMaterialQty(id, delta) {
    const m = appData.materials.find(item => item.id === id);
    if (m) {
        m.qty = Math.max(0, m.qty + delta);
        saveToStorage();
        renderMaterials();
    }
}

function openMaterialModal() {
    document.getElementById("modal-material").classList.remove("hidden");
}

function saveMaterialRecord(e) {
    e.preventDefault();
    appData.materials.unshift({
        id: Date.now(),
        name: document.getElementById("mat-name").value.trim(),
        qty: Number(document.getElementById("mat-qty").value || 0),
        unit: document.getElementById("mat-unit").value.trim()
    });
    saveToStorage();
    closeModal("modal-material");
    renderMaterials();
    showToast("Malzeme stoğa eklendi!");
}

function renderPhotos() {
    const container = document.getElementById("photos-grid");
    container.innerHTML = appData.photos.map(p => `
        <div class="bg-[#1F1F23] rounded-2xl overflow-hidden border border-white/10">
            <img src="${escapeHTML(p.url)}" alt="${escapeHTML(p.title)}" onerror="this.src='https://placehold.co/400x300/222/D4AF37?text=Han+Dekorasyon'" class="w-full h-32 object-cover">
            <div class="p-2">
                <p class="text-white font-bold text-[11px] truncate">${escapeHTML(p.title)}</p>
                <p class="text-gray-400 text-[9px]">${escapeHTML(p.date)}</p>
            </div>
        </div>
    `).join("");
}

function handlePhotoUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        appData.photos.unshift({
            id: Date.now(),
            title: file.name.split(".")[0] || "Yeni Şantiye Fotoğrafı",
            url: e.target.result,
            date: new Date().toLocaleDateString("tr-TR")
        });
        saveToStorage();
        renderPhotos();
        showToast("Proje fotoğrafı galeriye eklendi!");
    };
    reader.readAsDataURL(file);
}

// ==================== RAPORLAR & ÖZETLER ====================
function renderReports() {
    const customerPaid = appData.payments.reduce((sum, payment) => sum + payment.amount, 0);
    const extraIn = appData.extraTransactions.filter(t => t.type === "income").reduce((s, t) => s + Number(t.amount || 0), 0);
    const totalIn = customerPaid + extraIn;
    const totalOut = appData.extraTransactions.filter(t => t.type === "expense").reduce((s, t) => s + Number(t.amount || 0), 0);
    const net = totalIn - totalOut;
    const margin = totalIn > 0 ? Math.max(0, Math.round((net / totalIn) * 100)) : 0;

    const receivables = appData.customers.reduce((s, c) => s + remainingFor(c), 0);

    document.getElementById("rep-net-profit").textContent = formatTL(net);
    document.getElementById("rep-margin").textContent = `%${margin}`;
    document.getElementById("rep-in").textContent = formatTL(totalIn);
    document.getElementById("rep-out").textContent = formatTL(totalOut);
    document.getElementById("rep-receivables").textContent = formatTL(receivables);

    const ratio = (totalIn + totalOut) > 0 ? Math.round((totalIn / (totalIn + totalOut)) * 100) : 50;
    document.getElementById("rep-bar-in").style.width = `${ratio}%`;

    // Kategori dağılımı
    const catMap = Object.create(null);
    appData.customers.forEach(c => {
        catMap[c.jobType] = (catMap[c.jobType] || 0) + customerTotal(c);
    });

    const catContainer = document.getElementById("rep-categories");
    catContainer.innerHTML = Object.entries(catMap).map(([cat, amount]) => `
        <div class="flex justify-between items-center text-xs py-1.5 border-b border-white/5">
            <span class="text-gray-300">${escapeHTML(cat)}</span>
            <span class="text-[#E5C158] font-bold">${formatTL(amount)}</span>
        </div>
    `).join("");
}

function openDailySummary() {
    const activeCount = appData.customers.filter(c => c.status === "Devam Ediyor").length;
    const discoveryCount = appData.customers.filter(c => c.status === "Keşif Bekliyor").length;
    const receivables = appData.customers.reduce((s, c) => s + remainingFor(c), 0);

    document.getElementById("info-modal-title").textContent = "Bugünün İşletme Özeti";
    document.getElementById("info-modal-body").innerHTML = `
        <div class="bg-white/5 p-3 rounded-2xl space-y-2">
            <p>• Aktif şantiye sayısı: <strong class="text-white">${activeCount} Proje</strong></p>
            <p>• Keşif bekleyen müşteri: <strong class="text-amber-400">${discoveryCount} Müşteri</strong></p>
            <p>• Müşterilerden tahsil edilecek kalan bakiye: <strong class="text-emerald-400">${formatTL(receivables)}</strong></p>
        </div>
    `;
    document.getElementById("info-modal-actions").innerHTML = `
        <button onclick="closeModal('modal-info'); switchMenuSection('customers')" class="w-full gold-gradient text-white font-bold text-xs py-2.5 rounded-xl">Müşterilere Git</button>
    `;
    document.getElementById("modal-info").classList.remove("hidden");
}

function openNotificationsModal() {
    const reminders = paymentReminders();
    document.getElementById("info-modal-title").textContent = "Ödeme hatırlatmaları";
    document.getElementById("info-modal-body").innerHTML = reminders.length > 0
        ? reminders.map(({ customer, balance }) => `<div class="bg-white/5 p-2.5 rounded-xl flex justify-between"><span>${escapeHTML(customer.name)} (${escapeHTML(customer.jobType)})</span><strong class="text-[#E5C158]">Kalan: ${formatTL(balance)}</strong></div>`).join("")
        : `<p>Tüm ödemeler tahsil edilmiş görünüyor.</p>`;
    document.getElementById("info-modal-actions").innerHTML = `
        <button onclick="closeModal('modal-info')" class="w-full gold-gradient text-white font-bold text-xs py-2.5 rounded-xl">Kapat</button>
    `;
    document.getElementById("modal-info").classList.remove("hidden");
    saveSeenReminders(reminders.map(reminder => reminder.key));
    updateReminderBadge(reminders);
}

// ==================== AYARLAR & YEDEKLEME ====================
function applySettingsUI() {
    const s = appData.settings;
    document.getElementById("header-company-name").textContent = s.companyMain;
    document.getElementById("header-company-sub").textContent = s.companySub;
    document.getElementById("welcome-user-text").textContent = `Merhaba${s.ownerName ? " " + s.ownerName : ""}!`;
    document.getElementById("footer-company-title").textContent = `${s.companyMain} ${s.companySub}`;
    document.getElementById("footer-phone-text").textContent = s.phone;
    document.getElementById("footer-phone-link").classList.toggle("hidden", !s.phone);
    document.getElementById("footer-phone-link").href = `tel:${s.phone.replace(/\D/g, '')}`;

    document.getElementById("set-company-main").value = s.companyMain;
    document.getElementById("set-company-sub").value = s.companySub;
    document.getElementById("set-owner-name").value = s.ownerName;
    document.getElementById("set-phone").value = s.phone;
}

function saveSettings() {
    appData.settings = {
        companyMain: document.getElementById("set-company-main").value.trim() || "HAN",
        companySub: document.getElementById("set-company-sub").value.trim() || "DEKORASYON",
        ownerName: document.getElementById("set-owner-name").value.trim() || "",
        phone: document.getElementById("set-phone").value.trim() || ""
    };
    saveToStorage();
    applySettingsUI();
    showToast("İşletme bilgileri güncellendi!");
}

function exportDataJSON() {
    const tempInput = document.createElement("textarea");
    tempInput.value = JSON.stringify(appData, null, 2);
    document.body.appendChild(tempInput);
    tempInput.select();
    document.execCommand("copy");
    document.body.removeChild(tempInput);
    showToast("Tüm CRM verileri panoya kopyalandı!");
}

function openResetConfirmModal() {
    document.getElementById("info-modal-title").textContent = "Verileri Sıfırla";
    document.getElementById("info-modal-body").innerHTML = `<p>Eklediğiniz kayıtlar silinecek ve firma ayarları başlangıç değerlerine dönecektir. Onaylıyor musunuz?</p>`;
    document.getElementById("info-modal-actions").innerHTML = `
        <button onclick="closeModal('modal-info')" class="flex-1 bg-white/10 text-white font-bold text-xs py-2.5 rounded-xl">İptal</button>
        <button onclick="resetToDefaultData()" class="flex-1 bg-red-600 text-white font-bold text-xs py-2.5 rounded-xl">Sıfırla</button>
    `;
    document.getElementById("modal-info").classList.remove("hidden");
}

function resetToDefaultData() {
    appData = JSON.parse(JSON.stringify(DEFAULT_DATA));
    saveToStorage();
    applySettingsUI();
    refreshAllViews();
    closeModal("modal-info");
    showToast("Kayıtlar sıfırlandı.");
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.add("hidden");
}

window.onload = initApp;
