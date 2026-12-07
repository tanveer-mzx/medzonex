require("dotenv").config();

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const { rateLimit } = require("express-rate-limit");
const admin = require("firebase-admin");
const websiteStudioFirestoreREST = require("./website-studio-firestore-rest");
const OpenAI = require("openai");
const multer = require("multer");
const sharp = require("sharp");
const path = require("path");
const PDFDocument = require("pdfkit");
const { renderWebsiteStudioInvoicePdf } = require("./website-studio-invoice-pdf");

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY
});

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 10 * 1024 * 1024
    }
});

// ======================================================
// RAZORPAY CONFIGURATION
// ======================================================

const Razorpay = require("razorpay");

const RAZORPAY_KEY_ID =
    String(process.env.RAZORPAY_KEY_ID || "").trim();

const RAZORPAY_KEY_SECRET =
    String(process.env.RAZORPAY_KEY_SECRET || "").trim();

const RAZORPAY_WEBHOOK_SECRET =
    String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();

const razorpay =
    RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET
        ? new Razorpay({
            key_id: RAZORPAY_KEY_ID,
            key_secret: RAZORPAY_KEY_SECRET
        })
        : null;

// ======================================================
// MEDZONEX SUBSCRIPTION PLANS
// ======================================================

const MEDZONEX_PLANS = {
    monthly: {
        name: "MedZoneX Monthly",
        amount: 449,
        razorpayPlanId: "plan_Tl0KLrhyvsBqQL",
        totalCount: 120
    },

    threeMonth: {
        name: "MedZoneX 3 Months",
        amount: 1200,
        razorpayPlanId: "plan_TlSmuh1Z3mSRw5",
        totalCount: 40
    },

    sixMonth: {
        name: "MedZoneX 6 Months",
        amount: 2274,
        razorpayPlanId: "plan_TmGgFi0atI45r3",
        totalCount: 20
    },

    yearly: {
        name: "MedZoneX Yearly",
        amount: 4440,
        razorpayPlanId: "plan_U25rK4VPUdGaCO",
        totalCount: 10
    }
};

// ======================================================
// APP
// ======================================================

const app = express();

const PORT =
    Number(process.env.PORT) || 5000;

// ======================================================
// BODY
// ======================================================

app.use(
    express.json({
        limit: "1mb",

        verify: (req, res, buf) => {
            if (
                req.originalUrl.split("?")[0] ===
                "/api/razorpay/webhook"
            ) {
                req.rawBody = Buffer.from(buf);
            }
        }
    })
);

// ======================================================
// WHATSAPP CLOUD API WEBHOOK
// ======================================================

const WHATSAPP_VERIFY_TOKEN =
    String(
        process.env.WHATSAPP_VERIFY_TOKEN || ""
    ).trim();


// ------------------------------------------------------
// META WEBHOOK VERIFICATION
// ------------------------------------------------------

app.get(
    "/api/whatsapp/webhook",
    (req, res) => {

        const mode =
            req.query["hub.mode"];

        const token =
            req.query["hub.verify_token"];

        const challenge =
            req.query["hub.challenge"];


        if (
            mode === "subscribe" &&
            token === WHATSAPP_VERIFY_TOKEN
        ) {

            console.log(
                "WhatsApp webhook verified successfully."
            );

            return res
                .status(200)
                .send(challenge);
        }


        console.error(
            "WhatsApp webhook verification failed."
        );

        return res
            .sendStatus(403);
    }
);


// ------------------------------------------------------
// RECEIVE WHATSAPP WEBHOOK EVENTS
// ------------------------------------------------------

app.post(
    "/api/whatsapp/webhook",
    (req, res) => {

        try {

            console.log(
                "WhatsApp webhook received:"
            );

            console.log(
                JSON.stringify(
                    req.body,
                    null,
                    2
                )
            );


            // Always acknowledge Meta quickly
            return res
                .sendStatus(200);

        } catch (error) {

            console.error(
                "WhatsApp webhook error:",
                error
            );

            return res
                .sendStatus(500);
        }
    }
);

// ======================================================
// CORS
// ======================================================

const defaultOrigins = [
    "https://medzonex-backend.onrender.com",
    "https://medzonex.site",
    "https://www.medzonex.site",
    "https://data-2c37b--razorpay-preview-1ukxsgdx.web.app",

    "http://localhost",
    "http://localhost:3000",
    "http://localhost:5000",
    "http://localhost:5500",
    "http://localhost:63342",

    "http://127.0.0.1",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5000",
    "http://127.0.0.1:5500",
    "http://127.0.0.1:63342"
];

const environmentOrigins =
    String(process.env.ALLOWED_ORIGINS || "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean);

const allAllowedOrigins = [
    ...new Set([
        ...defaultOrigins,
        ...environmentOrigins
    ])
];

app.use(
    cors({
        origin: function (origin, callback) {

            // Requests without Origin
            if (!origin) {
                return callback(null, true);
            }

            // Exact allowed origins
            if (allAllowedOrigins.includes(origin)) {
                return callback(null, true);
            }

            // Allow localhost / 127.0.0.1 on any port
            try {

                const url = new URL(origin);

                if (
                    (url.protocol === "http:" ||
                        url.protocol === "https:") &&
                    (
                        url.hostname === "localhost" ||
                        url.hostname === "127.0.0.1"
                    )
                ) {
                    return callback(null, true);
                }

            } catch (error) {
                // Ignore invalid origin
            }

            return callback(
                new Error(
                    `CORS blocked origin: ${origin}`
                )
            );
        },

        methods: [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
            "OPTIONS"
        ],

        allowedHeaders: [
            "Content-Type",
            "Authorization"
        ],

        credentials: true
    })
);

// ======================================================
// FRONTEND
// ======================================================

app.use(
    express.static(
        path.join(__dirname)
    )
);

app.get(
    "/",
    (req, res) => {

        res.sendFile(
            path.join(
                __dirname,
                "index.html"
            )
        );

    }
);

// ======================================================
// FIREBASE ADMIN
// ======================================================

let firebaseInitialized = false;
let db = null;
let firebaseAuth = null;

function initializeFirebase() {

    try {

        // ==================================================
        // PRIORITY 1
        // Render environment variables
        // ==================================================

        const projectId =
            process.env.FIREBASE_PROJECT_ID;

        const clientEmail =
            process.env.FIREBASE_CLIENT_EMAIL;

        let privateKey =
            process.env.FIREBASE_PRIVATE_KEY;

        if (
            projectId &&
            clientEmail &&
            privateKey
        ) {

            console.log(
                "Firebase: using Render environment variables"
            );

            privateKey =
                privateKey.replace(
                    /\\n/g,
                    "\n"
                );

            admin.initializeApp({
                credential:
                    admin.credential.cert({
                        projectId,
                        clientEmail,
                        privateKey
                    })
            });
        }

        // ==================================================
        // PRIORITY 2
        // Complete service account JSON
        // ==================================================

        else if (
            process.env.FIREBASE_SERVICE_ACCOUNT_JSON
        ) {

            console.log(
                "Firebase: using FIREBASE_SERVICE_ACCOUNT_JSON"
            );

            const serviceAccount =
                JSON.parse(
                    process.env.FIREBASE_SERVICE_ACCOUNT_JSON
                );

            if (
                serviceAccount.private_key
            ) {

                serviceAccount.private_key =
                    serviceAccount.private_key.replace(
                        /\\n/g,
                        "\n"
                    );
            }

            admin.initializeApp({
                credential:
                    admin.credential.cert(
                        serviceAccount
                    )
            });
        }

        // ==================================================
        // PRIORITY 3
        // Local development
        // ==================================================

        else {

            console.log(
                "Firebase: trying local serviceAccountKey.json"
            );

            const serviceAccount =
                require(
                    "./serviceAccountKey.json"
                );

            admin.initializeApp({
                credential:
                    admin.credential.cert(
                        serviceAccount
                    )
            });
        }

        db =
            admin.firestore();

        firebaseAuth =
            admin.auth();

        firebaseInitialized =
            true;

        console.log(
            "Firebase Admin initialized successfully."
        );

    } catch (error) {

        firebaseInitialized = false;

        db = null;

        firebaseAuth = null;

        console.error(
            "Firebase Admin initialization FAILED:"
        );

        console.error(
            error.message
        );
    }
}

initializeFirebase();

// ======================================================
// ======================================================
// WEBSITE STUDIO - SEPARATE FIREBASE ADMIN
// =======================================================

const WEBSITE_STUDIO_PROJECT_ID =
    process.env.WEBSITE_STUDIO_FIREBASE_PROJECT_ID;

let websiteStudioApp = null;
let websiteStudioDb = null;
let websiteStudioAuth = null;

try {

    if (WEBSITE_STUDIO_PROJECT_ID) {

        let websiteStudioCredential;

        const mainClientEmail = process.env.FIREBASE_CLIENT_EMAIL;
        let mainPrivateKey = process.env.FIREBASE_PRIVATE_KEY;

        if (mainClientEmail && mainPrivateKey) {
            mainPrivateKey = mainPrivateKey.replace(/\\n/g, "\n");

            websiteStudioCredential = admin.credential.cert({
                projectId: process.env.FIREBASE_PROJECT_ID,
                clientEmail: mainClientEmail,
                privateKey: mainPrivateKey
            });
        } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
            const serviceAccount = JSON.parse(
                process.env.FIREBASE_SERVICE_ACCOUNT_JSON
            );
            if (serviceAccount.private_key) {
                serviceAccount.private_key =
                    serviceAccount.private_key.replace(/\\n/g, "\n");
            }
            websiteStudioCredential =
                admin.credential.cert(serviceAccount);
        } else {
            const serviceAccount = require("./serviceAccountKey.json");
            websiteStudioCredential =
                admin.credential.cert(serviceAccount);
        }

        websiteStudioApp = admin.initializeApp({
            credential: websiteStudioCredential,
            projectId: WEBSITE_STUDIO_PROJECT_ID
        }, "WebsiteStudioAdmin");

        websiteStudioDb = admin.firestore(websiteStudioApp, "default");
        websiteStudioDb.settings({ preferRest: true });
        websiteStudioAuth = admin.auth(websiteStudioApp);

        console.log("Website Studio Firebase Admin initialized.");

    }

} catch (error) {

    console.error("Website Studio Firebase Admin initialization FAILED:", error.message);

}
// ======================================================
// WEBSITE STUDIO OWNER ADMIN — STRICT AUTHORIZATION
// ======================================================

const WEBSITE_STUDIO_ADMIN_EMAIL =
    String(process.env.WEBSITE_STUDIO_ADMIN_EMAIL || "").trim().toLowerCase();

const WEBSITE_STUDIO_ADMIN_UID =
    String(process.env.WEBSITE_STUDIO_ADMIN_UID || "").trim();

const WEBSITE_STUDIO_ADMIN_CONFIGURED =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(WEBSITE_STUDIO_ADMIN_EMAIL) &&
    /^[A-Za-z0-9_-]{20,128}$/.test(WEBSITE_STUDIO_ADMIN_UID);

if (WEBSITE_STUDIO_ADMIN_CONFIGURED) {
    console.log("Website Studio owner admin configuration validated.");
} else {
    console.warn("Website Studio owner admin is DISABLED: configuration missing or invalid.");
}

async function requireWebsiteStudioAdmin(req, res, next) {
    try {
        // Fail closed if owner credentials/config are missing
        if (
            !websiteStudioAuth ||
            !WEBSITE_STUDIO_ADMIN_CONFIGURED
        ) {
            return res.status(503).json({
                success: false,
                message: "Admin authorization is not configured."
            });
        }

        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ")
            ? authHeader.slice(7).trim()
            : "";

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        // Verify token and check revocation
        const decoded = await websiteStudioAuth.verifyIdToken(token, true);

        // UID allowlist is the primary identity restriction
        console.log("OWNER ADMIN UID MATCH:", decoded.uid === WEBSITE_STUDIO_ADMIN_UID);

        if (decoded.uid !== WEBSITE_STUDIO_ADMIN_UID) {
            return res.status(403).json({
                success: false,
                message: "Access denied."
            });
        }

        const adminUser = await websiteStudioAuth.getUser(decoded.uid);

        // Verify account state and email against server configuration
        console.log("OWNER ADMIN ACCOUNT CHECK:", {
            enabled: !adminUser.disabled,
            uidMatch: adminUser.uid === WEBSITE_STUDIO_ADMIN_UID,
            emailMatch: String(adminUser.email || "").trim().toLowerCase() === WEBSITE_STUDIO_ADMIN_EMAIL,
            emailVerified: adminUser.emailVerified === true
        });

        if (
            adminUser.disabled ||
            adminUser.uid !== WEBSITE_STUDIO_ADMIN_UID ||
            String(adminUser.email || "").trim().toLowerCase() !== WEBSITE_STUDIO_ADMIN_EMAIL ||
            adminUser.emailVerified !== true
        ) {
            return res.status(403).json({
                success: false,
                message: "Access denied."
            });
        }

        req.websiteStudioAdmin = {
            uid: adminUser.uid,
            email: adminUser.email
        };

        return next();

    } catch (error) {
        console.error("Website Studio admin authorization failed:", error.code || error.message);

        return res.status(401).json({
            success: false,
            message: "Admin authentication failed."
        });
    }
}

// RESEND EMAIL API
// ======================================================

const RESEND_API_URL =
    "https://api.resend.com/emails";

const RESEND_API_KEY =
    String(
        process.env.RESEND_API_KEY || ""
    ).trim();

const EMAIL_FROM =
    String(
        process.env.EMAIL_FROM ||
        "MedZoneX <support@medzonex.site>"
    ).trim();

let resendVerified = false;

// ======================================================
// RESEND CONFIGURATION CHECK
// ======================================================

function initializeResend() {

    if (!RESEND_API_KEY) {

        console.error(
            "Resend configuration missing: RESEND_API_KEY"
        );

        resendVerified = false;

        return;
    }

    if (!EMAIL_FROM) {

        console.error(
            "Resend configuration missing: EMAIL_FROM"
        );

        resendVerified = false;

        return;
    }

    resendVerified = true;

    console.log(
        "Resend email API configured successfully."
    );

    console.log(
        "Email sender:",
        EMAIL_FROM
    );
}

initializeResend();

// ======================================================
// SEND EMAIL THROUGH RESEND
// Supports normal emails and PDF attachments
// ======================================================

async function sendEmail({
    to,
    subject,
    html,
    attachments = [],
    idempotencyKey = null
}) {
    if (!RESEND_API_KEY) {
        throw new Error(
            "RESEND_API_KEY is not configured."
        );
    }

    const headers = {
        "Authorization": `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json"
    };

    if (idempotencyKey) {
        headers["Idempotency-Key"] = idempotencyKey;
    }

    const emailPayload = {
        from: EMAIL_FROM,
        to: [to],
        subject,
        html
    };

    if (attachments.length > 0) {
        emailPayload.attachments = attachments;
    }

    const response = await fetch(
        RESEND_API_URL,
        {
            method: "POST",
            headers,
            body: JSON.stringify(emailPayload)
        }
    );

    let responseData = null;

    try {
        responseData = await response.json();
    } catch {
        responseData = null;
    }

    if (!response.ok) {
        const providerMessage =
            responseData?.message ||
            responseData?.error ||
            `HTTP ${response.status}`;

        throw new Error(
            `Resend API error: ${providerMessage}`
        );
    }

    return responseData;
}

// ======================================================

// ======================================================
// WEBSITE STUDIO OTP API
// ======================================================

const websiteSignupLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false
});

const websiteVerifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false
});

const websiteResendLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false
});

const websitePasswordResetRequestLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false
});

const websitePasswordResetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false
});

const WEBSITE_OTP_COLLECTION = "websiteStudioPendingSignups";
const WEBSITE_USERS_COLLECTION = "websiteStudioUsers";
const WEBSITE_PASSWORD_RESET_COLLECTION = "websiteStudioPasswordResetOTPs";

function normalizeWebsiteEmail(email) {
    return String(email || "").trim().toLowerCase();
}

function generateWebsiteOTP() {
    return String(crypto.randomInt(100000, 1000000));
}

function websiteOTPEmailHTML(name, otp) {
    return `
    <div style="font-family:Arial,sans-serif;background:#f4f7fb;padding:30px">
      <div style="max-width:480px;margin:auto;background:#ffffff;padding:30px;border-radius:14px">
        <h2 style="color:#155eef">MedZoneX Website Studio</h2>
        <p>Hello ${String(name || "User").replace(/[&<>"']/g, c => ({
            "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
        }[c]))},</p>
        <p>Your email verification code is:</p>
        <h1 style="letter-spacing:8px;color:#155eef">${otp}</h1>
        <p>This code expires in <b>5 minutes</b>.</p>
        <p>If you did not request this, you can ignore this email.</p>
        <hr>
        <p style="color:#888;font-size:12px">MedZoneX Website Studio</p>
      </div>
    </div>`;
}

async function sendWebsiteOTP(email, name, otp) {
    return sendEmail({
        to: email,
        subject: "Verify your MedZoneX Website Studio account",
        html: websiteOTPEmailHTML(name, otp)
    });
}

// SIGNUP — OTP ONLY, NO FIREBASE ACCOUNT YET
app.post(
    "/api/website-studio/signup",
    websiteSignupLimiter,
    async (req, res) => {
        try {
            if (!websiteStudioAuth || !websiteStudioFirestoreREST) {
                return res.status(503).json({
                    message: "Website Studio service is unavailable."
                });
            }

            if (!resendVerified) {
                return res.status(503).json({
                    message: "Email service is not configured."
                });
            }

            const name = String(req.body.name || "").trim();
            const mobile = String(req.body.mobile || "").trim();
            const email = normalizeWebsiteEmail(req.body.email);
            const password = String(req.body.password || "");
            const privacyAccepted = req.body.privacyAccepted === true;
            const termsAccepted = req.body.termsAccepted === true;

            if (!privacyAccepted || !termsAccepted) {
                return res.status(400).json({
                    message: "You must accept the Privacy Policy and Terms & Conditions."
                });
            }

            if (!name || !mobile || !email || !password) {
                return res.status(400).json({
                    message: "All fields are required."
                });
            }

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({
                    message: "Enter a valid email address."
                });
            }

            if (!/^[0-9+()\-\s]{8,20}$/.test(mobile)) {
                return res.status(400).json({
                    message: "Enter a valid mobile number."
                });
            }

            if (password.length < 8) {
                return res.status(400).json({
                    message: "Password must be at least 8 characters."
                });
            }

            try {
                await websiteStudioAuth.getUserByEmail(email);
                return res.status(409).json({
                    message: "This email is already registered. Please login or reset your password."
                });
            } catch (error) {
                if (error.code !== "auth/user-not-found") {
                    throw error;
                }
            }

            const pendingId = crypto
                .createHash("sha256")
                .update(email)
                .digest("hex");

            const existing = await websiteStudioFirestoreREST.get(
                WEBSITE_OTP_COLLECTION,
                pendingId
            );

            const now = Date.now();

            if (existing.exists && existing.data.lockedUntil > now) {
                return res.status(429).json({
                    message: "OTP verification is locked. Please wait before trying again."
                });
            }

            if (existing.exists && existing.data.lastSentAt &&
                now - existing.data.lastSentAt < 60000) {
                return res.status(429).json({
                    message: "Please wait 60 seconds before requesting another OTP."
                });
            }

            const otp = generateWebsiteOTP();
            const otpHash = await bcrypt.hash(otp, 10);
            const passwordHash = await bcrypt.hash(password, 10);

            const pendingData = {
                name,
                mobile,
                email,
                passwordHash,
                privacyAccepted,
                termsAccepted,
                privacyPolicyVersion: "2026-11-30",
                termsVersion: "2026-11-30",
                consentAcceptedAt: now,
                otpHash,
                attempts: 0,
                resendCount: existing.exists ? (existing.data.resendCount || 0) : 0,
                createdAt: existing.exists ? existing.data.createdAt : now,
                lastSentAt: now,
                expiresAt: now + 5 * 60 * 1000,
                lockedUntil: 0,
                verified: false
            };

            await websiteStudioFirestoreREST.set(
                WEBSITE_OTP_COLLECTION,
                pendingId,
                pendingData
            );

            try {
                await sendWebsiteOTP(email, name, otp);
            } catch (emailError) {
                await websiteStudioFirestoreREST.remove(
                    WEBSITE_OTP_COLLECTION,
                    pendingId
                ).catch(() => {});

                console.error("Website Studio OTP email failed:", emailError.message);
                return res.status(502).json({
                    message: "OTP email could not be sent. Please try again."
                });
            }

            return res.status(200).json({
                message: "OTP sent to your email. Please verify to continue."
            });

        } catch (error) {
            console.error("Website Studio signup error:", error.message);
            return res.status(500).json({
                message: "Signup failed. Please try again."
            });
        }
    }
);



 // WEBSITE STUDIO - CUSTOMER NEGOTIATED OFFERS
app.get("/api/website-studio/negotiated-offers", async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ")
            ? authHeader.slice(7)
            : null;

        if (!token || !websiteStudioAuth) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const decoded = await websiteStudioAuth.verifyIdToken(token);
        const user = await websiteStudioAuth.getUser(decoded.uid);

        const offers = await websiteStudioFirestoreREST.findAllByField(
            "websiteStudioNegotiatedOffers",
            "userUid",
            user.uid
        );

        const safeOffers = (offers || [])
            .map(item => ({
                offerId: item.id,
                amount: Number(item.data.amount || 0),
                currency: item.data.currency || "INR",
                status: item.data.status || "Pending",
                createdAt: item.data.createdAt || 0,
                updatedAt: item.data.updatedAt || 0
            }))
            .filter(item =>
                Number.isSafeInteger(item.amount) &&
                item.amount > 0 &&
                ["Pending", "Processing"].includes(item.status)
            )
            .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));

        return res.json({
            success: true,
            offers: safeOffers
        });
    } catch (error) {
        console.error("Negotiated offers fetch error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Unable to fetch negotiated offers."
        });
    }
});

// WEBSITE STUDIO - DIRECT REQUEST DISABLED (PAYMENT REQUIRED)
app.post("/api/website-studio/website-requests", (req, res) => {
    return res.status(403).json({
        success: false,
        message: "Payment is required before submitting a website request. Please use the Website Studio checkout."
    });
});


// GET CUSTOMER WEBSITE REQUESTS
app.get("/api/website-studio/website-requests", async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ")
            ? authHeader.slice(7)
            : null;

        if (!token || !websiteStudioAuth) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const decodedToken = await websiteStudioAuth.verifyIdToken(token);
        const user = await websiteStudioAuth.getUser(decodedToken.uid);

        const requests = await websiteStudioFirestoreREST.findAllByField(
            "websiteStudioWebsiteRequests",
            "userUid",
            user.uid
        );

        const safeRequests = (requests || [])
            .map(item => ({
                requestId: item.data.requestId || item.id,
                brandName: item.data.brandName || "",
                websiteType: item.data.websiteType || "",
                packageId: item.data.packageId || "",
                packageName: item.data.packageName || "",
                paymentAmount: Number(item.data.paymentAmount || 0),
                paymentStatus: item.data.paymentStatus || "",
                status: item.data.status || "Pending",
                createdAt: item.data.createdAt || 0,
                updatedAt: item.data.updatedAt || 0
            }))
            .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));

        return res.json({
            success: true,
            requests: safeRequests
        });

    } catch (error) {
        console.error("Website requests fetch error:", error);
        return res.status(500).json({
            success: false,
            message: "Unable to fetch website requests."
        });
    }
});


// WEBSITE STUDIO ONE-TIME PAYMENT
const WEBSITE_STUDIO_PACKAGES = {
    basic: {
        name: "Basic Website",
        amount: 8000
    },
    premium: {
        name: "Premium Website",
        amount: 12000
    }
};

app.post("/api/website-studio/create-payment-order", async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

        if (!token || !websiteStudioAuth || !razorpay) {
            return res.status(401).json({ success: false, message: "Authentication or payment setup unavailable." });
        }

        const decoded = await websiteStudioAuth.verifyIdToken(token);
        const user = await websiteStudioAuth.getUser(decoded.uid);

        const { packageId, brandName, websiteType, mobile, details } = req.body || {};
        const selectedPackage = WEBSITE_STUDIO_PACKAGES[packageId];

        if (!selectedPackage) {
            return res.status(400).json({ success: false, message: "Please select a valid website package." });
        }

        const allowedTypes = [
            "Restaurant / Cafe",
            "Medical Store Management",
            "Grocery Shop",
            "Business Website",
            "Personal / Portfolio Website",
            "E-commerce Website",
            "Other"
        ];

        if (
            typeof brandName !== "string" || !brandName.trim() || brandName.trim().length > 100 ||
            !allowedTypes.includes(websiteType) ||
            typeof mobile !== "string" || !/^[0-9+()\-\s]{8,20}$/.test(mobile.trim()) ||
            typeof details !== "string" || details.length > 1500
        ) {
            return res.status(400).json({ success: false, message: "Please provide valid website request details." });
        }

        const order = await razorpay.orders.create({
            amount: selectedPackage.amount * 100,
            currency: "INR",
            receipt: `ws_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
            notes: {
                purpose: "Website Studio request fee",
                userUid: user.uid
            }
        });

        // Store request details server-side until payment verification
        const pendingNow = Date.now();

        await websiteStudioFirestoreREST.set(
            "websiteStudioPendingWebsiteRequests",
            order.id,
            {
                orderId: order.id,
                userUid: user.uid,
                userName: user.displayName || "",
                userEmail: user.email || "",
                brandName: brandName.trim(),
                websiteType,
                mobile: mobile.trim(),
                details: details.trim(),
                packageId,
                packageName: selectedPackage.name,
                amount: selectedPackage.amount,
                currency: "INR",
                status: "Created",
                createdAt: pendingNow,
                updatedAt: pendingNow
            }
        );

        return res.json({
            success: true,
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            keyId: RAZORPAY_KEY_ID,
            customer: {
                name: user.displayName || "",
                email: user.email || "",
                contact: mobile.trim()
            }
        });
    } catch (error) {
        console.error("Website Studio payment order error:", error);
        return res.status(500).json({ success: false, message: "Unable to start payment." });
    }
});


