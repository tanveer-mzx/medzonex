import { websiteAuth } from "./website-firebase.js";

import {
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

const refreshBtn = document.getElementById("refreshBtn");
const logoutBtn = document.getElementById("logoutBtn");
const dashboardMessage = document.getElementById("dashboardMessage");

let currentUser = null;
let loading = false;
let authReady = false;

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function formatDate(value) {
    if (!value) return "—";

    let date;

    if (typeof value === "number") {
        date = new Date(value);
    } else if (typeof value === "string") {
        date = new Date(value);
    } else if (typeof value === "object" && value.seconds) {
        date = new Date(value.seconds * 1000);
    }

    if (!date || Number.isNaN(date.getTime())) return "—";

    return date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric"
    });
}

function formatCurrency(value) {
    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2
    }).format(Number(value || 0));
}

function setMessage(message, isError = true) {
    dashboardMessage.textContent = message;
    dashboardMessage.style.color = isError ? "#ff9999" : "#72dfad";
}

function setLoading(value) {
    loading = value;
    refreshBtn.disabled = value;
    refreshBtn.textContent = value ? "Loading..." : "↻ Refresh";
}

function setText(id, value) {
    document.getElementById(id).textContent = value;
}

function renderRequests(requests) {
    const table = document.getElementById("requestsTable");

    document.getElementById("requestCount").textContent =
        `${requests.length} records`;

    if (!requests.length) {
        table.innerHTML = '<tr><td colspan="9" class="empty">No website requests found.</td></tr>';
        return;
    }

    const allowedStatuses = [
        "Pending",
        "In Review",
        "In Progress",
        "On Hold",
        "Completed",
        "Rejected"
    ];

    table.innerHTML = requests.map(request => {
        const status = String(request.status || "Pending");
        const paymentStatus = String(request.paymentStatus || "Unpaid");
        const statusClass = status.toLowerCase().replace(/\\s+/g, "-");
        const paymentClass = paymentStatus.toLowerCase().replace(/\\s+/g, "-");
        const requestId = escapeHTML(request.requestId || "");

        const options = allowedStatuses.map(item =>
            `<option value="${item}" ${item === status ? "selected" : ""}>${item}</option>`
        ).join("");

        return `
            <tr>
                <td title="${escapeHTML(request.userEmail)}">
                    ${escapeHTML(request.userName || request.userEmail || "—")}
                </td>
                <td class="request-id-cell">${requestId || "—"}</td>
                <td title="${escapeHTML(request.brandName)}">
                    ${escapeHTML(request.brandName || request.websiteType || "—")}
                </td>
                <td>${escapeHTML(request.packageName || "—")}</td>
                <td>
                    <span class="status status-${escapeHTML(statusClass)}">
                        ${escapeHTML(status)}
                    </span>
                </td>
                <td><span class="status status-${escapeHTML(paymentClass)}">${escapeHTML(paymentStatus)}</span></td>
                <td>${formatCurrency(request.paymentAmount)}</td>
                <td>${formatDate(request.createdAt)}</td>
                <td>
                    <div class="status-editor">
                        <select class="status-select" data-request-id="${requestId}">
                            ${options}
                        </select>
                        <button type="button" class="save-status-btn" data-request-id="${requestId}">
                            Save
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join("");

    table.querySelectorAll(".save-status-btn").forEach(button => {
        button.addEventListener("click", () => updateRequestStatus(button));
    });
}

async function updateRequestStatus(button) {
    const requestId = button.dataset.requestId;
    const select = document.querySelector(
        `.status-select[data-request-id="${CSS.escape(requestId)}"]`
    );

    if (!currentUser || !select || button.disabled) return;

    const status = select.value;
    const originalText = button.textContent;

    button.disabled = true;
    select.disabled = true;
    button.textContent = "Saving...";

    try {
        const token = await currentUser.getIdToken(true);

        const response = await fetch("/api/website-studio/admin/update-status", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ requestId, status }),
            cache: "no-store"
        });

        const result = await response.json();

        if (response.status === 401 || response.status === 403) {
            await signOut(websiteAuth);
            window.location.replace("website-studio-admin.html");
            return;
        }

        if (!response.ok || !result.success) {
            throw new Error(result.message || "Status update failed.");
        }

        setMessage(`Request ${requestId}: status updated to ${status}.`, false);
        await loadOverview();

    } catch (error) {
        console.error("Status update failed:", error);
        setMessage(error.message || "Unable to update status.");
    } finally {
        button.disabled = false;
        select.disabled = false;
        button.textContent = originalText;
    }
}

function renderCustomers(customers) {
    const table = document.getElementById("customersTable");

    document.getElementById("customerCount").textContent =
        `${customers.length} records`;

    if (!customers.length) {
        table.innerHTML = '<tr><td colspan="5" class="empty">No customers found.</td></tr>';
        return;
    }

    table.innerHTML = customers.map(customer => {
        const uid = escapeHTML(customer.uid || "");
        return `
            <tr class="customer-select-row"
                data-customer-uid="${uid}"
                tabindex="0"
                role="button"
                aria-label="Create negotiated payment for ${escapeHTML(customer.name || "customer")}">
                <td>${escapeHTML(customer.name || "—")}</td>
                <td>${escapeHTML(customer.email || "—")}</td>
                <td>${escapeHTML(customer.mobile || "—")}</td>
                <td>${formatDate(customer.createdAt)}</td>
                <td>
                    <button
                        type="button"
                        class="create-negotiated-btn"
                        data-customer-uid="${uid}">
                        Create Negotiated Payment
                    </button>
                </td>
            </tr>
        `;
    }).join("");

    function selectCustomer(uid) {
        const customer = customers.find(
            item => String(item.uid || "") === String(uid)
        );

        if (customer) openNegotiatedPaymentModal(customer);
    }

    table.querySelectorAll(".customer-select-row").forEach(row => {
        row.addEventListener("click", event => {
            if (event.target.closest("button")) return;
            selectCustomer(row.dataset.customerUid);
        });

        row.addEventListener("keydown", event => {
            if (event.target !== row) return;

            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                selectCustomer(row.dataset.customerUid);
            }
        });
    });

    table.querySelectorAll(".create-negotiated-btn").forEach(button => {
        button.addEventListener("click", event => {
            event.stopPropagation();
            selectCustomer(button.dataset.customerUid);
        });
    });
}

/* ADMIN NEGOTIATED PAYMENT UI */

let selectedNegotiatedCustomer = null;

const negotiatedModal = document.getElementById("negotiatedCustomerModal");
const negotiatedAmountInput = document.getElementById("negotiatedAmount");
const negotiatedMessage = document.getElementById("negotiatedOfferMessage");
const sendNegotiatedOfferBtn = document.getElementById("sendNegotiatedOfferBtn");

function openNegotiatedPaymentModal(customer) {
    selectedNegotiatedCustomer = customer;

    document.getElementById("negotiatedCustomerName").textContent =
        customer.name || "—";

    document.getElementById("negotiatedCustomerEmail").textContent =
        customer.email || "—";

    document.getElementById("negotiatedCustomerMobile").textContent =
        customer.mobile || "—";

    negotiatedAmountInput.value = "";
    negotiatedMessage.textContent = "";
    negotiatedMessage.className = "negotiated-offer-message";

    negotiatedModal.hidden = false;
    document.body.classList.add("negotiated-modal-open");
    negotiatedAmountInput.focus();
}

function closeNegotiatedPaymentModal() {
    negotiatedModal.hidden = true;
    document.body.classList.remove("negotiated-modal-open");
    selectedNegotiatedCustomer = null;
}

negotiatedModal.querySelectorAll("[data-close-negotiated]").forEach(button => {
    button.addEventListener("click", closeNegotiatedPaymentModal);
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !negotiatedModal.hidden) {
        closeNegotiatedPaymentModal();
    }
});

sendNegotiatedOfferBtn.addEventListener("click", async () => {
    if (!currentUser || !selectedNegotiatedCustomer) {
        negotiatedMessage.textContent = "Please select a registered customer.";
        negotiatedMessage.className = "negotiated-offer-message error";
        return;
    }

    const userUid = selectedNegotiatedCustomer.uid;
    const amount = Number(negotiatedAmountInput.value);

    if (!userUid) {
        negotiatedMessage.textContent = "Customer account UID is missing.";
        negotiatedMessage.className = "negotiated-offer-message error";
        return;
    }

    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000) {
        negotiatedMessage.textContent =
            "Enter a valid whole amount between ₹1 and ₹10,00,000.";
        negotiatedMessage.className = "negotiated-offer-message error";
        negotiatedAmountInput.focus();
        return;
    }

    const originalText = sendNegotiatedOfferBtn.textContent;
    sendNegotiatedOfferBtn.disabled = true;
    sendNegotiatedOfferBtn.textContent = "Sending...";
    negotiatedMessage.textContent = "";

    try {
        const token = await currentUser.getIdToken(true);

        const response = await fetch(
            "/api/website-studio/admin/negotiated-offer",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ userUid, amount }),
                cache: "no-store"
            }
        );

        const result = await response.json();

        if (response.status === 401 || response.status === 403) {
            await signOut(websiteAuth);
            window.location.replace("website-studio-admin.html");
            return;
        }

        if (!response.ok || !result.success) {
            throw new Error(result.message || "Unable to send negotiated payment.");
        }

        negotiatedMessage.textContent =
    `${formatCurrency(amount)} negotiated payment offer successfully sent to ${selectedNegotiatedCustomer.email || "the selected customer"}'s Website Studio account.`;

negotiatedMessage.className = "negotiated-offer-message success";

        setMessage(result.message, false);

        await loadOverview();

        setTimeout(() => {
            if (!negotiatedModal.hidden) closeNegotiatedPaymentModal();
        }, 1400);

    } catch (error) {
        negotiatedMessage.textContent = error.message;
        negotiatedMessage.className = "negotiated-offer-message error";
    } finally {
        sendNegotiatedOfferBtn.disabled = false;
        sendNegotiatedOfferBtn.textContent = originalText;
    }
});

