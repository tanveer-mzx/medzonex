import { websiteAuth } from "./website-firebase.js";

import {
    signInWithEmailAndPassword,
    signOut
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

/* ELEMENTS */
const loginForm = document.getElementById("portalLoginForm");
const signupForm = document.getElementById("portalSignupForm");

const loginMessage = document.getElementById("portalLoginMessage");
const signupMessage = document.getElementById("portalSignupMessage");

const loginBtn = document.getElementById("portalLoginBtn");
const signupBtn = document.getElementById("portalSignupBtn");
const privacyConsent = document.getElementById("portalPrivacyConsent");
const termsConsent = document.getElementById("portalTermsConsent");

const showSignupBtn = document.getElementById("showPortalSignup");
const showLoginBtn = document.getElementById("showPortalLogin");
const forgotPasswordBtn = document.getElementById("portalForgotPassword");

const resetSection = document.getElementById("portalResetSection");
const resetEmail = document.getElementById("portalResetEmail");
const resetOtpFields = document.getElementById("portalResetOtpFields");
const resetPasswordFields = document.getElementById("portalResetPasswordFields");
const resetOtp = document.getElementById("portalResetOtp");
const resetNewPassword = document.getElementById("portalResetNewPassword");
const resetConfirmPassword = document.getElementById("portalResetConfirmPassword");
const resetSendOtpBtn = document.getElementById("portalResetSendOtpBtn");
const resetVerifyOtpBtn = document.getElementById("portalResetVerifyOtpBtn");
const resetResendOtpBtn = document.getElementById("portalResetResendOtpBtn");
const resetPasswordBtn = document.getElementById("portalResetPasswordBtn");
const resetBackBtn = document.getElementById("portalResetBackBtn");
const resetMessage = document.getElementById("portalResetMessage");

let resetResendInterval = null;
let resetResendUntil = 0;



const otpSection = document.getElementById("portalOtpSection");
const otpInput = document.getElementById("portalSignupOtp");
const verifyOtpBtn = document.getElementById("portalVerifyOtpBtn");
const resendOtpBtn = document.getElementById("portalResendOtpBtn");
const otpMessage = document.getElementById("portalOtpMessage");

let pendingSignupEmail = "";
let otpExpiryTime = null;
let otpTimerInterval = null;

/* MESSAGE HELPER */
function showMessage(element, message, type = "error") {
    if (!element) return;

    element.textContent = message;
    element.style.color = type === "success" ? "#4ade80" : "#f87171";
}

/* BUTTON LOADING */
function setLoading(button, loading, originalText) {
    if (!button) return;

    button.disabled = loading;
    button.textContent = loading ? "Please wait..." : originalText;
}

/* API HELPER */
async function apiRequest(url, payload) {
    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.message || data.error || "Request failed.");
    }

    return data;
}

/* OTP COUNTDOWN */
function startOtpCountdown(seconds = 300) {
    clearInterval(otpTimerInterval);

    otpExpiryTime = Date.now() + seconds * 1000;

    function updateCountdown() {
        const remaining = Math.max(
            0,
            Math.ceil((otpExpiryTime - Date.now()) / 1000)
        );

        const minutes = Math.floor(remaining / 60);
        const secs = remaining % 60;

        if (otpMessage && remaining > 0) {
            otpMessage.textContent =
                `OTP expires in ${minutes}:${String(secs).padStart(2, "0")}`;
            otpMessage.style.color = "#9ca3af";
        }

        if (remaining <= 0) {
            clearInterval(otpTimerInterval);

            showMessage(
                otpMessage,
                "OTP expired. Please request a new code."
            );
        }
    }

    updateCountdown();
    otpTimerInterval = setInterval(updateCountdown, 1000);
}

/* SWITCH FORMS */
showSignupBtn?.addEventListener("click", () => {
    loginForm.hidden = true;
    signupForm.hidden = false;
    otpSection.hidden = true;

    showMessage(loginMessage, "");
    showMessage(signupMessage, "");
    showMessage(otpMessage, "");
});

showLoginBtn?.addEventListener("click", () => {
    signupForm.hidden = true;
    loginForm.hidden = false;
    otpSection.hidden = true;

    clearInterval(otpTimerInterval);

    showMessage(loginMessage, "");
    showMessage(signupMessage, "");
    showMessage(otpMessage, "");
});

/* SIGNUP OTP FLOW */
const sendOtpBtn = document.getElementById("portalSendOtpBtn");

