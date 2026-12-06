require("dotenv").config();

const { GoogleAuth } = require("google-auth-library");

async function test() {
    const auth = new GoogleAuth({
        scopes: ["https://www.googleapis.com/auth/datastore"]
    });

    const client = await auth.getClient();
    const projectId = await auth.getProjectId();

    const url =
        `https://firestore.googleapis.com/v1/projects/${projectId}/databases/default/documents/_diagnostics/rest_test`;

    const data = {
        fields: {
            test: { booleanValue: true },
            timestamp: { integerValue: String(Date.now()) }
        }
    };

    const response = await client.request({
        url: url,
        method: "PATCH",
        data: data
    });

    console.log("HTTP:", response.status);
    console.log("Document:", response.data.name);
}

test().catch(error => {
    console.error("REST WRITE ERROR:", error.response?.data || error.message);
});
