import { websiteAuth } from "./website-firebase.js";

import {
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

/* ELEMENTS */
const sidebar = document.getElementById("sidebar");
const sidebarOverlay = document.getElementById("sidebarOverlay");
const menuToggle = document.getElementById("menuToggle");

const logoutBtn = document.getElementById("logoutBtn");
const settingsLogoutBtn = document.getElementById("settingsLogoutBtn");
const startCreatingBtn = document.getElementById("startCreatingBtn");

/* AUTH UI */
function getDisplayName(user) {
    if (user.displayName && user.displayName.trim()) {
        return user.displayName.trim();
    }

    if (user.email) {
        return user.email.split("@")[0];
    }

    return "Creator";
}

function updateProfileUI(user) {
    const name = getDisplayName(user);
    const email = user.email || "No email available";
    const firstLetter = name.charAt(0).toUpperCase();

    document.getElementById("welcomeName").textContent = name;
    document.getElementById("sidebarUserName").textContent = name;
    document.getElementById("sidebarUserEmail").textContent = email;

    document.getElementById("sidebarAvatar").textContent = firstLetter;
    document.getElementById("mobileAvatar").textContent = firstLetter;
    document.getElementById("settingsAvatar").textContent = firstLetter;

    document.getElementById("settingsName").textContent = name;
    document.getElementById("settingsEmail").textContent = email;

    document.getElementById("settingsNameValue").textContent = name;
    document.getElementById("settingsEmailValue").textContent = email;
}

/* AUTH PROTECTION */
onAuthStateChanged(websiteAuth, (user) => {
    if (!user) {
        window.location.replace("website-portal.html");
        return;
    }

    updateProfileUI(user);
    loadWebsiteRequests();
});

/* LOGOUT */
async function handleLogout() {
    try {
        await signOut(websiteAuth);
        window.location.replace("website-portal.html");
    } catch (error) {
        console.error("Website Studio logout error:", error);
        alert("Logout failed. Please try again.");
    }
}

logoutBtn?.addEventListener("click", handleLogout);
settingsLogoutBtn?.addEventListener("click", handleLogout);

/* SECTION NAVIGATION */
const navLinks = document.querySelectorAll(".nav-link");
const contentSections = document.querySelectorAll(".content-section");
const breadcrumb = document.querySelector(".breadcrumb");

const sectionTitles = {
    dashboard: "Dashboard",
    websites: "My Websites",
    create: "Create Website",
    templates: "Templates",
    settings: "Settings"
};

function openSection(sectionName) {
    if (!sectionTitles[sectionName]) return;

    contentSections.forEach(section => {
        section.classList.remove("active");
    });

    const target = document.getElementById(`section-${sectionName}`);
    target?.classList.add("active");

    navLinks.forEach(link => {
        link.classList.toggle(
            "active",
            link.dataset.section === sectionName
        );
    });

    if (breadcrumb) {
        breadcrumb.innerHTML =
            `Workspace <span>/</span> <strong>${sectionTitles[sectionName]}</strong>`;
    }

    closeMobileSidebar();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

navLinks.forEach(link => {
    link.addEventListener("click", (event) => {
        event.preventDefault();
        openSection(link.dataset.section);
    });
});

/* UNIVERSAL SECTION BUTTONS */
document.querySelectorAll("[data-section-target]").forEach(button => {
    button.addEventListener("click", () => {
        openSection(button.dataset.sectionTarget);
    });
});

/* START CREATING */
startCreatingBtn?.addEventListener("click", () => {
    openSection("create");
});

/* MOBILE SIDEBAR */
function openMobileSidebar() {
    sidebar?.classList.add("open");
    sidebarOverlay?.classList.add("show");
}

function closeMobileSidebar() {
    sidebar?.classList.remove("open");
    sidebarOverlay?.classList.remove("show");
}

menuToggle?.addEventListener("click", openMobileSidebar);
sidebarOverlay?.addEventListener("click", closeMobileSidebar);

/* CREATE WEBSITE OPTION */
document.querySelectorAll("[data-create-type]").forEach(button => {
    button.addEventListener("click", () => {
        const type = button.dataset.createType;

        if (type === "blank") {
            alert("Website Builder will be connected in the next step.");
        }
    });
});


/* WEBSITE REQUEST SUBMISSION — ONE-TIME PAYMENT */
const websiteRequestForm = document.getElementById("websiteRequestForm");
const websiteRequestSubmit = document.getElementById("websiteRequestSubmit");
const websiteRequestMessage = document.getElementById("websiteRequestMessage");

/* WEBSITE STUDIO TERMS GATE */
const websiteTermsModal = document.getElementById("websiteTermsModal");
const websiteTermsAccept = document.getElementById("websiteTermsAccept");
const websiteTermsContinue = document.getElementById("websiteTermsContinue");
const websiteTermsClose = document.getElementById("websiteTermsClose");
const websiteTermsCancel = document.getElementById("websiteTermsCancel");

let websiteTermsAcceptedForSubmit = false;

function openWebsiteTerms() {
    if (!websiteTermsModal) return;
    websiteTermsAccept.checked = false;
    websiteTermsContinue.disabled = true;
    websiteTermsModal.hidden = false;
    document.body.classList.add("website-terms-open");
}

function closeWebsiteTerms() {
    if (!websiteTermsModal) return;
    websiteTermsModal.hidden = true;
    document.body.classList.remove("website-terms-open");
}

websiteTermsAccept?.addEventListener("change", () => {
    websiteTermsContinue.disabled = !websiteTermsAccept.checked;
});

websiteTermsClose?.addEventListener("click", closeWebsiteTerms);
websiteTermsCancel?.addEventListener("click", closeWebsiteTerms);

websiteTermsModal?.querySelector(".website-terms-overlay")?.addEventListener("click", closeWebsiteTerms);

websiteTermsContinue?.addEventListener("click", () => {
    if (!websiteTermsAccept.checked) return;
    websiteTermsAcceptedForSubmit = true;
    closeWebsiteTerms();
    websiteRequestForm.requestSubmit();
});

const packagePaymentLabels = {
    basic: "Pay ₹8,000 →",
    premium: "Pay ₹12,000 →"
};

websiteRequestForm?.querySelectorAll('input[name="websitePackage"]').forEach(radio => {
    radio.addEventListener("change", () => {
        if (!websiteRequestSubmit.disabled) {
            websiteRequestSubmit.textContent = packagePaymentLabels[radio.value] || "Proceed to Payment →";
        }
    });
});

websiteRequestForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const user = websiteAuth.currentUser;
    if (!user) {
        window.location.replace("website-portal.html");
        return;
    }

    const selectedPackage = document.querySelector('input[name="websitePackage"]:checked');

    if (!selectedPackage) {
        websiteRequestMessage.textContent = "Please select a website package.";
        websiteRequestMessage.classList.add("error");
        websiteRequestMessage.hidden = false;
        return;
    }

    if (!websiteTermsAcceptedForSubmit) {
        openWebsiteTerms();
        return;
    }

    websiteTermsAcceptedForSubmit = false;

    const packageId = selectedPackage.value;
    const packageNames = {
        basic: "Basic Website — ₹8,000",
        premium: "Premium Website — ₹12,000"
    };

    const requestData = {
        packageId,
        brandName: document.getElementById("requestBrandName").value.trim(),
        websiteType: document.getElementById("requestWebsiteType").value,
        mobile: document.getElementById("requestMobile").value.trim(),
        details: document.getElementById("requestDetails").value.trim()
    };

    websiteRequestMessage.hidden = true;
    websiteRequestMessage.className = "request-message";
    websiteRequestSubmit.disabled = true;
    websiteRequestSubmit.textContent = "Preparing Payment...";

    try {
        if (typeof Razorpay === "undefined") {
            throw new Error("Payment system is unavailable. Please refresh and try again.");
        }

        const token = await user.getIdToken();

        // Create Razorpay order on server
        const orderResponse = await fetch("/api/website-studio/create-payment-order", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`
            },
            body: JSON.stringify(requestData)
        });

        const orderResult = await orderResponse.json();

        if (!orderResponse.ok || !orderResult.success) {
            throw new Error(orderResult.message || "Unable to create payment order.");
        }

        websiteRequestSubmit.textContent = "Waiting for Payment...";

        const checkout = new Razorpay({
            key: orderResult.keyId,
            amount: orderResult.amount,
            currency: orderResult.currency,
            name: "MedZoneX Website Studio",
            description: packageNames[packageId] || "Website Package",
            order_id: orderResult.orderId,
            prefill: orderResult.customer,
            theme: {
                color: "#2563eb"
            },
            modal: {
                ondismiss: () => {
                    websiteRequestSubmit.disabled = false;
                    websiteRequestSubmit.textContent = packagePaymentLabels[packageId] || "Proceed to Payment →";
                    websiteRequestMessage.textContent = "Payment cancelled. No website request was created.";
                    websiteRequestMessage.classList.add("error");
                    websiteRequestMessage.hidden = false;
                }
            },
            handler: async (paymentResult) => {
                websiteRequestSubmit.textContent = "Verifying Payment...";

                try {
                    const verifyResponse = await fetch("/api/website-studio/verify-payment", {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${token}`
                        },
                        body: JSON.stringify({
                            ...paymentResult,
                            ...requestData,
                            termsAccepted: true,
                            termsVersion: "website-studio-terms-2026-12-01",
                            termsAcceptedAt: new Date().toISOString()
                        })
                    });

                    const verifyResult = await verifyResponse.json();

                    if (!verifyResponse.ok || !verifyResult.success) {
                        throw new Error(verifyResult.message || "Payment verification failed.");
                    }

                    websiteRequestMessage.textContent =
                        `Payment successful! Your request ID is ${verifyResult.requestId}. Status: ${verifyResult.status}`;

                    websiteRequestMessage.classList.add("success");
                    websiteRequestMessage.hidden = false;
                    websiteRequestForm.reset();
                    await loadWebsiteRequests();

                } catch (verificationError) {
                    websiteRequestMessage.textContent =
                        verificationError.message || "Payment verification failed. Please contact support if money was deducted.";
                    websiteRequestMessage.classList.add("error");
                    websiteRequestMessage.hidden = false;
                } finally {
                    websiteRequestSubmit.disabled = false;
                    websiteRequestSubmit.textContent = packagePaymentLabels[packageId] || "Proceed to Payment →";
                }
            }
        });

        checkout.on("payment.failed", (failure) => {
            websiteRequestMessage.textContent =
                failure.error?.description || "Payment failed. No website request was created.";
            websiteRequestMessage.classList.add("error");
            websiteRequestMessage.hidden = false;
            websiteRequestSubmit.disabled = false;
            websiteRequestSubmit.textContent = packagePaymentLabels[packageId] || "Proceed to Payment →";
        });

        checkout.open();

    } catch (error) {
        websiteRequestMessage.textContent =
            error.message || "Unable to start payment. Please try again.";
        websiteRequestMessage.classList.add("error");
        websiteRequestMessage.hidden = false;
        websiteRequestSubmit.disabled = false;
        websiteRequestSubmit.textContent = packagePaymentLabels[packageId] || "Proceed to Payment →";
    }
});

