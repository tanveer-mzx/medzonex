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
    loadNegotiatedOffers();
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

    if (pendingNegotiatedCheckout) {
        const data = pendingNegotiatedCheckout;
        pendingNegotiatedCheckout = null;
        startNegotiatedCheckout(data);
        return;
    }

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


/* CUSTOMER NEGOTIATED OFFERS */
let pendingNegotiatedCheckout = null;

async function loadNegotiatedOffers() {
    const box = document.getElementById("negotiatedOffers");
    if (!box || !websiteAuth.currentUser) return;

    try {
        const token = await websiteAuth.currentUser.getIdToken();
        const response = await fetch("/api/website-studio/negotiated-offers", {
            headers: { Authorization: "Bearer " + token }
        });
        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(result.message || "Unable to load offers.");
        }

        if (!result.offers || !result.offers.length) {
            box.innerHTML = "";
            return;
        }

        box.innerHTML = '<h3 class="negotiated-offers-heading">Your Special Website Offers</h3>' +
            result.offers.map(offer => {
                const id = escapeWebsiteRequestHTML(offer.offerId);
                const status = escapeWebsiteRequestHTML(offer.status || "Pending");
                const amount = Number(offer.amount || 0).toLocaleString("en-IN");

                return '<article class="negotiated-offer-card">' +
                    '<div class="negotiated-offer-top"><h3>Website Development</h3><strong>₹' + amount + '</strong></div>' +
                    '<p>Status: ' + status + '</p>' +
                    '<form class="negotiated-offer-form" data-offer-id="' + id + '">' +
                    '<label>Brand / Business Name<input name="brandName" maxlength="100" required></label>' +
                    '<label>Website Type<select name="websiteType" required>' +
                    '<option value="">Select website type</option>' +
                    '<option>Restaurant / Cafe</option><option>Medical Store Management</option>' +
                    '<option>Grocery Shop</option><option>Business Website</option>' +
                    '<option>Personal / Portfolio Website</option><option>E-commerce Website</option><option>Other</option>' +
                    '</select></label>' +
                    '<label>Mobile Number<input name="mobile" type="tel" maxlength="15" required></label>' +
                    '<label>Website Requirements<textarea name="details" maxlength="1500" required></textarea></label>' +
                    '<button type="submit">Accept Offer &amp; Continue</button>' +
                    '<p class="negotiated-offer-message" aria-live="polite"></p>' +
                    '</form></article>';
            }).join("");
    } catch (error) {
        console.error("Negotiated offers loading error:", error);
        box.innerHTML = "<p>Unable to load your offers. Please refresh the page.</p>";
    }
}

document.getElementById("negotiatedOffers")?.addEventListener("click", event => {
    const button = event.target.closest('.negotiated-offer-form button[type="submit"]');
    if (!button) return;

    const form = button.closest(".negotiated-offer-form");
    if (!form) return;

    event.preventDefault();

    if (!form.reportValidity()) return;

    const values = new FormData(form);

    pendingNegotiatedCheckout = {
        offerId: form.dataset.offerId,
        brandName: String(values.get("brandName") || "").trim(),
        websiteType: String(values.get("websiteType") || "").trim(),
        mobile: String(values.get("mobile") || "").trim(),
        details: String(values.get("details") || "").trim(),
        form
    };

    openWebsiteTerms();
});

async function startNegotiatedCheckout(data) {
    const button = data.form.querySelector('button[type="submit"]');
    const message = data.form.querySelector(".negotiated-offer-message");

    try {
        button.disabled = true;
        button.textContent = "Preparing payment...";

        const user = websiteAuth.currentUser;
        if (!user) throw new Error("Please log in again.");

        const token = await user.getIdToken();
        const response = await fetch("/api/website-studio/negotiated-offers/create-payment-order", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer " + token
            },
            body: JSON.stringify({
                offerId: data.offerId,
                brandName: data.brandName,
                websiteType: data.websiteType,
                mobile: data.mobile,
                details: data.details
            })
        });

        const order = await response.json();
        if (!response.ok || !order.success) {
            throw new Error(order.message || "Unable to create payment order.");
        }

        async function verifyPayment(payment) {
            const verifyResponse = await fetch("/api/website-studio/negotiated-offers/verify-payment", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: "Bearer " + token
                },
                body: JSON.stringify({
                    offerId: data.offerId,
                    razorpay_order_id: payment.orderId,
                    razorpay_payment_id: payment.paymentId,
                    razorpay_signature: payment.signature,
                    termsAccepted: true,
                    termsVersion: "website-studio-terms-2026-12-01",
                    termsAcceptedAt: new Date().toISOString()
                })
            });

            const verified = await verifyResponse.json();
            if (!verifyResponse.ok || !verified.success) {
                throw new Error(verified.message || "Payment verification failed.");
            }

            message.textContent = "Payment successful! Your website request has been submitted.";
            button.textContent = "Payment Completed";
            await loadNegotiatedOffers();
            await loadWebsiteRequests();
        }

        if (order.paymentCaptured) {
            await verifyPayment({
                orderId: order.orderId,
                paymentId: order.paymentId
            });
            return;
        }

        if (typeof Razorpay === "undefined") {
            throw new Error("Payment gateway not loaded. Please refresh the page.");
        }

        const checkout = new Razorpay({
            key: order.keyId,
            amount: order.amount,
            currency: order.currency || "INR",
            name: "MedZoneX Website Studio",
            description: "Negotiated Website Development",
            order_id: order.orderId,
            prefill: order.customer || {},
            handler: async payment => {
                try {
                    button.textContent = "Verifying payment...";
                    await verifyPayment({
                        orderId: payment.razorpay_order_id,
                        paymentId: payment.razorpay_payment_id,
                        signature: payment.razorpay_signature
                    });
                } catch (error) {
                    console.error("Negotiated payment verification:", error);
                    message.textContent = error.message;
                    button.disabled = false;
                    button.textContent = "Retry Payment Verification";
                }
            },
            modal: {
                ondismiss: () => {
                    button.disabled = false;
                    button.textContent = "Continue Payment";
                    message.textContent = "Payment window closed. You can try again.";
                }
            }
        });

        checkout.on("payment.failed", () => {
            button.disabled = false;
            button.textContent = "Retry Payment";
            message.textContent = "Payment failed. Please try again.";
        });

        checkout.open();
    } catch (error) {
        console.error("Negotiated checkout error:", error);
        message.textContent = error.message;
        button.disabled = false;
        button.textContent = "Accept Offer & Continue";
    }
}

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