app.post("/api/website-studio/negotiated-offers/create-payment-order", async (req, res) => {
    let acquiredLockId = null;

    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

        if (!token || !websiteStudioAuth || !razorpay || !RAZORPAY_KEY_SECRET) {
            return res.status(401).json({
                success: false,
                message: "Authentication or payment setup unavailable."
            });
        }

        const decoded = await websiteStudioAuth.verifyIdToken(token);
        const user = await websiteStudioAuth.getUser(decoded.uid);

        const { offerId, brandName, websiteType, mobile, details } = req.body || {};

        if (
            typeof offerId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(offerId) ||
            typeof brandName !== "string" ||
            !brandName.trim() ||
            brandName.trim().length > 100 ||
            typeof websiteType !== "string" ||
            typeof mobile !== "string" ||
            !/^[0-9+()\-\s]{8,20}$/.test(mobile.trim()) ||
            typeof details !== "string" ||
            details.length > 1500
        ) {
            return res.status(400).json({
                success: false,
                message: "Please provide valid offer and website request details."
            });
        }

        const allowedTypes = [
            "Restaurant / Cafe",
            "Medical Store Management",
            "Grocery Shop",
            "Business Website",
            "Personal / Portfolio Website",
            "E-commerce Website",
            "Other"
        ];

        if (!allowedTypes.includes(websiteType)) {
            return res.status(400).json({
                success: false,
                message: "Please select a valid website type."
            });
        }

        const offerResult = await websiteStudioFirestoreREST.get(
            "websiteStudioNegotiatedOffers",
            offerId
        );

        if (
            !offerResult.exists ||
            offerResult.data.userUid !== user.uid ||
            !Number.isSafeInteger(offerResult.data.amount) ||
            offerResult.data.amount < 1 ||
            offerResult.data.amount > 1000000 ||
            offerResult.data.currency !== "INR" ||
            !["Pending", "Processing"].includes(offerResult.data.status)
        ) {
            return res.status(404).json({
                success: false,
                message: "Negotiated offer is invalid or unavailable."
            });
        }

        // RECOVERY: Reuse the existing Razorpay order for Processing offers.
        if (offerResult.data.status === "Processing") {
            const existingOrderId = offerResult.data.paymentOrderId;

            if (!existingOrderId) {
                return res.status(409).json({
                    success: false,
                    message: "Existing checkout could not be recovered. Please contact support."
                });
            }

            const existingPending = await websiteStudioFirestoreREST.get(
                "websiteStudioPendingNegotiatedRequests",
                existingOrderId
            );

            if (
                !existingPending.exists ||
                existingPending.data.userUid !== user.uid ||
                existingPending.data.offerId !== offerId ||
                existingPending.data.amount !== offerResult.data.amount ||
                existingPending.data.currency !== "INR" ||
                !["Created", "Paid"].includes(existingPending.data.status)
            ) {
                return res.status(409).json({
                    success: false,
                    message: "Existing payment details could not be verified. Please contact support."
                });
            }

            const existingOrder = await razorpay.orders.fetch(existingOrderId);

            if (
                existingOrder.id !== existingOrderId ||
                existingOrder.amount !== offerResult.data.amount * 100 ||
                existingOrder.currency !== "INR" ||
                existingOrder.notes?.userUid !== user.uid ||
                existingOrder.notes?.offerId !== offerId
            ) {
                return res.status(409).json({
                    success: false,
                    message: "Existing payment order verification failed. Please contact support."
                });
            }

            const paymentList = await razorpay.orders.fetchPayments(existingOrderId);
            const capturedPayment = (paymentList.items || []).find(payment =>
                payment.order_id === existingOrderId &&
                payment.status === "captured" &&
                payment.amount === offerResult.data.amount * 100 &&
                payment.currency === "INR"
            );

            if (capturedPayment) {
                return res.json({
                    success: true,
                    paymentCaptured: true,
                    orderId: existingOrderId,
                    paymentId: capturedPayment.id,
                    amount: existingOrder.amount,
                    currency: existingOrder.currency,
                    keyId: RAZORPAY_KEY_ID,
                    customer: {
                        name: user.displayName || "",
                        email: user.email || "",
                        contact: existingPending.data.mobile || ""
                    }
                });
            }

            if (
                ["created", "attempted"].includes(existingOrder.status) &&
                ["Created", "Paid"].includes(existingPending.data.status)
            ) {
                return res.json({
                    success: true,
                    reusedOrder: true,
                    orderId: existingOrderId,
                    amount: existingOrder.amount,
                    currency: existingOrder.currency,
                    keyId: RAZORPAY_KEY_ID,
                    customer: {
                        name: existingPending.data.userName || user.displayName || "",
                        email: existingPending.data.userEmail || user.email || "",
                        contact: existingPending.data.mobile || ""
                    }
                });
            }

            return res.status(409).json({
                success: false,
                message: "The previous payment is not confirmed as retryable. Please contact support before trying again."
            });
        }

        const now = Date.now();
        const lockCollection = "websiteStudioNegotiatedOrderLocks";
        const lockResult = await websiteStudioFirestoreREST.get(
            lockCollection,
            offerId
        );

        if (lockResult.exists) {
            if (Number(lockResult.data.expiresAt || 0) > now) {
                return res.status(409).json({
                    success: false,
                    message: "A checkout is already being created for this offer. Please try again shortly."
                });
            }

            await websiteStudioFirestoreREST.remove(lockCollection, offerId);
        }

        try {
            await websiteStudioFirestoreREST.create(
                lockCollection,
                offerId,
                {
                    userUid: user.uid,
                    status: "Creating",
                    createdAt: now,
                    expiresAt: now + 15 * 60 * 1000
                }
            );
            acquiredLockId = offerId;
        } catch (lockError) {
            if (lockError.response?.status === 409) {
                return res.status(409).json({
                    success: false,
                    message: "Checkout is already being created. Please try again."
                });
            }
            throw lockError;
        }

        const amount = offerResult.data.amount;

        const order = await razorpay.orders.create({
            amount: amount * 100,
            currency: "INR",
            receipt: "wsn_" + crypto.randomUUID().replace(/-/g, "").slice(0, 20),
            notes: {
                purpose: "Website Studio negotiated website request",
                userUid: user.uid,
                offerId
            }
        });

        const pendingNow = Date.now();

        await websiteStudioFirestoreREST.create(
            "websiteStudioPendingNegotiatedRequests",
            order.id,
            {
                userUid: user.uid,
                userName: user.displayName || offerResult.data.userName || "",
                userEmail: user.email || offerResult.data.userEmail || "",
                offerId,
                brandName: brandName.trim(),
                websiteType,
                mobile: mobile.trim(),
                details: details.trim(),
                amount,
                currency: "INR",
                status: "Created",
                createdAt: pendingNow,
                updatedAt: pendingNow
            }
        );

        await websiteStudioFirestoreREST.update(
            "websiteStudioNegotiatedOffers",
            offerId,
            {
                status: "Processing",
                paymentOrderId: order.id,
                updatedAt: pendingNow
            }
        );

        await websiteStudioFirestoreREST.update(
            lockCollection,
            offerId,
            {
                status: "Created",
                orderId: order.id,
                expiresAt: pendingNow + 15 * 60 * 1000
            }
        );

        acquiredLockId = null;

        return res.json({
            success: true,
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            keyId: RAZORPAY_KEY_ID,
            customer: {
                name: user.displayName || "",
                email: user.email || "",
                contact: mobile.trim()
            }
        });

    } catch (error) {
        if (acquiredLockId) {
            try {
                await websiteStudioFirestoreREST.remove(
                    "websiteStudioNegotiatedOrderLocks",
                    acquiredLockId
                );
            } catch (cleanupError) {
                console.error("Negotiated checkout lock cleanup error:", cleanupError.message);
            }
        }

        console.error("Negotiated payment order error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to start negotiated payment."
        });
    }
});

app.post("/api/website-studio/verify-payment", async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

        if (!token || !websiteStudioAuth || !razorpay || !RAZORPAY_KEY_SECRET) {
            return res.status(401).json({ success: false, message: "Authentication or payment verification unavailable." });
        }

        const decoded = await websiteStudioAuth.verifyIdToken(token);
        const user = await websiteStudioAuth.getUser(decoded.uid);

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            termsAccepted,
            termsVersion,
            termsAcceptedAt
        } = req.body || {};

        if (
            termsAccepted !== true ||
            termsVersion !== "website-studio-terms-2026-12-01" ||
            typeof termsAcceptedAt !== "string" ||
            !Number.isFinite(Date.parse(termsAcceptedAt))
        ) {
            return res.status(400).json({ success: false, message: "Terms & Conditions acceptance is required." });
        }

        if (
            typeof razorpay_order_id !== "string" ||
            typeof razorpay_payment_id !== "string" ||
            (razorpay_signature !== undefined &&
                typeof razorpay_signature !== "string") ||
            !razorpay_order_id ||
            !razorpay_payment_id ||
            (razorpay_signature !== undefined && !razorpay_signature)
        ) {
            return res.status(400).json({ success: false, message: "Invalid payment response." });
        }

        // Load original request details saved server-side at order creation
        const pendingResult = await websiteStudioFirestoreREST.get(
            "websiteStudioPendingWebsiteRequests",
            razorpay_order_id
        );

        if (
            !pendingResult.exists ||
            pendingResult.data.userUid !== user.uid ||
            !["Created", "Paid"].includes(pendingResult.data.status) ||
            pendingResult.data.amount !== WEBSITE_STUDIO_PACKAGES[pendingResult.data.packageId]?.amount ||
            pendingResult.data.currency !== "INR"
        ) {
            return res.status(403).json({ success: false, message: "Payment order is invalid or unavailable." });
        }

        const pendingRequest = pendingResult.data;
        const selectedPackage = WEBSITE_STUDIO_PACKAGES[pendingRequest.packageId];

        if (!selectedPackage || pendingRequest.packageName !== selectedPackage.name) {
            return res.status(400).json({ success: false, message: "Website package verification failed." });
        }

        // Verify the Razorpay order
        const razorpayOrder = await razorpay.orders.fetch(razorpay_order_id);

        if (
            razorpayOrder.id !== razorpay_order_id ||
            razorpayOrder.amount !== selectedPackage.amount * 100 ||
            razorpayOrder.currency !== "INR" ||
            razorpayOrder.notes?.userUid !== user.uid
        ) {
            return res.status(400).json({ success: false, message: "Payment order verification failed." });
        }

        // Verify payment signature
        const expectedSignature = require("crypto")
            .createHmac("sha256", RAZORPAY_KEY_SECRET)
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest("hex");

        const signatureBuffer = Buffer.from(expectedSignature);
        const providedBuffer = Buffer.from(razorpay_signature);

        if (
            signatureBuffer.length !== providedBuffer.length ||
            !require("crypto").timingSafeEqual(signatureBuffer, providedBuffer)
        ) {
            return res.status(400).json({ success: false, message: "Payment signature verification failed." });
        }

        // Confirm the payment is actually captured for this order
        const payment = await razorpay.payments.fetch(razorpay_payment_id);

        if (
            payment.order_id !== razorpay_order_id ||
            payment.status !== "captured" ||
            payment.amount !== selectedPackage.amount * 100 ||
            payment.currency !== "INR"
        ) {
            return res.status(400).json({ success: false, message: "Payment is not confirmed or amount is incorrect." });
        }

        // Deterministic request ID: one payment can only map to one request ID
        const paymentHash = require("crypto")
            .createHash("sha256")
            .update(razorpay_payment_id)
            .digest("hex")
            .slice(0, 24)
            .toUpperCase();

        const requestId = `WS-${paymentHash}`;
        const now = Date.now();

        const requestData = {
            requestId,
            userUid: user.uid,
            userName: pendingRequest.userName || user.displayName || "",
            userEmail: pendingRequest.userEmail || user.email || "",
            brandName: pendingRequest.brandName,
            websiteType: pendingRequest.websiteType,
            mobile: pendingRequest.mobile,
            details: pendingRequest.details,
            packageId: pendingRequest.packageId,
            packageName: selectedPackage.name,
            status: "Pending",
            paymentId: razorpay_payment_id,
            paymentOrderId: razorpay_order_id,
            paymentAmount: selectedPackage.amount,
            paymentStatus: "Paid",
            termsAccepted: true,
            termsVersion: "website-studio-terms-2026-12-01",
            termsAcceptedAt: Date.parse(termsAcceptedAt),
            createdAt: now,
            updatedAt: now
        };

        // Create-only write prevents a duplicate request. On retry/race, recover
        // the existing request instead of overwriting its status or other fields.
        let existingRequest = await websiteStudioFirestoreREST.get(
            "websiteStudioWebsiteRequests",
            requestId
        );

        if (!existingRequest.exists) {
            try {
                await websiteStudioFirestoreREST.create(
                    "websiteStudioWebsiteRequests",
                    requestId,
                    requestData
                );
            } catch (createError) {
                if (createError.response?.status !== 409) {
                    throw createError;
                }
            }

            existingRequest = await websiteStudioFirestoreREST.get(
                "websiteStudioWebsiteRequests",
                requestId
            );
        }

        if (
            !existingRequest.exists ||
            existingRequest.data.userUid !== user.uid ||
            existingRequest.data.paymentId !== razorpay_payment_id ||
            existingRequest.data.paymentOrderId !== razorpay_order_id
        ) {
            return res.status(409).json({
                success: false,
                message: "Payment request conflict. Please contact support."
            });
        }

        // Reconcile the pending order even if the request was recovered on retry
        if (
            pendingRequest.status !== "Paid" ||
            pendingRequest.requestId !== requestId ||
            pendingRequest.paymentId !== razorpay_payment_id
        ) {
            await websiteStudioFirestoreREST.update(
                "websiteStudioPendingWebsiteRequests",
                razorpay_order_id,
                {
                    status: "Paid",
                    paymentId: razorpay_payment_id,
                    requestId,
                    updatedAt: now
                }
            );
        }


        await sendWebsiteStudioPaymentInvoice({
            requestId,
            paymentId: razorpay_payment_id,
            orderId: razorpay_order_id,
            paidAt: payment.created_at
                ? payment.created_at * 1000
                : now,
            customerName: requestData.userName,
            email: requestData.userEmail,
            mobile: requestData.mobile,
            brandName: requestData.brandName,
            websiteType: requestData.websiteType,
            packageName: requestData.packageName,
            amount: requestData.paymentAmount
        });

        return res.json({
            success: true,
            requestId,
            status: existingRequest.data.status || "Pending",
            message: "Payment verified and website request confirmed."
        });
    } catch (error) {
        console.error("Website Studio payment verification error:", error);
        return res.status(500).json({
            success: false,
            message: "Payment verification failed. If money was deducted, contact support."
        });
    }
});


app.post("/api/website-studio/negotiated-offers/verify-payment", async (req, res) => {
    try {
        const authHeader = req.headers.authorization || "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

        if (!token || !websiteStudioAuth || !razorpay || !RAZORPAY_KEY_SECRET) {
            return res.status(401).json({
                success: false,
                message: "Authentication or payment verification unavailable."
            });
        }

        const decoded = await websiteStudioAuth.verifyIdToken(token);
        const user = await websiteStudioAuth.getUser(decoded.uid);

        const {
            offerId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            termsAccepted,
            termsVersion,
            termsAcceptedAt
        } = req.body || {};

        if (
            termsAccepted !== true ||
            termsVersion !== "website-studio-terms-2026-12-01" ||
            typeof termsAcceptedAt !== "string" ||
            !Number.isFinite(Date.parse(termsAcceptedAt))
        ) {
            return res.status(400).json({
                success: false,
                message: "Terms & Conditions acceptance is required."
            });
        }

        if (
            typeof offerId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(offerId) ||
            typeof razorpay_order_id !== "string" ||
            typeof razorpay_payment_id !== "string" ||
            (razorpay_signature !== undefined && typeof razorpay_signature !== "string") ||
            !razorpay_order_id ||
            !razorpay_payment_id
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid payment response."
            });
        }

        const pendingResult = await websiteStudioFirestoreREST.get(
            "websiteStudioPendingNegotiatedRequests",
            razorpay_order_id
        );

        if (
            !pendingResult.exists ||
            pendingResult.data.userUid !== user.uid ||
            pendingResult.data.offerId !== offerId ||
            !["Created", "Paid"].includes(pendingResult.data.status) ||
            !Number.isSafeInteger(pendingResult.data.amount) ||
            pendingResult.data.amount < 1 ||
            pendingResult.data.currency !== "INR"
        ) {
            return res.status(403).json({
                success: false,
                message: "Negotiated payment order is invalid or unavailable."
            });
        }

        const pendingRequest = pendingResult.data;

        const offerResult = await websiteStudioFirestoreREST.get(
            "websiteStudioNegotiatedOffers",
            offerId
        );

        if (
            !offerResult.exists ||
            offerResult.data.userUid !== user.uid ||
            offerResult.data.amount !== pendingRequest.amount ||
            !["Processing", "Paid"].includes(offerResult.data.status) ||
            offerResult.data.paymentOrderId !== razorpay_order_id
        ) {
            return res.status(403).json({
                success: false,
                message: "Negotiated offer verification failed."
            });
        }

        const razorpayOrder = await razorpay.orders.fetch(razorpay_order_id);

        if (
            razorpayOrder.id !== razorpay_order_id ||
            razorpayOrder.amount !== pendingRequest.amount * 100 ||
            razorpayOrder.currency !== "INR" ||
            razorpayOrder.notes?.userUid !== user.uid ||
            razorpayOrder.notes?.offerId !== offerId
        ) {
            return res.status(400).json({
                success: false,
                message: "Payment order verification failed."
            });
        }

        // Standard checkout callback: verify Razorpay HMAC signature.
        if (razorpay_signature) {
            const expectedSignature = crypto
                .createHmac("sha256", RAZORPAY_KEY_SECRET)
                .update(razorpay_order_id + "|" + razorpay_payment_id)
                .digest("hex");

            const signatureBuffer = Buffer.from(expectedSignature);
            const providedBuffer = Buffer.from(razorpay_signature);

            if (
                signatureBuffer.length !== providedBuffer.length ||
                !crypto.timingSafeEqual(signatureBuffer, providedBuffer)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Payment signature verification failed."
                });
            }
        } else {
            // Recovery callback: independently confirm the captured payment with Razorpay.
            const paymentList = await razorpay.orders.fetchPayments(razorpay_order_id);

            const confirmedPayment = (paymentList.items || []).find(item =>
                item.id === razorpay_payment_id &&
                item.order_id === razorpay_order_id &&
                item.status === "captured" &&
                item.amount === pendingRequest.amount * 100 &&
                item.currency === "INR"
            );

            if (!confirmedPayment) {
                return res.status(400).json({
                    success: false,
                    message: "Razorpay has not confirmed this payment as captured."
                });
            }
        }

        const payment = await razorpay.payments.fetch(razorpay_payment_id);

        if (
            payment.order_id !== razorpay_order_id ||
            payment.status !== "captured" ||
            payment.amount !== pendingRequest.amount * 100 ||
            payment.currency !== "INR"
        ) {
            return res.status(400).json({
                success: false,
                message: "Payment is not confirmed or amount is incorrect."
            });
        }

        const paymentHash = crypto
            .createHash("sha256")
            .update(razorpay_payment_id)
            .digest("hex")
            .slice(0, 24)
            .toUpperCase();

        const requestId = "WSN-" + paymentHash;
        const now = Date.now();

        const requestData = {
            requestId,
            userUid: user.uid,
            userName: pendingRequest.userName || user.displayName || "",
            userEmail: pendingRequest.userEmail || user.email || "",
            brandName: pendingRequest.brandName,
            websiteType: pendingRequest.websiteType,
            mobile: pendingRequest.mobile,
            details: pendingRequest.details,
            packageId: "negotiated",
            packageName: "Negotiated Website",
            negotiatedOfferId: offerId,
            status: "Pending",
            paymentId: razorpay_payment_id,
            paymentOrderId: razorpay_order_id,
            paymentAmount: pendingRequest.amount,
            paymentStatus: "Paid",
            termsAccepted: true,
            termsVersion: "website-studio-terms-2026-12-01",
            termsAcceptedAt: Date.parse(termsAcceptedAt),
            createdAt: now,
            updatedAt: now
        };

        let existingRequest = await websiteStudioFirestoreREST.get(
            "websiteStudioWebsiteRequests",
            requestId
        );

        if (!existingRequest.exists) {
            try {
                await websiteStudioFirestoreREST.create(
                    "websiteStudioWebsiteRequests",
                    requestId,
                    requestData
                );
            } catch (createError) {
                if (createError.response?.status !== 409) {
                    throw createError;
                }
            }

            existingRequest = await websiteStudioFirestoreREST.get(
                "websiteStudioWebsiteRequests",
                requestId
            );
        }

        if (
            !existingRequest.exists ||
            existingRequest.data.userUid !== user.uid ||
            existingRequest.data.paymentId !== razorpay_payment_id ||
            existingRequest.data.paymentOrderId !== razorpay_order_id ||
            existingRequest.data.negotiatedOfferId !== offerId
        ) {
            return res.status(409).json({
                success: false,
                message: "Payment request conflict. Please contact support."
            });
        }

        await websiteStudioFirestoreREST.update(
            "websiteStudioPendingNegotiatedRequests",
            razorpay_order_id,
            {
                status: "Paid",
                paymentId: razorpay_payment_id,
                requestId,
                updatedAt: now
            }
        );

        await websiteStudioFirestoreREST.update(
            "websiteStudioNegotiatedOffers",
            offerId,
            {
                status: "Paid",
                paymentId: razorpay_payment_id,
                requestId,
                updatedAt: now
            }
        );

        const lockResult = await websiteStudioFirestoreREST.get(
            "websiteStudioNegotiatedOrderLocks",
            offerId
        );

        if (lockResult.exists) {
            await websiteStudioFirestoreREST.update(
                "websiteStudioNegotiatedOrderLocks",
                offerId,
                {
                    status: "Paid",
                    paymentId: razorpay_payment_id,
                    requestId,
                    updatedAt: now
                }
            );
        }


        await sendWebsiteStudioPaymentInvoice({
            requestId,
            paymentId: razorpay_payment_id,
            orderId: razorpay_order_id,
            paidAt: payment.created_at
                ? payment.created_at * 1000
                : now,
            customerName: requestData.userName,
            email: requestData.userEmail,
            mobile: requestData.mobile,
            brandName: requestData.brandName,
            websiteType: requestData.websiteType,
            packageName: requestData.packageName,
            amount: requestData.paymentAmount
        });

        return res.json({
            success: true,
            requestId,
            status: existingRequest.data.status || "Pending",
            paymentStatus: "PAID / CLOSED",
            message: "Negotiated payment verified and website request confirmed."
        });

    } catch (error) {
        console.error("Negotiated payment verification error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Payment verification failed. If money was deducted, contact support."
        });
    }
});

// PASSWORD RESET OTP REQUEST
app.post(
    "/api/website-studio/password-reset/request",
    websitePasswordResetRequestLimiter,
    async (req, res) => {
        try {
            if (!websiteStudioAuth || !websiteStudioFirestoreREST || !resendVerified) {
                return res.status(503).json({
                    message: "Password reset service is unavailable."
                });
            }

            const email = normalizeWebsiteEmail(req.body.email);

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({
                    message: "Enter a valid email address."
                });
            }

            const genericMessage =
                "If an account exists for this email, a reset OTP will be sent.";

            let userRecord;

            try {
                userRecord = await websiteStudioAuth.getUserByEmail(email);
            } catch (error) {
                if (error.code === "auth/user-not-found") {
                    return res.status(200).json({ message: genericMessage });
                }
                throw error;
            }

            if (!userRecord.emailVerified) {
                return res.status(200).json({ message: genericMessage });
            }

            const existing = await websiteStudioFirestoreREST.get(
                WEBSITE_PASSWORD_RESET_COLLECTION,
                userRecord.uid
            );

            if (
                existing.exists &&
                Date.now() - (existing.data.lastSentAt || 0) < 60 * 1000
            ) {
                return res.status(429).json({
                    message: "Please wait 60 seconds before requesting another OTP."
                });
            }

            const otp = generateWebsiteOTP();
            const now = Date.now();
            const otpHash = await bcrypt.hash(otp, 10);

            await websiteStudioFirestoreREST.set(
                WEBSITE_PASSWORD_RESET_COLLECTION,
                userRecord.uid,
                {
                    uid: userRecord.uid,
                    email,
                    otpHash,
                    attempts: 0,
                    verified: false,
                    verifiedAt: 0,
                    createdAt: now,
                    lastSentAt: now,
                    expiresAt: now + 5 * 60 * 1000
                }
            );

            try {
                await sendEmail({
                    to: email,
                    subject: "MedZoneX Website Studio Password Reset OTP",
                    html: websiteOTPEmailHTML(
                        userRecord.displayName || "User",
                        otp
                    )
                });
            } catch (emailError) {
                await websiteStudioFirestoreREST.remove(
                    WEBSITE_PASSWORD_RESET_COLLECTION,
                    userRecord.uid
                ).catch(() => {});

                console.error(
                    "Password reset OTP email failed:",
                    emailError.message
                );

                return res.status(502).json({
                    message: "Unable to send reset OTP. Please try again."
                });
            }

            return res.status(200).json({ message: genericMessage });

        } catch (error) {
            console.error(
                "Website Studio password reset request error:",
                error.message
            );

            return res.status(500).json({
                message: "Unable to process password reset request."
            });
        }
    }
);


// PASSWORD RESET OTP VERIFICATION
app.post(
    "/api/website-studio/password-reset/verify",
    websitePasswordResetLimiter,
    async (req, res) => {
        try {
            if (!websiteStudioAuth || !websiteStudioFirestoreREST) {
                return res.status(503).json({
                    message: "Password reset service is unavailable."
                });
            }

            const email = normalizeWebsiteEmail(req.body.email);
            const otp = String(req.body.otp || "").trim();

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({
                    message: "Enter a valid email address."
                });
            }

            if (!/^\d{6}$/.test(otp)) {
                return res.status(400).json({
                    message: "Enter a valid 6-digit OTP."
                });
            }

            let userRecord;

            try {
                userRecord = await websiteStudioAuth.getUserByEmail(email);
            } catch (error) {
                if (error.code === "auth/user-not-found") {
                    return res.status(400).json({
                        message: "Invalid or expired OTP. Request a new OTP."
                    });
                }
                throw error;
            }

            if (!userRecord.emailVerified) {
                return res.status(400).json({
                    message: "Invalid or expired OTP. Request a new OTP."
                });
            }

            const reset = await websiteStudioFirestoreREST.get(
                WEBSITE_PASSWORD_RESET_COLLECTION,
                userRecord.uid
            );

            if (!reset.exists || reset.data.email !== email) {
                return res.status(400).json({
                    message: "OTP not found. Please request a new OTP."
                });
            }

            const record = reset.data;
            const now = Date.now();

            if (record.verified === true) {
                return res.status(200).json({
                    success: true,
                    message: "OTP already verified. Set your new password."
                });
            }

            if (now > Number(record.expiresAt || 0)) {
                await websiteStudioFirestoreREST.remove(
                    WEBSITE_PASSWORD_RESET_COLLECTION,
                    userRecord.uid
                );

                return res.status(400).json({
                    message: "OTP expired. Please request a new OTP."
                });
            }

            if ((record.attempts || 0) >= 5 || !record.otpHash) {
                return res.status(429).json({
                    message: "Too many incorrect attempts. Request a new OTP."
                });
            }

            const validOTP = await bcrypt.compare(otp, record.otpHash);

            if (!validOTP) {
                const attempts = (record.attempts || 0) + 1;

                if (attempts >= 5) {
                    await websiteStudioFirestoreREST.remove(
                        WEBSITE_PASSWORD_RESET_COLLECTION,
                        userRecord.uid
                    );

                    return res.status(429).json({
                        message: "5 incorrect attempts. Please request a new OTP."
                    });
                }

                await websiteStudioFirestoreREST.update(
                    WEBSITE_PASSWORD_RESET_COLLECTION,
                    userRecord.uid,
                    { attempts }
                );

                return res.status(400).json({
                    message: `Incorrect OTP. ${5 - attempts} attempts remaining.`
                });
            }

            await websiteStudioFirestoreREST.update(
                WEBSITE_PASSWORD_RESET_COLLECTION,
                userRecord.uid,
                {
                    verified: true,
                    verifiedAt: now,
                    otpHash: "",
                    attempts: 0
                }
            );

            return res.status(200).json({
                success: true,
                message: "OTP verified successfully. Set your new password."
            });

        } catch (error) {
            console.error(
                "Website Studio password reset OTP verification error:",
                error.message
            );

            return res.status(500).json({
                message: "Unable to verify OTP. Please try again."
            });
        }
    }
);


// PASSWORD RESET CONFIRMATION — VERIFIED OTP REQUIRED
app.post(
    "/api/website-studio/password-reset/confirm",
    websitePasswordResetLimiter,
    async (req, res) => {
        try {
            if (!websiteStudioAuth || !websiteStudioFirestoreREST) {
                return res.status(503).json({
                    message: "Password reset service is unavailable."
                });
            }

            const email = normalizeWebsiteEmail(req.body.email);
            const newPassword = String(req.body.newPassword || "");

            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({
                    message: "Enter a valid email address."
                });
            }

            if (newPassword.length < 8) {
                return res.status(400).json({
                    message: "Password must be at least 8 characters."
                });
            }

            let userRecord;

            try {
                userRecord = await websiteStudioAuth.getUserByEmail(email);
            } catch (error) {
                if (error.code === "auth/user-not-found") {
                    return res.status(400).json({
                        message: "Password reset verification expired. Request a new OTP."
                    });
                }
                throw error;
            }

            const reset = await websiteStudioFirestoreREST.get(
                WEBSITE_PASSWORD_RESET_COLLECTION,
                userRecord.uid
            );

            if (!reset.exists || reset.data.email !== email) {
                return res.status(400).json({
                    message: "Please verify your OTP before resetting the password."
                });
            }

            const record = reset.data;
            const verifiedAt = Number(record.verifiedAt || 0);

            if (
                record.verified !== true ||
                !verifiedAt ||
                Date.now() - verifiedAt > 10 * 60 * 1000
            ) {
                await websiteStudioFirestoreREST.remove(
                    WEBSITE_PASSWORD_RESET_COLLECTION,
                    userRecord.uid
                );

                return res.status(400).json({
                    message: "OTP verification expired. Please request a new OTP."
                });
            }

            await websiteStudioAuth.updateUser(userRecord.uid, {
                password: newPassword
            });

            await websiteStudioFirestoreREST.remove(
                WEBSITE_PASSWORD_RESET_COLLECTION,
                userRecord.uid
            );

            return res.status(200).json({
                success: true,
                message: "Password reset successful. You can now login."
            });

        } catch (error) {
            console.error(
                "Website Studio password reset confirmation error:",
                error.message
            );

            return res.status(500).json({
                message: "Unable to reset password. Please try again."
            });
        }
    }
);




