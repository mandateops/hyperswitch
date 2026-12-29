export interface HyperswitchSetup {
  orgId: string;
  merchantId: string;
  profileId: string;
  apiKey: string;
  connectorId: string;
}

const ADMIN_AUTH = "admin-api-key=test_admin";

async function jsonReq(
  url: string,
  init: RequestInit
): Promise<{ status: number; body: any }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Keep raw text on non-JSON responses.
  }
  return { status: res.status, body };
}

export async function mintMerchantSession(
  app: string,
  suffix: string
): Promise<{ apiKey: string; connectorId: string }> {
  const keyRes = await jsonReq(`${app}/api_keys/audit_merchant`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: ADMIN_AUTH,
    },
    body: JSON.stringify({
      name: `audit_key_${suffix}`,
      expiration: "2069-09-23T01:02:03.000Z",
    }),
  });
  if (keyRes.status !== 200 || !keyRes.body?.api_key) {
    throw new Error(`API key create failed: ${keyRes.status} ${JSON.stringify(keyRes.body)}`);
  }
  const apiKey = keyRes.body.api_key as string;
  const conns = await jsonReq(`${app}/account/audit_merchant/connectors`, {
    method: "GET",
    headers: { "api-key": apiKey },
  });
  const connectorId = conns.body?.[0]?.merchant_connector_id as string | undefined;
  if (!connectorId) {
    throw new Error(`Connector list failed: ${conns.status} ${JSON.stringify(conns.body)}`);
  }
  return { apiKey, connectorId };
}

export async function provisionMerchant(
  app: string,
  suffix: string
): Promise<HyperswitchSetup> {
  const org = await jsonReq(`${app}/organization`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: ADMIN_AUTH,
    },
    body: JSON.stringify({ organization_name: `audit_org_${suffix}` }),
  });
  if (org.status !== 200 || !org.body?.organization_id) {
    throw new Error(`Org create failed: ${org.status} ${JSON.stringify(org.body)}`);
  }
  const orgId = org.body.organization_id as string;

  const merchantId = `audit_merchant_${suffix}`;
  const merch = await jsonReq(`${app}/accounts`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: ADMIN_AUTH,
    },
    body: JSON.stringify({
      merchant_id: merchantId,
      organization_id: orgId,
      merchant_name: `Audit Merchant ${suffix}`,
    }),
  });
  if (merch.status !== 200 || !merch.body?.default_profile) {
    throw new Error(`Merchant create failed: ${merch.status} ${JSON.stringify(merch.body)}`);
  }
  const profileId = merch.body.default_profile as string;

  const keyRes = await jsonReq(`${app}/api_keys/${merchantId}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: ADMIN_AUTH,
    },
    body: JSON.stringify({
      name: `audit_key_${suffix}`,
      expiration: "2069-09-23T01:02:03.000Z",
    }),
  });
  if (keyRes.status !== 200 || !keyRes.body?.api_key) {
    throw new Error(`API key create failed: ${keyRes.status} ${JSON.stringify(keyRes.body)}`);
  }
  const apiKey = keyRes.body.api_key as string;

  const conn = await jsonReq(`${app}/account/${merchantId}/connectors`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({
      connector_type: "payment_processor",
      connector_name: "stripe",
      profile_id: profileId,
      connector_account_details: {
        auth_type: "HeaderKey",
        api_key: "sk_test_audit_hyperswitch",
      },
      test_mode: true,
      disabled: false,
      payment_methods_enabled: [
        {
          payment_method: "card",
          payment_method_types: [
            {
              payment_method_type: "credit",
              card_networks: ["Visa", "Mastercard"],
            },
            {
              payment_method_type: "debit",
              card_networks: ["Visa", "Mastercard"],
            },
          ],
        },
      ],
    }),
  });
  if (conn.status !== 200 || !conn.body?.merchant_connector_id) {
    throw new Error(`Connector create failed: ${conn.status} ${JSON.stringify(conn.body)}`);
  }

  return {
    orgId,
    merchantId,
    profileId,
    apiKey,
    connectorId: conn.body.merchant_connector_id as string,
  };
}

export async function createCardPayment(
  app: string,
  apiKey: string,
  opts: {
    amount: number;
    captureMethod: "automatic" | "manual";
    description: string;
    connectorId: string;
  }
) {
  return jsonReq(`${app}/payments`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({
      amount: opts.amount,
      currency: "USD",
      confirm: true,
      capture_method: opts.captureMethod,
      off_session: true,
      customer_id: "cust_audit_1",
      payment_method: "card",
      payment_method_type: "debit",
      description: opts.description,
      return_url: "https://example.com/return",
      email: "audit-customer@example.com",
      recurring_details: {
        type: "processor_payment_token",
        data: {
          processor_payment_token: "pm_card_visa",
          merchant_connector_id: opts.connectorId,
        },
      },
      billing: {
        address: {
          line1: "1467 Harrison Street",
          city: "San Francisco",
          state: "California",
          zip: "94122",
          country: "US",
          first_name: "Audit",
          last_name: "Customer",
        },
      },
    }),
  });
}

export async function capturePayment(
  app: string,
  apiKey: string,
  paymentId: string,
  amountToCapture: number
) {
  return jsonReq(`${app}/payments/${paymentId}/capture`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({ amount_to_capture: amountToCapture }),
  });
}

export async function refundPayment(
  app: string,
  apiKey: string,
  paymentId: string,
  amount: number,
  refundId?: string
) {
  return jsonReq(`${app}/refunds`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({
      payment_id: paymentId,
      amount,
      refund_type: "instant",
      reason: "customer_request",
      ...(refundId ? { refund_id: refundId } : {}),
    }),
  });
}

export async function getPayment(app: string, apiKey: string, paymentId: string) {
  return jsonReq(`${app}/payments/${paymentId}`, {
    method: "GET",
    headers: { "api-key": apiKey },
  });
}

export async function listRefunds(app: string, apiKey: string, paymentId: string) {
  return jsonReq(`${app}/refunds/list`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({ payment_id: paymentId }),
  });
}