let signupOtpVerified = false;
let resendCooldownInterval = null;
let resendCooldownUntil = 0;

function getSignupValues() {
    return {
        name: document.getElementById("portalSignupName")?.value.trim(),
        mobile: document.getElementById("portalSignupMobile")?.value.trim(),
        email: document.getElementById("portalSignupEmail")?.value.trim().toLowerCase(),
        password: document.getElementById("portalSignupPassword")?.value,
        confirmPassword: document.getElementById("portalSignupConfirm")?.value
    };
}

function validateSignup(values) {
    if (!values.name || !values.mobile || !values.email ||
        !values.password || !values.confirmPassword) {
        throw new Error("All fields are required.");
    }

    if (!/^[0-9+\-\s()]{8,20}$/.test(values.mobile)) {
        throw new Error("Enter a valid mobile number.");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
        throw new Error("Enter a valid email address.");
    }

    if (values.password.length < 8) {
        throw new Error("Password must be at least 8 characters.");
    }

    if (values.password !== values.confirmPassword) {
        throw new Error("Passwords do not match.");
    }

    if (!privacyConsent?.checked || !termsConsent?.checked) {
        throw new Error("Please accept the Privacy Policy and Terms & Conditions.");
    }
}

function startResendCountdown(seconds = 60) {
    clearInterval(resendCooldownInterval);

    resendCooldownUntil = Date.now() + seconds * 1000;

    if (resendOtpBtn) {
        resendOtpBtn.hidden = false;
        resendOtpBtn.disabled = true;
    }

    function update() {
        const remaining = Math.max(
            0,
            Math.ceil((resendCooldownUntil - Date.now()) / 1000)
        );

        if (resendOtpBtn) {
            resendOtpBtn.textContent = remaining > 0
                ? `Resend OTP in ${remaining}s`
                : "Resend OTP";
            resendOtpBtn.disabled = remaining > 0;
        }

        if (remaining <= 0) {
            clearInterval(resendCooldownInterval);
        }
    }

    update();
    resendCooldownInterval = setInterval(update, 1000);
}

/* SEND OTP */
sendOtpBtn?.addEventListener("click", async () => {
    const values = getSignupValues();

    showMessage(signupMessage, "");
    showMessage(otpMessage, "");

    try {
        validateSignup(values);

        setLoading(sendOtpBtn, true, "Send OTP");

        const result = await apiRequest(
            "/api/website-studio/signup",
            {
                name: values.name,
                mobile: values.mobile,
                email: values.email,
                password: values.password,
                privacyAccepted: privacyConsent.checked,
                termsAccepted: termsConsent.checked
            }
        );

        pendingSignupEmail = values.email;
        signupOtpVerified = false;

        if (otpSection) otpSection.hidden = false;
        if (signupBtn) signupBtn.hidden = true;
        sendOtpBtn.hidden = true;
        if (otpInput) otpInput.value = "";

        showMessage(otpMessage, result.message, "success");
        startOtpCountdown(300);
        startResendCountdown(60);

    } catch (error) {
        showMessage(signupMessage, error.message);
    } finally {
        setLoading(sendOtpBtn, false, "Send OTP");
    }
});

/* VERIFY OTP */
verifyOtpBtn?.addEventListener("click", async () => {
    const otp = otpInput?.value.trim();

    if (!pendingSignupEmail) {
        showMessage(otpMessage, "Please send an OTP first.");
        return;
    }

    if (!/^\d{6}$/.test(otp || "")) {
        showMessage(otpMessage, "Enter a valid 6-digit OTP.");
        return;
    }

    try {
        setLoading(verifyOtpBtn, true, "Verify OTP");

        const result = await apiRequest(
            "/api/website-studio/verify-otp",
            {
                email: pendingSignupEmail,
                otp
            }
        );

        signupOtpVerified = true;
        clearInterval(otpTimerInterval);
        clearInterval(resendCooldownInterval);

        if (otpSection) otpSection.hidden = true;
        if (signupBtn) signupBtn.hidden = false;

        showMessage( signupMessage, result.message, "success" );

    } catch (error) {
        showMessage(otpMessage, error.message);
    } finally {
        setLoading(verifyOtpBtn, false, "Verify OTP");
    }
});

