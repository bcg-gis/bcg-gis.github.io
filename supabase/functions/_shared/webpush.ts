// BCG GIS — ortaq Web Push köməkçisi (RFC 8291 + RFC 8292, native Web Crypto). send-push ilə eyni məntiq.

const te = new TextEncoder();

function b64uToBytes(s: string): Uint8Array {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function bytesToB64u(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
    const total = arrays.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) { out.set(a, off); off += a.length; }
    return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

async function createVapidJwt(aud: string, sub: string, pubB64u: string, privB64u: string): Promise<string> {
    const pubRaw = b64uToBytes(pubB64u);
    const x = bytesToB64u(pubRaw.slice(1, 33));
    const y = bytesToB64u(pubRaw.slice(33, 65));
    const jwk = { kty: "EC", crv: "P-256", x, y, d: privB64u };
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);

    const header = bytesToB64u(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const payload = bytesToB64u(te.encode(JSON.stringify({
        aud,
        exp: Math.floor(Date.now() / 1000) + 43200,
        sub
    })));
    const unsigned = `${header}.${payload}`;
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(unsigned)));
    return `${unsigned}.${bytesToB64u(sig)}`;
}

async function encryptWebPushPayload(plaintext: string, p256dhB64u: string, authB64u: string): Promise<Uint8Array> {
    const uaPubBytes = b64uToBytes(p256dhB64u);
    const authSecret = b64uToBytes(authB64u);
    const salt = crypto.getRandomValues(new Uint8Array(16));

    const localKp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const asPubBytes = new Uint8Array(await crypto.subtle.exportKey("raw", localKp.publicKey));
    const uaPubKey = await crypto.subtle.importKey("raw", uaPubBytes, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPubKey }, localKp.privateKey, 256));

    // RFC 8291 Section 3.3
    const prkKey = await hmacSha256(authSecret, sharedSecret);
    const keyInfo = concatBytes(te.encode("WebPush: info\0"), uaPubBytes, asPubBytes, new Uint8Array([1]));
    const ikm = await hmacSha256(prkKey, keyInfo);

    const prk = await hmacSha256(salt, ikm);
    const cek = (await hmacSha256(prk, concatBytes(te.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
    const nonce = (await hmacSha256(prk, concatBytes(te.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);

    const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
    const padded = concatBytes(te.encode(plaintext), new Uint8Array([2])); // final record delimiter 0x02
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));

    const header = new Uint8Array(21 + asPubBytes.length);
    header.set(salt, 0);
    new DataView(header.buffer).setUint32(16, 4096, false);
    header[20] = asPubBytes.length;
    header.set(asPubBytes, 21);

    return concatBytes(header, ciphertext);
}

export async function sendOnePush(
    sub: { endpoint: string; p256dh: string; auth: string },
    payloadStr: string,
    vapidPub: string,
    vapidPriv: string,
    vapidSub: string
): Promise<{ status: number; err?: string }> {
    const origin = new URL(sub.endpoint).origin;
    const jwt = await createVapidJwt(origin, vapidSub, vapidPub, vapidPriv);
    const body = await encryptWebPushPayload(payloadStr, sub.p256dh, sub.auth);

    const res = await fetch(sub.endpoint, {
        method: "POST",
        headers: {
            "Authorization": `vapid t=${jwt}, k=${vapidPub}`,
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "TTL": "86400",
            "Urgency": "high"
        },
        body
    });
    if (!res.ok) {
        return { status: res.status, err: await res.text().catch(() => "") };
    }
    return { status: res.status };
}