// VERIFY OTP
app.post(
    "/api/website-studio/verify-otp",
    websiteVerifyLimiter,
    async (req, res) => {
        try {
            if (!websiteStudioFirestoreREST) {
                return res.status(503).json({
                    message: "Website Studio service is unavailable."
                });
            }

            const email = normalizeWebsiteEmail(req.body.email);
            const otp = String(req.body.otp || "").trim();

            if (!email || !/^\d{6}$/.test(otp)) {
                return res.status(400).json({
                    message: "Enter your email and valid 6-digit OTP."
                });
            }

            const pendingId = crypto
                .createHash("sha256")
                .update(email)
                .digest("hex");

            const result = await websiteStudioFirestoreREST.get(
                WEBSITE_OTP_COLLECTION,
                pendingId
            );

            if (!result.exists) {
                return res.status(400).json({
                    message: "OTP request not found. Please sign up again."
                });
            }

            const pending = result.data;
            const now = Date.now();

            if (pending.verified) {
                return res.status(200).json({
                    message: "Email already verified. You can create your account."
                });
            }

            if (pending.lockedUntil && now < pending.lockedUntil) {
                const remaining = Math.ceil((pending.lockedUntil - now) / 1000);
                return res.status(429).json({
                    message: `Verification locked. Try again in ${remaining} seconds.`
                });
            }

            if (now > pending.expiresAt) {
                await websiteStudioFirestoreREST.remove(
                    WEBSITE_OTP_COLLECTION,
                    pendingId
                );
                return res.status(400).json({
                    message: "OTP expired. Please request a new OTP."
                });
            }

            if (!pending.otpHash) {
                return res.status(400).json({
                    message: "OTP is no longer valid. Please request a new OTP."
                });
            }

            const validOTP = await bcrypt.compare(otp, pending.otpHash);

            if (!validOTP) {
                const attempts = (pending.attempts || 0) + 1;

                if (attempts >= 3) {
                    await websiteStudioFirestoreREST.update(
                        WEBSITE_OTP_COLLECTION,
                        pendingId,
                        {
                            attempts,
                            otpHash: "",
                            lockedUntil: now + 2 * 60 * 1000
                        }
                    );

                    return res.status(429).json({
                        message: "3 incorrect attempts. Verification locked for 2 minutes. Request a new OTP after lock expires."
                    });
                }

                await websiteStudioFirestoreREST.update(
                    WEBSITE_OTP_COLLECTION,
                    pendingId,
                    { attempts }
                );

                return res.status(400).json({
                    message: `Incorrect OTP. ${3 - attempts} attempts remaining.`
                });
            }

            await websiteStudioFirestoreREST.update(
                WEBSITE_OTP_COLLECTION,
                pendingId,
                {
                    verified: true,
                    verifiedAt: now,
                    otpHash: "",
                    attempts: 0,
                    lockedUntil: 0
                }
            );

            return res.status(200).json({
                message: "Email verified successfully. You can now create your account."
            });

        } catch (error) {
            console.error("Website Studio OTP verification error:", error.message);
            return res.status(500).json({
                message: "Unable to verify OTP. Please try again."
            });
        }
    }
);

// CREATE ACCOUNT — AFTER OTP VERIFICATION
app.post(
    "/api/website-studio/create-account",
    websiteSignupLimiter,
    async (req, res) => {
        try {
            if (!websiteStudioAuth || !websiteStudioFirestoreREST) {
                return res.status(503).json({
                    message: "Website Studio service is unavailable."
                });
            }

            const email = normalizeWebsiteEmail(req.body.email);
            const password = String(req.body.password || "");

            if (!email || !password) {
                return res.status(400).json({
                    message: "Email and password are required."
                });
            }

            const pendingId = crypto
                .createHash("sha256")
                .update(email)
                .digest("hex");

            const result = await websiteStudioFirestoreREST.get(
                WEBSITE_OTP_COLLECTION,
                pendingId
            );

            if (!result.exists || !result.data.verified) {
                return res.status(403).json({
                    message: "Please verify your email OTP before creating your account."
                });
            }

            const pending = result.data;

            const passwordMatches = await bcrypt.compare(
                password,
                pending.passwordHash
            );

            if (!passwordMatches) {
                return res.status(400).json({
                    message: "Password does not match signup details. Please enter your original password."
                });
            }

            try {
                await websiteStudioAuth.getUserByEmail(email);

                return res.status(409).json({
                    message: "An account with this email already exists. Please login."
                });
            } catch (error) {
                if (error.code !== "auth/user-not-found") {
                    throw error;
                }
            }

            const userRecord = await websiteStudioAuth.createUser({
                email,
                password,
                displayName: pending.name,
                emailVerified: true
            });

            try {
                await websiteStudioFirestoreREST.set(
                    WEBSITE_USERS_COLLECTION,
                    userRecord.uid,
                    {
                        uid: userRecord.uid,
                        name: pending.name,
                        mobile: pending.mobile,
                        email,
                        emailVerified: true,
                        privacyAccepted: pending.privacyAccepted,
                        termsAccepted: pending.termsAccepted,
                        privacyPolicyVersion: pending.privacyPolicyVersion,
                        termsVersion: pending.termsVersion,
                        consentAcceptedAt: pending.consentAcceptedAt,
                        createdAt: Date.now()
                    }
                );
            } catch (profileError) {
                await websiteStudioAuth.deleteUser(userRecord.uid).catch(() => {});
                throw profileError;
            }

            await websiteStudioFirestoreREST.remove(
                WEBSITE_OTP_COLLECTION,
                pendingId
            );

            return res.status(201).json({
                message: "Account created successfully.",
                uid: userRecord.uid
            });

        } catch (error) {
            console.error("Website Studio create account error:", error.message);
            return res.status(500).json({
                message: "Unable to create account. Please try again."
            });
        }
    }
);

// RESEND OTP
app.post(
    "/api/website-studio/resend-otp",
    websiteResendLimiter,
    async (req, res) => {
        try {
            if (!websiteStudioFirestoreREST || !resendVerified) {
                return res.status(503).json({
                    message: "Website Studio email service is unavailable."
                });
            }

            const email = normalizeWebsiteEmail(req.body.email);

            if (!email) {
                return res.status(400).json({
                    message: "Enter a valid email address."
                });
            }

            const pendingId = crypto
                .createHash("sha256")
                .update(email)
                .digest("hex");

            const result = await websiteStudioFirestoreREST.get(
                WEBSITE_OTP_COLLECTION,
                pendingId
            );

            if (!result.exists) {
                return res.status(404).json({
                    message: "Signup request not found. Please sign up again."
                });
            }

            const pending = result.data;
            const now = Date.now();

            if (pending.verified) {
                return res.status(400).json({
                    message: "Email is already verified. Please create your account."
                });
            }

            if (pending.lockedUntil && now < pending.lockedUntil) {
                const remaining = Math.ceil((pending.lockedUntil - now) / 1000);
                return res.status(429).json({
                    message: `Please wait ${remaining} seconds before requesting a new OTP.`
                });
            }

            if (pending.resendCount >= 4) {
                return res.status(429).json({
                    message: "Maximum resend limit reached. Please start signup again later."
                });
            }

            if (pending.lastSentAt && now - pending.lastSentAt < 60000) {
                const remaining = Math.ceil(
                    (60000 - (now - pending.lastSentAt)) / 1000
                );
                return res.status(429).json({
                    message: `Please wait ${remaining} seconds before resending OTP.`
                });
            }

            const otp = generateWebsiteOTP();
            const otpHash = await bcrypt.hash(otp, 10);

            await sendWebsiteOTP(email, pending.name, otp);

            await websiteStudioFirestoreREST.update(
                WEBSITE_OTP_COLLECTION,
                pendingId,
                {
                    otpHash,
                    attempts: 0,
                    resendCount: (pending.resendCount || 0) + 1,
                    lastSentAt: now,
                    expiresAt: now + 5 * 60 * 1000,
                    lockedUntil: 0,
                    verified: false
                }
            );

            return res.status(200).json({
                message: "A new OTP has been sent to your email."
            });

        } catch (error) {
            console.error("Website Studio resend OTP error:", error.message);
            return res.status(500).json({
                message: "Unable to resend OTP. Please try again."
            });
        }
    }
);

// MEDZONEX PDF INVOICE HELPERS
// ======================================================

const INVOICE_EMAIL_JOB_COLLECTION =
    "razorpayInvoiceEmailJobs";

const SUBSCRIPTION_REMINDER_JOB_COLLECTION =
    "subscriptionReminderJobs";

const SUBSCRIPTION_EMAIL_URL =
    "https://medzonex.site/?openSubscription=1";

function reminderTimestampMillis(value) {
    if (!value) return 0;
    if (typeof value.toMillis === "function") return value.toMillis();
    if (typeof value.seconds === "number") return value.seconds * 1000;
    if (typeof value === "number") return value;
    if (typeof value === "string") {
        const parsed = new Date(value).getTime();
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
}

function escapeInvoiceHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[char]));
}

const SUBSCRIPTION_REMINDER_MAX_LATE_MS = 30 * 60 * 1000;

function getPaidSubscriptionReminderDefinitions(planKey, scheduleVersion = 1) {
    if (planKey === "monthly" && Number(scheduleVersion) >= 2) {
        return [
            { key: "day28", offsetMs: -48 * 60 * 60 * 1000 },
            { key: "day29", offsetMs: -24 * 60 * 60 * 1000 },
            { key: "expiry", offsetMs: 0 },
            { key: "expired_1h", offsetMs: 60 * 60 * 1000 }
        ];
    }

    return [
        { key: "72h", offsetMs: -72 * 60 * 60 * 1000 },
        { key: "48h", offsetMs: -48 * 60 * 60 * 1000 },
        { key: "24h", offsetMs: -24 * 60 * 60 * 1000 },
        { key: "expiry", offsetMs: 0 },
        { key: "expired_1h", offsetMs: 60 * 60 * 1000 }
    ];
}

function buildSubscriptionDashboardNotificationData(jobId, job, storeName) {
    const key = String(job.reminderKey || "");
    const isTrial = job.type === "trial";

    const title = isTrial
        ? "Your MedZoneX free trial reminder"
        : "Your MedZoneX subscription reminder";

    let message;

    if (isTrial) {
        if (key === "2h") {
            message = "Your free trial started 2 hours ago. You have approximately 46 hours remaining.";
        } else if (key === "24h") {
            message = "Your free trial has approximately 24 hours remaining.";
        } else if (key === "48h" || key === "expiry") {
            message = "Your 48-hour free trial has expired. Subscribe now to continue using MedZoneX.";
        } else if (key === "49h" || key === "expired_1h") {
            message = "Your free trial expired 1 hour ago. Subscribe now to restore access.";
        } else {
            message = "Your free trial is approaching its end.";
        }
    } else {
        if (key === "day28") {
            message = "Your monthly subscription expires in 2 days. Renew early to avoid interruption.";
        } else if (key === "day29") {
            message = "Your monthly subscription expires in 1 day. Renew early to avoid interruption.";
        } else if (key === "72h") {
            message = "Your subscription expires in 3 days. Renew early to avoid interruption.";
        } else if (key === "48h") {
            message = "Your subscription expires in 2 days. Renew early to avoid interruption.";
        } else if (key === "24h") {
            message = "Your subscription expires in 1 day. Renew early to avoid interruption.";
        } else if (key === "expiry") {
            message = "Your MedZoneX subscription has reached its expiry time. Renew now to continue using the service.";
        } else if (key === "expired_1h") {
            message = "Your MedZoneX subscription expired 1 hour ago. Renew now to restore access.";
        } else {
            message = "Your MedZoneX subscription is approaching its expiry date.";
        }
    }

    return {
        type: isTrial ? "trial_expiry" : "subscription_expiry",
        title,
        message,
        isRead: false,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        readAt: null,
        actionText: "Subscribe Now",
        actionUrl: SUBSCRIPTION_EMAIL_URL,
        source: "subscription_reminder",
        reminderJobId: jobId,
        storeName: storeName || "MedZoneX Customer",
        expiresAt: job.periodEndMs
            ? admin.firestore.Timestamp.fromMillis(Number(job.periodEndMs))
            : null
    };
}

function getSubscriptionReminderEligibility(job, userData, now = Date.now()) {
    if (!job || !userData || !job.uid || !["trial", "paid"].includes(job.type)) {
        return { eligible: false, reason: "invalid_job_or_user" };
    }

    const key = String(job.reminderKey || "");
    let expectedDueAt = 0;

    if (job.type === "trial") {
        const trialStart = reminderTimestampMillis(userData.trialStartedAt);
        const trialExpiry = trialStart + 48 * 60 * 60 * 1000;
        const jobTrialStart = reminderTimestampMillis(job.trialStartedAt);

        if (
            trialStart <= 0 ||
            (jobTrialStart > 0 && jobTrialStart !== trialStart)
        ) {
            return { eligible: false, reason: "trial_changed" };
        }

        const offsets = {
            "2h": 2 * 60 * 60 * 1000,
            "24h": 24 * 60 * 60 * 1000,
            "48h": 48 * 60 * 60 * 1000,
            "49h": 49 * 60 * 60 * 1000
        };

        if (!Object.prototype.hasOwnProperty.call(offsets, key)) {
            return { eligible: false, reason: "unknown_trial_reminder_key" };
        }

        expectedDueAt = trialStart + offsets[key];

        const subscription = userData.subscription || {};
        const paidExpiry = reminderTimestampMillis(subscription.currentPeriodEnd);
        const hasPaidSubscription =
            String(subscription.status || "").toLowerCase() === "active" &&
            paidExpiry > now;

        if (hasPaidSubscription) {
            return { eligible: false, reason: "paid_subscription_active" };
        }

        if (key === "2h" || key === "24h") {
            if (now >= trialExpiry) {
                return { eligible: false, reason: "trial_pre_expiry_window_passed" };
            }
        } else if (key === "48h") {
            if (now < trialExpiry) {
                return { eligible: false, reason: "trial_not_expired_yet" };
            }
        } else if (key === "49h" && now < trialExpiry + 60 * 60 * 1000) {
            return { eligible: false, reason: "trial_post_expiry_window_not_started" };
        }
    } else {
        const subscription = userData.subscription || {};
        const currentExpiry = reminderTimestampMillis(subscription.currentPeriodEnd);
        const expectedExpiry = Number(job.periodEndMs || 0);

        if (expectedExpiry <= 0 || currentExpiry !== expectedExpiry) {
            return { eligible: false, reason: "subscription_period_changed" };
        }

        const isManualPayment = job.provider === "manual";
        const samePayment = isManualPayment
            ? (
                Boolean(job.paymentId) &&
                subscription.lastPaymentId === job.paymentId
            ) || (
                Boolean(job.orderId) &&
                subscription.lastOrderId === job.orderId
            )
            : Boolean(job.subscriptionId) &&
              subscription.razorpaySubscriptionId === job.subscriptionId;

        if (!samePayment) {
            return { eligible: false, reason: "subscription_payment_changed" };
        }

        const allowedStatus = ["active", "cancelled", "expired"].includes(
            String(subscription.status || "").toLowerCase()
        );

        if (!allowedStatus) {
            return { eligible: false, reason: "subscription_status_not_eligible" };
        }

        const reminderDefinitions =
            getPaidSubscriptionReminderDefinitions(
                job.planKey,
                job.scheduleVersion || 1
            );

        const reminderDefinition = reminderDefinitions.find(
            (item) => item.key === key
        );

        if (!reminderDefinition) {
            return { eligible: false, reason: "unknown_paid_reminder_key" };
        }

        expectedDueAt = expectedExpiry + reminderDefinition.offsetMs;

        if (reminderDefinition.offsetMs < 0 && now >= expectedExpiry) {
            return { eligible: false, reason: "subscription_pre_expiry_window_passed" };
        }

        if (key === "expiry" && now < expectedExpiry) {
            return { eligible: false, reason: "subscription_not_expired_yet" };
        }

        if (key === "expired_1h" && now < expectedExpiry + 60 * 60 * 1000) {
            return { eligible: false, reason: "subscription_post_expiry_window_not_started" };
        }
    }

    if (now < expectedDueAt) {
        return { eligible: false, reason: "reminder_not_due_yet" };
    }

    if (now - expectedDueAt > SUBSCRIPTION_REMINDER_MAX_LATE_MS) {
        return { eligible: false, reason: "reminder_window_missed" };
    }

    return { eligible: true, expectedDueAt };
}