async function loadOverview() {
    if (!currentUser || loading) return;

    setLoading(true);
    setMessage("");

    try {
        const token = await currentUser.getIdToken(true);

        const response = await fetch("/api/website-studio/admin/overview", {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`
            },
            cache: "no-store"
        });

        if (response.status === 401 || response.status === 403) {
            await signOut(websiteAuth);
            window.location.replace("website-studio-admin.html");
            return;
        }

        if (!response.ok) {
            if (response.status === 429) {
                throw new Error("Too many refresh requests. Please wait before trying again.");
            }
            throw new Error("Unable to load admin overview.");
        }

        const data = await response.json();

        if (!data.success) {
            throw new Error(data.message || "Unable to load dashboard.");
        }

        const summary = data.summary || {};

        setText("totalCustomers", summary.totalCustomers ?? 0);
        setText("totalRequests", summary.totalRequests ?? 0);
        setText("pendingRequests", summary.pendingRequests ?? 0);
        setText("inProgressProjects", summary.inProgressProjects ?? 0);
        setText("completedProjects", summary.completedProjects ?? 0);
        setText("paidOrders", summary.paidOrders ?? 0);
        setText("totalRevenue", formatCurrency(summary.revenue));
        setText("pendingOrdersCount", data.pendingOrdersCount ?? 0);

        renderRequests(Array.isArray(data.requests) ? data.requests : []);
        renderCustomers(Array.isArray(data.customers) ? data.customers : []);

        setText(
            "lastUpdated",
            `Last updated: ${new Date().toLocaleTimeString("en-IN")}`
        );

        document.getElementById("dataNote").textContent =
            `${data.note || "Dashboard data is read-only."} ` +
            "Administrative access is verified by the server.";

    } catch (error) {
        console.error("Admin dashboard loading failed:", error);
        setMessage(error.message || "Unable to load dashboard data.");
    } finally {
        setLoading(false);
    }
}

refreshBtn.addEventListener("click", loadOverview);

logoutBtn.addEventListener("click", async () => {
    logoutBtn.disabled = true;

    try {
        await signOut(websiteAuth);
    } finally {
        window.location.replace("website-studio-admin.html");
    }
});

onAuthStateChanged(websiteAuth, async user => {
    if (authReady) return;
    authReady = true;

    if (!user) {
        window.location.replace("website-studio-admin.html");
        return;
    }

    currentUser = user;
    await loadOverview();
});
