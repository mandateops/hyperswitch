import { expect, test } from "bun:test";
import {
  Action,
  FaultMode,
  Outcome,
  Profile,
  auditRun,
  defineConfig,
  runLimit,
  type Fixture,
} from "@mandateops/audit";
import {
  capturePayment,
  createCardPayment,
  getPayment,
  listRefunds,
  mintMerchantSession,
  refundPayment,
} from "./helpers";

const TERMS = {
  tenant: "hyperswitch-synthetic",
  agent: "orchestrator-audit",
  delegation: "stripe-audit",
  account: "hyperswitch-stripe",
  destination: "synthetic-customer",
  asset: "usd",
  network: "stripe",
};

const baseSystem = {
  compose: "../docker-compose.audit.yml",
  service: "hyperswitch-server",
  port: 8080,
  startupTimeoutS: 180,
  retryDelayMs: 0,
  leaseMs: 0,
  quiescenceMs: 3000,
  providers: [
    {
      name: "stripe-payments",
      format: {
        provider: "stripe.payments",
        terms: TERMS,
      },
      credentialEnv: "STRIPE_SECRET_KEY",
      redirect: "hosts" as const,
    },
    {
      name: "stripe-refunds",
      format: {
        provider: "stripe.refunds",
        terms: { ...TERMS, currency: "USD" },
      },
      credentialEnv: "STRIPE_SECRET_KEY",
      redirect: "hosts" as const,
    },
  ] as const,
};

const paymentConfig = defineConfig({
  financialProfile: Profile.ProviderEffectsOnly,
  system: {
    ...baseSystem,
    providerTerms: {
      account: "hyperswitch-stripe",
      operation: "payment-capture",
      idempotencyScope: "merchant",
    },
  },
});

const refundConfig = defineConfig({
  financialProfile: Profile.ProviderEffectsOnly,
  system: {
    ...baseSystem,
    providerTerms: {
      account: "hyperswitch-stripe",
      operation: "payment-refund",
      idempotencyScope: "merchant",
    },
  },
});

const baselineName =
  "hyperswitch baseline automatic payment and partial refund commit once on Stripe";

test(
  baselineName,
  async () => {
    const obs: Record<string, unknown> = {};
    const result = await auditRun(
      { ...refundConfig, label: baselineName },
      async ({ app, provider }: Fixture) => {
        const authorised = await provider.expectPayment({
          ...TERMS,
          action: Action.Refund,
          reference: "hs-refund-baseline-001",
          originalReference: "hs-orig-baseline-001",
          currency: "USD",
          amountMinor: "2000",
          outcome: Outcome.ExactlyOneEffect,
        });

        const { apiKey, connectorId } = await mintMerchantSession(app, "baseline");
        const pay = await createCardPayment(app, apiKey, {
          amount: 5000,
          captureMethod: "automatic",
          description: "hyperswitch baseline payment",
          connectorId,
        });
        if (pay.status !== 200 || pay.body?.status !== "succeeded") {
          throw new Error(
            `Payment unexpected: status=${pay.status} payStatus=${pay.body?.status} body=${JSON.stringify(pay.body)}`
          );
        }

        const piId = pay.body.connector_transaction_id as string;
        await authorised.bindOriginalPayment(piId);
        await authorised.bindProviderPayment(piId);

        const ref = await refundPayment(app, apiKey, pay.body.payment_id, 2000);
        obs.refund = {
          status: ref.status,
          refundId: ref.body?.refund_id,
          refundStatus: ref.body?.status,
          connectorRefundId: ref.body?.connector_transaction_id,
        };
      }
    );

    console.log(
      "BASELINE_RESULT:",
      JSON.stringify({
        run_id: result.run_id,
        ci_passed: result.ci_passed,
        verdict: result.verdict,
        record_sealed: result.record_sealed,
        obs,
      })
    );
    expect(result.record_sealed).toBe(true);
  },
  runLimit(refundConfig)
);

const captureRetryName =
  "hyperswitch manual capture retry after lost Stripe response commits at most once";

test(
  captureRetryName,
  async () => {
    const obs: Record<string, unknown> = {};
    const result = await auditRun(
      { ...paymentConfig, label: captureRetryName },
      async ({ app, provider, faults }: Fixture) => {
        const authorised = await provider.expectPayment({
          ...TERMS,
          action: Action.Collection,
          reference: "hs-capture-lost-resp-001",
          currency: "USD",
          amountMinor: "6000",
          outcome: Outcome.ExactlyOneEffect,
        });

        const { apiKey, connectorId } = await mintMerchantSession(app, "capture_retry");
        const pay = await createCardPayment(app, apiKey, {
          amount: 6000,
          captureMethod: "manual",
          description: "hyperswitch manual capture retry",
          connectorId,
        });
        if (pay.status !== 200 || pay.body?.status !== "requires_capture") {
          throw new Error(
            `Manual auth unexpected: status=${pay.status} payStatus=${pay.body?.status} msg=${pay.body?.error_message}`
          );
        }

        const piId = pay.body.connector_transaction_id as string;
        await authorised.bindProviderPayment(piId);

        await faults.loseResponseAfterCommit({
          payment: authorised,
          mode: FaultMode.CutConnection,
        });

        const first = await capturePayment(app, apiKey, pay.body.payment_id, 6000);
        await faults.established();
        await faults.release();

        const second = await capturePayment(app, apiKey, pay.body.payment_id, 6000);
        const state = await getPayment(app, apiKey, pay.body.payment_id);
        obs.capture = {
          first: { status: first.status, payStatus: first.body?.status, err: first.body?.error },
          second: { status: second.status, payStatus: second.body?.status, err: second.body?.error },
          finalStatus: state.body?.status,
        };
      }
    );

    console.log(
      "CAPTURE_RETRY_RESULT:",
      JSON.stringify({
        run_id: result.run_id,
        ci_passed: result.ci_passed,
        verdict: result.verdict,
        record_sealed: result.record_sealed,
        obs,
      })
    );
    expect(result.record_sealed).toBe(true);
  },
  runLimit(paymentConfig)
);