async function authorizeSubscriptionReminderSend(jobId, claimedJob, storeName) {
    const jobRef = db
        .collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
        .doc(jobId);

    const userRef = db.collection("users").doc(claimedJob.uid);

    const notificationRef = userRef
        .collection("notifications")
        .doc("reminder_" + jobId);

    return db.runTransaction(async (transaction) => {
        const jobSnapshot = await transaction.get(jobRef);
        const userSnapshot = await transaction.get(userRef);
        const notificationSnapshot = await transaction.get(notificationRef);

        if (!jobSnapshot.exists || !userSnapshot.exists) {
            if (jobSnapshot.exists) {
                transaction.update(jobRef, {
                    status: "obsolete",
                    obsoleteReason: userSnapshot.exists ? "job_missing" : "user_not_found",
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });
            }
            return { authorized: false };
        }

        const currentJob = jobSnapshot.data() || {};

        if (
            currentJob.status !== "sending" ||
            currentJob.sendAttemptId !== claimedJob.sendAttemptId
        ) {
            return { authorized: false, reason: "job_lease_lost" };
        }

        const userData = userSnapshot.data() || {};
        const eligibility = getSubscriptionReminderEligibility(
            currentJob,
            userData,
            Date.now()
        );

        if (!eligibility.eligible) {
            transaction.update(jobRef, {
                status: "obsolete",
                obsoleteReason: eligibility.reason,
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
            return { authorized: false, reason: eligibility.reason };
        }

        if (!notificationSnapshot.exists) {
            transaction.create(
                notificationRef,
                buildSubscriptionDashboardNotificationData(
                    jobId,
                    currentJob,
                    userData.storeName || currentJob.storeName || storeName
                )
            );
        }

        // This write shares the user document with both manual and recurring
        // renewal transactions, fencing authorizations against committed renewals.
        transaction.update(userRef, {
            subscriptionReminderDispatch: {
                jobId,
                sendAttemptId: claimedJob.sendAttemptId,
                authorizedAt: admin.firestore.FieldValue.serverTimestamp()
            }
        });

        transaction.update(jobRef, {
            sendAuthorizedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        return { authorized: true, userData, job: currentJob };
    });
}

async function cleanupOldSubscriptionReminders(uid, currentPaymentId) {
    if (!uid) return;

    try {
        const jobsSnapshot = await db
            .collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
            .where("uid", "==", uid)
            .get();

        const oldJobs = jobsSnapshot.docs.filter((document) => {
            const job = document.data();

            return (
                job.type === "paid" &&
                ["pending", "retry", "sending"].includes(job.status) &&
                job.paymentId !== currentPaymentId
            );
        });

        for (let index = 0; index < oldJobs.length; index += 450) {
            const batch = db.batch();

            oldJobs.slice(index, index + 450).forEach((document) => {
                batch.update(document.ref, {
                    status: "obsolete",
                    obsoleteReason: "subscription_renewed",
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });
            });

            await batch.commit();
        }

        const notificationsSnapshot = await db
            .collection("users")
            .doc(uid)
            .collection("notifications")
            .where("source", "==", "subscription_reminder")
            .get();

        const oldNotifications = notificationsSnapshot.docs.filter((document) => {
            const notification = document.data();
            return notification.isResolved !== true;
        });

        for (let index = 0; index < oldNotifications.length; index += 450) {
            const batch = db.batch();

            oldNotifications.slice(index, index + 450).forEach((document) => {
                batch.update(document.ref, {
                    isResolved: true,
                    resolvedAt: admin.firestore.FieldValue.serverTimestamp()
                });
            });

            await batch.commit();
        }

        console.log(
            "[SUBSCRIPTION REMINDER] Renewal cleanup completed for " + uid
        );

    } catch (error) {
        console.error(
            "[SUBSCRIPTION REMINDER] Renewal cleanup failed for " + uid + ":",
            error.message
        );
    }
}

function invoiceDate(value) {
    if (!value) return "Not available";

    let milliseconds = 0;

    if (typeof value.toMillis === "function") {
        milliseconds = value.toMillis();
    } else if (typeof value.seconds === "number") {
        milliseconds = value.seconds * 1000;
    } else if (
        typeof value === "number" ||
        typeof value === "string"
    ) {
        const parsed = new Date(value).getTime();
        milliseconds = Number.isFinite(parsed) ? parsed : 0;
    }

    if (!milliseconds) return "Not available";

    return new Date(milliseconds).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    }) + " IST";
}

function invoiceMoney(amount) {
    return "₹" + Number(amount || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function createInvoicePdf(invoice) {
    return new Promise((resolve, reject) => {
        try {
            const pdf = new PDFDocument({
                size: "A4",
                margin: 48,
                info: {
                    Title: "MedZoneX Subscription Invoice",
                    Author: "MedZoneX"
                }
            });

            const chunks = [];

            pdf.on("data", chunk => chunks.push(chunk));
            pdf.on("error", reject);
            pdf.on("end", () => {
                resolve(Buffer.concat(chunks));
            });

            const logoPath = require("path").join(
                __dirname,
                "assets",
                "medzonex-logo.png"
            );

            if (require("fs").existsSync(logoPath)) {
                pdf.image(logoPath, 48, 40, {
                    fit: [180, 60],
                    align: "left",
                    valign: "center"
                });
            } else {
                pdf.font("Helvetica-Bold")
                    .fontSize(26)
                    .text("MedZoneX", 48, 48);
            }

            pdf.y = 115;

            pdf.moveDown(0.5);

            pdf.fontSize(17)
                .text("SUBSCRIPTION PAYMENT INVOICE");

            pdf.moveDown();

            pdf.font("Helvetica")
                .fontSize(10)
                .text(`Invoice date: ${invoiceDate(invoice.paidAt)}`)
                .text("Payment status: Paid");

            pdf.moveDown();

            pdf.font("Helvetica-Bold")
                .fontSize(12)
                .text("Customer details");

            pdf.moveDown(0.4);

            pdf.font("Helvetica")
                .fontSize(10)
                .text(`Medical store: ${invoice.storeName || "Not provided"}`)
                .text(`Registered email: ${invoice.email || "Not available"}`)
                .text(`Mobile number: ${invoice.phone || "Not available"}`);

            pdf.moveDown();

            pdf.font("Helvetica-Bold")
                .fontSize(12)
                .text("Subscription details");

            pdf.moveDown(0.4);

            pdf.font("Helvetica")
                .fontSize(10)
                .text(`Plan: ${invoice.planName || "MedZoneX Subscription"}`)
                .text(`Payment ID: ${invoice.paymentId || "Not available"}`)
                .text(`Subscription ID: ${invoice.subscriptionId || "Not applicable"}`)
                .text(`Order ID: ${invoice.orderId || "Not applicable"}`)
                .text(`Subscription start: ${invoiceDate(invoice.periodStart)}`)
                .text(`Subscription expiry: ${invoiceDate(invoice.periodEnd)}`);

            pdf.moveDown(1.5);

            pdf.font("Helvetica-Bold")
                .fontSize(12)
                .text(
                    `Total paid: INR ${Number(invoice.amount || 0).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                    })}`,
                    {
                        align: "right"
                    }
                );

            pdf.moveDown(2);

            pdf.font("Helvetica")
                .fontSize(11)
                .text("Thank you for subscribing to MedZoneX.");

            pdf.moveDown();

            pdf.text("Regards,");
            pdf.text("Tanveer, CEO of MedZoneX");

            pdf.moveDown(2);

            pdf.fontSize(9)
                .text("For invoice queries, contact:");

            pdf.fillColor("#0568C8")
                .text("support@medzonex.site", {
                    link: "mailto:support@medzonex.site",
                    underline: true
                });

            pdf.fillColor("#000000");

            pdf.end();
        } catch (error) {
            reject(error);
        }
    });
}

// ======================================================

/* ======================================================
   WEBSITE STUDIO PAYMENT INVOICE EMAIL
====================================================== */

async function sendWebsiteStudioPaymentInvoice(invoice) {
    const collection = "websiteStudioPaymentInvoiceEmails";
    const paymentId = String(invoice.paymentId || "").trim();

    if (!paymentId || !invoice.email) {
        console.error("[WEBSITE STUDIO INVOICE] Missing payment ID or customer email.");
        return false;
    }

    const invoiceHash = crypto
        .createHash("sha256")
        .update(paymentId)
        .digest("hex")
        .slice(0, 16)
        .toUpperCase();

    const invoiceNumber = "MZX-WS-" + invoiceHash;
    const now = Date.now();

    try {
        let emailRecord = await websiteStudioFirestoreREST.get(
            collection,
            paymentId
        );

        if (emailRecord.exists && emailRecord.data.status === "Sent") {
            return true;
        }

        if (
            emailRecord.exists &&
            emailRecord.data.status === "Processing" &&
            now - Number(emailRecord.data.updatedAt || 0) < 15 * 60 * 1000
        ) {
            console.log("[WEBSITE STUDIO INVOICE] Email already processing:", paymentId);
            return false;
        }

        const lockData = {
            paymentId,
            requestId: invoice.requestId,
            invoiceNumber,
            status: "Processing",
            updatedAt: now
        };

        if (emailRecord.exists) {
            await websiteStudioFirestoreREST.update(
                collection,
                paymentId,
                lockData
            );
        } else {
            try {
                await websiteStudioFirestoreREST.create(
                    collection,
                    paymentId,
                    {
                        ...lockData,
                        createdAt: now
                    }
                );
            } catch (createError) {
                if (createError.response?.status !== 409) {
                    throw createError;
                }

                emailRecord = await websiteStudioFirestoreREST.get(
                    collection,
                    paymentId
                );

                if (
                    !emailRecord.exists ||
                    emailRecord.data.status === "Sent" ||
                    emailRecord.data.status === "Processing"
                ) {
                    return emailRecord.exists &&
                        emailRecord.data.status === "Sent";
                }

                await websiteStudioFirestoreREST.update(
                    collection,
                    paymentId,
                    lockData
                );
            }
        }

        const pdf = await renderWebsiteStudioInvoicePdf(
            invoice,
            invoiceNumber,
            paymentId
        );

        const escapeHtml = value => String(value || "").replace(
            /[&<>"']/g,
            character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[character]
        );

        await sendEmail({
            to: invoice.email,
            subject: "Payment Successful – MedZoneX Website Studio | Invoice #" + invoiceNumber,
            html: `
                <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#222;">
                    <h2 style="color:#16834a;">Payment Successful!</h2>
                    <p>Hello ${escapeHtml(invoice.customerName || "Customer")},</p>
                    <p>Your payment for MedZoneX Website Studio has been successfully verified.</p>
                    <p><strong>Invoice Number:</strong> ${invoiceNumber}</p>
                    <p><strong>Website Request ID:</strong> ${escapeHtml(invoice.requestId)}</p>
                    <p><strong>Business / Brand:</strong> ${escapeHtml(invoice.brandName)}</p>
                    <p><strong>Package:</strong> ${escapeHtml(invoice.packageName)}</p>
                    <p><strong>Amount Paid:</strong> ${invoiceMoney(invoice.amount)}</p>
                    <p><strong>Payment ID:</strong> ${escapeHtml(paymentId)}</p>
                    <p><strong>Payment Status:</strong> PAID</p>
                    <p>Your payment invoice is attached as a PDF.</p>
                    <p>You can check your website request in your
                    <a href="https://medzonex.site/medzonex-website-studio-dashboard.html">Website Studio Dashboard</a>.</p>
                    <hr>
                    <p>For assistance: support@medzonex.site<br>+91 91085 26149</p>
                    <p>Regards,<br>MedZoneX Website Studio</p>
                </div>
            `,
            attachments: [{
                filename: "MedZoneX-Website-Invoice-" + invoiceNumber + ".pdf",
                content: pdf.toString("base64")
            }],
            idempotencyKey: "website-studio-invoice-" + paymentId
        });

        await websiteStudioFirestoreREST.update(
            collection,
            paymentId,
            {
                status: "Sent",
                invoiceNumber,
                sentAt: Date.now(),
                updatedAt: Date.now()
            }
        );

        console.log("[WEBSITE STUDIO INVOICE] Email sent:", paymentId);
        return true;

    } catch (error) {
        console.error(
            "[WEBSITE STUDIO INVOICE] Email failed:",
            paymentId,
            error.message
        );

        try {
            await websiteStudioFirestoreREST.update(
                collection,
                paymentId,
                {
                    status: "Failed",
                    error: String(error.message || "Email failed").slice(0, 500),
                    updatedAt: Date.now()
                }
            );
        } catch (recordError) {
            console.error(
                "[WEBSITE STUDIO INVOICE] Could not update email record:",
                recordError.message
            );
        }

        return false;
    }
}

// MEDZONEX INVOICE EMAIL QUEUE WORKER
// ======================================================

async function processInvoiceEmailJob(jobId) {
    const jobRef = db
        .collection(INVOICE_EMAIL_JOB_COLLECTION)
        .doc(jobId);

    // Claim the job safely so multiple workers don't
    // intentionally process the same job at once.
    const claim = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(jobRef);

        if (!snapshot.exists) {
            return null;
        }

        const job = snapshot.data();
        const now = Date.now();

        if (job.status === "sent") {
            return null;
        }

        if (
            job.status === "sending" &&
            job.updatedAt &&
            typeof job.updatedAt.toMillis === "function" &&
            now - job.updatedAt.toMillis() < 5 * 60 * 1000
        ) {
            return null;
        }

        if (!["pending", "retry", "sending"].includes(job.status)) {
            return null;
        }

        // Respect the scheduled retry time.
        if (
            job.status === "retry" &&
            job.nextRetryAt &&
            typeof job.nextRetryAt.toMillis === "function" &&
            job.nextRetryAt.toMillis() > now
        ) {
            return null;
        }

        const attempts = Number(job.attempts || 0);

        if (attempts >= 5) {
            transaction.update(jobRef, {
                status: "failed_permanently",
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });

            return null;
        }

        transaction.update(jobRef, {
            status: "sending",
            attempts: attempts + 1,
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        return job;
    });

    if (!claim) {
        return;
    }

    try {
        const job = claim;

        // Get customer details from the existing user record.
        let userData = {};

        if (job.uid) {
            const userSnapshot = await db
                .collection("users")
                .doc(job.uid)
                .get();

            if (userSnapshot.exists) {
                userData = userSnapshot.data() || {};
            }
        }

        const email =
            job.email ||
            userData.email ||
            "";

        if (!email) {
            throw new Error(
                "Customer email is missing for invoice email job."
            );
        }

        const storeName =
            job.storeName ||
            userData.storeName ||
            "Not provided";

        const phone =
            job.phone ||
            userData.phone ||
            userData.mobile ||
            "";

        let subject;
        let html;
        let attachments = [];

        if (job.type === "payment_succeeded") {
            subject = "MedZoneX Subscription Payment Confirmation";

            const pdfBuffer = await createInvoicePdf({
                storeName,
                email,
                phone,
                planName: job.planName,
                amount: job.amount,
                paymentId: job.paymentId,
                subscriptionId: job.subscriptionId,
                orderId: job.orderId,
                paidAt: job.paidAt,
                periodStart: job.periodStart,
                periodEnd: job.periodEnd
            });

            attachments = [
                {
                    filename: `MedZoneX-Invoice-${String(
                        job.paymentId || jobId
                    ).replace(/[^a-zA-Z0-9_-]/g, "")}.pdf`,
                    content: pdfBuffer.toString("base64")
                }
            ];

            html = `
                <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222">
                    <h2>Thank you for subscribing to MedZoneX!</h2>

                    <p>Hello ${escapeInvoiceHtml(storeName)},</p>

                    <p>
                        Your subscription payment has been verified successfully.
                    </p>

                    <table style="border-collapse:collapse;width:100%;max-width:550px">
                        <tr>
                            <td style="padding:8px;border:1px solid #ddd">Medical store</td>
                            <td style="padding:8px;border:1px solid #ddd">
                                ${escapeInvoiceHtml(storeName)}
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:8px;border:1px solid #ddd">Plan</td>
                            <td style="padding:8px;border:1px solid #ddd">
                                ${escapeInvoiceHtml(job.planName || "MedZoneX Subscription")}
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:8px;border:1px solid #ddd">Amount paid</td>
                            <td style="padding:8px;border:1px solid #ddd">
                                ${escapeInvoiceHtml(invoiceMoney(job.amount))}
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:8px;border:1px solid #ddd">Payment ID</td>
                            <td style="padding:8px;border:1px solid #ddd">
                                ${escapeInvoiceHtml(job.paymentId || "Not available")}
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:8px;border:1px solid #ddd">Subscription start</td>
                            <td style="padding:8px;border:1px solid #ddd">
                                ${escapeInvoiceHtml(invoiceDate(job.periodStart))}
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:8px;border:1px solid #ddd">Subscription expiry</td>
                            <td style="padding:8px;border:1px solid #ddd">
                                ${escapeInvoiceHtml(invoiceDate(job.periodEnd))}
                            </td>
                        </tr>
                    </table>

                    <p>Your PDF invoice is attached to this email.</p>

                    <p>Thank you for choosing MedZoneX.</p>

                    <p>
                        Regards,<br>
                        Tanveer, CEO of MedZoneX
                    </p>

                    <p>
                        Support:
                        <a href="mailto:support@medzonex.site">
                            support@medzonex.site
                        </a>
                    </p>
                </div>
            `;
        } else if (job.type === "payment_failed") {
            subject = "MedZoneX Subscription Payment Failed";

            html = `
                <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222">
                    <h2>Payment unsuccessful</h2>

                    <p>Hello ${escapeInvoiceHtml(storeName)},</p>

                    <p>
                        We received a payment failure notification for your
                        MedZoneX subscription.
                    </p>

                    <p>
                        <strong>Plan:</strong>
                        ${escapeInvoiceHtml(job.planName || "MedZoneX Subscription")}
                    </p>

                    <p>
                        <strong>Payment ID:</strong>
                        ${escapeInvoiceHtml(job.paymentId || "Not available")}
                    </p>

                    <p>
                        <strong>Amount:</strong>
                        ${escapeInvoiceHtml(invoiceMoney(job.amount))}
                    </p>

                    <p>
                        Please check your payment method and try again
                        from your MedZoneX account if payment is still required.
                    </p>

                    <p>
                        This notification does not, by itself, determine
                        your subscription status.
                    </p>

                    <p>
                        Regards,<br>
                        Tanveer, CEO of MedZoneX
                    </p>

                    <p>MedZoneX Support: support@medzonex.site</p>
                </div>
            `;
        } else {
            throw new Error(
                `Unsupported invoice email job type: ${job.type}`
            );
        }

        const result = await sendEmail({
            to: email,
            subject,
            html,
            attachments,
            idempotencyKey: `medzonex-${job.type}-${job.paymentId || jobId}`
        });

        await jobRef.update({
            status: "sent",
            sentAt: admin.firestore.FieldValue.serverTimestamp(),
            resendMessageId: result?.id || null,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            lastError: admin.firestore.FieldValue.delete()
        });

        console.log(
            `[INVOICE EMAIL] Job ${jobId} sent successfully.`
        );
    } catch (error) {
        console.error(
            `[INVOICE EMAIL] Job ${jobId} failed:`,
            error.message
        );

        const latestSnapshot = await jobRef.get();
        const latestJob = latestSnapshot.exists
            ? latestSnapshot.data()
            : {};

        const attempts = Number(latestJob.attempts || 1);
        const permanentlyFailed = attempts >= 5;

        // Exponential backoff: 1, 2, 4, 8 minutes.
        const retryDelayMs =
            60 * 1000 * Math.pow(2, Math.max(0, attempts - 1));

        const nextRetryAt = permanentlyFailed
            ? null
            : admin.firestore.Timestamp.fromMillis(
                Date.now() + retryDelayMs
            );

        await jobRef.update({
            status: permanentlyFailed ? "failed_permanently" : "retry",
            nextRetryAt,
            lastError: String(
                error.message || "Email delivery failed"
            ).slice(0, 1000),
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });
    }
}


// ======================================================
// PROCESS PENDING INVOICE EMAIL JOBS
// ======================================================

let invoiceEmailWorkerRunning = false;

async function runInvoiceEmailWorker() {
    if (invoiceEmailWorkerRunning) {
        return;
    }

    invoiceEmailWorkerRunning = true;

    try {
        const snapshot = await db
            .collection(INVOICE_EMAIL_JOB_COLLECTION)
            .where("status", "in", ["pending", "retry", "sending"])
            .limit(20)
            .get();

        for (const document of snapshot.docs) {
            try {
                await processInvoiceEmailJob(document.id);
            } catch (error) {
                console.error(
                    `[INVOICE EMAIL] Worker error for ${document.id}:`,
                    error.message
                );
            }
        }
    } catch (error) {
        console.error(
            "[INVOICE EMAIL] Worker query failed:",
            error.message
        );
    } finally {
        invoiceEmailWorkerRunning = false;
    }
}

// ======================================================
// SUBSCRIPTION REMINDER EMAIL WORKER
// ======================================================

async function processSubscriptionReminderJob(jobId) {
    const jobRef = db
        .collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
        .doc(jobId);

    const sendAttemptId = crypto.randomUUID();

    const claim = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(jobRef);

        if (!snapshot.exists) return null;

        const job = snapshot.data();
        const now = Date.now();
        const dueAt = reminderTimestampMillis(job.dueAt);

        if (["sent", "obsolete", "failed_permanently"].includes(job.status)) {
            return null;
        }

        if (dueAt <= 0 || dueAt > now) return null;

        if (
            job.status === "retry" &&
            reminderTimestampMillis(job.nextRetryAt) > now
        ) {
            return null;
        }

        if (
            job.status === "sending" &&
            reminderTimestampMillis(job.updatedAt) > 0 &&
            now - reminderTimestampMillis(job.updatedAt) < 5 * 60 * 1000
        ) {
            return null;
        }

        if (!["pending", "retry", "sending"].includes(job.status)) {
            return null;
        }

        const attempts = Number(job.attempts || 0);

        if (attempts >= 5) {
            transaction.update(jobRef, {
                status: "failed_permanently",
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
            return null;
        }

        transaction.update(jobRef, {
            status: "sending",
            attempts: attempts + 1,
            sendAttemptId,
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        return { ...job, sendAttemptId };
    });

    if (!claim) return;

    try {
        if (!claim.uid || !["trial", "paid"].includes(claim.type)) {
            throw new Error("Invalid subscription reminder job.");
        }

        const authorization = await authorizeSubscriptionReminderSend(
            jobId,
            claim,
            claim.storeName || "MedZoneX Customer"
        );

        if (!authorization.authorized) {
            console.log(
                "[SUBSCRIPTION REMINDER] Authorization denied for " +
                jobId + ": " + (authorization.reason || "not_eligible")
            );
            return;
        }

        const job = authorization.job;
        const userData = authorization.userData || {};
        const storeName =
            userData.storeName || job.storeName || "MedZoneX Customer";

        const email = userData.email || job.email || "";

        if (!email) {
            throw new Error("Customer email is missing.");
        }

        const safeStoreName = escapeInvoiceHtml(storeName);
        const safePlanName = escapeInvoiceHtml(
            job.planName || "MedZoneX Subscription"
        );

        const buttonText = "Subscribe Now";
        const reminderKey = String(job.reminderKey || "");

        let subject;
        let timingText;

        if (job.type === "trial") {
            if (reminderKey === "2h") {
                subject = "Your MedZoneX free trial is in progress";
                timingText = "Your free trial started 2 hours ago. You have approximately 46 hours remaining.";
            } else if (reminderKey === "24h") {
                subject = "24 hours remaining in your MedZoneX free trial";
                timingText = "Your free trial has approximately 24 hours remaining.";
            } else if (reminderKey === "48h" || reminderKey === "expiry") {
                subject = "Your MedZoneX free trial has expired";
                timingText = "Your 48-hour free trial has expired. Subscribe now to continue using MedZoneX.";
            } else if (reminderKey === "49h" || reminderKey === "expired_1h") {
                subject = "Your MedZoneX free trial expired 1 hour ago";
                timingText = "Your free trial expired 1 hour ago. Subscribe now to restore access.";
            } else {
                subject = "A reminder about your MedZoneX free trial";
                timingText = "Your 48-hour free trial is approaching its end.";
            }
        } else {
            if (reminderKey === "day28") {
                subject = "Your MedZoneX monthly subscription expires in 2 days";
                timingText = "Your monthly subscription expires in approximately 2 days. Renew early to avoid interruption.";
            } else if (reminderKey === "day29") {
                subject = "Your MedZoneX monthly subscription expires tomorrow";
                timingText = "Your monthly subscription expires in approximately 24 hours. Renew now to avoid interruption.";
            } else if (reminderKey === "72h") {
                subject = "Your MedZoneX subscription expires in 3 days";
                timingText = "Your subscription expires in approximately 3 days. Renew early to avoid interruption.";
            } else if (reminderKey === "48h") {
                subject = "Your MedZoneX subscription expires in 2 days";
                timingText = "Your subscription expires in approximately 2 days. Renew early to avoid interruption.";
            } else if (reminderKey === "24h") {
                subject = "Your MedZoneX subscription expires in 24 hours";
                timingText = "Your subscription expires in approximately 24 hours. Renew now to avoid interruption.";
            } else if (reminderKey === "expiry") {
                subject = "Your MedZoneX subscription has expired";
                timingText = "Your MedZoneX subscription has reached its expiry time. Renew now to continue using the service.";
            } else if (reminderKey === "expired_1h") {
                subject = "Your MedZoneX subscription expired 1 hour ago";
                timingText = "Your MedZoneX subscription expired 1 hour ago. Renew now to restore access.";
            } else {
                subject = "Your MedZoneX subscription is approaching expiry";
                timingText = "Your MedZoneX subscription is approaching its expiry date.";
            }
        }

        const expiryText = job.type === "paid"
            ? new Date(Number(job.periodEndMs)).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
                dateStyle: "medium",
                timeStyle: "short"
            }) + " IST"
            : "";

        const html =
            '<div style="font-family:Arial,sans-serif;line-height:1.7;color:#222;max-width:600px;margin:auto">' +
                '<h2>MedZoneX Subscription Reminder</h2>' +
                '<p>Hello ' + safeStoreName + ',</p>' +
                '<p>' + timingText + '</p>' +
                (job.type === "paid"
                    ? '<p><strong>Plan:</strong> ' + safePlanName + '</p>' +
                      '<p><strong>Expiry:</strong> ' + escapeInvoiceHtml(expiryText) + '</p>'
                    : '<p>Your trial gives you access to MedZoneX pharmacy management features.</p>') +
                '<p style="margin:28px 0">' +
                    '<a href="' + SUBSCRIPTION_EMAIL_URL + '" ' +
                    'style="background:#2563eb;color:#fff;padding:13px 24px;' +
                    'text-decoration:none;border-radius:7px;display:inline-block;font-weight:bold">' +
                    buttonText +
                    '</a>' +
                '</p>' +
                '<p>If you have already subscribed, you can ignore this reminder.</p>' +
                '<p>Regards,<br>MedZoneX Team</p>' +
                '<p>Support: <a href="mailto:support@medzonex.site">support@medzonex.site</a></p>' +
            '</div>';

        const result = await sendEmail({
            to: email,
            subject,
            html,
            idempotencyKey: "medzonex-subscription-reminder-" + jobId
        });

        await db.runTransaction(async (transaction) => {
            const latestSnapshot = await transaction.get(jobRef);
            if (!latestSnapshot.exists) return;

            const latestJob = latestSnapshot.data() || {};

            if (latestJob.sendAttemptId !== sendAttemptId) return;

            if (latestJob.status === "obsolete") {
                transaction.update(jobRef, {
                    emailAcceptedAfterObsolete: true,
                    emailAcceptedAt: admin.firestore.FieldValue.serverTimestamp(),
                    resendMessageId: result?.id || null,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });
                return;
            }

            if (latestJob.status !== "sending") return;

            transaction.update(jobRef, {
                status: "sent",
                sentAt: admin.firestore.FieldValue.serverTimestamp(),
                resendMessageId: result?.id || null,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                lastError: admin.firestore.FieldValue.delete(),
                nextRetryAt: admin.firestore.FieldValue.delete()
            });
        });

        console.log("[SUBSCRIPTION REMINDER] Resend accepted job " + jobId);

    } catch (error) {
        console.error(
            "[SUBSCRIPTION REMINDER] Job " + jobId + " failed:",
            error.message
        );

        await db.runTransaction(async (transaction) => {
            const latestSnapshot = await transaction.get(jobRef);
            if (!latestSnapshot.exists) return;

            const latestJob = latestSnapshot.data() || {};

            // A stale attempt must never overwrite a newer attempt or renewal cleanup.
            if (
                latestJob.sendAttemptId !== sendAttemptId ||
                latestJob.status !== "sending"
            ) {
                return;
            }

            const attempts = Number(latestJob.attempts || 1);
            const permanentlyFailed = attempts >= 5;

            const retryDelayMs =
                60 * 1000 * Math.pow(2, Math.max(0, attempts - 1));

            const retryAt = permanentlyFailed
                ? null
                : admin.firestore.Timestamp.fromMillis(Date.now() + retryDelayMs);

            transaction.update(jobRef, {
                status: permanentlyFailed ? "failed_permanently" : "retry",
                dueAt: retryAt || latestJob.dueAt,
                nextRetryAt: retryAt || admin.firestore.FieldValue.delete(),
                lastError: String(error.message || "Reminder email failed").slice(0, 1000),
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        });
    }
}

let subscriptionReminderWorkerRunning = false;

async function runSubscriptionReminderWorker() {
    if (subscriptionReminderWorkerRunning) return;

    subscriptionReminderWorkerRunning = true;

    try {
        const nowTimestamp =
            admin.firestore.Timestamp.fromMillis(Date.now());

        const snapshot = await db
            .collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
            .where("status", "in", ["pending", "retry", "sending"])
            .where("dueAt", "<=", nowTimestamp)
            .orderBy("dueAt", "asc")
            .limit(50)
            .get();

        for (const document of snapshot.docs) {
            try {
                await processSubscriptionReminderJob(document.id);
            } catch (error) {
                console.error(
                    "[SUBSCRIPTION REMINDER] Worker error for " +
                    document.id + ":",
                    error.message
                );
            }
        }
    } catch (error) {
        console.error(
            "[SUBSCRIPTION REMINDER] Worker query failed:",
            error.message
        );
    } finally {
        subscriptionReminderWorkerRunning = false;
    }
}


// ======================================================
// OTP SETTINGS
// ======================================================

const OTP_EXPIRY_MS =
    5 * 60 * 1000;

const RESEND_COOLDOWN_MS =
    60 * 1000;

const MAX_ATTEMPTS =
    5;

// ======================================================
// EMAIL HELPERS
// ======================================================

function normalizeEmail(email) {

    return String(email || "")
        .trim()
        .toLowerCase();
}

function isValidEmail(email) {

    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/
        .test(email);
}

function generateOTP() {

    return String(
        crypto.randomInt(
            100000,
            1000000
        )
    );
}

function hashOTP(otp) {

    return crypto
        .createHash("sha256")
        .update(otp)
        .digest("hex");
}

// ======================================================
// OTP EMAIL HTML
// ======================================================

function createOTPEmail({
    otp,
    purpose
}) {

    const isPasswordReset =
        purpose === "password_reset";

    const title =
        isPasswordReset
            ? "Reset your MedZoneX password"
            : "Verify your MedZoneX email";

    const description =
        isPasswordReset
            ? "Use the verification code below to reset your MedZoneX password."
            : "Use the verification code below to verify your MedZoneX email address.";

    return `
<!DOCTYPE html>

<html>

<head>

<meta charset="UTF-8">

<meta
    name="viewport"
    content="width=device-width,initial-scale=1.0"
>

<title>MedZoneX OTP</title>

</head>

<body style="
margin:0;
padding:0;
background:#070b16;
font-family:Arial,sans-serif;
">

<div style="
max-width:560px;
margin:40px auto;
padding:35px;
background:#11182d;
border-radius:20px;
color:#ffffff;
">

<div style="
font-size:30px;
font-weight:700;
margin-bottom:25px;
">
MedZoneX
</div>

<h1 style="
font-size:24px;
margin-bottom:15px;
">
${title}
</h1>

<p style="
color:#c8cee0;
line-height:1.6;
">
${description}
</p>

<div style="
margin:30px 0;
padding:22px;
text-align:center;
background:#080c18;
border-radius:14px;
font-size:34px;
font-weight:700;
letter-spacing:8px;
">
${otp}
</div>

<p style="
color:#c8cee0;
line-height:1.6;
">
This OTP is valid for 5 minutes.
</p>

<p style="
font-size:13px;
color:#9299ad;
line-height:1.6;
">
Never share this OTP with anyone.
MedZoneX will never ask you to share your verification code.
</p>

<div style="
margin-top:30px;
font-size:12px;
color:#737b91;
">
© ${new Date().getFullYear()} MedZoneX
</div>

</div>

</body>

</html>
`;
}

// ======================================================
// SEND EMAIL OTP
// ======================================================

app.post(
    "/api/auth/send-email-otp",
    async (req, res) => {

        try {

            const email =
                normalizeEmail(
                    req.body.email
                );

            const purpose =
                req.body.purpose ===
                "password_reset"
                    ? "password_reset"
                    : "signup";

            // ----------------------------------------------
            // Validate email
            // ----------------------------------------------

            if (!email) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Email is required."

                });
            }

            if (!isValidEmail(email)) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Enter a valid email address."

                });
            }

            // ----------------------------------------------
            // Firebase check
            // ----------------------------------------------

            if (
                !firebaseInitialized ||
                !db
            ) {

                return res.status(503).json({

                    success: false,

                    message:
                        "Firebase service is not configured on the server."

                });
            }

            // ----------------------------------------------
            // Resend check
            // ----------------------------------------------

            if (!resendVerified) {

                return res.status(503).json({

                    success: false,

                    message:
                        "Email service is currently unavailable. Please try again shortly."

                });
            }

            // ----------------------------------------------
            // OTP document
            // ----------------------------------------------

            const otpRef =
                db
                    .collection("emailOtps")
                    .doc(
                        `${purpose}_${email}`
                    );

            const existing =
                await otpRef.get();

            // ----------------------------------------------
            // 60-second resend cooldown
            // ----------------------------------------------

            if (existing.exists) {

                const data =
                    existing.data();

                const lastSentAt =
                    data.lastSentAt?.toMillis?.() ||
                    0;

                const elapsed =
                    Date.now() -
                    lastSentAt;

                if (
                    elapsed <
                    RESEND_COOLDOWN_MS
                ) {

                    const remaining =
                        Math.ceil(
                            (
                                RESEND_COOLDOWN_MS -
                                elapsed
                            ) / 1000
                        );

                    return res.status(429).json({

                        success: false,

                        message:
                            `Please wait ${remaining} seconds before requesting another OTP.`

                    });
                }
            }

            // ----------------------------------------------
            // Generate OTP
            // ----------------------------------------------

            const otp =
                generateOTP();

            const otpHash =
                hashOTP(otp);

            const expiresAt =
                admin.firestore.Timestamp.fromMillis(
                    Date.now() +
                    OTP_EXPIRY_MS
                );

            // ----------------------------------------------
            // Subject
            // ----------------------------------------------

            const subject =
                purpose ===
                "password_reset"
                    ? "MedZoneX Password Reset OTP"
                    : "MedZoneX Email Verification OTP";

            // ----------------------------------------------
            // SEND OTP USING RESEND
            // ----------------------------------------------

            const emailResult =
                await sendEmail({

                    to: email,

                    subject,

                    html:
                        createOTPEmail({

                            otp,

                            purpose

                        })

                });

            // ----------------------------------------------
            // Save OTP AFTER successful Resend request
            // ----------------------------------------------

            await otpRef.set({

                email,

                purpose,

                otpHash,

                expiresAt,

                lastSentAt:
                    admin.firestore.FieldValue
                        .serverTimestamp(),

                attempts: 0,

                verified: false,

                createdAt:
                    admin.firestore.FieldValue
                        .serverTimestamp(),

                resendEmailId:
                    emailResult?.id ||
                    null

            });

            console.log(
                `OTP email sent successfully to ${email}`
            );

            return res.json({

                success: true,

                message:
                    "OTP sent successfully."

            });

        } catch (error) {

            console.error(
                "SEND OTP ERROR:",
                error.message
            );

            return res.status(500).json({

                success: false,

                message:
                    "Unable to send OTP right now."

            });
        }
    }
);

// ======================================================
// VERIFY EMAIL OTP
// ======================================================

app.post(
    "/api/auth/verify-email-otp",
    async (req, res) => {

        try {

            const email =
                normalizeEmail(
                    req.body.email
                );

            const otp =
                String(
                    req.body.otp || ""
                ).trim();

            const purpose =
                req.body.purpose ===
                "password_reset"
                    ? "password_reset"
                    : "signup";

            // ----------------------------------------------
            // Validate
            // ----------------------------------------------

            if (
                !email ||
                !otp
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Email and OTP are required."

                });
            }

            if (!db) {

                return res.status(503).json({

                    success: false,

                    message:
                        "Firebase service is unavailable."

                });
            }

            // ----------------------------------------------
            // Find OTP
            // ----------------------------------------------

            const otpRef =
                db
                    .collection("emailOtps")
                    .doc(
                        `${purpose}_${email}`
                    );

            const snapshot =
                await otpRef.get();

            if (!snapshot.exists) {

                return res.status(400).json({

                    success: false,

                    message:
                        "OTP not found. Please request a new OTP."

                });
            }

            const data =
                snapshot.data();

            // ----------------------------------------------
            // Expiry
            // ----------------------------------------------

            const expiresAt =
                data.expiresAt?.toMillis?.() ||
                0;

            if (
                Date.now() >
                expiresAt
            ) {

                await otpRef.delete();

                return res.status(400).json({

                    success: false,

                    message:
                        "OTP has expired. Please request a new OTP."

                });
            }

            // ----------------------------------------------
            // Attempts
            // ----------------------------------------------

            const attempts =
                Number(
                    data.attempts || 0
                );

            if (
                attempts >=
                MAX_ATTEMPTS
            ) {

                await otpRef.delete();

                return res.status(429).json({

                    success: false,

                    message:
                        "Too many incorrect attempts. Please request a new OTP."

                });
            }

            // ----------------------------------------------
            // Compare OTP hash
            // ----------------------------------------------

            const submittedHash =
                hashOTP(otp);

            if (
                submittedHash !==
                data.otpHash
            ) {

                await otpRef.update({

                    attempts:
                        attempts + 1

                });

                return res.status(400).json({

                    success: false,

                    message:
                        "Invalid OTP."

                });
            }

            // ----------------------------------------------
            // OTP verified
            // ----------------------------------------------

            await otpRef.update({

                verified: true,

                verifiedAt:
                    admin.firestore.FieldValue
                        .serverTimestamp()

            });

            return res.json({

                success: true,

                verified: true,

                message:
                    "Email verified successfully."

            });

        } catch (error) {

            console.error(
                "VERIFY OTP ERROR:",
                error.message
            );

            return res.status(500).json({

                success: false,

                message:
                    "Unable to verify OTP."

            });
        }
    }
);

// ======================================================
// RESET PASSWORD
// ======================================================

app.post(
    "/api/auth/reset-password",
    async (req, res) => {

        try {

            const email =
                normalizeEmail(
                    req.body.email
                );

            const newPassword =
                String(
                    req.body.newPassword || ""
                );

            // ----------------------------------------------
            // Validate
            // ----------------------------------------------

            if (
                !email ||
                !newPassword
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Email and new password are required."

                });
            }

            if (
                newPassword.length < 8
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Password must contain at least 8 characters."

                });
            }

            // ----------------------------------------------
            // Firebase check
            // ----------------------------------------------

            if (
                !db ||
                !firebaseAuth
            ) {

                return res.status(503).json({

                    success: false,

                    message:
                        "Firebase service is unavailable."

                });
            }

            // ----------------------------------------------
            // Get password-reset OTP
            // ----------------------------------------------

            const otpRef =
                db
                    .collection("emailOtps")
                    .doc(
                        `password_reset_${email}`
                    );

            const snapshot =
                await otpRef.get();

            if (!snapshot.exists) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Email verification required."

                });
            }

            const data =
                snapshot.data();

            // ----------------------------------------------
            // OTP must be verified
            // ----------------------------------------------

            if (
                data.verified !== true
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Please verify the OTP first."

                });
            }

            // ----------------------------------------------
            // Verification expiry
            // ----------------------------------------------

            const verifiedAt =
                data.verifiedAt?.toMillis?.() ||
                0;

            if (
                Date.now() -
                verifiedAt >
                10 * 60 * 1000
            ) {

                await otpRef.delete();

                return res.status(400).json({

                    success: false,

                    message:
                        "Verification expired. Please verify again."

                });
            }

            // ----------------------------------------------
            // Find Firebase user
            // ----------------------------------------------

            let userRecord;

            try {

                userRecord =
                    await firebaseAuth
                        .getUserByEmail(
                            email
                        );

            } catch (error) {

                if (
                    error.code ===
                    "auth/user-not-found"
                ) {

                    return res.status(404).json({

                        success: false,

                        message:
                            "No MedZoneX account exists with this email."

                    });
                }

                throw error;
            }

            // ----------------------------------------------
            // Update password
            // ----------------------------------------------

            await firebaseAuth.updateUser(
                userRecord.uid,
                {
                    password:
                        newPassword
                }
            );

            // ----------------------------------------------
            // Delete used OTP
            // ----------------------------------------------

            await otpRef.delete();

            return res.json({

                success: true,

                message:
                    "Password reset successfully."

            });

        } catch (error) {

            console.error(
                "RESET PASSWORD ERROR:",
                error.message
            );

            return res.status(500).json({

                success: false,

                message:
                    "Unable to reset password."

            });
        }
    }
);