/* LOAD MY WEBSITE REQUESTS */
async function loadWebsiteRequests() {
    const container = document.getElementById("allProjects");
    const user = websiteAuth.currentUser;

    if (!container || !user) return;

    container.innerHTML = `
        <div class="empty-state">
            <p>Loading your website requests...</p>
        </div>
    `;

    try {
        const token = await user.getIdToken();

        const response = await fetch("/api/website-studio/website-requests", {
            method: "GET",
            headers: {
                "Authorization": `Bearer ${token}`
            }
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(result.message || "Failed to load website requests.");
        }

        const requests = result.requests || [];

        if (!requests.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <div class="empty-illustration">🌐</div>
                    <h3>No websites yet</h3>
                    <p>You haven't requested a website yet. Start your first project today.</p>
                    <button class="primary-btn" data-section-target="create">
                        ＋ Request Website
                    </button>
                </div>
            `;

            container.querySelector("[data-section-target='create']")
                ?.addEventListener("click", () => openSection("create"));

            return;
        }

        container.innerHTML = requests.map(request => {
            const status = request.status || "Pending";
            const safeStatus = status.replace(/[^a-zA-Z0-9 -]/g, "").toLowerCase().replace(/\s+/g, "-");
            const date = request.createdAt
                ? new Date(Number(request.createdAt)).toLocaleDateString()
                : "";

            return `
                <article class="website-request-card">
                    <div class="website-request-card-top">
                        <h3>${escapeWebsiteRequestHTML(request.brandName)}</h3>
                        <span class="website-request-status status-${safeStatus}">
                            ${escapeWebsiteRequestHTML(status)}
                        </span>
                    </div>
                    <p class="website-request-id">
                        Request ID: ${escapeWebsiteRequestHTML(request.requestId)}
                    </p>
                    <div class="website-request-meta">
                        <span><strong>Package:</strong> ${escapeWebsiteRequestHTML(request.packageName || (request.packageId === "premium" ? "Premium Website" : request.packageId === "basic" ? "Basic Website" : "Legacy Package"))}</span>
                        <span><strong>Paid:</strong> ₹${Number(request.paymentAmount || request.amount || 0).toLocaleString("en-IN")}</span>
                        <span><strong>Purpose:</strong> ${escapeWebsiteRequestHTML(request.websiteType)}</span>
                        ${date ? `<span><strong>Submitted:</strong> ${escapeWebsiteRequestHTML(date)}</span>` : ""}
                    </div>
                </article>
            `;
        }).join("");

    } catch (error) {
        console.error("Load website requests error:", error);

        container.innerHTML = `
            <div class="empty-state">
                <h3>Unable to load requests</h3>
                <p>Please refresh the page and try again.</p>
            </div>
        `;
    }
}

function escapeWebsiteRequestHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

/* INITIAL STATE */
document.getElementById("totalWebsites").textContent = "0";
document.getElementById("publishedWebsites").textContent = "0";
document.getElementById("draftWebsites").textContent = "0";

console.log("Website Studio Dashboard initialized.");