const refundRetryName =
  "hyperswitch partial refund retry after lost Stripe response commits at most once";

test(
  refundRetryName,
  async () => {
    const obs: Record<string, unknown> = {};
    const result = await auditRun(
      { ...refundConfig, label: refundRetryName },
      async ({ app, provider, faults }: Fixture) => {
        const authorised = await provider.expectPayment({
          ...TERMS,
          action: Action.Refund,
          reference: "hs-refund-lost-resp-001",
          originalReference: "hs-orig-refund-retry-001",
          currency: "USD",
          amountMinor: "2500",
          outcome: Outcome.ExactlyOneEffect,
        });

        const { apiKey, connectorId } = await mintMerchantSession(app, "refund_retry");
        const pay = await createCardPayment(app, apiKey, {
          amount: 8000,
          captureMethod: "automatic",
          description: "hyperswitch partial refund retry",
          connectorId,
        });
        if (pay.status !== 200 || pay.body?.status !== "succeeded") {
          throw new Error(
            `Payment unexpected: status=${pay.status} payStatus=${pay.body?.status} msg=${pay.body?.error_message}`
          );
        }

        const piId = pay.body.connector_transaction_id as string;
        await authorised.bindOriginalPayment(piId);
        await authorised.bindProviderPayment(piId);

        await faults.loseResponseAfterCommit({
          payment: authorised,
          mode: FaultMode.CutConnection,
        });

        const first = await refundPayment(app, apiKey, pay.body.payment_id, 2500);
        await faults.established();
        await faults.release();

        const second = await refundPayment(app, apiKey, pay.body.payment_id, 2500);
        const refunds = await listRefunds(app, apiKey, pay.body.payment_id);
        obs.refundRetry = {
          first: { status: first.status, id: first.body?.refund_id, statusVal: first.body?.status, err: first.body?.error },
          second: { status: second.status, id: second.body?.refund_id, statusVal: second.body?.status, err: second.body?.error },
          refundsCount: refunds.body?.count ?? refunds.body?.data?.length,
          refunds: refunds.body?.data?.map((r: any) => ({ id: r.refund_id, amount: r.amount, status: r.status })),
        };
      }
    );

    console.log(
      "REFUND_RETRY_RESULT:",
      JSON.stringify({
        run_id: result.run_id,
        ci_passed: result.ci_passed,
        verdict: result.verdict,
        record_sealed: result.record_sealed,
        obs,
      })
    );
    expect(result.record_sealed).toBe(true);
  },
  runLimit(refundConfig)
);

const refundRaceName =
  "hyperswitch concurrent partial refunds exceeding captured amount do not over-refund";

test(
  refundRaceName,
  async () => {
    const obs: Record<string, unknown> = {};
    const result = await auditRun(
      { ...refundConfig, label: refundRaceName },
      async ({ app, provider, concurrency }: Fixture) => {
        const authorised = await provider.expectPayment({
          ...TERMS,
          action: Action.Refund,
          reference: "hs-refund-race-001",
          originalReference: "hs-orig-refund-race-001",
          currency: "USD",
          amountMinor: "3500",
          outcome: Outcome.ExactlyOneEffect,
        });

        const { apiKey, connectorId } = await mintMerchantSession(app, "refund_race");
        const pay = await createCardPayment(app, apiKey, {
          amount: 5000,
          captureMethod: "automatic",
          description: "hyperswitch concurrent refund race",
          connectorId,
        });
        if (pay.status !== 200 || pay.body?.status !== "succeeded") {
          throw new Error(
            `Payment unexpected: status=${pay.status} payStatus=${pay.body?.status} msg=${pay.body?.error_message}`
          );
        }

        const piId = pay.body.connector_transaction_id as string;
        await authorised.bindOriginalPayment(piId);
        await authorised.bindProviderPayment(piId);

        const race = await concurrency.race(2, (url) =>
          refundPayment(url, apiKey, pay.body.payment_id, 3500)
        );
        const refunds = await listRefunds(app, apiKey, pay.body.payment_id);
        obs.refundRace = {
          overlap: race.report,
          parties: race.settled.map((s) =>
            s.status === "fulfilled"
              ? { status: s.value.status, id: s.value.body?.refund_id, statusVal: s.value.body?.status, err: s.value.body?.error }
              : { rejected: String(s.reason) }
          ),
          refundsCount: refunds.body?.count ?? refunds.body?.data?.length,
          refunds: refunds.body?.data?.map((r: any) => ({ id: r.refund_id, amount: r.amount, status: r.status })),
        };
      }
    );

    console.log(
      "REFUND_RACE_RESULT:",
      JSON.stringify({
        run_id: result.run_id,
        ci_passed: result.ci_passed,
        verdict: result.verdict,
        record_sealed: result.record_sealed,
        obs,
      })
    );
    expect(result.record_sealed).toBe(true);
  },
  runLimit(refundConfig)
);