// ======================================================
// HEALTH CHECK
// ======================================================

app.get(
    "/api/health",
    (req, res) => {

        res.json({

            success: true,

            service:
                "MedZoneX Backend",

            status:
                "running",

            firebase:
                firebaseInitialized,

            resend:
                resendVerified,

            timestamp:
                new Date().toISOString()

        });
    }
);

app.post(
    "/api/inventory/recognize-medicine",
    upload.single("medicineImage"),
    async (req, res) => {

        try {

                    // Verify Firebase user
                    const decodedToken =
                        await authenticateFirebaseRequest(req);

                    // Verify trial or paid subscription
                    const access =
                        await verifySubscriptionAccess(decodedToken.uid);

                    if (!access.active) {
                        return res.status(403).json({
                            success: false,
                            code: "SUBSCRIPTION_REQUIRED",
                            message:
                                "Your free trial has expired. Please subscribe to continue."
                        });
                    }

            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    message: "Medicine image is required."
                });
            }

            if (!process.env.OPENAI_API_KEY) {
                return res.status(500).json({
                    success: false,
                    message: "OpenAI API key is not configured."
                });
            }

            const supportedMimeTypes = [
                "image/jpeg",
                "image/png",
                "image/webp"
            ];

            if (!supportedMimeTypes.includes(req.file.mimetype)) {
                return res.status(400).json({
                    success: false,
                    code: "UNSUPPORTED_IMAGE_TYPE",
                    message: "Please upload a JPG, PNG, or WEBP image."
                });
            }

            let optimizedImage;

            try {
                optimizedImage = await sharp(req.file.buffer)
                    .rotate()
                    .resize({
                        width: 2000,
                        height: 2000,
                        fit: "inside",
                        withoutEnlargement: true
                    })
                    .flatten({ background: "#ffffff" })
                    .jpeg({
                        quality: 88,
                        mozjpeg: true
                    })
                    .toBuffer();
            } catch (imageError) {
                console.error(
                    "Medicine image processing failed:",
                    imageError.message
                );

                return res.status(400).json({
                    success: false,
                    code: "INVALID_MEDICINE_IMAGE",
                    message: "Image could not be processed. Please upload a clear JPG, PNG, or WEBP photo."
                });
            }

            const base64Image = optimizedImage.toString("base64");
            const mimeType = "image/jpeg";

            const response = await openai.responses.create({

                model: "gpt-5.6-luna",

                text: {
                    format: {
                        type: "json_schema",
                        name: "medicine_recognition",
                        strict: true,
                        schema: {
    type: "object",
    properties: {
        name: { type: "string" },
        genericName: { type: "string" },
        strength: { type: "string" },
        manufacturer: { type: "string" },
        dosageForm: { type: "string" },
        batchNumber: { type: "string" },
        expiryDate: { type: "string" }
    },
    required: [
        "name",
        "genericName",
        "strength",
        "manufacturer",
        "dosageForm",
        "batchNumber",
        "expiryDate"
    ],
    additionalProperties: false
}
                    }
                },

                input: [
                    {
                        role: "user",

                        content: [

                            {
                                type: "input_text",

                                text: `
You are a medicine packaging recognition assistant.

Carefully examine the uploaded medicine package.

Extract ONLY these details when clearly visible and readable:
- Medicine name
- Salt / Generic name
- Strength
- Manufacturer
- Dosage form
- Batch number
- Expiry date

EXPIRY DATE FORMAT:
- Return expiry date in YYYY-MM-DD format.
- If the package shows only MM/YYYY, convert it to the last calendar day of that month.
- Example: 08/2028 becomes 2028-08-31.
- Example: 02/2028 becomes 2028-02-29.
- If a complete date is printed, preserve that date.
- Never invent a month or year.

IMPORTANT:
- Extract every readable detail from these fields.
- If a field is unclear or missing, return an empty string for that field.
- Never guess or invent information.
- Do not skip other readable fields because one field is unclear.
- Do not extract Pack Size / Unit. The user will enter it manually.
- Do not extract prices, quantity, minimum stock or additional details.

Return ONLY valid JSON.
Do not use markdown.
Do not add explanations.

Use exactly the requested JSON fields.
`
                            },

                            {
                                type: "input_image",

                                image_url:
                                    `data:${mimeType};base64,${base64Image}`
                            }

                        ]
                    }
                ]
            });

            const output =
                response.output_text?.trim() || "";

            let medicine;

            try {
                medicine = JSON.parse(output);
            } catch (parseError) {
                console.error("OpenAI JSON parsing error:", parseError.message);
                return res.status(502).json({
                    success: false,
                    code: "INVALID_AI_RESPONSE",
                    message: "Medicine details could not be read. Please upload a clearer image."
                });
            }

            const fields = [
    "name",
    "genericName",
    "strength",
    "manufacturer",
    "dosageForm",
    "batchNumber",
    "expiryDate"
];

            const normalizedMedicine = {};

            for (const field of fields) {
                normalizedMedicine[field] =
                    typeof medicine[field] === "string"
                        ? medicine[field].trim()
                        : "";
            }

            if (!normalizedMedicine.name) {
                return res.status(422).json({
                    success: false,
                    code: "MEDICINE_NOT_RECOGNIZED",
                    message: "Medicine name could not be identified. Please upload a clear photo of the medicine packaging."
                });
            }

            return res.json({
                success: true,
                medicine: normalizedMedicine
            });

                } catch (error) {

                    // Firebase authentication errors
                    if (
                        error.statusCode === 401 ||
                        error.statusCode === 503
                    ) {
                        return res.status(error.statusCode).json({
                            success: false,
                            message: error.message
                        });
                    }

                    // OpenAI credits exhausted or quota unavailable
                    if (
                        error.status === 429 &&
                        (
                            error.code === "credit_balance_exhausted" ||
                            error.code === "insufficient_quota" ||
                            error.type === "insufficient_quota"
                        )
                    ) {
                        console.error(
                            "Medicine recognition unavailable: OpenAI API credits exhausted."
                        );

                        return res.status(503).json({
                            success: false,
                            code: "AI_CREDITS_UNAVAILABLE",
                            message:
                                "Medicine recognition is temporarily unavailable. Please try again later."
                        });
                    }

                    console.error(
                        "Medicine recognition error:",
                        error.message || error
                    );

                    return res.status(500).json({
                        success: false,
                        message:
                            "Medicine recognition failed. Please try again later."
                    });
                }
            }
        );


// ======================================================
// RAZORPAY SUBSCRIPTION HELPERS
// ======================================================

const SUBSCRIPTION_COLLECTION = "razorpaySubscriptions";
const PAYMENT_COLLECTION = "razorpayPayments";
const WEBHOOK_EVENT_COLLECTION = "razorpayWebhookEvents";

const PLAN_DURATIONS_MS = {
    monthly: 30 * 24 * 60 * 60 * 1000,
    threeMonth: 90 * 24 * 60 * 60 * 1000,
    sixMonth: 180 * 24 * 60 * 60 * 1000,
    yearly: 365 * 24 * 60 * 60 * 1000
};

async function authenticateFirebaseRequest(req) {
    if (!firebaseInitialized || !firebaseAuth || !db) {
        const error = new Error(
            "Firebase authentication is unavailable."
        );

        error.statusCode = 503;
        throw error;
    }

    const authorization = req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
        const error = new Error("Authentication required.");
        error.statusCode = 401;
        throw error;
    }

    const idToken = authorization.substring(7).trim();

    if (!idToken) {
        const error = new Error("Authentication token is missing.");
        error.statusCode = 401;
        throw error;
    }

    return firebaseAuth.verifyIdToken(idToken);
}

function requireRazorpay() {
    if (!razorpay || !RAZORPAY_KEY_SECRET) {
        const error = new Error(
            "Razorpay is not configured on the server."
        );

        error.statusCode = 503;
        throw error;
    }
}

function verifyHmacSHA256(
    message,
    suppliedSignature,
    secret
) {
    if (
        typeof message !== "string" &&
        !Buffer.isBuffer(message)
    ) {
        return false;
    }

    if (
        !suppliedSignature ||
        !/^[a-f0-9]{64}$/i.test(suppliedSignature)
    ) {
        return false;
    }

    const expected = crypto
        .createHmac("sha256", secret)
        .update(message)
        .digest();

    const supplied = Buffer.from(
        suppliedSignature,
        "hex"
    );

    return (
        expected.length === supplied.length &&
        crypto.timingSafeEqual(expected, supplied)
    );
}

function getPlan(planKey) {
    const plan = MEDZONEX_PLANS[planKey];

    if (!plan || !plan.razorpayPlanId) {
        const error = new Error(
            "Invalid MedZoneX subscription plan."
        );

        error.statusCode = 400;
        throw error;
    }

    return plan;
}

function getSubscriptionExpiry(planKey, startTime = Date.now()) {
    const duration = PLAN_DURATIONS_MS[planKey];

    if (!duration) {
        throw new Error("Invalid subscription duration.");
    }

    return admin.firestore.Timestamp.fromMillis(
        startTime + duration
    );
}

async function getExistingSubscription(uid) {
    const snapshot = await db
        .collection(SUBSCRIPTION_COLLECTION)
        .where("uid", "==", uid)
        .where("status", "in", ["pending", "active"])
        .limit(1)
        .get();

    if (snapshot.empty) {
        return null;
    }

    return {
        id: snapshot.docs[0].id,
        ...snapshot.docs[0].data()
    };
}

// ======================================================
// RAZORPAY CHECKOUT LOCK — DUPLICATE PREVENTION
// ======================================================

const CHECKOUT_LOCK_COLLECTION = "razorpayCheckoutLocks";

/**
 * Atomically claim a checkout lock for a user.
 * Prevents simultaneous subscription/order creation.
 */
async function claimCheckoutLock(uid, operation, planKey) {
    const lockRef = db
        .collection(CHECKOUT_LOCK_COLLECTION)
        .doc(uid);

    const token = crypto.randomUUID();

    await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(lockRef);

        if (snapshot.exists) {
            const current = snapshot.data() || {};

            const error = new Error(
                current.status === "needs_reconciliation"
                    ? "A previous checkout needs reconciliation. Please contact support before retrying."
                    : "A checkout request is already in progress. Please wait before retrying."
            );

            error.statusCode = 409;
            throw error;
        }

        transaction.create(lockRef, {
            uid,
            operation,
            planKey,
            token,
            status: "creating",
            createdAt:
                admin.firestore.FieldValue.serverTimestamp(),
            updatedAt:
                admin.firestore.FieldValue.serverTimestamp()
        });
    });

    return {
        ref: lockRef,
        token
    };
}

/**
 * Release a checkout lock only when its token matches.
 */
async function releaseCheckoutLock(lock) {
    if (!lock?.ref || !lock?.token) {
        return;
    }

    await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(lock.ref);

        if (
            snapshot.exists &&
            snapshot.data()?.token === lock.token
        ) {
            transaction.delete(lock.ref);
        }
    });
}

/**
 * Preserve the lock when the Razorpay API outcome is uncertain.
 * This avoids blindly creating a duplicate subscription or order.
 */
async function markCheckoutNeedsReconciliation(
    lock,
    resourceId = null,
    reason = "unknown_outcome"
) {
    if (!lock?.ref || !lock?.token) {
        return;
    }

    await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(lock.ref);

        if (
            snapshot.exists &&
            snapshot.data()?.token === lock.token
        ) {
            transaction.update(lock.ref, {
                status: "needs_reconciliation",
                resourceId: resourceId || null,
                reconciliationReason: reason,
                updatedAt:
                    admin.firestore.FieldValue.serverTimestamp()
            });
        }
    });
}

// ======================================================
// VERIFY MEDZONEX SUBSCRIPTION ACCESS
// ======================================================

async function verifySubscriptionAccess(uid) {
    const userDoc = await db
        .collection("users")
        .doc(uid)
        .get();

    if (!userDoc.exists) {
        return {
            active: false,
            status: "locked"
        };
    }

    const userData = userDoc.data() || {};
    const subscription = userData.subscription || {};
    const now = Date.now();

    function toMillis(value) {
        if (!value) return 0;

        if (typeof value.toMillis === "function") {
            return value.toMillis();
        }

        if (typeof value.seconds === "number") {
            return value.seconds * 1000;
        }

        if (
            typeof value === "string" ||
            typeof value === "number"
        ) {
            const parsed = new Date(value).getTime();

            return Number.isFinite(parsed) ? parsed : 0;
        }

        return 0;
    }

    const paidExpiry = toMillis(
        subscription.currentPeriodEnd
    );

    if (
        subscription.status === "active" &&
        paidExpiry > now
    ) {
        return {
            active: true,
            status: "active"
        };
    }

    const trialStart = toMillis(
        userData.trialStartedAt
    );

    const trialExpiry =
        trialStart + 48 * 60 * 60 * 1000;

    if (
        trialStart > 0 &&
        now < trialExpiry
    ) {
        return {
            active: true,
            status: "trial"
        };
    }

    return {
        active: false,
        status: "locked"
    };
}

// ======================================================
// SCHEDULE TRIAL REMINDER EMAILS
// POST /api/reminders/trial/schedule
// ======================================================

app.post("/api/reminders/trial/schedule", async (req, res) => {
    try {
        const decodedToken = await authenticateFirebaseRequest(req);
        const uid = decodedToken.uid;

        const userRef = db.collection("users").doc(uid);
        const now = Date.now();

        const result = await db.runTransaction(async (transaction) => {
            const userSnapshot = await transaction.get(userRef);

            if (!userSnapshot.exists) {
                const error = new Error("User account was not found.");
                error.statusCode = 404;
                throw error;
            }

            const userData = userSnapshot.data() || {};
            const subscription = userData.subscription || {};
            const trialStartMs = reminderTimestampMillis(
                userData.trialStartedAt
            );

            if (trialStartMs <= 0) {
                const error = new Error("Trial start date is unavailable.");
                error.statusCode = 400;
                throw error;
            }

            const paidExpiryMs = reminderTimestampMillis(
                subscription.currentPeriodEnd
            );

            if (
                subscription.status === "active" &&
                paidExpiryMs > now
            ) {
                return { scheduled: 0, reason: "paid_subscription_active" };
            }

            const trialExpiryMs = trialStartMs + 48 * 60 * 60 * 1000;

            if (now >= trialExpiryMs) {
                return { scheduled: 0, reason: "trial_already_expired" };
            }

            const reminderDefinitions = [
                { key: "2h", offsetMs: 2 * 60 * 60 * 1000 },
                { key: "24h", offsetMs: 24 * 60 * 60 * 1000 },
                { key: "48h", offsetMs: 48 * 60 * 60 * 1000 },
                { key: "49h", offsetMs: 49 * 60 * 60 * 1000 }
            ];

            const jobs = reminderDefinitions.map((item) => {
                const jobId = "trial_" + uid + "_" + item.key;

                return {
                    ref: db
                        .collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
                        .doc(jobId),
                    jobId,
                    dueAt: admin.firestore.Timestamp.fromMillis(
                        trialStartMs + item.offsetMs
                    ),
                    reminderKey: item.key
                };
            });

            // All reads happen before writes in this transaction.
            const jobSnapshots = [];

            for (const job of jobs) {
                jobSnapshots.push(
                    await transaction.get(job.ref)
                );
            }

            let scheduled = 0;

            jobs.forEach((job, index) => {
                const existingSnapshot = jobSnapshots[index];

                if (existingSnapshot.exists) {
                    const existingJob = existingSnapshot.data() || {};
                    const scheduledDueAt = reminderTimestampMillis(job.dueAt);

                    if (
                        existingJob.status === "failed_permanently" &&
                        scheduledDueAt >= now - SUBSCRIPTION_REMINDER_MAX_LATE_MS
                    ) {
                        transaction.update(job.ref, {
                            status: "pending",
                            attempts: 0,
                            dueAt: job.dueAt,
                            nextRetryAt: admin.firestore.FieldValue.delete(),
                            lastError: admin.firestore.FieldValue.delete(),
                            updatedAt: admin.firestore.FieldValue.serverTimestamp()
                        });
                        scheduled++;
                    }

                    return;
                }

                transaction.create(job.ref, {
                    type: "trial",
                    reminderKey: job.reminderKey,
                    uid,
                    email: userData.email || decodedToken.email || "",
                    storeName: userData.storeName || "",
                    dueAt: job.dueAt,
                    trialStartedAt: admin.firestore.Timestamp.fromMillis(
                        trialStartMs
                    ),
                    status: "pending",
                    attempts: 0,
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });

                scheduled++;
            });

            return { scheduled, reason: "trial_reminders_scheduled" };
        });

        return res.status(200).json({
            success: true,
            ...result
        });

    } catch (error) {
        console.error(
            "[TRIAL REMINDER] Scheduling failed:",
            error.message
        );

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Unable to schedule trial reminders."
        });
    }
});


// ======================================================
// CREATE RAZORPAY RECURRING SUBSCRIPTION
// POST /api/subscription/create
// ======================================================

app.post(
    "/api/subscription/create",
    async (req, res) => {
        let checkoutLock = null;
        let razorpayRequestStarted = false;

        try {
            requireRazorpay();

            const decodedToken =
                await authenticateFirebaseRequest(req);

            const uid = decodedToken.uid;
            const email = decodedToken.email || "";

            // Fetch registered customer details from Firestore
            const userSnapshot = await db
                .collection("users")
                .doc(uid)
                .get();

            const userData = userSnapshot.exists
                ? userSnapshot.data()
                : {};

            const customerPhone = String(
                req.body.customerPhone || ""
            ).trim();

            if (!/^[6-9]\d{9}$/.test(customerPhone)) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Enter a valid 10-digit Indian mobile number."
                });
            }

            const planKey = String(
                req.body.planKey || ""
            ).trim();

            const selectedPlan = getPlan(planKey);

            if (!email) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Your account does not have an email address."
                });
            }

            // Check existing subscription against Razorpay's actual status.
            const existing = await getExistingSubscription(uid);

            if (existing) {
                const existingSubscriptionId =
                    existing.razorpaySubscriptionId ||
                    (String(existing.id || "").startsWith("sub_")
                        ? existing.id
                        : null);

                if (!existingSubscriptionId) {
                    return res.status(409).json({
                        success: false,
                        code: "SUBSCRIPTION_RECONCILIATION_REQUIRED",
                        message:
                            "Your previous subscription needs reconciliation. Please contact support@medzonex.site."
                    });
                }

                let razorpayExisting;

                try {
                    razorpayExisting =
                        await razorpay.subscriptions.fetch(existingSubscriptionId);
                } catch (fetchError) {
                    console.error(
                        "Existing Razorpay subscription lookup failed:",
                        fetchError?.error?.description || fetchError.message
                    );

                    return res.status(503).json({
                        success: false,
                        code: "SUBSCRIPTION_STATUS_UNAVAILABLE",
                        message:
                            "Unable to verify your previous subscription. Please try again shortly."
                    });
                }

                let actualStatus =
                    String(razorpayExisting.status || "").toLowerCase();

                const existingPlanKey =
                    String(existing.planKey || "").trim();

                const existingRazorpayPlanId =
                    String(razorpayExisting.plan_id || "").trim();

                const samePlan =
                    existingPlanKey === planKey &&
                    existingRazorpayPlanId === selectedPlan.razorpayPlanId;

                // Reuse only a created subscription belonging to the selected plan.
                if (actualStatus === "created" && samePlan) {
                    await db
                        .collection(SUBSCRIPTION_COLLECTION)
                        .doc(existing.id)
                        .set({
                            razorpaySubscriptionId: existingSubscriptionId,
                            razorpayStatus: actualStatus,
                            updatedAt:
                                admin.firestore.FieldValue.serverTimestamp()
                        }, { merge: true });

                    return res.json({
                        success: true,
                        reusedExistingSubscription: true,
                        keyId: RAZORPAY_KEY_ID,
                        subscriptionId: existingSubscriptionId,
                        planKey,
                        planName: selectedPlan.name,
                        amount: selectedPlan.amount,
                        currency: "INR"
                    });
                }

                // Only an unauthorised "created" subscription can be
                // automatically replaced with another plan.
                if (actualStatus === "created" && !samePlan) {
                    checkoutLock = await claimCheckoutLock(
                        uid,
                        "recurring_subscription",
                        planKey
                    );

                    try {
                        // Cancellation is an external, potentially uncertain action.
                        razorpayRequestStarted = true;

                        await razorpay.subscriptions.cancel(
                            existingSubscriptionId,
                            false
                        );

                        const verified =
                            await razorpay.subscriptions.fetch(
                                existingSubscriptionId
                            );

                        actualStatus =
                            String(verified.status || "").toLowerCase();

                        if (actualStatus !== "cancelled") {
                            await markCheckoutNeedsReconciliation(
                                checkoutLock,
                                existingSubscriptionId,
                                "old_subscription_cancellation_unconfirmed"
                            );

                            checkoutLock = null;

                            return res.status(409).json({
                                success: false,
                                code: "SUBSCRIPTION_CANCELLATION_UNCONFIRMED",
                                razorpayStatus: actualStatus,
                                message:
                                    "Razorpay has not confirmed cancellation of your previous subscription yet. No new subscription was created. Please retry later or contact support@medzonex.site."
                            });
                        }

                        await db
                            .collection(SUBSCRIPTION_COLLECTION)
                            .doc(existing.id)
                            .set({
                                razorpayStatus: "cancelled",
                                status: "cancelled",
                                planSwitchCancelledAt:
                                    admin.firestore.FieldValue.serverTimestamp(),
                                updatedAt:
                                    admin.firestore.FieldValue.serverTimestamp()
                            }, { merge: true });

                        // The old subscription is now verified as cancelled.
                        // Continue with new-plan creation while holding the lock.
                        razorpayRequestStarted = false;
                    } catch (cancelError) {
                        console.error(
                            "Previous subscription cancellation could not be verified:",
                            cancelError?.error?.description || cancelError.message
                        );

                        await markCheckoutNeedsReconciliation(
                            checkoutLock,
                            existingSubscriptionId,
                            "old_subscription_cancellation_outcome_uncertain"
                        );

                        checkoutLock = null;

                        return res.status(409).json({
                            success: false,
                            code: "SUBSCRIPTION_CANCELLATION_REQUIRES_REVIEW",
                            message:
                                "We could not confirm cancellation of your previous subscription. No new subscription was created. Please contact support@medzonex.site."
                        });
                    }
                } else if (
                    actualStatus === "authenticated" ||
                    actualStatus === "active" ||
                    actualStatus === "pending"
                ) {
                    return res.status(409).json({
                        success: false,
                        code: "SUBSCRIPTION_IN_PROGRESS",
                        razorpayStatus: actualStatus,
                        message:
                            "Your existing subscription is authorised or undergoing payment processing. Please verify its status before switching plans."
                    });
                } else if (actualStatus !== "created") {
                    return res.status(409).json({
                        success: false,
                        code: "SUBSCRIPTION_REQUIRES_REVIEW",
                        razorpayStatus: actualStatus,
                        message:
                            "Your previous subscription needs status reconciliation before another subscription can be created."
                    });
                }
            }

            // Atomically prevent concurrent checkout requests.
            if (!checkoutLock) {
                checkoutLock = await claimCheckoutLock(
                    uid,
                    "recurring_subscription",
                    planKey
                );
            }

            // Once the external request starts, its outcome may be uncertain
            // if a network error occurs. Preserve the lock in that case.
            razorpayRequestStarted = true;

            // total_count is the number of billing cycles.
            // Twelve cycles means the subscription is finite.
            const subscription =
                await razorpay.subscriptions.create({
                    plan_id: selectedPlan.razorpayPlanId,
                    total_count: selectedPlan.totalCount,
                    quantity: 1,
                    customer_notify: true,

                    notes: {
                        uid,
                        planKey,
                        product: "MedZoneX"
                    }
                });

            await db
                .collection(SUBSCRIPTION_COLLECTION)
                .doc(subscription.id)
                .set({
                    uid,
                    email,
                    planKey,
                    planName: selectedPlan.name,
                    amount: selectedPlan.amount,
                    customerPhone,
                    storeName: userData.storeName || "Not provided",

                    razorpaySubscriptionId:
                        subscription.id,

                    razorpayPlanId:
                        selectedPlan.razorpayPlanId,

                    razorpayStatus:
                        subscription.status || "created",

                    status: "pending",

                    currentPeriodEnd: null,

                    createdAt:
                        admin.firestore.FieldValue
                            .serverTimestamp(),

                    updatedAt:
                        admin.firestore.FieldValue
                            .serverTimestamp()
                });

                // Subscription has been saved successfully.
                // The checkout lock can now be released.
                await releaseCheckoutLock(checkoutLock);
                checkoutLock = null;

            return res.json({
                success: true,

                keyId: RAZORPAY_KEY_ID,

                subscriptionId: subscription.id,

                planKey,

                planName: selectedPlan.name,

                amount: selectedPlan.amount,

                currency: "INR",

                shortUrl: subscription.short_url || null
            });


        } catch (error) {

            if (checkoutLock) {
                try {
                    if (razorpayRequestStarted) {
                        await markCheckoutNeedsReconciliation(
                            checkoutLock,
                            null,
                            "subscription_creation_outcome_uncertain"
                        );
                    } else {
                        await releaseCheckoutLock(checkoutLock);
                    }
                } catch (lockError) {
                    console.error(
                        "Subscription checkout lock recovery error:",
                        lockError.message
                    );
                }
            }

            console.error(
                "Razorpay subscription creation error:",
                error
            );

            return res.status(
                error.statusCode || 500
            ).json({
                success: false,
                message:
                    error.statusCode
                        ? error.message
                        : "Unable to create Razorpay subscription."
            });
        }
    }
);

// ======================================================
// CREATE MANUAL PAYMENT ORDER
// POST /api/subscription/manual-order
// ======================================================

