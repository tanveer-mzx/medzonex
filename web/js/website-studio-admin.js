import { websiteAuth } from "./website-firebase.js";

import {
    signInWithEmailAndPassword,
    signOut,
    onAuthStateChanged,
    sendEmailVerification
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

const loginForm = document.getElementById("adminLoginForm");
const emailInput = document.getElementById("adminEmail");
const passwordInput = document.getElementById("adminPassword");
const loginBtn = document.getElementById("adminLoginBtn");
const loginMessage = document.getElementById("adminLoginMessage");
const togglePasswordBtn = document.getElementById("togglePassword");

let loginInProgress = false;
let redirecting = false;

function showMessage(message, type = "error") {
    loginMessage.textContent = message;
    loginMessage.className = `admin-message ${type === "success" ? "success" : ""}`;
}

function setLoading(loading) {
    loginBtn.disabled = loading;
    loginBtn.textContent = loading ? "Verifying Access..." : "Secure Login";
}

async function verifyAdminAccess(user) {
    if (!user || redirecting) return false;

    try {
        await user.reload();

        if (!user.emailVerified) {
            await sendEmailVerification(user);
            await signOut(websiteAuth);

            showMessage(
                "Verification email sent. Please verify your email, then return here and log in again.",
                "success"
            );

            return false;
        }

        const token = await user.getIdToken(true);

        const response = await fetch("/api/website-studio/admin/overview", {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`
            },
            cache: "no-store"
        });

        if (!response.ok) {
            await signOut(websiteAuth);
            showMessage("Access denied. This account is not authorized for owner administration.");
            return false;
        }

        redirecting = true;
        showMessage("Access verified. Opening admin dashboard...", "success");

        window.location.replace("website-studio-admin-dashboard.html");
        return true;

    } catch (error) {
        console.error("Owner admin verification failed:", error);
        await signOut(websiteAuth).catch(() => {});
        showMessage("Unable to verify admin access. Please try again.");
        return false;
    }
}

togglePasswordBtn.addEventListener("click", () => {
    const isPassword = passwordInput.type === "password";
    passwordInput.type = isPassword ? "text" : "password";
    togglePasswordBtn.textContent = isPassword ? "Hide" : "Show";
});

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = emailInput.value.trim().toLowerCase();
    const password = passwordInput.value;

    showMessage("");

    if (!email || !password) {
        showMessage("Please enter your email and password.");
        return;
    }

    loginInProgress = true;
    setLoading(true);

    try {
        const credential = await signInWithEmailAndPassword(
            websiteAuth,
            email,
            password
        );

        await verifyAdminAccess(credential.user);

    } catch (error) {
        console.error("Owner admin login failed:", error);

        const messages = {
            "auth/invalid-credential": "Incorrect email or password.",
            "auth/user-not-found": "Incorrect email or password.",
            "auth/wrong-password": "Incorrect email or password.",
            "auth/invalid-email": "Please enter a valid email address.",
            "auth/too-many-requests": "Too many attempts. Please try again later.",
            "auth/network-request-failed": "Network error. Check your internet connection."
        };

        showMessage(messages[error.code] || "Login failed. Please try again.");

    } finally {
        loginInProgress = false;
        setLoading(false);
    }
});

/* Verify an existing Firebase session without trusting frontend identity. */
onAuthStateChanged(websiteAuth, async (user) => {
    if (!user || loginInProgress || redirecting) return;

    setLoading(true);
    showMessage("Checking existing session...");
    await verifyAdminAccess(user);
    setLoading(false);
});
