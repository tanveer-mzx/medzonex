const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");

function renderWebsiteStudioInvoicePdf(invoice, invoiceNumber, paymentId) {
    return new Promise((resolve, reject) => {
        try {
            const doc = new PDFDocument({
                size: "A4",
                margins: { top: 35, bottom: 40, left: 42, right: 42 },
                info: {
                    Title: "MedZoneX Website Studio Invoice",
                    Author: "MedZoneX"
                }
            });

            const chunks = [];
            doc.on("data", chunk => chunks.push(chunk));
            doc.on("error", reject);
            doc.on("end", () => resolve(Buffer.concat(chunks)));

            const BLUE = "#123B70";
            const DARK = "#172B4D";
            const YELLOW = "#FFC928";
            const GREEN = "#159653";
            const LIGHT_BLUE = "#EDF5FF";
            const LIGHT_YELLOW = "#FFF9E5";
            const LIGHT_GREEN = "#EAF8EF";
            const GREY = "#53657D";

            const left = 42;
            const width = 511;

            function card(x, y, w, h, color, border) {
                doc.save()
                    .roundedRect(x, y, w, h, 10)
                    .fillAndStroke(color, border)
                    .restore();
            }

            function sectionTitle(title, x, y, color) {
                doc.font("Helvetica-Bold")
                    .fontSize(12)
                    .fillColor(color)
                    .text(title, x, y);
            }

            function detail(label, value, x, y, w) {
                doc.font("Helvetica")
                    .fontSize(8)
                    .fillColor(GREY)
                    .text(label.toUpperCase(), x, y, { width: w });

                doc.font("Helvetica-Bold")
                    .fontSize(10)
                    .fillColor(DARK)
                    .text(String(value || "Not provided"), x, y + 13, {
                        width: w,
                        lineBreak: true
                    });
            }

            // Blue header with yellow accent.
            doc.rect(0, 0, 595, 178).fill(BLUE);
            doc.rect(0, 174, 595, 5).fill(YELLOW);

            // Logo centred at the top.
            const logo = path.join(__dirname, "assets", "medzonex-logo.png");

            if (fs.existsSync(logo)) {
                doc.image(logo, 217, 20, {
                    fit: [160, 65],
                    align: "center",
                    valign: "center"
                });
            } else {
                doc.font("Helvetica-Bold")
                    .fontSize(27)
                    .fillColor("#FFFFFF")
                    .text("MedZoneX", 0, 38, {
                        width: 595,
                        align: "center"
                    });
            }

            doc.font("Helvetica-Bold")
                .fontSize(19)
                .fillColor("#FFFFFF")
                .text("WEBSITE STUDIO", 0, 94, {
                    width: 595,
                    align: "center"
                });

            doc.font("Helvetica")
                .fontSize(10)
                .fillColor("#E7F0FF")
                .text("PAYMENT INVOICE", 0, 120, {
                    width: 595,
                    align: "center"
                });

            // Invoice number and paid badge.
            doc.font("Helvetica-Bold")
                .fontSize(9)
                .fillColor(DARK)
                .text("INVOICE  " + invoiceNumber, left, 198);

            doc.roundedRect(440, 190, 113, 27, 13)
                .fill(GREEN);

            doc.font("Helvetica-Bold")
                .fontSize(10)
                .fillColor("#FFFFFF")
                .text("✓  PAID", 440, 198, {
                    width: 113,
                    align: "center"
                });

            doc.font("Helvetica")
                .fontSize(9)
                .fillColor(GREY)
                .text("Invoice Date: " + invoiceDateText(invoice.paidAt), left, 222);

            // Customer card.
            card(left, 252, width, 105, LIGHT_BLUE, "#C7DDF9");
            sectionTitle("01  CUSTOMER DETAILS", left + 17, 267, BLUE);

            detail("Customer Name", invoice.customerName, left + 17, 291, 220);
            detail("Email Address", invoice.email, left + 270, 291, 220);
            detail("Mobile Number", invoice.mobile, left + 17, 328, 220);
            detail("Business / Brand", invoice.brandName, left + 270, 328, 220);

            // Website request card.
            card(left, 370, width, 105, LIGHT_YELLOW, "#F1D77D");
            sectionTitle("02  WEBSITE REQUEST DETAILS", left + 17, 385, "#946600");

            detail("Website Request ID", invoice.requestId, left + 17, 410, 220);
            detail("Website Type", invoice.websiteType, left + 270, 410, 220);
            detail("Selected Package", invoice.packageName, left + 17, 447, 460);

            // Payment card.
            card(left, 488, width, 118, LIGHT_GREEN, "#A8DDBB");
            sectionTitle("03  PAYMENT DETAILS", left + 17, 503, GREEN);

            detail("Razorpay Order ID", invoice.orderId, left + 17, 528, 220);
            detail("Razorpay Payment ID", paymentId, left + 270, 528, 220);
            detail("Payment Date", invoiceDateText(invoice.paidAt), left + 17, 565, 220);
            detail("Payment Status", "SUCCESSFUL / PAID", left + 270, 565, 220);

            // Highlighted total amount.
            doc.roundedRect(left, 620, width, 66, 11)
                .fill(BLUE);

            doc.rect(left, 620, 7, 66).fill(YELLOW);

            doc.font("Helvetica-Bold")
                .fontSize(11)
                .fillColor("#FFFFFF")
                .text("TOTAL AMOUNT PAID", left + 23, 637);

            doc.font("Helvetica-Bold")
                .fontSize(21)
                .fillColor(YELLOW)
                .text(
                    "INR " + Number(invoice.amount).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                    }),
                    left + 23,
                    654,
                    { width: width - 46, align: "right" }
                );

            // Footer.
            doc.font("Helvetica-Bold")
                .fontSize(11)
                .fillColor(BLUE)
                .text("Thank you for choosing MedZoneX!", left, 712, {
                    width,
                    align: "center"
                });

            doc.font("Helvetica")
                .fontSize(9)
                .fillColor(GREY)
                .text("MedZoneX Website Studio", left, 730, {
                    width,
                    align: "center"
                });

            doc.fontSize(8)
                .text("support@medzonex.site  |  +91 91085 26149", left, 746, {
                    width,
                    align: "center"
                });

            doc.end();
        } catch (error) {
            reject(error);
        }
    });
}

function invoiceDateText(value) {
    return new Date(value).toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kolkata"
    });
}

module.exports = { renderWebsiteStudioInvoicePdf };
