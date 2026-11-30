import {
    initializeApp
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";

import {
    getAuth
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

import {
    getFirestore
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

const websiteFirebaseConfig = {
    apiKey: "AIzaSyBAcMd7JIFySsCd1LPdZ81qQqk9YGXoDrc",
    authDomain: "project-2dde479c-b0f9-4f42-a69.firebaseapp.com",
    projectId: "project-2dde479c-b0f9-4f42-a69",
    storageBucket: "project-2dde479c-b0f9-4f42-a69.firebasestorage.app",
    messagingSenderId: "20488962720",
    appId: "1:20488962720:web:2b5e143d53f4ffcb823fc5",
    measurementId: "G-5FPSRFSG88"
};

const websiteApp = initializeApp(
    websiteFirebaseConfig,
    "WebsiteStudio"
);

const websiteAuth = getAuth(websiteApp);
const websiteDb = getFirestore(websiteApp);

export {
    websiteApp,
    websiteAuth,
    websiteDb
};