app.post(
    "/api/subscription/manual-order",
    async (req, res) => {
        let checkoutLock = null;
        let razorpayRequestStarted = false;

        try {
            requireRazorpay();

            if (!firebaseInitialized || !db) {
                return res.status(503).json({
                    success: false,
                    message: "Database is unavailable."
                });
            }

            const decodedToken =
                await authenticateFirebaseRequest(req);

            const uid = decodedToken.uid;

            const planKey = String(
                req.body?.planKey || ""
            ).trim();

            const selectedPlan = getPlan(planKey);

            if (!selectedPlan) {
                return res.status(400).json({
                    success: false,
                    message: "Please select a valid subscription plan."
                });
            }

            // Read the user's current subscription.
            const userRef = db
                .collection("users")
                .doc(uid);

            const userSnapshot = await userRef.get();

            if (!userSnapshot.exists) {
                return res.status(404).json({
                    success: false,
                    message: "User account was not found."
                });
            }

            const userData = userSnapshot.data() || {};
            const currentSubscription =
                userData.subscription || {};

            const currentExpiry =
                currentSubscription.currentPeriodEnd
                    ?.toMillis?.() || 0;

            const currentStatus =
                String(currentSubscription.status || "")
                    .toLowerCase();

            const currentRecurringId =
                currentSubscription.razorpaySubscriptionId;

            // Do not create a manual order while a recurring
            // subscription is still active or awaiting payment.
            if (
                currentRecurringId &&
                [
                    "created",
                    "authenticated",
                    "pending",
                    "active",
                    "halted",
                    "paused"
                ].includes(currentStatus)
            ) {
                return res.status(409).json({
                    success: false,
                    code: "RECURRING_SUBSCRIPTION_EXISTS",
                    message:
                        "A recurring subscription already exists. Manage that subscription before starting manual payment."
                });
            }

            // Do not start another manual payment while an
            // earlier manual order is still awaiting verification.
            const pendingPayments = await db
                .collection(PAYMENT_COLLECTION)
                .where("uid", "==", uid)
                .where("status", "==", "created")
                .limit(10)
                .get();

            if (!pendingPayments.empty) {
                return res.status(409).json({
                    success: false,
                    code: "PAYMENT_ALREADY_PENDING",
                    message:
                        "A payment is already pending. Complete or resolve it before creating another order."
                });
            }

            // If a manual subscription is currently paid,
            // do not start another manual payment until it expires.
            if (
                !currentRecurringId &&
                currentStatus === "active" &&
                currentExpiry > Date.now()
            ) {
                return res.status(409).json({
                    success: false,
                    code: "SUBSCRIPTION_ALREADY_ACTIVE",
                    message:
                        "Your subscription is already active."
                });
            }

            // Prevent simultaneous manual payment order creation.
            checkoutLock = await claimCheckoutLock(
                uid,
                "manual_payment_order",
                planKey
            );

            razorpayRequestStarted = true;

            const order = await razorpay.orders.create({
                amount: selectedPlan.amount * 100,
                currency: "INR",

                receipt:
                    `mzx_${crypto.randomBytes(8).toString("hex")}`,

                notes: {
                    uid,
                    planKey,
                    product: "MedZoneX",
                    paymentType: "manual_subscription_payment"
                }
            });

            await db
                .collection(PAYMENT_COLLECTION)
                .doc(order.id)
                .set({
                    uid,
                    planKey,
                    planName: selectedPlan.name,
                    amount: selectedPlan.amount * 100,
                    currency: "INR",
                    razorpayOrderId: order.id,
                    status: "created",

                    createdAt:
                        admin.firestore.FieldValue
                            .serverTimestamp()
                });

                // Payment order is saved in Firestore.
                await releaseCheckoutLock(checkoutLock);
                checkoutLock = null;

            return res.json({
                success: true,
                keyId: RAZORPAY_KEY_ID,
                orderId: order.id,
                amount: order.amount,
                currency: order.currency,
                planKey,
                planName: selectedPlan.name
            });

        } catch (error) {

             if (checkoutLock) {
                 try {
                     if (razorpayRequestStarted) {
                         await markCheckoutNeedsReconciliation(
                             checkoutLock,
                             null,
                             "manual_order_creation_outcome_uncertain"
                         );
                     } else {
                         await releaseCheckoutLock(checkoutLock);
                     }
                 } catch (lockError) {
                     console.error(
                         "Manual checkout lock recovery error:",
                         lockError.message
                     );
                 }
             }

            console.error(
                "Manual payment order error:",
                error
            );

            return res.status(
                error.statusCode || 500
            ).json({
                success: false,
                message:
                    error.statusCode
                        ? error.message
                        : "Unable to create payment order."
            });
        }
    }
);

// ======================================================
// VERIFY MANUAL PAYMENT
// POST /api/subscription/verify-manual-payment
// ======================================================

app.post(
    "/api/subscription/verify-manual-payment",
    async (req, res) => {
        try {
            requireRazorpay();

            const decodedToken =
                await authenticateFirebaseRequest(req);

            const uid = decodedToken.uid;

            const orderId = String(
                req.body.razorpay_order_id || ""
            );

            const paymentId = String(
                req.body.razorpay_payment_id || ""
            );

            const signature = String(
                req.body.razorpay_signature || ""
            );

            if (!orderId || !paymentId || !signature) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Razorpay payment verification details are missing."
                });
            }

            const paymentRef = db
                .collection(PAYMENT_COLLECTION)
                .doc(orderId);

            const paymentDoc = await paymentRef.get();

            if (!paymentDoc.exists) {
                return res.status(404).json({
                    success: false,
                    message: "Payment order not found."
                });
            }

            const paymentData = paymentDoc.data();

            if (paymentData.uid !== uid) {
                return res.status(403).json({
                    success: false,
                    message:
                        "This payment order does not belong to your account."
                });
            }

            const validSignature = verifyHmacSHA256(
                `${orderId}|${paymentId}`,
                signature,
                RAZORPAY_KEY_SECRET
            );

            if (!validSignature) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid payment signature."
                });
            }

            // Fetch and validate payment directly from Razorpay.
            const payment =
                await razorpay.payments.fetch(paymentId);

            if (
                payment.order_id !== orderId ||
                payment.status !== "captured" ||
                Number(payment.amount) !== Number(paymentData.amount) ||
                payment.currency !== "INR"
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Payment is not captured or its details do not match."
                });
            }

            // Verify that the payment belongs to a valid MedZoneX plan.
            const verifiedPlan = MEDZONEX_PLANS[paymentData.planKey];

            if (
                !verifiedPlan ||
                Number(payment.amount) !== Number(verifiedPlan.amount) * 100 ||
                paymentData.currency !== "INR" ||
                paymentData.razorpayOrderId !== orderId
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Payment order does not match a valid MedZoneX plan."
                });
            }

            // Return already-processed success only after signature
            // and Razorpay payment details have been verified.
            if (paymentData.status === "paid") {
                if (paymentData.razorpayPaymentId !== paymentId) {
                    return res.status(409).json({
                        success: false,
                        message:
                            "This order was already processed with a different payment."
                    });
                }

                return res.json({
                    success: true,
                    alreadyProcessed: true,
                    message: "Payment was already verified."
                });
            }

            const planKey = paymentData.planKey;

            const userRef = db
                .collection("users")
                .doc(uid);

            const now = Date.now();

            const transactionResult = await db.runTransaction(async (transaction) => {
                const freshPayment =
                    await transaction.get(paymentRef);

                if (!freshPayment.exists) {
                    throw new Error("Payment record disappeared.");
                }

                const freshPaymentData = freshPayment.data();

                // Revalidate ownership and order binding inside the transaction.
                if (
                    freshPaymentData.uid !== uid ||
                    freshPaymentData.razorpayOrderId !== orderId
                ) {
                    throw new Error(
                        "Payment ownership or order mismatch."
                    );
                }

                // Revalidate the plan and amount against the fresh Firestore record.
                const freshPlan =
                    MEDZONEX_PLANS[freshPaymentData.planKey];

                if (
                    !freshPlan ||
                    freshPaymentData.currency !== "INR" ||
                    Number(freshPaymentData.amount) !==
                        Number(freshPlan.amount) * 100 ||
                    freshPaymentData.planKey !== paymentData.planKey
                ) {
                    throw new Error(
                        "Fresh payment record failed plan validation."
                    );
                }

                // Do not process an order already associated with another payment.
                if (freshPaymentData.status === "paid") {
                    if (freshPaymentData.razorpayPaymentId !== paymentId) {
                        throw new Error(
                            "Order was already processed with another payment."
                        );
                    }

                    return {
                        applied: true,
                        alreadyPaid: true
                    };
                }

                // Only a newly created order can grant subscription access.
                if (freshPaymentData.status !== "created") {
                    throw new Error(
                        "This payment order cannot be processed again."
                    );
                }

                const invoiceJobRef = db
                    .collection(INVOICE_EMAIL_JOB_COLLECTION)
                    .doc(`paid_${paymentId}`);

                const invoiceJobSnapshot =
                    await transaction.get(invoiceJobRef);

                // Read manual payment dashboard notification before writes.
                const safeManualPaymentId = String(paymentId)
                    .replace(/[^a-zA-Z0-9_-]/g, "_");

                const manualPaymentNotificationRef = userRef
                    .collection("notifications")
                    .doc("payment_" + safeManualPaymentId);

                const manualPaymentNotificationSnapshot =
                    await transaction.get(manualPaymentNotificationRef);

                const freshUser = await transaction.get(userRef);

                if (!freshUser.exists) {
                    throw new Error("User account was not found.");
                }

                const userData = freshUser.data() || {};

                const currentSubscription =
                    userData.subscription || {};

                // Prepare and read all manual-payment reminder jobs
                // before any transaction writes.
                const manualReminderDefinitions =
                    getPaidSubscriptionReminderDefinitions(planKey, 2);

                const manualReminderJobs = manualReminderDefinitions.map((item) => ({
                    key: item.key,
                    offsetMs: item.offsetMs,
                    ref: db.collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
                        .doc(`manual_${paymentId}_${item.key}`)
                }));

                for (const reminder of manualReminderJobs) {
                    reminder.snapshot = await transaction.get(reminder.ref);
                }

                const existingExpiry =
                    currentSubscription.currentPeriodEnd
                        ?.toMillis?.() || 0;

                const currentStatus =
                    String(currentSubscription.status || "").toLowerCase();

                const currentRecurringId =
                    currentSubscription.razorpaySubscriptionId || null;

                const nowMs = Date.now();

                if (
                    currentRecurringId &&
                    ["created", "authenticated", "pending", "active", "halted", "paused"]
                        .includes(currentStatus)
                ) {
                    transaction.update(paymentRef, {
                        status: "captured_conflict",
                        razorpayPaymentId: paymentId,
                        conflictReason:
                            "A recurring subscription exists; manual payment needs review.",
                        updatedAt: serverTimestamp()
                    });

                    return {
                        applied: false,
                        conflict: true
                    };
                }

                const paymentCreatedAt =
                    freshPaymentData.createdAt?.toMillis?.() || 0;

                const subscriptionUpdatedAt =
                    currentSubscription.updatedAt?.toMillis?.() || 0;

                if (
                    currentStatus === "active" &&
                    existingExpiry > nowMs &&
                    subscriptionUpdatedAt > paymentCreatedAt
                ) {
                    transaction.update(paymentRef, {
                        status: "captured_conflict",
                        razorpayPaymentId: paymentId,
                        conflictReason:
                            "Subscription is already active; manual payment needs review.",
                        updatedAt: serverTimestamp()
                    });

                    return {
                        applied: false,
                        conflict: true
                    };
                }
                const periodStart =
                    Math.max(now, existingExpiry);

                const expiry =
                    getSubscriptionExpiry(
                        planKey,
                        periodStart
                    );

                const periodEndMs = expiry.toMillis();

                // Create idempotent reminder jobs for manual Razorpay payments.
                for (const reminder of manualReminderJobs) {
                    if (reminder.snapshot?.exists) continue;

                    transaction.create(reminder.ref, {
                        type: "paid",
                        provider: "manual",
                        scheduleVersion: 2,
                        reminderKey: reminder.key,
                        uid,
                        email: userData.email || decodedToken.email || "",
                        storeName: userData.storeName || "Not provided",
                        paymentId,
                        orderId,
                        subscriptionId: null,
                        planKey,
                        planName: freshPaymentData.planName || freshPlan.name,
                        periodEndMs,
                        dueAt: admin.firestore.Timestamp.fromMillis(
                            periodEndMs + reminder.offsetMs
                        ),
                        status: "pending",
                        attempts: 0,
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                        updatedAt: admin.firestore.FieldValue.serverTimestamp()
                    });
                }

                transaction.set(
                    userRef,
                    {
                        subscription: {
                            provider: "razorpay",
                            status: "active",
                            planKey,
                            planName: paymentData.planName,

                            currentPeriodStart:
                                admin.firestore.Timestamp
                                    .fromMillis(periodStart),

                            currentPeriodEnd: expiry,

                            lastPaymentId: paymentId,
                            lastOrderId: orderId,

                            updatedAt:
                                admin.firestore.FieldValue
                                    .serverTimestamp()
                        }
                    },
                    { merge: true }
                );

                transaction.update(paymentRef, {
                    status: "paid",
                    razorpayPaymentId: paymentId,

                    paidAt:
                        admin.firestore.FieldValue
                            .serverTimestamp(),

                    updatedAt:
                        admin.firestore.FieldValue
                            .serverTimestamp()
                });

                // Create one dashboard notification per Razorpay payment ID.
                if (!manualPaymentNotificationSnapshot.exists) {
                    transaction.create(manualPaymentNotificationRef, {
                        type: "payment_succeeded",
                        title: "Payment successful",
                        message:
                            "Your MedZoneX subscription payment of ₹" +
                            Number(freshPlan.amount).toLocaleString("en-IN") +
                            " was successful.",
                        isRead: false,
                        readAt: null,
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                        source: "payment",
                        paymentId,
                        orderId,
                        subscriptionId: null,
                        amount: Number(freshPlan.amount),
                        currency: "INR",
                        storeName: userData.storeName || "MedZoneX Customer"
                    });
                }

                // Create exactly one invoice email job per payment.
                if (!invoiceJobSnapshot.exists) {
                    const paidAt = admin.firestore.Timestamp.fromMillis(now);

                    transaction.set(invoiceJobRef, {
                        type: "payment_succeeded",
                        uid,
                        email: userData.email || decodedToken.email || "",
                        phone: userData.phone || userData.mobile || "",
                        storeName: userData.storeName || "Not provided",
                        planKey: freshPaymentData.planKey,
                        planName: freshPaymentData.planName || freshPlan.name,
                        amount: Number(freshPlan.amount),
                        paymentId,
                        orderId,
                        subscriptionId: null,
                        paidAt,
                        periodStart: admin.firestore.Timestamp.fromMillis(periodStart),
                        periodEnd: expiry,
                        status: "pending",
                        attempts: 0,
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                        updatedAt: admin.firestore.FieldValue.serverTimestamp()
                    });
                }

                return {
                    applied: true,
                    alreadyPaid: false
                };

            });

            if (transactionResult?.conflict) {
                return res.status(409).json({
                    success: false,
                    conflict: true,
                    paymentRecorded: true,
                    message:
                        "Payment was received, but could not be applied automatically. Please contact support."
                });
            }

            if (
                transactionResult?.applied &&
                !transactionResult?.alreadyPaid
            ) {
                await cleanupOldSubscriptionReminders(
                    uid,
                    paymentId
                );
            }

            return res.json({
                success: true,
                verified: true,
                message:
                    "Payment verified. Subscription access has been updated."
            });

        } catch (error) {
            console.error(
                "Manual payment verification error:",
                error
            );

            return res.status(
                error.statusCode || 500
            ).json({
                success: false,
                message:
                    error.statusCode
                        ? error.message
                        : "Unable to verify payment."
            });
        }
    }
);

// ======================================================
// GET SUBSCRIPTION STATUS
// GET /api/subscription/status
// ======================================================

app.get(
    "/api/subscription/status",
    async (req, res) => {
        try {
            const decodedToken =
                await authenticateFirebaseRequest(req);

            const uid = decodedToken.uid;

            const userDoc = await db
                .collection("users")
                .doc(uid)
                .get();

            // Missing user document: deny access
            if (!userDoc.exists) {
                return res.json({
                    success: true,
                    active: false,
                    status: "locked",
                    reason: "user_not_found",
                    planKey: null,
                    expiresAt: null
                });
            }

            const userData = userDoc.data() || {};
            const subscription = userData.subscription || {};
            const now = Date.now();

            // Convert Firestore Timestamp or supported date values to milliseconds
            const toMillis = (value) => {
                if (!value) return 0;

                if (typeof value.toMillis === "function") {
                    return value.toMillis();
                }

                if (typeof value.seconds === "number") {
                    return value.seconds * 1000;
                }

                if (typeof value === "string" || typeof value === "number") {
                    const parsed = new Date(value).getTime();
                    return Number.isFinite(parsed) ? parsed : 0;
                }

                return 0;
            };

            // 1. Check paid subscription first
            const paidExpiry =
                toMillis(subscription.currentPeriodEnd);

            const paidStatus =
                subscription.status === "active" &&
                paidExpiry > now;

            if (paidStatus) {
                return res.json({
                    success: true,
                    active: true,
                    status: "active",
                    accessType: "subscription",
                    planKey: subscription.planKey || null,
                    expiresAt: new Date(paidExpiry).toISOString()
                });
            }

            // 2. Check the 48-hour free trial
            const trialStart =
                toMillis(userData.trialStartedAt);

            const trialDurationMs =
                48 * 60 * 60 * 1000;

            const trialExpiry =
                trialStart > 0
                    ? trialStart + trialDurationMs
                    : 0;

            const trialActive =
                trialStart > 0 &&
                now < trialExpiry;

            if (trialActive) {
                return res.json({
                    success: true,
                    active: true,
                    status: "trial",
                    accessType: "trial",
                    planKey: null,
                    expiresAt: new Date(trialExpiry).toISOString()
                });
            }

            // 3. Neither paid access nor trial is valid
            return res.json({
                success: true,
                active: false,
                status: "locked",
                reason: trialStart > 0
                    ? "trial_expired"
                    : "trial_start_missing",
                planKey: subscription.planKey || null,
                expiresAt: null
            });

        } catch (error) {
            console.error(
                "Subscription status error:",
                error
            );

            return res.status(
                error.statusCode || 500
            ).json({
                success: false,
                active: false,
                status: "locked",
                message: error.statusCode
                    ? error.message
                    : "Unable to fetch subscription status."
            });
        }
    }
);

// ======================================================
// SECURE SUBSCRIPTION PAYMENT RECONCILIATION
// POST /api/subscription/reconcile
// ======================================================

app.post(
    "/api/subscription/reconcile",
    async (req, res) => {
        try {
            if (!razorpay || !firebaseInitialized || !db) {
                return res.status(503).json({
                    success: false,
                    message: "Payment service is unavailable."
                });
            }

            // 1. Authenticate Firebase user.
            const decodedToken =
                await authenticateFirebaseRequest(req);

            const uid = decodedToken.uid;

            // 2. Find this user's pending/active Razorpay subscription.
            const recordsSnapshot = await db
                .collection(SUBSCRIPTION_COLLECTION)
                .where("uid", "==", uid)
                .get();

            const candidates = recordsSnapshot.docs
                .filter((doc) => {
                    const data = doc.data();

                    return (
                        ["pending", "active"].includes(data.status) &&
                        data.razorpayStatus === "active"
                    );
                });

            if (candidates.length !== 1) {
                return res.status(409).json({
                    success: false,
                    message:
                        candidates.length === 0
                            ? "No eligible subscription was found."
                            : "Multiple subscriptions require manual review."
                });
            }

            const subscriptionDoc = candidates[0];

            const subscriptionId = subscriptionDoc.id;

            const subscriptionRecord =
                subscriptionDoc.data();

            const planKey = subscriptionRecord.planKey;

            const expectedPlan = MEDZONEX_PLANS[planKey];

            if (!expectedPlan) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid subscription plan."
                });
            }

            // 3. Verify stored subscription ownership and plan.
            if (
                subscriptionRecord.uid !== uid ||
                subscriptionRecord.razorpaySubscriptionId !== subscriptionId ||
                subscriptionRecord.razorpayPlanId !== expectedPlan.razorpayPlanId ||
                Number(subscriptionRecord.amount) !== Number(expectedPlan.amount)
            ) {
                return res.status(403).json({
                    success: false,
                    message: "Subscription ownership or plan verification failed."
                });
            }

            // 4. Find the original verified webhook event.
            const eventSnapshot = await db
                .collection(WEBHOOK_EVENT_COLLECTION)
                .where("subscriptionId", "==", subscriptionId)
                .get();

            const candidateEvents = eventSnapshot.docs.filter((doc) => {
                const data = doc.data();
                const payload = data.eventPayload;
                const payment = payload?.payload?.payment?.entity;
                const eventSubscription = payload?.payload?.subscription?.entity;

                return (
                    ["subscription.activated", "subscription.charged"].includes(data.eventType) &&
                    eventSubscription?.id === subscriptionId &&
                    payment?.id &&
                    payment?.invoice_id &&
                    payment.status === "captured"
                );
            });

            const uniquePayments = new Map();

            for (const doc of candidateEvents) {
                const payment = doc.data().eventPayload?.payload?.payment?.entity;
                const key = `${payment.id}:${payment.invoice_id}`;

                if (!uniquePayments.has(key)) uniquePayments.set(key, []);
                uniquePayments.get(key).push(doc);
            }

            if (uniquePayments.size !== 1) {
                return res.status(409).json({
                    success: false,
                    message: "A unique successful payment could not be identified."
                });
            }

            const samePaymentEvents = [...uniquePayments.values()][0];

            samePaymentEvents.sort((a, b) => {
                const aCharged = a.data().eventType === "subscription.charged";
                const bCharged = b.data().eventType === "subscription.charged";
                return Number(bCharged) - Number(aCharged);
            });

            const eventDoc = samePaymentEvents[0];

            const eventData = eventDoc.data();

            const originalPayment =
                eventData.eventPayload.payload.payment.entity;

            const paymentId = originalPayment.id;

            const invoiceId = originalPayment.invoice_id;

            // 5. Fetch live Razorpay records independently.
            const [
                razorpaySubscription,
                invoice,
                payment
            ] = await Promise.all([
                razorpay.subscriptions.fetch(subscriptionId),
                razorpay.invoices.fetch(invoiceId),
                razorpay.payments.fetch(paymentId)
            ]);

            // 6. Verify Razorpay subscription.
            if (
                razorpaySubscription.id !== subscriptionId ||
                razorpaySubscription.status !== "active" ||
                razorpaySubscription.plan_id !== expectedPlan.razorpayPlanId ||
                razorpaySubscription.notes?.uid !== uid ||
                razorpaySubscription.notes?.planKey !== planKey
            ) {
                throw new Error(
                    "Razorpay subscription verification failed."
                );
            }

            // 7. Verify invoice.
            if (
                invoice.id !== invoiceId ||
                invoice.status !== "paid" ||
                invoice.subscription_id !== subscriptionId ||
                invoice.payment_id !== paymentId ||
                Number(invoice.amount) !== expectedPlan.amount * 100 ||
                Number(invoice.amount_paid) !== expectedPlan.amount * 100 ||
                invoice.currency !== "INR"
            ) {
                throw new Error(
                    "Razorpay invoice verification failed."
                );
            }

            // 8. Verify captured payment.
            if (
                payment.id !== paymentId ||
                payment.status !== "captured" ||
                payment.invoice_id !== invoiceId ||
                (
                    payment.subscription_id &&
                    payment.subscription_id !== subscriptionId
                ) ||
                Number(payment.amount) !== expectedPlan.amount * 100 ||
                payment.currency !== "INR"
            ) {
                throw new Error(
                    "Razorpay payment verification failed."
                );
            }

            // 9. Verify billing period.
            const currentStart = Number(
                razorpaySubscription.current_start || 0
            );

            const currentEnd = Number(
                razorpaySubscription.current_end || 0
            );

            const now = Date.now();

            if (
                currentStart <= 0 ||
                currentEnd <= 0 ||
                currentEnd * 1000 <= now ||
                currentEnd <= currentStart
            ) {
                throw new Error(
                    "Valid subscription billing period could not be verified."
                );
            }

            const periodStart =
                admin.firestore.Timestamp.fromMillis(
                    currentStart * 1000
                );

            const periodEnd =
                admin.firestore.Timestamp.fromMillis(
                    currentEnd * 1000
                );

            const paymentCreatedAt =
                Number(payment.created_at || 0);

            if (paymentCreatedAt <= 0) {
                throw new Error(
                    "Payment creation timestamp is missing."
                );
            }

            const userRef = db
                .collection("users")
                .doc(uid);

            const subscriptionRef = subscriptionDoc.ref;

            const eventRef = eventDoc.ref;

            const safePaymentId = paymentId.replace(
                /[^a-zA-Z0-9_-]/g,
                "_"
            );

            const paymentNotificationRef = userRef
                .collection("notifications")
                .doc("payment_" + safePaymentId);

            const paymentEmailJobRef = db
                .collection(INVOICE_EMAIL_JOB_COLLECTION)
                .doc("paid_" + paymentId);

            // 10. Prepare reminder references.
            const reminderDefinitions =
                getPaidSubscriptionReminderDefinitions(planKey, 2);

            const reminderJobs = reminderDefinitions.map((item) => {
                const safeSubscriptionId = subscriptionId.replace(
                    /[^a-zA-Z0-9_-]/g,
                    "_"
                );

                const jobId =
                    `paid_${safeSubscriptionId}_${paymentId}_${item.key}`;

                return {
                    key: item.key,
                    offsetMs: item.offsetMs,
                    ref: db
                        .collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
                        .doc(jobId)
                };
            });

            // 11. Atomically update access and create related jobs.
            const result = await db.runTransaction(
                async (transaction) => {
                    const [
                        userSnapshot,
                        currentSubscriptionSnapshot,
                        currentEventSnapshot,
                        notificationSnapshot,
                        emailJobSnapshot
                    ] = await Promise.all([
                        transaction.get(userRef),
                        transaction.get(subscriptionRef),
                        transaction.get(eventRef),
                        transaction.get(paymentNotificationRef),
                        transaction.get(paymentEmailJobRef)
                    ]);

                    const reminderSnapshots = [];

                    for (const job of reminderJobs) {
                        reminderSnapshots.push(
                            await transaction.get(job.ref)
                        );
                    }

                    if (
                        !userSnapshot.exists ||
                        !currentSubscriptionSnapshot.exists ||
                        !currentEventSnapshot.exists
                    ) {
                        throw new Error(
                            "Required Firestore records are missing."
                        );
                    }

                    const currentUser = userSnapshot.data();

                    const currentSubscription =
                        currentUser.subscription || {};

                    const currentRecord =
                        currentSubscriptionSnapshot.data();

                    const currentEvent =
                        currentEventSnapshot.data();

                    // Revalidate the stored subscription inside the transaction.
                    if (
                        currentRecord.uid !== uid ||
                        currentRecord.razorpaySubscriptionId !== subscriptionId ||
                        currentRecord.razorpayPlanId !== expectedPlan.razorpayPlanId ||
                        Number(currentRecord.amount) !== Number(expectedPlan.amount) ||
                        !["pending", "active"].includes(currentRecord.status) ||
                        currentRecord.razorpayStatus !== "active"
                    ) {
                        throw new Error("Subscription record changed during reconciliation.");
                    }

                    // Confirm ownership has not changed.
                    if (
                        currentRecord.uid !== uid ||
                        currentEvent.eventPayload
                            ?.payload?.payment?.entity?.id !== paymentId ||
                        currentEvent.eventPayload
                            ?.payload?.payment?.entity?.invoice_id !== invoiceId
                    ) {
                        throw new Error(
                            "Reconciliation ownership verification failed."
                        );
                    }

                    // Idempotency: same payment already applied.
                    if (
                        currentSubscription.lastPaymentId === paymentId &&
                        currentSubscription.razorpaySubscriptionId === subscriptionId &&
                        currentSubscription.status === "active"
                    ) {
                        return {
                            alreadyApplied: true
                        };
                    }

                    const currentSubscriptionId =
                        currentSubscription.razorpaySubscriptionId || null;

                    // Protect unrelated active subscriptions without blocking expired plans.
                    const currentPeriodEndValue =
                        currentSubscription.currentPeriodEnd;

                    const currentPeriodEndMs =
                        typeof currentPeriodEndValue?.toMillis === "function"
                            ? currentPeriodEndValue.toMillis()
                            : currentPeriodEndValue instanceof Date
                                ? currentPeriodEndValue.getTime()
                                : typeof currentPeriodEndValue === "number"
                                    ? currentPeriodEndValue
                                    : Date.parse(currentPeriodEndValue || "");

                    const existingSubscriptionUnexpired =
                        Number.isFinite(currentPeriodEndMs)
                            ? currentPeriodEndMs > Date.now()
                            : (
                                currentSubscription.status === "active" &&
                                currentSubscription.subscriptionStatus === "active"
                            );

                    const hasManualPayment =
                        currentSubscription.status === "active" &&
                        Boolean(currentSubscription.lastOrderId) &&
                        !currentSubscriptionId;

                    const hasDifferentActiveSubscription =
                        currentSubscriptionId &&
                        currentSubscriptionId !== subscriptionId &&
                        existingSubscriptionUnexpired;

                    if (hasManualPayment || hasDifferentActiveSubscription) {
                        throw new Error(
                            "Another active subscription prevents reconciliation."
                        );
                    }

                    // Prevent older payment from overwriting newer payment.
                    const lastSuccessfulPaymentCreatedAt =
                        Number(
                            currentSubscription.lastSuccessfulPaymentCreatedAt || 0
                        );

                    if (
                        lastSuccessfulPaymentCreatedAt > 0 &&
                        paymentCreatedAt < lastSuccessfulPaymentCreatedAt
                    ) {
                        throw new Error(
                            "An older payment cannot replace a newer successful payment."
                        );
                    }

                    const nowTimestamp =
                        admin.firestore.Timestamp.fromMillis(Date.now());

                    const storeName =
                        currentUser.storeName ||
                        currentRecord.storeName ||
                        "MedZoneX Customer";

                    // Activate user subscription.
                    transaction.set(
                        userRef,
                        {
                            subscription: {
                                ...currentSubscription,
                                provider: "razorpay",
                                status: "active",
                                subscriptionStatus: "active",
                                cancelAtPeriodEnd: false,
                                cancelledAt: null,
                                planKey,
                                planName: expectedPlan.name,
                                razorpaySubscriptionId: subscriptionId,
                                lastPaymentId: paymentId,
                                lastSuccessfulPaymentCreatedAt: paymentCreatedAt,
                                lastPaymentEventCreatedAt: paymentCreatedAt,
                                currentPeriodStart: periodStart,
                                currentPeriodEnd: periodEnd,
                                updatedAt:
                                    admin.firestore.FieldValue.serverTimestamp()
                            }
                        },
                        { merge: true }
                    );

                    // Update MedZoneX subscription record.
                    transaction.set(
                        subscriptionRef,
                        {
                            status: "active",
                            razorpayStatus: "active",
                            currentPeriodEnd: periodEnd,
                            lastPaymentId: paymentId,
                            lastReconciliationSource: "api_verified_invoice",
                            lastReconciledAt:
                                admin.firestore.FieldValue.serverTimestamp(),
                            updatedAt:
                                admin.firestore.FieldValue.serverTimestamp()
                        },
                        { merge: true }
                    );

                    // Create payment notification.
                    if (!notificationSnapshot.exists) {
                        transaction.create(
                            paymentNotificationRef,
                            {
                                type: "payment_succeeded",
                                title: "Payment successful",
                                message:
                                    "Your MedZoneX subscription payment of ₹" +
                                    Number(expectedPlan.amount).toLocaleString("en-IN") +
                                    " was successful.",
                                isRead: false,
                                readAt: null,
                                createdAt:
                                    admin.firestore.FieldValue.serverTimestamp(),
                                source: "payment",
                                paymentId,
                                subscriptionId,
                                amount: expectedPlan.amount,
                                currency: "INR",
                                storeName
                            }
                        );
                    }

                    // Queue invoice email.
                    if (!emailJobSnapshot.exists) {
                        transaction.create(
                            paymentEmailJobRef,
                            {
                                type: "payment_succeeded",
                                uid,
                                email: currentUser.email ||
                                    currentRecord.email || "",
                                phone: currentRecord.customerPhone ||
                                    currentUser.phone || "",
                                storeName,
                                planKey,
                                planName: expectedPlan.name,
                                amount: expectedPlan.amount,
                                paymentId,
                                orderId: payment.order_id || null,
                                subscriptionId,
                                paidAt:
                                    admin.firestore.Timestamp.fromMillis(
                                        paymentCreatedAt * 1000
                                    ),
                                periodStart,
                                periodEnd,
                                status: "pending",
                                attempts: 0,
                                createdAt:
                                    admin.firestore.FieldValue.serverTimestamp(),
                                updatedAt:
                                    admin.firestore.FieldValue.serverTimestamp()
                            }
                        );
                    }

                    // Schedule paid subscription reminders.
                    reminderJobs.forEach((job, index) => {
                        if (reminderSnapshots[index].exists) {
                            return;
                        }

                        transaction.create(job.ref, {
                            type: "paid",
                            reminderKey: job.key,
                            uid,
                            scheduleVersion: 2,
                            email: currentUser.email ||
                                currentRecord.email || "",
                            storeName,
                            subscriptionId,
                            paymentId,
                            planKey,
                            planName: expectedPlan.name,
                            periodEndMs: periodEnd.toMillis(),
                            dueAt:
                                admin.firestore.Timestamp.fromMillis(
                                    periodEnd.toMillis() + job.offsetMs
                                ),
                            status: "pending",
                            attempts: 0,
                            createdAt:
                                admin.firestore.FieldValue.serverTimestamp(),
                            updatedAt:
                                admin.firestore.FieldValue.serverTimestamp()
                        });
                    });

                    return {
                        alreadyApplied: false
                    };
                }
            );

            if (!result.alreadyApplied) {
                try {
                    await cleanupOldSubscriptionReminders(uid, paymentId);
                } catch (cleanupError) {
                    console.error("Reconciliation reminder cleanup failed:", cleanupError.message);
                }
            }

            return res.status(200).json({
                success: true,
                active: true,
                alreadyApplied: result.alreadyApplied,
                message: result.alreadyApplied
                    ? "Payment was already reconciled."
                    : "Payment verified and subscription activated.",
                planKey,
                expiresAt: periodEnd.toDate().toISOString()
            });

        } catch (error) {
            console.error(
                "Subscription reconciliation error:",
                error.message
            );

            return res.status(
                error.statusCode || 500
            ).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : "Unable to reconcile subscription."
            });
        }
    }
);

