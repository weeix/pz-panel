const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

// OCI_ACCESS is one line made by the Terraform stack: tenancy/user/fingerprint/region/instance.
// OCI_KEY is a PKCS#8 private key, with or without its PEM header lines.
const ACCESS = /^(ocid1\.tenancy\.[^/]+\/ocid1\.user\.[^/]+\/[0-9a-f:]{47})\/([a-z0-9-]+)\/(ocid1\.instance\.[\w.-]+)$/;

async function credentials(env) {
  try {
    const [, keyId, region, instance] = env.OCI_ACCESS.trim().match(ACCESS);
    const der = Uint8Array.from(atob(env.OCI_KEY.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
    return { keyId, region, instance, key: await crypto.subtle.importKey("pkcs8", der, RSA, false, ["sign"]) };
  } catch {
    throw Object.assign(new Error("OCI_ACCESS or OCI_KEY is not in the expected format"), { unreadable: true });
  }
}

async function call(env, method, query = "") {
  const { keyId, region, instance, key } = await credentials(env);
  const host = `iaas.${region}.oraclecloud.com`;
  const path = `/20160918/instances/${instance}${query}`;
  const signed = {
    "x-date": new Date().toUTCString(),
    "(request-target)": `${method.toLowerCase()} ${path}`,
    host,
  };
  if (method === "POST") {
    signed["content-length"] = "0";
    signed["content-type"] = "application/json";
    signed["x-content-sha256"] = b64(await crypto.subtle.digest("SHA-256", new Uint8Array()));
  }
  const text = Object.entries(signed).map(([k, v]) => `${k}: ${v}`).join("\n");
  const signature = b64(await crypto.subtle.sign(RSA.name, key, new TextEncoder().encode(text)));
  const { "(request-target)": _, host: __, ...headers } = signed;
  headers.authorization =
    `Signature version="1",keyId="${keyId}",` +
    `algorithm="rsa-sha256",headers="${Object.keys(signed).join(" ")}",signature="${signature}"`;

  const res = await fetch(`https://${host}${path}`, {
    method,
    headers,
    body: method === "POST" ? "" : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(`OCI ${res.status} ${body.code}: ${body.message}`), { status: res.status });
  return body.lifecycleState;
}

export const vmState = (env) => call(env, "GET");
export const startVm = (env) => call(env, "POST", "?action=START");
// SOFTSTOP asks the OS to shut down, so systemd can stop the game and save the world.
export const stopVm = (env) => call(env, "POST", "?action=SOFTSTOP");
