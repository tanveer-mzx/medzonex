const { GoogleAuth } = require("google-auth-library");

const auth = new GoogleAuth({
    credentials: (() => {
        const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
        let privateKey = process.env.FIREBASE_PRIVATE_KEY;

        if (clientEmail && privateKey) {
            return {
                client_email: clientEmail,
                private_key: privateKey.replace(/\\n/g, "\n")
            };
        }

        if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
            const serviceAccount = JSON.parse(
                process.env.FIREBASE_SERVICE_ACCOUNT_JSON
            );

            if (serviceAccount.private_key) {
                serviceAccount.private_key =
                    serviceAccount.private_key.replace(/\\n/g, "\n");
            }

            return serviceAccount;
        }

        return require("./serviceAccountKey.json");
    })(),
    scopes: ["https://www.googleapis.com/auth/datastore"]
});

const PROJECT_ID = process.env.WEBSITE_STUDIO_FIREBASE_PROJECT_ID;
const DATABASE_ID = "default";

function documentUrl(collection, docId) {
    return `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${collection}/${docId}`;
}

async function request(method, url, data) {
    const client = await auth.getClient();

    const response = await client.request({
        method,
        url,
        data
    });

    return response.data;
}

function encodeValue(value) {
    if (value === null) return { nullValue: null };

    if (typeof value === "string") {
        return { stringValue: value };
    }

    if (typeof value === "boolean") {
        return { booleanValue: value };
    }

    if (typeof value === "number") {
        if (Number.isInteger(value)) {
            return { integerValue: String(value) };
        }
        return { doubleValue: value };
    }

    if (Array.isArray(value)) {
        return {
            arrayValue: {
                values: value.map(encodeValue)
            }
        };
    }

    if (typeof value === "object") {
        const fields = {};

        for (const [key, item] of Object.entries(value)) {
            fields[key] = encodeValue(item);
        }

        return { mapValue: { fields } };
    }

    return { stringValue: String(value) };
}

function decodeValue(value) {
    if (!value) return null;

    if ("stringValue" in value) return value.stringValue;
    if ("booleanValue" in value) return value.booleanValue;
    if ("integerValue" in value) return Number(value.integerValue);
    if ("doubleValue" in value) return value.doubleValue;
    if ("timestampValue" in value) return value.timestampValue;
    if ("nullValue" in value) return null;

    if (value.mapValue) {
        return decodeFields(value.mapValue.fields || {});
    }

    if (value.arrayValue) {
        return (value.arrayValue.values || []).map(decodeValue);
    }

    return null;
}

function decodeFields(fields = {}) {
    const result = {};

    for (const [key, value] of Object.entries(fields)) {
        result[key] = decodeValue(value);
    }

    return result;
}

async function get(collection, docId) {
    try {
        const data = await request(
            "GET",
            documentUrl(collection, docId)
        );

        return {
            exists: true,
            data: decodeFields(data.fields || {})
        };
    } catch (error) {
        if (error.response?.status === 404) {
            return { exists: false, data: null };
        }

        throw error;
    }
}

async function set(collection, docId, data) {
    const fields = {};

    for (const [key, value] of Object.entries(data)) {
        fields[key] = encodeValue(value);
    }

    return request(
        "PATCH",
        documentUrl(collection, docId),
        { fields }
    );
}

async function create(collection, docId, data) {
    const fields = {};

    for (const [key, value] of Object.entries(data)) {
        fields[key] = encodeValue(value);
    }

    const url =
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
        `/databases/${DATABASE_ID}/documents/${collection}?documentId=${encodeURIComponent(docId)}`;

    return request(
        "POST",
        url,
        { fields }
    );
}

async function update(collection, docId, data) {
    const existing = await get(collection, docId);

    if (!existing.exists) {
        throw new Error(`Document not found: ${collection}/${docId}`);
    }

    return set(collection, docId, {
        ...existing.data,
        ...data
    });
}

async function remove(collection, docId) {
    try {
        await request(
            "DELETE",
            documentUrl(collection, docId)
        );

        return true;
    } catch (error) {
        if (error.response?.status === 404) {
            return false;
        }

        throw error;
    }
}

async function findByField(collection, field, value) {
    const url =
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
        `/databases/${DATABASE_ID}/documents:runQuery`;

    const response = await request("POST", url, {
        structuredQuery: {
            from: [{ collectionId: collection }],
            where: {
                fieldFilter: {
                    field: { fieldPath: field },
                    op: "EQUAL",
                    value: encodeValue(value)
                }
            },
            limit: 1
        }
    });

    const row = (response || []).find(item => item.document);

    if (!row) {
        return null;
    }

    return {
        id: row.document.name.split("/").pop(),
        data: decodeFields(row.document.fields || {})
    };
}


async function findAllByField(collection, field, value) {
    const url =
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
        `/databases/${DATABASE_ID}/documents:runQuery`;

    const response = await request("POST", url, {
        structuredQuery: {
            from: [{ collectionId: collection }],
            where: {
                fieldFilter: {
                    field: { fieldPath: field },
                    op: "EQUAL",
                    value: encodeValue(value)
                }
            }
        }
    });

    return (response || [])
        .filter(item => item.document)
        .map(item => ({
            id: item.document.name.split("/").pop(),
            data: decodeFields(item.document.fields || {})
        }));
}


async function findAll(collection, pageSize = 100) {
    const safePageSize = Math.max(1, Math.min(Number(pageSize) || 100, 100));
    const url =
        `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}` +
        `/databases/${DATABASE_ID}/documents:runQuery`;

    const response = await request("POST", url, {
        structuredQuery: {
            from: [{ collectionId: collection }],
            limit: safePageSize
        }
    });

    return (response || [])
        .filter(item => item.document)
        .map(item => ({
            id: item.document.name.split("/").pop(),
            data: decodeFields(item.document.fields || {})
        }));
}

module.exports = {
    get,
    set,
    create,
    update,
    remove,
    findByField,
    findAllByField,
    findAll
};