// ======================================================
// RAZORPAY WEBHOOK
// POST /api/razorpay/webhook
// ======================================================

app.post("/api/razorpay/webhook", async (req, res) => {
    let eventRef = null;
    let eventClaimed = false;

    try {
        // 1. Check configuration.
        if (!RAZORPAY_WEBHOOK_SECRET) {
            console.error(
                "Razorpay webhook secret is missing."
            );

            return res.status(500).json({
                success: false,
                message: "Webhook configuration error."
            });
        }

        if (!firebaseInitialized || !db) {
            return res.status(503).json({
                success: false,
                message: "Database is unavailable."
            });
        }

        // 2. Verify exact raw body.
        const signature =
            req.headers["x-razorpay-signature"];

        const rawBody = req.rawBody;

        if (!Buffer.isBuffer(rawBody)) {
            return res.status(400).json({
                success: false,
                message: "Webhook raw body is missing."
            });
        }

        const validSignature = verifyHmacSHA256(
            rawBody,
            signature,
            RAZORPAY_WEBHOOK_SECRET
        );

        if (!validSignature) {
            console.error(
                "Invalid Razorpay webhook signature."
            );

            return res.status(400).json({
                success: false,
                message: "Invalid webhook signature."
            });
        }

        // 3. Validate event.
        const event = req.body;

        const eventId =
            req.headers["x-razorpay-event-id"];

        if (
            !eventId ||
            typeof eventId !== "string" ||
            !event ||
            typeof event.event !== "string"
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid webhook event."
            });
        }

        const eventType = event.event;

        const subscriptionEntity =
            event.payload?.subscription?.entity || null;

        const paymentEntity =
            event.payload?.payment?.entity || null;

        let subscriptionId =
            subscriptionEntity?.id ||
            paymentEntity?.subscription_id ||
            null;

        let failedInvoice = null;

        let chargedInvoice = null;

       // ----------------------------------------------
       // 4. CLAIM OR RECOVER WEBHOOK EVENT
       // ----------------------------------------------

       const claimToken = crypto.randomUUID();

       eventRef = db
           .collection(WEBHOOK_EVENT_COLLECTION)
           .doc(eventId);

       const PROCESSING_TIMEOUT_MS = 2 * 60 * 1000;

       let claimResult = "busy";

       await db.runTransaction(async (transaction) => {
            claimResult = "busy";

           const eventSnapshot = await transaction.get(eventRef);

           // New event: claim it.
           if (!eventSnapshot.exists) {
               transaction.create(eventRef, {
                   eventId,
                   eventType,
                   eventPayload: event,
                   subscriptionId: subscriptionId || null,
                   status: "processing",
                   claimToken,
                   receivedAt:
                       admin.firestore.FieldValue.serverTimestamp(),
                   processingStartedAt:
                       admin.firestore.FieldValue.serverTimestamp(),
                   attemptCount: 1
               });

               claimResult = "claimed";
               return;
           }

           const existingEvent = eventSnapshot.data();

           // Already processed: never process it again.
           if (existingEvent.status === "processed") {
               claimResult = "processed";
               return;
           }

           // Retry unmatched events only when their retry time is due.
           if (existingEvent.status === "unmatched") {
               const nextRetryAt =
                   existingEvent.nextRetryAt?.toMillis?.() || 0;

               const attemptCount =
                   Number(existingEvent.attemptCount || 1);

               const MAX_WEBHOOK_ATTEMPTS = 10;

               if (
                   attemptCount >= MAX_WEBHOOK_ATTEMPTS &&
                   existingEvent.manualRecoveryRequested !== true
               ) {
                   claimResult = "retry_limit_reached";
                   return;
               }

               if (nextRetryAt > Date.now()) {
                   claimResult = "retry_not_due";
                   return;
               }

               transaction.update(eventRef, {
                   status: "processing",
                   claimToken,
                   processingStartedAt:
                       admin.firestore.FieldValue.serverTimestamp(),
                   attemptCount: attemptCount + 1,
                   manualRecoveryRequested: false,
                   recoveryClaimedAt:
                       admin.firestore.FieldValue.serverTimestamp(),
                   recoveredAt:
                       admin.firestore.FieldValue.serverTimestamp()
               });

               claimResult = "claimed";
               return;
           }

           // Only recover a processing claim if it is stale.
           const startedAt =
               existingEvent.processingStartedAt
                   ?.toMillis?.() ||
               existingEvent.receivedAt
                   ?.toMillis?.() ||
               0;

           const isStale =
               existingEvent.status === "processing" &&
               startedAt > 0 &&
               Date.now() - startedAt > PROCESSING_TIMEOUT_MS;

           if (isStale) {
               transaction.update(eventRef, {
                   status: "processing",
                   claimToken,
                   processingStartedAt:
                       admin.firestore.FieldValue.serverTimestamp(),
                   attemptCount:
                       Number(existingEvent.attemptCount || 1) + 1,
                   recoveredAt:
                       admin.firestore.FieldValue.serverTimestamp()
               });

               claimResult = "claimed";
           }
       });

       // ----------------------------------------------
       // 5. HANDLE CLAIM RESULT
       // ----------------------------------------------
       if (claimResult === "processed") {
           return res.status(200).json({
               success: true,
               duplicate: true
           });
       }

       if (claimResult === "retry_limit_reached") {
           return res.status(200).json({
               success: true,
               unmatched: true,
               retryLimitReached: true
           });
       }

       if (claimResult === "retry_not_due") {
           return res.status(200).json({
               success: true,
               unmatched: true,
               retryScheduled: true
           });
       }

       if (claimResult !== "claimed") {
           return res.status(500).json({
               success: false,
               message: "Webhook event is already being processed."
           });
       }

       eventClaimed = true;

        // Resolve subscription ID from the failed payment invoice.
        if (
            eventType === "payment.failed" &&
            paymentEntity?.invoice_id
        ) {
            try {
                failedInvoice = await razorpay.invoices.fetch(
                    paymentEntity.invoice_id
                );

                if (
                    failedInvoice?.id !== paymentEntity.invoice_id ||
                    !failedInvoice?.subscription_id
                ) {
                    throw new Error(
                        "Invoice subscription relationship is missing or invalid."
                    );
                }

                if (
                    subscriptionId &&
                    subscriptionId !== failedInvoice.subscription_id
                ) {
                    throw new Error(
                        "Payment and invoice subscription IDs do not match."
                    );
                }

                subscriptionId =
                    subscriptionId || failedInvoice.subscription_id;

                console.log(
                    "Resolved failed payment subscription through invoice."
                );
            } catch (invoiceError) {
                console.error(
                    "Failed payment invoice lookup failed:",
                    invoiceError.message
                );
            }
        }

                // Resolve successful recurring payment through Razorpay invoice.
                if (
                    eventType === "subscription.charged" &&
                    paymentEntity?.invoice_id
                ) {
                    chargedInvoice = await razorpay.invoices.fetch(
                        paymentEntity.invoice_id
                    );

                                        if (
                                            chargedInvoice?.id !== paymentEntity.invoice_id ||
                                            chargedInvoice?.subscription_id !== subscriptionId ||
                                            chargedInvoice?.payment_id !== paymentEntity.id ||
                                            chargedInvoice?.status !== "paid" ||
                                            Number(chargedInvoice?.amount) !== Number(paymentEntity.amount) ||
                                            Number(chargedInvoice?.amount_paid) !== Number(paymentEntity.amount) ||
                                            chargedInvoice?.currency !== "INR" ||
                                            paymentEntity?.status !== "captured"
                                        ) {
                        throw new Error(
                            "Charged payment invoice relationship is invalid."
                        );
                    }

                    console.log(
                        "Verified successful subscription payment through invoice."
                    );
                }

        // 5. Locate MedZoneX subscription.
        let subscriptionRecord = null;

        if (subscriptionId) {
            const subscriptionDoc = await db
                .collection(SUBSCRIPTION_COLLECTION)
                .doc(subscriptionId)
                .get();

            if (subscriptionDoc.exists) {
                subscriptionRecord = {
                    id: subscriptionDoc.id,
                    ...subscriptionDoc.data()
                };
            }
        }

        // Unknown events should be acknowledged after
        // successful signature verification.
        const supportedEvents = [
            "subscription.activated",
            "subscription.authenticated",
            "subscription.pending",
            "subscription.charged",
            "subscription.updated",
            "subscription.resumed",
            "subscription.paused",
            "subscription.halted",
            "subscription.cancelled",
            "subscription.completed",
            "payment.failed"
        ];

        if (!supportedEvents.includes(eventType)) {
            await db.runTransaction(async (transaction) => {
                const snapshot = await transaction.get(eventRef);

                if (
                    !snapshot.exists ||
                    snapshot.data().status !== "processing" ||
                    snapshot.data().claimToken !== claimToken
                ) {
                    throw new Error("Webhook claim ownership lost.");
                }

                transaction.update(eventRef, {
                    status: "processed",
                    ignored: true,
                    processedAt:
                        admin.firestore.FieldValue.serverTimestamp()
                });
            });

            return res.status(200).json({
                success: true,
                ignored: true
            });
        }

        // No matching subscription means we cannot safely
        // change any user's subscription access.
        if (!subscriptionRecord?.uid) {
            console.error(
                "No matching MedZoneX subscription found.",
                {
                    eventType,
                    subscriptionId
                }
            );

            // Record the event for investigation.
            await db.runTransaction(async (transaction) => {
                const snapshot = await transaction.get(eventRef);

                if (
                    !snapshot.exists ||
                    snapshot.data().status !== "processing" ||
                    snapshot.data().claimToken !== claimToken
                ) {
                    throw new Error(
                        "Webhook claim ownership lost."
                    );
                }

                const currentAttemptCount =
                    Number(snapshot.data().attemptCount || 1);

                const retryDelayMs = Math.min(
                    60 * 60 * 1000,
                    60 * 1000 * Math.pow(
                        2,
                        Math.max(0, currentAttemptCount - 1)
                    )
                );

                transaction.update(eventRef, {
                    status: "unmatched",
                    subscriptionId: subscriptionId || null,
                    nextRetryAt:
                        admin.firestore.Timestamp.fromMillis(
                            Date.now() + retryDelayMs
                        ),
                    lastError: "Matching subscription record not found.",
                    updatedAt:
                        admin.firestore.FieldValue.serverTimestamp()
                });
            });

            // Acknowledge to avoid an endless retry loop.
            return res.status(200).json({
                success: true,
                matched: false
            });
        }

        const uid = subscriptionRecord.uid;

        const userRef = db
            .collection("users")
            .doc(uid);

        const subscriptionRef = db
            .collection(SUBSCRIPTION_COLLECTION)
            .doc(subscriptionId);

        // 6. Validate recurring payment failure linkage.
        if (eventType === "payment.failed") {
            if (
                !paymentEntity?.id ||
                !paymentEntity?.invoice_id ||
                !subscriptionId
            ) {
                throw new Error(
                    "Failed payment is missing required identifiers."
                );
            }

            // If Razorpay supplied subscription_id directly,
            // it must match the resolved subscription.
            if (
                paymentEntity.subscription_id &&
                paymentEntity.subscription_id !== subscriptionId
            ) {
                throw new Error(
                    "Failed payment subscription ID mismatch."
                );
            }

            // If subscription_id was missing, require the
            // verified invoice fetched earlier.
            if (
                !paymentEntity.subscription_id &&
                (
                    !failedInvoice ||
                    failedInvoice.id !== paymentEntity.invoice_id ||
                    failedInvoice.subscription_id !== subscriptionId
                )
            ) {
                throw new Error(
                    "Failed payment invoice relationship could not be verified."
                );
            }

            const failedPlan =
                MEDZONEX_PLANS[subscriptionRecord.planKey];

            if (!failedPlan) {
                throw new Error(
                    "Failed payment subscription has an invalid plan."
                );
            }

            if (
                !failedInvoice ||
                failedInvoice.id !== paymentEntity.invoice_id ||
                failedInvoice.subscription_id !== subscriptionId ||
                failedInvoice.order_id !== paymentEntity.order_id ||
                Number(failedInvoice.amount) !== Number(paymentEntity.amount) ||
                Number(paymentEntity.amount) !==
                    Number(failedPlan.amount) * 100 ||
                failedInvoice.currency !== "INR" ||
                paymentEntity.currency !== "INR"
            ) {
                throw new Error(
                    "Failed payment invoice, order, amount or currency validation failed."
                );
            }
        }

        // Validate recurring payment before granting subscription access.
        if (eventType === "subscription.charged") {
            const expectedPlan =
                MEDZONEX_PLANS[subscriptionRecord.planKey];

            if (!expectedPlan) {
                throw new Error(
                    "Subscription has an invalid plan."
                );
            }

            // A charged event must include a usable payment entity.
            if (
                !paymentEntity ||
                typeof paymentEntity.id !== "string" ||
                !paymentEntity.id.trim()
            ) {
                throw new Error(
                    "Charged event is missing a valid payment ID."
                );
            }

            // Require an exact amount match; missing amounts are rejected.
            if (
                paymentEntity.amount == null ||
                !Number.isSafeInteger(Number(paymentEntity.amount)) ||
                Number(paymentEntity.amount) !==
                    expectedPlan.amount * 100
            ) {
                throw new Error(
                    "Recurring payment amount does not match the plan."
                );
            }

            // Require INR currency.
            if (paymentEntity.currency !== "INR") {
                throw new Error(
                    "Recurring payment currency does not match INR."
                );
            }

                        // Verify payment-to-subscription relationship.
                        // Prefer direct payment linkage when Razorpay supplies it.
                        if (
                            paymentEntity.subscription_id &&
                            paymentEntity.subscription_id !== subscriptionId
                        ) {
                            throw new Error(
                                "Charged payment subscription ID mismatch."
                            );
                        }

                        // If direct linkage is missing, require the verified invoice.
                        if (
                            !paymentEntity.invoice_id ||
                            !chargedInvoice ||
                            chargedInvoice.id !== paymentEntity.invoice_id ||
                            chargedInvoice.subscription_id !== subscriptionId ||
                            chargedInvoice.payment_id !== paymentEntity.id
                        ) {
                            throw new Error(
                                "Charged payment invoice relationship could not be verified."
                            );
                        }
                    }

        // 7. Update subscription and user atomically.
        let successfulRenewalApplied = false;

        await db.runTransaction(async (transaction) => {
            successfulRenewalApplied = false;
            // First, verify that this handler still owns the event.
            const eventSnapshot =
                await transaction.get(eventRef);

            if (!eventSnapshot.exists) {
                throw new Error(
                    "Webhook event claim no longer exists."
                );
            }

            const currentEvent = eventSnapshot.data();

            if (
                currentEvent.status !== "processing" ||
                currentEvent.claimToken !== claimToken
            ) {
                throw new Error(
                    "Webhook claim ownership lost; refusing subscription update."
                );
            }

            // ================================================
            // READ INVOICE EMAIL JOB BEFORE TRANSACTION WRITES
            // ================================================

            let paymentEmailJobRef = null;
            let paymentEmailJobSnapshot = null;

            if (
                eventType === "subscription.charged" &&
                paymentEntity?.id
            ) {
                paymentEmailJobRef = db
                    .collection(INVOICE_EMAIL_JOB_COLLECTION)
                    .doc(`paid_${paymentEntity.id}`);

                paymentEmailJobSnapshot =
                    await transaction.get(paymentEmailJobRef);

            } else if (
                eventType === "payment.failed" &&
                paymentEntity?.id
            ) {
                paymentEmailJobRef = db
                    .collection(INVOICE_EMAIL_JOB_COLLECTION)
                    .doc(`failed_${paymentEntity.id}`);

                paymentEmailJobSnapshot =
                    await transaction.get(paymentEmailJobRef);
            }

            // Read payment notification before transaction writes.
            let paymentNotificationRef = null;
            let paymentNotificationSnapshot = null;

            if (
                ["subscription.charged", "payment.failed"].includes(eventType) &&
                paymentEntity?.id &&
                uid
            ) {
                const safePaymentId = String(paymentEntity.id)
                    .replace(/[^a-zA-Z0-9_-]/g, "_");

                paymentNotificationRef = userRef
                    .collection("notifications")
                    .doc("payment_" + safePaymentId);

                paymentNotificationSnapshot =
                    await transaction.get(paymentNotificationRef);
            }

            // Continue with the existing transaction.
            const userSnapshot =
                await transaction.get(userRef);

            const currentUser = userSnapshot.exists
                ? userSnapshot.data()
                : {};

            const currentSubscription =
                currentUser.subscription || {};

            const now = Date.now();

            const expectedPlan =
                MEDZONEX_PLANS[subscriptionRecord.planKey];

            const nowTimestamp =
                admin.firestore.Timestamp.fromMillis(now);

            const currentSubscriptionId =
                currentSubscription.razorpaySubscriptionId || null;

            // A separate manually paid subscription must not
            // be overwritten by an unrelated recurring event.
            const hasManualPayment =
                currentSubscription.status === "active" &&
                Boolean(currentSubscription.lastOrderId) &&
                !currentSubscriptionId;

            const belongsToCurrentSubscription =
                !currentSubscriptionId ||
                currentSubscriptionId === subscriptionId;

            const canChangeAccess =
                belongsToCurrentSubscription &&
                !hasManualPayment;

            // Read all paid reminder jobs before transaction writes.
            let paidReminderJobs = [];

            if (eventType === "subscription.charged" && paymentEntity?.id) {
                const safeSubscriptionId = subscriptionId.replace(/[^a-zA-Z0-9_-]/g, "_");

                const reminderDefinitions =
                    getPaidSubscriptionReminderDefinitions(subscriptionRecord.planKey, 2);

                paidReminderJobs = reminderDefinitions.map((item) => ({
                    key: item.key,
                    offsetMs: item.offsetMs,
                    ref: db.collection(SUBSCRIPTION_REMINDER_JOB_COLLECTION)
                        .doc(`paid_${safeSubscriptionId}_${paymentEntity.id}_${item.key}`)
                }));

                for (const job of paidReminderJobs) {
                    job.snapshot = await transaction.get(job.ref);
                }
            }

                          // ----------------------------------------------
                          // SUCCESSFUL RECURRING CHARGE
                          // ----------------------------------------------

                              if (
                                  eventType === "subscription.charged" &&
                                  paymentNotificationRef &&
                                  !paymentNotificationSnapshot?.exists
                              ) {
                                  transaction.create(paymentNotificationRef, {
                                      type: "payment_succeeded",
                                      title: "Payment successful",
                                      message:
                                          "Your MedZoneX subscription payment of ₹" +
                                          Number(expectedPlan.amount).toLocaleString("en-IN") +
                                          " was successful.",
                                      isRead: false,
                                      readAt: null,
                                      createdAt: admin.firestore.FieldValue.serverTimestamp(),
                                      source: "payment",
                                      paymentId: paymentEntity.id,
                                      subscriptionId,
                                      amount: Number(expectedPlan.amount),
                                      currency: "INR",
                                      storeName: currentUser.storeName ||
                                          subscriptionRecord.storeName ||
                                          "MedZoneX Customer"
                                  });
                              }

                          if (eventType === "subscription.charged") {
                              const periodEndSeconds = Number(
                                  subscriptionEntity?.current_end || 0
                              );
                              const successfulPaymentCreatedAt = Number(
                                  paymentEntity?.created_at ||
                                  event.created_at ||
                                  0
                              );

                              const lastSuccessfulPaymentCreatedAt = Number(
                                  currentSubscription.lastSuccessfulPaymentCreatedAt || 0
                              );

                              const isOlderOrUnverifiableSuccess =
                                  lastSuccessfulPaymentCreatedAt > 0 &&
                                  (
                                      successfulPaymentCreatedAt <= 0 ||
                                      successfulPaymentCreatedAt <
                                          lastSuccessfulPaymentCreatedAt
                                  );

                              const expiry = periodEndSeconds > 0
                                  ? admin.firestore.Timestamp.fromMillis(
                                      periodEndSeconds * 1000
                                  )
                                  : getSubscriptionExpiry(
                                      subscriptionRecord.planKey,
                                      now
                                  );

                              if (
                                  canChangeAccess &&
                                  !isOlderOrUnverifiableSuccess
                              ) {
                                  transaction.set(
                                      userRef,
                                      {
                                          subscription: {
                                              provider: "razorpay",
                                              status: "active",
                                              planKey: subscriptionRecord.planKey,
                                              planName: subscriptionRecord.planName,
                                              razorpaySubscriptionId: subscriptionId,
                                              lastPaymentId:
                                                  paymentEntity?.id || null,
                                              lastSuccessfulPaymentCreatedAt:
                                                  successfulPaymentCreatedAt,

                                              lastPaymentEventCreatedAt: Number(
                                                  event.created_at || successfulPaymentCreatedAt || 0
                                              ),
                                              currentPeriodStart:
                                                  admin.firestore.Timestamp.fromMillis(
                                                      Number(
                                                          subscriptionEntity?.current_start ||
                                                          now / 1000
                                                      ) * 1000
                                                  ),
                                              currentPeriodEnd: expiry,
                                              updatedAt:
                                                  admin.firestore.FieldValue
                                                      .serverTimestamp()
                                          }
                                      },
                                      { merge: true }
                                  );

                                  transaction.set(
                                      subscriptionRef,
                                      {
                                          status: "active",
                                          razorpayStatus:
                                              subscriptionEntity?.status || "active",
                                          currentPeriodEnd: expiry,
                                          lastWebhookEvent: eventType,
                                          updatedAt:
                                              admin.firestore.FieldValue
                                                  .serverTimestamp()
                                      },
                                      { merge: true }
                                  );

                                  // PAID SUBSCRIPTION EXPIRY REMINDERS
                                  if (
                                      canChangeAccess &&
                                      !isOlderOrUnverifiableSuccess
                                  ) {
                                      const periodEndMs = expiry.toMillis();

                                      for (const reminder of paidReminderJobs) {
                                          if (reminder.snapshot?.exists) continue;

                                          const dueAtMs =
                                              periodEndMs + reminder.offsetMs;

                                          transaction.create(reminder.ref, {
                                              type: "paid",
                                              reminderKey: reminder.key,
                                              uid: subscriptionRecord.uid,
                                              scheduleVersion: 2,
                                              email: currentUser.email || subscriptionRecord.email || "",
                                              storeName: currentUser.storeName || subscriptionRecord.storeName || "Not provided",
                                              subscriptionId,
                                              paymentId: paymentEntity?.id || null,
                                              planKey: subscriptionRecord.planKey,
                                              planName: subscriptionRecord.planName || "MedZoneX Subscription",
                                              periodEndMs,
                                              dueAt: admin.firestore.Timestamp.fromMillis(dueAtMs),
                                              status: "pending",
                                              attempts: 0,
                                              createdAt: admin.firestore.FieldValue.serverTimestamp(),
                                              updatedAt: admin.firestore.FieldValue.serverTimestamp()
                                          });
                                      }
                                  }

                                  successfulRenewalApplied = true;
                              }

                          // QUEUE SUCCESSFUL PAYMENT INVOICE EMAIL
                          if (
                              paymentEmailJobRef &&
                              !paymentEmailJobSnapshot?.exists &&
                              canChangeAccess &&
                              !isOlderOrUnverifiableSuccess
                          ) {
                              const paidAtSeconds = Number(
                                  paymentEntity?.created_at ||
                                  event.created_at ||
                                  0
                              );

                              const periodStartSeconds = Number(
                                  subscriptionEntity?.current_start ||
                                  now / 1000
                              );

                              transaction.set(paymentEmailJobRef, {
                                  type: "payment_succeeded",
                                  uid: subscriptionRecord.uid,
                                  email: currentUser.email || subscriptionRecord.email || "",
                                  phone: subscriptionRecord.customerPhone || currentUser.phone || "",
                                  storeName: currentUser.storeName || subscriptionRecord.storeName || "Not provided",
                                  planKey: subscriptionRecord.planKey,
                                  planName: subscriptionRecord.planName,
                                  amount: Number(expectedPlan.amount),
                                  paymentId: paymentEntity.id,
                                  orderId: null,
                                  subscriptionId,
                                  paidAt: admin.firestore.Timestamp.fromMillis(
                                      paidAtSeconds > 0 ? paidAtSeconds * 1000 : now
                                  ),
                                  periodStart: admin.firestore.Timestamp.fromMillis(
                                      periodStartSeconds * 1000
                                  ),
                                  periodEnd: expiry,
                                  status: "pending",
                                  attempts: 0,
                                  createdAt: admin.firestore.FieldValue.serverTimestamp(),
                                  updatedAt: admin.firestore.FieldValue.serverTimestamp()
                              });
                          }
                      }


                          // ----------------------------------------------
                          // FAILED RECURRING PAYMENT
                          // Lock immediately, unless a newer successful
                          // payment has already been recorded.
                          // ----------------------------------------------


                if (
                    eventType === "payment.failed" &&
                    paymentNotificationRef &&
                    !paymentNotificationSnapshot?.exists
                ) {
                    const failedPlan =
                        MEDZONEX_PLANS[subscriptionRecord.planKey];

                    transaction.create(paymentNotificationRef, {
                        type: "payment_failed",
                        title: "Payment failed",
                        message:
                            "Your MedZoneX subscription payment of ₹" +
                            Number(failedPlan?.amount || 0).toLocaleString("en-IN") +
                            " failed. Please check your payment method and try again.",
                        isRead: false,
                        readAt: null,
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                        source: "payment",
                        paymentId: paymentEntity.id,
                        subscriptionId,
                        amount: Number(failedPlan?.amount || 0),
                        currency: "INR",
                        storeName: currentUser.storeName ||
                            subscriptionRecord.storeName ||
                            "MedZoneX Customer"
                    });
                }

                if (eventType === "payment.failed") {
                const failedPaymentCreatedAt = Number(
                    paymentEntity?.created_at ||
                    event.created_at ||
                    0
                );

                const lastSuccessfulPaymentCreatedAt =
                    Number(
                        currentSubscription
                            .lastSuccessfulPaymentCreatedAt || 0
                    );

                const lastPaymentEventCreatedAt = Number(
                    currentSubscription.lastPaymentEventCreatedAt || 0
                );

                const isOlderPaymentEvent =
                    lastPaymentEventCreatedAt > 0 &&
                    (
                        failedPaymentCreatedAt <= 0 ||
                        failedPaymentCreatedAt < lastPaymentEventCreatedAt
                    );

                const isOlderOrUnverifiableFailure =
                    (
                        lastSuccessfulPaymentCreatedAt > 0 &&
                        (
                            failedPaymentCreatedAt <= 0 ||
                            failedPaymentCreatedAt <
                                lastSuccessfulPaymentCreatedAt
                        )
                    ) ||
                    isOlderPaymentEvent;

                if (
                    canChangeAccess &&
                    !isOlderOrUnverifiableFailure
                ) {
                    // Preserve the customer's already-paid period.
                    const userExpiry =
                        currentSubscription.currentPeriodEnd
                            ?.toMillis?.() || 0;

                    const recordExpiry =
                        subscriptionRecord.currentPeriodEnd
                            ?.toMillis?.() || 0;

                    const existingExpiry =
                        userExpiry > 0 ? userExpiry : recordExpiry;

                    const paidPeriodStillValid = existingExpiry > now;

                    transaction.set(
                        userRef,
                        {
                            subscription: {
                                ...currentSubscription,
                                provider: "razorpay",

                                // Keep access active only while the existing
                                // paid period is still valid.
                                status: paidPeriodStillValid
                                    ? "active"
                                    : "payment_failed",

                                lastPaymentFailureAt:
                                    admin.firestore.FieldValue.serverTimestamp(),

                                lastFailedPaymentId:
                                    paymentEntity?.id || null,

                                lastPaymentEventCreatedAt:
                                    failedPaymentCreatedAt,

                                razorpaySubscriptionId: subscriptionId,

                                // Never shorten an existing valid paid period.
                                currentPeriodEnd: existingExpiry > 0
                                    ? admin.firestore.Timestamp.fromMillis(
                                        existingExpiry
                                    )
                                    : nowTimestamp,

                                updatedAt:
                                    admin.firestore.FieldValue.serverTimestamp()
                            }
                        },
                        { merge: true }
                    );

                    transaction.set(
                        subscriptionRef,
                        {
                            status: "payment_failed",

                            lastFailedPaymentId:
                                paymentEntity?.id || null,

                            lastFailedPaymentCreatedAt:
                                failedPaymentCreatedAt,

                            lastPaymentEventCreatedAt:
                                failedPaymentCreatedAt,

                            lastWebhookEvent: eventType,

                            updatedAt:
                                admin.firestore.FieldValue.serverTimestamp()
                        },
                        { merge: true }
                    );
                }

            // QUEUE FAILED PAYMENT NOTIFICATION
            if (
                paymentEmailJobRef &&
                !paymentEmailJobSnapshot?.exists
            ) {
                const failedPlan =
                    MEDZONEX_PLANS[subscriptionRecord.planKey];

                transaction.set(paymentEmailJobRef, {
                    type: "payment_failed",
                    uid: subscriptionRecord.uid,
                    email: currentUser.email || subscriptionRecord.email || "",
                    phone: subscriptionRecord.customerPhone || currentUser.phone || "",
                    storeName: currentUser.storeName || subscriptionRecord.storeName || "Not provided",
                    planKey: subscriptionRecord.planKey,
                    planName: subscriptionRecord.planName || failedPlan?.name || "MedZoneX Subscription",
                    amount: Number(failedPlan?.amount || 0),
                    paymentId: paymentEntity?.id || null,
                    subscriptionId,
                    status: "pending",
                    attempts: 0,
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });
            }
        }

            // ----------------------------------------------
            // CANCELLATION
            // Preserve access until the paid period ends.
            // ----------------------------------------------
            else if (eventType === "subscription.cancelled") {
                const periodEndSeconds = Number(
                    subscriptionEntity?.current_end || 0
                );

                const storedEnd =
                    currentSubscription.currentPeriodEnd
                        ?.toMillis?.() ||
                    subscriptionRecord.currentPeriodEnd
                        ?.toMillis?.() ||
                    0;

                const expiryMs =
                    periodEndSeconds > 0
                        ? periodEndSeconds * 1000
                        : storedEnd;

                const expiry = expiryMs > 0
                    ? admin.firestore.Timestamp.fromMillis(expiryMs)
                    : nowTimestamp;

                const paidPeriodStillValid =
                    expiryMs > now;

                if (canChangeAccess) {
                    transaction.set(
                        userRef,
                        {
                            subscription: {
                                ...currentSubscription,
                                provider: "razorpay",
                                razorpaySubscriptionId: subscriptionId,

                                status: paidPeriodStillValid
                                    ? "active"
                                    : "cancelled",

                                cancelAtPeriodEnd: true,
                                currentPeriodEnd: expiry,

                                cancelledAt:
                                    admin.firestore.FieldValue
                                        .serverTimestamp(),

                                updatedAt:
                                    admin.firestore.FieldValue
                                        .serverTimestamp()
                            }
                        },
                        { merge: true }
                    );
                }

                transaction.set(
                    subscriptionRef,
                    {
                        status: paidPeriodStillValid
                            ? "active"
                            : "cancelled",

                        razorpayStatus:
                            subscriptionEntity?.status || "cancelled",

                        cancelAtPeriodEnd: true,
                        currentPeriodEnd: expiry,
                        lastWebhookEvent: eventType,

                        updatedAt:
                            admin.firestore.FieldValue
                                .serverTimestamp()
                    },
                    { merge: true }
                );
            }

            // ----------------------------------------------
            // HALTED, PAUSED OR COMPLETED
            // ----------------------------------------------
            else if (
                [
                    "subscription.halted",
                    "subscription.paused",
                    "subscription.completed"
                ].includes(eventType)
            ) {
                const eventStatus = eventType.replace(
                    "subscription.",
                    ""
                );

                const storedPeriodEnd =
                    currentSubscription.currentPeriodEnd
                        ?.toMillis?.() ||
                    subscriptionRecord.currentPeriodEnd
                        ?.toMillis?.() ||
                    0;

                const razorpayPeriodEnd = Number(
                    subscriptionEntity?.current_end || 0
                ) * 1000;

                const periodEndMs =
                    razorpayPeriodEnd > 0
                        ? razorpayPeriodEnd
                        : storedPeriodEnd;

                const paidPeriodStillValid =
                    periodEndMs > now;

                // A terminal event must not revoke a newer subscription.
                if (canChangeAccess) {
                    let nextStatus = eventStatus;
                    let nextPeriodEnd = nowTimestamp;

                    if (
                        eventType === "subscription.completed" &&
                        paidPeriodStillValid
                    ) {
                        // The subscription has completed, but the
                        // already-paid period may still be valid.
                        nextStatus = "active";
                        nextPeriodEnd =
                            admin.firestore.Timestamp.fromMillis(
                                periodEndMs
                            );
                    } else if (
                        eventType === "subscription.paused" &&
                        paidPeriodStillValid
                    ) {
                        // Preserve the recorded paid-period expiry.
                        // Access policy for paused subscriptions must
                        // be enforced separately if pausing should lock access.
                        nextPeriodEnd =
                            admin.firestore.Timestamp.fromMillis(
                                periodEndMs
                            );
                    }

                    transaction.set(
                        userRef,
                        {
                            subscription: {
                                ...currentSubscription,
                                provider: "razorpay",
                                status: nextStatus,
                                razorpaySubscriptionId: subscriptionId,
                                currentPeriodEnd: nextPeriodEnd,
                                updatedAt:
                                    admin.firestore.FieldValue
                                        .serverTimestamp()
                            }
                        },
                        { merge: true }
                    );
                }

                transaction.set(
                    subscriptionRef,
                    {
                        status: eventStatus,
                        razorpayStatus:
                            subscriptionEntity?.status || eventStatus,
                        currentPeriodEnd:
                            periodEndMs > 0
                                ? admin.firestore.Timestamp.fromMillis(
                                    periodEndMs
                                )
                                : nowTimestamp,
                        lastWebhookEvent: eventType,
                        updatedAt:
                            admin.firestore.FieldValue
                                .serverTimestamp()
                    },
                    { merge: true }
                );
              }


            // ----------------------------------------------
            // OTHER SUBSCRIPTION STATUS EVENTS
            // ----------------------------------------------
            else {
                transaction.set(
                    subscriptionRef,
                    {
                        razorpayStatus:
                            subscriptionEntity?.status ||
                            eventType,
                        lastWebhookEvent: eventType,
                        updatedAt:
                            admin.firestore.FieldValue
                                .serverTimestamp()
                    },
                    { merge: true }
                );
            }

            // Mark the event processed atomically with subscription updates.
            transaction.update(eventRef, {
                status: "processed",
                subscriptionId: subscriptionId || null,
                processedAt:
                    admin.firestore.FieldValue.serverTimestamp()
            });
        });

        if (
            eventType === "subscription.charged" &&
            successfulRenewalApplied
        ) {
            try {
                await cleanupOldSubscriptionReminders(
                    uid,
                    paymentEntity?.id || null
                );
            } catch (cleanupError) {
                console.error("Webhook reminder cleanup failed:", cleanupError.message);
            }
        }

        return res.status(200).json({
            success: true,
            received: true
        });

    } catch (error) {
        console.error(
            "Razorpay webhook processing error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Webhook processing failed."
        });
    }
});

