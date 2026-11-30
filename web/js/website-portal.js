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
const resetOtp = document.getElementById("portalResetOtp");
const resetNewPassword = document.getElementById("portalResetNewPassword");
const resetConfirmPassword = document.getElementById("portalResetConfirmPassword");
const resetSendOtpBtn = document.getElementById("portalResetSendOtpBtn");
const resetPasswordBtn = document.getElementById("portalResetPasswordBtn");
const resetBackBtn = document.getElementById("portalResetBackBtn");
const resetMessage = document.getElementById("portalResetMessage");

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

/* SIGNUP — REQUEST OTP */
signupForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const name = document.getElementById("portalSignupName")?.value.trim();
    const mobile = document.getElementById("portalSignupMobile")?.value.trim();
    const email = document.getElementById("portalSignupEmail")?.value.trim();
    const password = document.getElementById("portalSignupPassword")?.value;
    const confirmPassword = document.getElementById("portalSignupConfirm")?.value;

    showMessage(signupMessage, "");

    if (!name || !mobile || !email || !password || !confirmPassword) {
        showMessage(signupMessage, "All fields are required.");
        return;
    }

    if (!privacyConsent?.checked || !termsConsent?.checked) {
        showMessage(
            signupMessage,
            "Please accept the Privacy Policy and Terms & Conditions to continue."
        );
        return;
    }

    if (!/^[0-9+\-\s()]{8,20}$/.test(mobile)) {
        showMessage(signupMessage, "Enter a valid mobile number.");
        return;
    }

    if (password.length < 8) {
        showMessage(signupMessage, "Password must be at least 8 characters.");
        return;
    }

    if (password !== confirmPassword) {
        showMessage(signupMessage, "Passwords do not match.");
        return;
    }

    setLoading(signupBtn, true, "Create Account");

    try {
        const data = await apiRequest(
            "/api/website-studio/signup",
            {
                name,
                mobile,
                email,
                password,
                privacyAccepted: privacyConsent.checked,
                termsAccepted: termsConsent.checked
            }
        );

        pendingSignupEmail = email;

        otpSection.hidden = false;
        otpInput.value = "";
        otpInput.focus();

        showMessage(
            signupMessage,
            data.message || "OTP sent to your email.",
            "success"
        );

        startOtpCountdown(300);

    } catch (error) {
        console.error("Website Studio signup error:", error);

        showMessage(
            signupMessage,
            error.message || "Unable to start signup."
        );

    } finally {
        setLoading(signupBtn, false, "Create Account");
    }
});

/* VERIFY OTP */
verifyOtpBtn?.addEventListener("click", async () => {
    const otp = otpInput?.value.trim();

    if (!pendingSignupEmail) {
        showMessage(otpMessage, "Please start signup again.");
        return;
    }

    if (!/^\d{6}$/.test(otp || "")) {
        showMessage(otpMessage, "Enter the 6-digit OTP.");
        return;
    }

    setLoading(verifyOtpBtn, true, "Verify OTP");

    try {
        const data = await apiRequest(
            "/api/website-studio/verify-otp",
            {
                email: pendingSignupEmail,
                otp
            }
        );

        clearInterval(otpTimerInterval);

        showMessage(
            otpMessage,
            data.message || "Email verified and account created successfully!",
            "success"
        );

        signupForm.reset();
        otpInput.value = "";
        otpSection.hidden = true;
        pendingSignupEmail = "";

    } catch (error) {
        console.error("Website Studio OTP verification error:", error);

        showMessage(
            otpMessage,
            error.message || "OTP verification failed."
        );

    } finally {
        setLoading(verifyOtpBtn, false, "Verify OTP");
    }
});

/* RESEND OTP */
resendOtpBtn?.addEventListener("click", async () => {
    if (!pendingSignupEmail) {
        showMessage(otpMessage, "Please start signup again.");
        return;
    }

    setLoading(resendOtpBtn, true, "Resending...");

    try {
        const data = await apiRequest(
            "/api/website-studio/resend-otp",
            {
                email: pendingSignupEmail
            }
        );

        showMessage(
            otpMessage,
            data.message || "A new OTP has been sent.",
            "success"
        );

        startOtpCountdown(300);

    } catch (error) {
        showMessage(
            otpMessage,
            error.message || "Unable to resend OTP."
        );

    } finally {
        setLoading(resendOtpBtn, false, "Resend OTP");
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

        /*
         * CLIENT DASHBOARD WILL BE CONNECTED HERE.
         * Pharmacy login remains separate.
         */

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
forgotPasswordBtn?.addEventListener("click", () => {
    loginForm.hidden = true;
    signupForm.hidden = true;
    resetSection.hidden = false;
    resetOtpFields.hidden = true;

    resetEmail.value =
        document.getElementById("portalLoginEmail")?.value.trim() || "";

    showMessage(resetMessage, "");
});

resetBackBtn?.addEventListener("click", () => {
    resetSection.hidden = true;
    loginForm.hidden = false;
    signupForm.hidden = true;
    resetOtpFields.hidden = true;
    showMessage(resetMessage, "");
});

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

resetPasswordBtn?.addEventListener("click", async () => {
    const email = resetEmail.value.trim();
    const otp = resetOtp.value.trim();
    const password = resetNewPassword.value;
    const confirmPassword = resetConfirmPassword.value;

    if (!email || !/^\\d{6}$/.test(otp)) {
        showMessage(resetMessage, "Enter your email and 6-digit OTP.");
        return;
    }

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
            { email, otp, newPassword: password }
        );

        showMessage(
            resetMessage,
            data.message || "Password updated successfully.",
            "success"
        );

        resetOtpFields.hidden = true;
        resetOtp.value = "";
        resetNewPassword.value = "";
        resetConfirmPassword.value = "";

    } catch (error) {
        showMessage(resetMessage, error.message || "Password reset failed.");
    } finally {
        setLoading(resetPasswordBtn, false, "Reset Password");
    }
});