/* RESEND OTP */
resendOtpBtn?.addEventListener("click", async () => {
    if (!pendingSignupEmail) return;

    try {
        setLoading(resendOtpBtn, true, "Resend OTP");

        const result = await apiRequest(
            "/api/website-studio/resend-otp",
            { email: pendingSignupEmail }
        );

        if (otpInput) otpInput.value = "";

        startOtpCountdown(300);
        startResendCountdown(60);

        showMessage(otpMessage, result.message, "success");

    } catch (error) {
        showMessage(otpMessage, error.message);
    } finally {
        resendOtpBtn.disabled = false;
    }
});

/* CREATE ACCOUNT — ONLY AFTER VERIFIED OTP */
signupForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const values = getSignupValues();

    showMessage(signupMessage, "");

    if (!signupOtpVerified) {
        showMessage(signupMessage, "Please verify your email OTP first.");
        return;
    }

    try {
        validateSignup(values);

        setLoading(signupBtn, true, "Create Account");

        const result = await apiRequest(
            "/api/website-studio/create-account",
            {
                email: pendingSignupEmail,
                password: values.password
            }
        );

        const credential = await signInWithEmailAndPassword(
            websiteAuth,
            pendingSignupEmail,
            values.password
        );

        showMessage(
            signupMessage,
            result.message + " You are now logged in.",
            "success"
        );

        setTimeout(() => {
            window.location.href = "website-studio-dashboard.html";
        }, 700);

    } catch (error) {
        showMessage(signupMessage, error.message);
    } finally {
        setLoading(signupBtn, false, "Create Account");
    }
});

/* LOGIN */
loginForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = document.getElementById("portalLoginEmail")?.value.trim();
    const password = document.getElementById("portalLoginPassword")?.value;

    showMessage(loginMessage, "");

    if (!email || !password) {
        showMessage(loginMessage, "Please enter email and password.");
        return;
    }

    setLoading(loginBtn, true, "Login");

    try {
        const result = await signInWithEmailAndPassword(
            websiteAuth,
            email,
            password
        );

        if (!result.user.emailVerified) {
            await signOut(websiteAuth);

            showMessage(
                loginMessage,
                "Please verify your email first."
            );

            return;
        }

        showMessage(
            loginMessage,
            "Authentication successful!",
            "success"
        );

        setTimeout(() => {
            window.location.href = "website-studio-dashboard.html";
        }, 700);

    } catch (error) {
        console.error("Website Studio login error:", error);

        const messages = {
            "auth/invalid-credential": "Incorrect email or password.",
            "auth/user-not-found": "Account not found.",
            "auth/wrong-password": "Incorrect password.",
            "auth/invalid-email": "Please enter a valid email.",
            "auth/too-many-requests": "Too many attempts. Try again later.",
            "auth/network-request-failed": "Network error. Please try again."
        };

        showMessage(
            loginMessage,
            messages[error.code] || "Login failed. Please try again."
        );

    } finally {
        setLoading(loginBtn, false, "Login");
    }
});

/* CUSTOM PASSWORD RESET UI */

function clearResetCountdown() {
    if (resetResendInterval) {
        clearInterval(resetResendInterval);
        resetResendInterval = null;
    }

    resetResendUntil = 0;
}

function resetPasswordFlow() {
    clearResetCountdown();

    resetOtpFields.hidden = true;
    resetPasswordFields.hidden = true;
    resetSendOtpBtn.hidden = false;
    resetSendOtpBtn.disabled = false;
    resetSendOtpBtn.textContent = "Send OTP";

    resetVerifyOtpBtn.disabled = false;
    resetVerifyOtpBtn.textContent = "Verify OTP";

    resetResendOtpBtn.hidden = true;
    resetResendOtpBtn.disabled = true;
    resetResendOtpBtn.textContent = "Resend OTP";

    resetOtp.value = "";
    resetNewPassword.value = "";
    resetConfirmPassword.value = "";
}

function startResetResendCountdown(seconds = 60) {
    clearResetCountdown();

    resetResendUntil = Date.now() + seconds * 1000;
    resetResendOtpBtn.hidden = false;

    function updateCountdown() {
        const remaining = Math.max(
            0,
            Math.ceil((resetResendUntil - Date.now()) / 1000)
        );

        resetResendOtpBtn.textContent = remaining > 0
            ? `Resend OTP in ${remaining}s`
            : "Resend OTP";

        resetResendOtpBtn.disabled = remaining > 0;

        if (remaining <= 0) {
            clearResetCountdown();
        }
    }

    updateCountdown();
    resetResendInterval = setInterval(updateCountdown, 1000);
}