// ======================================================
// CANCEL SUBSCRIPTION
// POST /api/subscription/cancel
// Access remains active until the paid period ends.
// ======================================================

app.post("/api/subscription/cancel", async (req, res) => {
    try {
        if (!razorpay) {
            return res.status(503).json({
                success: false,
                message: "Payment service is unavailable."
            });
        }

        if (!firebaseInitialized || !db) {
            return res.status(503).json({
                success: false,
                message: "Database is unavailable."
            });
        }

        // 1. Authenticate the Firebase user.
        const decodedToken =
            await authenticateFirebaseRequest(req);

        const uid = decodedToken.uid;

        // 2. Get the user's subscription.
        const userRef = db.collection("users").doc(uid);
        const userSnapshot = await userRef.get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "User account was not found."
            });
        }

        const userData = userSnapshot.data();
        const userSubscription = userData.subscription || {};

        const subscriptionId =
            userSubscription.razorpaySubscriptionId;

        if (!subscriptionId) {
            return res.status(400).json({
                success: false,
                message:
                    "No recurring Razorpay subscription was found."
            });
        }

        // 3. Verify that the subscription belongs to this user.
        const subscriptionRef = db
            .collection(SUBSCRIPTION_COLLECTION)
            .doc(subscriptionId);

        const subscriptionSnapshot =
            await subscriptionRef.get();

        if (!subscriptionSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Subscription record was not found."
            });
        }

        const subscriptionData =
            subscriptionSnapshot.data();

        if (subscriptionData.uid !== uid) {
            return res.status(403).json({
                success: false,
                message: "You cannot cancel this subscription."
            });
        }

        // 4. Prevent duplicate cancellation requests.
        if (userSubscription.cancelAtPeriodEnd === true) {
            return res.status(200).json({
                success: true,
                message:
                    "Cancellation has already been requested.",
                cancelAtPeriodEnd: true,
                expiresAt:
                    userSubscription.currentPeriodEnd
                        ?.toDate?.() || null
            });
        }

        // 5. Ask Razorpay to cancel at the end of the cycle.
        const razorpaySubscription =
            await razorpay.subscriptions.cancel(
                subscriptionId,
                {
                    cancel_at_cycle_end: true
                }
            );

        // 6. Determine the paid period's end.
        const razorpayEnd = Number(
            razorpaySubscription.current_end || 0
        );

        const storedEnd =
            userSubscription.currentPeriodEnd
                ?.toMillis?.() || 0;

        const expiryMs = razorpayEnd > 0
            ? razorpayEnd * 1000
            : storedEnd;

        if (!expiryMs) {
            throw new Error(
                "Could not determine the paid period end."
            );
        }

        const expiryTimestamp =
            admin.firestore.Timestamp.fromMillis(expiryMs);

        // 7. Update the user's access without extending it.
        await db.runTransaction(async (transaction) => {
            const freshUser =
                await transaction.get(userRef);

            const freshSubscription =
                freshUser.exists
                    ? freshUser.data().subscription || {}
                    : {};

            if (
                freshSubscription.razorpaySubscriptionId !==
                subscriptionId
            ) {
                throw new Error(
                    "The user's subscription changed. Please retry."
                );
            }

            transaction.set(
                userRef,
                {
                    subscription: {
                        ...freshSubscription,

                        // Access continues only until the
                        // already-paid period ends.
                        status: expiryMs > Date.now()
                            ? "active"
                            : "cancelled",

                        cancelAtPeriodEnd: true,
                        currentPeriodEnd: expiryTimestamp,

                        cancelledAt:
                            admin.firestore.FieldValue
                                .serverTimestamp(),

                        updatedAt:
                            admin.firestore.FieldValue
                                .serverTimestamp()
                    }
                },
                { merge: true }
            );

            transaction.set(
                subscriptionRef,
                {
                    status: expiryMs > Date.now()
                                ? "active"
                                : "cancelled",
                    razorpayStatus:
                        razorpaySubscription.status || "cancelled",

                    cancelAtPeriodEnd: true,
                    currentPeriodEnd: expiryTimestamp,

                    updatedAt:
                        admin.firestore.FieldValue
                            .serverTimestamp()
                },
                { merge: true }
            );
        });

        return res.status(200).json({
            success: true,
            message:
                "Cancellation requested. Your dashboard remains available until the paid period ends.",

            cancelAtPeriodEnd: true,
            expiresAt: expiryTimestamp.toDate()
        });

    } catch (error) {
        console.error(
            "Subscription cancellation error:",
            error.message
        );

        return res.status(error.statusCode || 500).json({
            success: false,
            message:
                error.statusCode
                    ? error.message
                    : "Unable to cancel the subscription. Please try again."
        });
    }
});

// ======================================================
// WEBSITE STUDIO OWNER ADMIN — READ-ONLY OVERVIEW API
// ======================================================

const websiteStudioAdminStatusLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false
});


app.post(
    "/api/website-studio/admin/negotiated-offer",
    websiteStudioAdminStatusLimiter,
    requireWebsiteStudioAdmin,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            const userUid = req.body?.userUid;
            const amount = Number(req.body?.amount);

            if (
                typeof userUid !== "string" ||
                userUid.length < 1 ||
                userUid.length > 150 ||
                userUid.trim() !== userUid ||
                userUid.includes("/") ||
                /[\u0000-\u001F\u007F]/.test(userUid) ||
                !Number.isSafeInteger(amount) ||
                amount < 1 ||
                amount > 1000000
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Select a customer and enter a valid whole amount."
                });
            }

            const customer = await websiteStudioFirestoreREST.get(
                "websiteStudioUsers",
                userUid
            );

            if (!customer.exists) {
                return res.status(404).json({
                    success: false,
                    message: "Registered customer not found."
                });
            }

            const existingOffers = await websiteStudioFirestoreREST.findAllByField(
                "websiteStudioNegotiatedOffers",
                "userUid",
                userUid
            );

            const pendingOffers = (existingOffers || [])
                .filter(item => item.data.status === "Pending")
                .sort((a, b) =>
                    Number(b.data.updatedAt || b.data.createdAt || 0) -
                    Number(a.data.updatedAt || a.data.createdAt || 0)
                );

            const processingOffer = (existingOffers || []).find(
                item => item.data.status === "Processing"
            );

            if (processingOffer) {
                return res.status(409).json({
                    success: false,
                    message: "This customer already has a payment in progress. Try again after that payment is resolved."
                });
            }

            const now = Date.now();
            let offerId;
            let action;

            if (pendingOffers.length > 0) {
                offerId = pendingOffers[0].id;

                await websiteStudioFirestoreREST.update(
                    "websiteStudioNegotiatedOffers",
                    offerId,
                    {
                        amount,
                        currency: "INR",
                        status: "Pending",
                        updatedAt: now,
                        updatedBy: req.websiteStudioAdmin.uid
                    }
                );

                action = "updated";
            } else {
                offerId = require("crypto").randomUUID();

                await websiteStudioFirestoreREST.create(
                    "websiteStudioNegotiatedOffers",
                    offerId,
                    {
                        userUid,
                        userName: customer.data.name || "",
                        userEmail: customer.data.email || "",
                        amount,
                        currency: "INR",
                        status: "Pending",
                        createdAt: now,
                        updatedAt: now,
                        createdBy: req.websiteStudioAdmin.uid
                    }
                );

                action = "created";
            }

            return res.json({
                success: true,
                offerId,
                amount,
                status: "Pending",
                action,
                message: action === "updated"
                    ? "Negotiated amount updated successfully in the customer's Website Studio account."
                    : "Negotiated payment offer sent successfully to the customer's Website Studio account."
            });
        } catch (error) {
            console.error("Admin negotiated offer error:", error.message);

            return res.status(500).json({
                success: false,
                message: "Unable to send negotiated amount."
            });
        }
    }
);

const WEBSITE_STUDIO_ALLOWED_STATUSES = [
    "Pending",
    "In Review",
    "In Progress",
    "On Hold",
    "Completed",
    "Rejected"
];

app.post(
    "/api/website-studio/admin/update-status",
    websiteStudioAdminStatusLimiter,
    requireWebsiteStudioAdmin,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            const { requestId, status } = req.body || {};

            if (
                typeof requestId !== "string" ||
                requestId.length < 1 ||
                requestId.length > 150 ||
                requestId.trim() !== requestId ||
                requestId.includes("/") ||
                /[\u0000-\u001F\u007F]/.test(requestId) ||
                typeof status !== "string" ||
                !WEBSITE_STUDIO_ALLOWED_STATUSES.includes(status)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid request ID or status."
                });
            }

            const existing = await websiteStudioFirestoreREST.get(
                "websiteStudioWebsiteRequests",
                requestId
            );

            if (!existing.exists || !existing.data.userUid) {
                return res.status(404).json({
                    success: false,
                    message: "Website request not found."
                });
            }

            const now = Date.now();

            await websiteStudioFirestoreREST.update(
                "websiteStudioWebsiteRequests",
                requestId,
                {
                    status,
                    updatedAt: now,
                    statusUpdatedBy: req.websiteStudioAdmin.uid
                }
            );

            const verifiedRequest = await websiteStudioFirestoreREST.get(
                "websiteStudioWebsiteRequests",
                requestId
            );

            console.log(
                "Website Studio status verification:",
                requestId,
                "requested:",
                status,
                "stored:",
                verifiedRequest.data?.status || "MISSING"
            );

            if (!verifiedRequest.exists || verifiedRequest.data.status !== status) {
                throw new Error("Firestore status verification failed.");
            }

            return res.json({
                success: true,
                requestId,
                status: verifiedRequest.data.status,
                updatedAt: verifiedRequest.data.updatedAt || now,
                message: "Website request status updated and verified successfully."
            });

        } catch (error) {
            console.error(
                "Website Studio admin status update error:",
                error.code || error.message
            );

            return res.status(500).json({
                success: false,
                message: "Unable to update website request status."
            });
        }
    }
);

const websiteStudioAdminOverviewLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false
});

app.get(
    "/api/website-studio/admin/overview",
    websiteStudioAdminOverviewLimiter,
    requireWebsiteStudioAdmin,
    async (req, res) => {
        res.set("Cache-Control", "no-store");

        try {
            const [customers, requests, pendingOrders] = await Promise.all([
                websiteStudioFirestoreREST.findAll("websiteStudioUsers", 100),
                websiteStudioFirestoreREST.findAll("websiteStudioWebsiteRequests", 100),
                websiteStudioFirestoreREST.findAll("websiteStudioPendingWebsiteRequests", 100)
            ]);

            const sortedRequests = requests
                .map(item => ({ ...item.data, id: item.id }))
                .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

            const sortedCustomers = customers
                .map(item => ({ id: item.id, ...item.data }))
                .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));

            const paidRequests = sortedRequests.filter(
                item => item.paymentStatus === "Paid"
            );

            const revenue = paidRequests.reduce(
                (total, item) => total + Number(item.paymentAmount || 0),
                0
            );

            const safeCustomers = sortedCustomers.map(item => ({
                uid: item.uid || item.id,
                name: item.name || "",
                email: item.email || "",
                mobile: item.mobile || "",
                createdAt: item.createdAt || 0
            }));

            const safeRequests = sortedRequests.map(item => ({
                requestId: item.id,
                userUid: item.userUid || "",
                userName: item.userName || "",
                userEmail: item.userEmail || "",
                brandName: item.brandName || "",
                websiteType: item.websiteType || "",
                mobile: item.mobile || "",
                details: item.details || "",
                packageName: item.packageName || "",
                status: item.status || "Pending",
                paymentId: item.paymentId || "",
                paymentAmount: Number(item.paymentAmount || 0),
                paymentStatus: item.paymentStatus || "",
                createdAt: item.createdAt || 0,
                updatedAt: item.updatedAt || 0
            }));

            return res.json({
                success: true,
                summary: {
                    totalCustomers: customers.length,
                    totalRequests: requests.length,
                    pendingRequests: sortedRequests.filter(
                        item => item.status === "Pending"
                    ).length,
                    inProgressProjects: sortedRequests.filter(
                        item => item.status === "In Progress"
                    ).length,
                    completedProjects: sortedRequests.filter(
                        item => item.status === "Completed"
                    ).length,
                    paidOrders: paidRequests.length,
                    revenue
                },
                customers: safeCustomers,
                requests: safeRequests,
                pendingOrdersCount: pendingOrders.filter(
                    item => item.data.status !== "Paid"
                ).length,
                dataLimit: 100,
                note: "Overview currently reads up to 100 records per collection."
            });

        } catch (error) {
            console.error(
                "Website Studio admin overview error:",
                error.code || error.message
            );

            return res.status(500).json({
                success: false,
                message: "Unable to load admin overview."
            });
        }
    }
);

// 404
// ======================================================

app.use(
    (req, res) => {

        res.status(404).json({

            success: false,

            message:
                "API endpoint not found."

        });
    }
);

// ======================================================
// ERROR HANDLER
// ======================================================

app.use(
    (
        error,
        req,
        res,
        next
    ) => {

        console.error(
            "SERVER ERROR:",
            error.message
        );

        res.status(500).json({

            success: false,

            message:
                "Internal server error."

        });
    }
);

// ======================================================
// RAZORPAY WEBHOOK RECONCILIATION WORKER
// ======================================================

let webhookReconciliationRunning = false;

async function reconcileUnmatchedRazorpayWebhooks() {
    if (
        webhookReconciliationRunning ||
        !firebaseInitialized ||
        !db ||
        !RAZORPAY_WEBHOOK_SECRET
    ) {
        return;
    }

    webhookReconciliationRunning = true;

    try {
        const now = Date.now();

        const snapshot = await db
            .collection(WEBHOOK_EVENT_COLLECTION)
            .where("status", "==", "unmatched")
            .limit(100)
            .get();

        const dueEvents = snapshot.docs
            .filter((doc) => {
                const data = doc.data();

                const attempts = Number(
                    data.attemptCount || 1
                );

                const nextRetryAt =
                    data.nextRetryAt?.toMillis?.() || 0;

                return (
                    (attempts < 10 || data.manualRecoveryRequested === true) &&
                    nextRetryAt <= now &&
                    data.eventPayload
                );
            })
            .slice(0, 10);

        for (const eventDoc of dueEvents) {
            const data = eventDoc.data();

            try {
                const payload = JSON.stringify(
                    data.eventPayload
                );

                const signature = crypto
                    .createHmac(
                        "sha256",
                        RAZORPAY_WEBHOOK_SECRET
                    )
                    .update(payload)
                    .digest("hex");

                const response = await fetch(
                    `http://127.0.0.1:${PORT}/api/razorpay/webhook`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "x-razorpay-signature": signature,
                            "x-razorpay-event-id": eventDoc.id
                        },
                        body: payload,
                        signal: AbortSignal.timeout(15000)
                    }
                );

                if (!response.ok) {
                    console.error(
                        "Webhook reconciliation returned HTTP",
                        response.status,
                        "for event",
                        eventDoc.id
                    );
                }
            } catch (error) {
                console.error(
                    "Webhook reconciliation failed for event",
                    eventDoc.id,
                    error.message
                );
            }
        }
    } catch (error) {
        console.error(
            "Razorpay webhook reconciliation worker error:",
            error.message
        );
    } finally {
        webhookReconciliationRunning = false;
    }
}

// ======================================================
// START SERVER
// ======================================================


// ======================================================


app.listen(
    PORT,
    "0.0.0.0",
    () => {

        console.log(
            `MedZoneX backend running on port ${PORT}`
        );

        console.log(
            "Firebase status:",
            firebaseInitialized
        );

        console.log(
            "Resend status:",
            resendVerified
        );

        // ======================================================
        // START INVOICE EMAIL WORKER
        // ======================================================

        setInterval(() => {
            runInvoiceEmailWorker().catch((error) => {
                console.error(
                    "[INVOICE EMAIL] Worker failed:",
                    error.message
                );
            });
        }, 30 * 1000);

        runInvoiceEmailWorker().catch((error) => {
            console.error(
                "[INVOICE EMAIL] Initial worker failed:",
                error.message
            );
        });

        // ======================================================
        // START SUBSCRIPTION REMINDER EMAIL WORKER
        // ======================================================

        setInterval(() => {
            runSubscriptionReminderWorker().catch((error) => {
                console.error(
                    "[SUBSCRIPTION REMINDER] Worker failed:",
                    error.message
                );
            });
        }, 30 * 1000);

        runSubscriptionReminderWorker().catch((error) => {
            console.error(
                "[SUBSCRIPTION REMINDER] Initial worker failed:",
                error.message
            );
        });

        // Start unmatched-webhook reconciliation.
            setInterval(() => {
                reconcileUnmatchedRazorpayWebhooks().catch(
                    (error) => {
                        console.error(
                            "Webhook reconciliation scheduler error:",
                            error.message
                        );
                    }
                );
            }, 60 * 1000);

            // Run once after startup.
            reconcileUnmatchedRazorpayWebhooks().catch(
                (error) => {
                    console.error(
                        "Initial webhook reconciliation error:",
                        error.message
                    );
                }
            );
        }
    );