forgotPasswordBtn?.addEventListener("click", () => {
    loginForm.hidden = true;
    signupForm.hidden = true;
    resetSection.hidden = false;

    resetPasswordFlow();

    resetEmail.value =
        document.getElementById("portalLoginEmail")?.value.trim() || "";

    showMessage(resetMessage, "");
});

resetBackBtn?.addEventListener("click", () => {
    clearResetCountdown();
    resetSection.hidden = true;
    loginForm.hidden = false;
    signupForm.hidden = true;
    resetPasswordFlow();
    showMessage(resetMessage, "");
});

/* SEND OTP */
resetSendOtpBtn?.addEventListener("click", async () => {
    const email = resetEmail.value.trim();

    if (!email) {
        showMessage(resetMessage, "Enter your email address.");
        return;
    }

    setLoading(resetSendOtpBtn, true, "Send OTP");

    try {
        const data = await apiRequest(
            "/api/website-studio/password-reset/request",
            { email }
        );

        resetOtpFields.hidden = false;
        resetPasswordFields.hidden = true;
        resetSendOtpBtn.hidden = true;

        resetOtp.value = "";

        startResetResendCountdown(60);

        showMessage(
            resetMessage,
            data.message || "If your account exists, an OTP has been sent.",
            "success"
        );

    } catch (error) {
        showMessage(resetMessage, error.message || "Unable to send OTP.");
    } finally {
        setLoading(resetSendOtpBtn, false, "Send OTP");
    }
});

/* RESEND OTP */
resetResendOtpBtn?.addEventListener("click", async () => {
    if (resetResendOtpBtn.disabled) return;

    const email = resetEmail.value.trim();

    if (!email) {
        showMessage(resetMessage, "Enter your email address.");
        return;
    }

    setLoading(resetResendOtpBtn, true, "Resend OTP");

    try {
        const data = await apiRequest(
            "/api/website-studio/password-reset/request",
            { email }
        );

        resetOtp.value = "";
        startResetResendCountdown(60);

        showMessage(
            resetMessage,
            data.message || "If your account exists, a new OTP has been sent.",
            "success"
        );

    } catch (error) {
        showMessage(resetMessage, error.message || "Unable to resend OTP.");
    } finally {
        if (resetResendUntil > Date.now()) {
            resetResendOtpBtn.disabled = true;
        } else {
            resetResendOtpBtn.disabled = false;
            resetResendOtpBtn.textContent = "Resend OTP";
        }
    }
});

/* VERIFY OTP */
resetVerifyOtpBtn?.addEventListener("click", async () => {
    const email = resetEmail.value.trim();
    const otp = resetOtp.value.trim();

    if (!email || !/^\d{6}$/.test(otp)) {
        showMessage(resetMessage, "Enter your email and valid 6-digit OTP.");
        return;
    }

    setLoading(resetVerifyOtpBtn, true, "Verify OTP");

    try {
        const data = await apiRequest(
            "/api/website-studio/password-reset/verify",
            { email, otp }
        );

        clearResetCountdown();

        resetOtpFields.hidden = true;
        resetPasswordFields.hidden = false;

        resetNewPassword.value = "";
        resetConfirmPassword.value = "";

        showMessage(
            resetMessage,
            data.message || "Email verified. Set your new password.",
            "success"
        );

    } catch (error) {
        showMessage(resetMessage, error.message || "OTP verification failed.");
    } finally {
        setLoading(resetVerifyOtpBtn, false, "Verify OTP");
    }
});

/* SET NEW PASSWORD */
resetPasswordBtn?.addEventListener("click", async () => {
    const email = resetEmail.value.trim();
    const password = resetNewPassword.value;
    const confirmPassword = resetConfirmPassword.value;

    if (password.length < 8) {
        showMessage(resetMessage, "Password must be at least 8 characters.");
        return;
    }

    if (password !== confirmPassword) {
        showMessage(resetMessage, "Passwords do not match.");
        return;
    }

    setLoading(resetPasswordBtn, true, "Reset Password");

    try {
        const data = await apiRequest(
            "/api/website-studio/password-reset/confirm",
            { email, newPassword: password }
        );

        resetPasswordFlow();

        showMessage(
            resetMessage,
            data.message || "Password reset successful. You can now login.",
            "success"
        );

    } catch (error) {
        showMessage(resetMessage, error.message || "Password reset failed.");
    } finally {
        setLoading(resetPasswordBtn, false, "Reset Password");
    }
});
